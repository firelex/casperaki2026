import type { Song } from '@casperaki/song-schema';
import { ACE_LAYER_KIND } from '@casperaki/song-schema/ace-layer';
import { SUNG_TAKE_KINDS } from '@casperaki/song-schema/vocal-take-input';
import { isTakeFreshAsync, partStatesAsync } from '@casperaki/song-schema/line-takes';
import { leadSungNotes, SungNotesError } from '@casperaki/song-schema/sung-lines';

import type { BackgroundTask } from '../api/tasks';

/** Whether the section has its lyrics written first: a rhythm bent to its words (generator params `lyricRhythms`,
 *  docs/superpowers/specs/2026-11-27-lyrics-first-singing-design.md), stored for its type ("chorus") or for the
 *  section itself when it has words of its own ("verse2"), so New rhythm applies to it. */
export function lyricsFirstType(song: { readonly generator?: { readonly params?: unknown } }, section: string): boolean {
  const recuts = (song.generator?.params as { params?: { lyricRhythms?: Record<string, unknown> } } | undefined)?.params?.lyricRhythms;
  return recuts !== undefined && (section in recuts || section.replace(/\d+$/u, '') in recuts);
}

/** Whether Copy melody to other verses (owner 2026-12-12) has something to change from `section`: another section of
 *  its kind sings a melody of its own, not the one `section` sings (where a melody is kept: its own played or
 *  transcribed melody, its own chosen part, or the chosen part of its kind; the brain's copyLeadMelody). */
export function melodyCopyable(song: { readonly songStructure: readonly { readonly name: string }[]; readonly generator?: { readonly params?: unknown } }, section: string): boolean {
  const p = (song.generator?.params as { params?: Record<string, Record<string, unknown> | undefined> } | undefined)?.params ?? {};
  const kind = (name: string) => /^[A-Za-z]+/u.exec(name)?.[0] ?? name;
  const owner = (name: string): string | undefined => {
    for (const key of ['playedMelody', 'sungMelody', 'chosenMelodies']) if (p[key] !== undefined && name in p[key]!) return `${key}:${name}`;
    return p['chosenMelodies'] !== undefined && kind(name) in p['chosenMelodies']! ? `chosenMelodies:${kind(name)}` : undefined;
  };
  const mine = owner(section);
  if (mine === undefined) return false;
  return song.songStructure.some(({ name }) => name !== section && kind(name) === kind(section) && owner(name) !== undefined && owner(name) !== mine);
}

/** Whether the song has written lyrics (generator params: section → lines), as Sing needs them. */

export function lyricsWritten(song: { readonly generator?: { readonly params?: unknown } }): boolean {
  const lyrics = (song.generator?.params as { params?: { lyrics?: Record<string, readonly unknown[] | undefined> } } | undefined)?.params?.lyrics;
  return lyrics !== undefined && Object.values(lyrics).some((lines) => (lines?.length ?? 0) > 0);
}

/** The song's sung takes: artifacts of a sung kind attached to a section and an instrument. */
export function sungTakes(song: Pick<Song, 'aiArtifacts'>) {
  return song.aiArtifacts.filter(
    (a) => (SUNG_TAKE_KINDS as readonly string[]).includes(a.kind) && a.attachedTo.scope === 'segment' && a.attachedTo.instrument !== undefined,
  );
}

/** The key a take is looked up by: its instrument and section. */
export const takeKey = (instrument: string, segment: string): string => `${instrument}\u0000${segment}`;

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The takes that were sung over something that has since changed (tempo, the section's chords, the track's notes
 * there; a take with recorded lines: anything but its lead notes, whose lines go out of date one by one, staleLinesOf):
 * `takeKey(instrument, section)` of each. isTakeFresh of @casperaki/song-schema, hashed in the browser.
 */
export async function staleTakes(song: Song): Promise<Set<string>> {
  const stale = new Set<string>();
  // ACE layer clips (docs/superpowers/specs/2026-11-25-ace-layer-design.md) carry the same fingerprint as sung takes.
  const aceClips = song.aiArtifacts.filter((a) => a.kind === ACE_LAYER_KIND && a.attachedTo.scope === 'segment' && a.attachedTo.instrument !== undefined);
  for (const a of [...sungTakes(song), ...aceClips]) {
    const at = a.attachedTo;
    if (at.scope !== 'segment' || at.instrument === undefined) throw new Error(`staleTakes: take "${a.id}" is not attached to a section and instrument`);
    if (!(await isTakeFreshAsync(song, a, sha256Hex))) stale.add(takeKey(at.instrument, at.segment));
  }
  return stale;
}

/** A sung line's place in its section, in beats from the section start (its first note's start, its last note's end). */
export interface LineRange {
  readonly startBeat: number;
  readonly endBeat: number;
}

/** A section's lead take as line takes see it (docs/superpowers/specs/2026-12-11-line-takes-design.md, "The detail
 *  view"). */
export interface SectionLines {
  /** The take keeps each sung line as its own recording; false: sung before line takes (out of date as a whole). */
  readonly lineTakes: boolean;
  /** The section's current lines in order (their index is what Sing's `lines` option names); empty when the take has
   *  no lines or is out of date as a whole. */
  readonly lines: readonly LineRange[];
  /** The lines changed since they were sung (song-schema staleLines). */
  readonly stale: readonly LineRange[];
  /** Why the whole take is out of date (tempo or chords changed, a note without its word), when it is. */
  readonly whole?: string;
  /** A take with lines: the singer it was sung by (a lines re-sing sings with it; the brain refuses another). */
  readonly singerId?: string;
}

/** The brain's words when a take's tempo or chords changed (apps/brain sing/plan.ts SECTION_CHANGED). */
export const SECTION_CHANGED = 'The tempo or chords changed: sing the whole section';

/** The section's lead take (its soulx-vocal take on Vocal), as the brain finds it for a lines re-sing. */
function leadTakeOf(song: Song, segment: string) {
  const takes = song.aiArtifacts.filter((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === segment && a.attachedTo.instrument === 'Vocal');
  if (takes.length > 1) throw new Error(`${segment} has ${takes.length} lead takes (${takes.map((a) => a.id).join(', ')}), not one`);
  return takes[0];
}

/** The sections singing the same lead take as `segment` (itself included), in song order: a re-sing of its lines
 *  re-sings them all at once (owner 2026-12-12: every chorus). */
export function sectionsSharingTake(song: Song, segment: string): string[] {
  const take = leadTakeOf(song, segment);
  if (take === undefined) return [segment];
  return song.songStructure.map((s) => s.name).filter((name) => name === segment || leadTakeOf(song, name)?.output.sha256 === take.output.sha256);
}

/** "in all 6 choruses" for a take several sections share, else nothing. */
export function sharedTakeWords(sections: readonly string[]): string {
  if (sections.length < 2) return '';
  const types = [...new Set(sections.map((n) => n.replace(/[0-9]+$/u, '')))];
  const kind = types.length === 1 ? (types[0]!.replace(/([a-z])([A-Z])/gu, '$1-$2').toLowerCase().replace(/(s|sh|ch|x)$/u, '$1e') + 's') : 'sections';
  return ` in all ${sections.length} ${kind}`;
}

/**
 * The lines of a section's lead take that are out of date (song-schema staleLines and isTakeFresh, hashed with
 * WebCrypto): null when the section has no lead take.
 */
export async function staleLinesOf(song: Song, segment: string): Promise<SectionLines | null> {
  const take = leadTakeOf(song, segment);
  if (take === undefined) return null;
  if (take.lines === undefined) return { lineTakes: false, lines: [], stale: [] };
  if (take.singerId === undefined) throw new Error(`the lead take of ${segment} has lines but no singerId`);
  const singerId = take.singerId;
  if (!(await isTakeFreshAsync(song, take, sha256Hex))) {
    // A lead that cannot be read as sung says where; otherwise the section changed under the take.
    try {
      leadSungNotes(song, segment);
    } catch (e) {
      if (e instanceof SungNotesError) return { lineTakes: true, lines: [], stale: [], whole: e.message, singerId };
      throw e;
    }
    return { lineTakes: true, lines: [], stale: [], whole: SECTION_CHANGED, singerId };
  }
  // the lines offered and greyed are the parts of the sung lines (song-schema currentParts: their lyric lines, where a
  // rest lets a re-sing keep one and sing the other; owner 2026-12-13), out of date when no recording can be kept
  const parts = await partStatesAsync(song, take, sha256Hex);
  const range = (p: { startBeat: number; endBeat: number }) => ({ startBeat: p.startBeat, endBeat: p.endBeat });
  return { lineTakes: true, lines: parts.map(range), stale: parts.filter((p) => p.from === undefined).map(range), singerId };
}

/** What a lines re-sing of `section` asks the brain for: the take's own singer (the brain refuses another:
 *  other_singer), the section, and the lines (indexes into its current lines). */
export function resingRequest(section: string, lines: SectionLines, indexes: readonly number[]): { singerId: string; sections: string[]; lines: { section: string; indexes: number[] }[] } {
  if (!lines.lineTakes || lines.singerId === undefined) throw new Error(`${section}: its take was sung before line takes, so single lines cannot be sung again`);
  if (indexes.length === 0) throw new Error(`${section}: no line chosen to sing again`);
  return { singerId: lines.singerId, sections: [section], lines: [{ section, indexes: [...indexes] }] };
}

/** A re-sing started from the detail view: its task, the sections it re-sings and the lines' places in them. */
export interface PendingResing {
  readonly taskId: string;
  readonly sections: readonly string[];
  readonly ranges: readonly LineRange[];
}

/** The lines of `section` being sung again (owner 2026-12-12: grey them at once, the old take no longer counts): those of
 *  re-sings whose task is waiting, running or ready to apply, or not in the task list yet (just started). */
export function resingingRanges(pending: readonly PendingResing[], tasks: readonly { readonly id: string; readonly state: string }[] | undefined, section: string): LineRange[] {
  return pending.flatMap((p) => {
    if (!p.sections.includes(section)) return [];
    const t = tasks?.find((x) => x.id === p.taskId);
    return t === undefined || t.state === 'running' || t.state === 'ready' ? [...p.ranges] : [];
  });
}

/** The menu item's words for a take sung before line takes (the brain refuses the same way: old_take). */
export const OLD_TAKE = 'Sung before line takes: sing this section once to re-sing single lines';
/** Added to a Re-sing item while Sing runs on the song: the re-sing waits for it (owner 2026-12-12: queue re-sings). */
export const AFTER_SING = ' (after the sing running now)';

export interface ResingItem {
  readonly label: string;
  /** The lines sent (indexes into the section's current parts: its sung lines' lyric lines). */
  readonly indexes: readonly number[];
  readonly disabled?: string;
}

const EPS = 1e-6;
const sameRange = (a: LineRange, b: LineRange) => Math.abs(a.startBeat - b.startBeat) < EPS && Math.abs(a.endBeat - b.endBeat) < EPS;

/** How much of a line, or of the selection, the overlap must be for Re-sing to take the line. */
const TAKES_SHARE = 1 / 3;

/** Whether a selection takes a line for Re-sing: an empty range (the cursor) the line it is in, its first note's start
 *  included; else a line it covers TAKES_SHARE of, or one that fills TAKES_SHARE of it (owner 2026-12-12: selecting line 4 also re-sang
 *  line 3, whose tail the selection grazed). */
export function selectionTakes(sel: { start: number; end: number }, l: LineRange): boolean {
  if (sel.end - sel.start < EPS) return l.startBeat < sel.start + EPS && l.endBeat > sel.start;
  const overlap = Math.min(sel.end, l.endBeat) - Math.max(sel.start, l.startBeat);
  if (overlap <= EPS) return false;
  return overlap >= (l.endBeat - l.startBeat) * TAKES_SHARE - EPS || overlap >= (sel.end - sel.start) * TAKES_SHARE - EPS;
}

/**
 * The right-click menu's Re-sing item (piano roll and score of the lead's detail view). With a range (a selection, or
 * the cursor as an empty range) touching lines: "Re-sing these lines (K)"; otherwise, when lines are out of date, "Re-sing
 * the changed lines (N)"; else nothing. Every out-of-date line of the section is always sent (its recording cannot be
 * kept: the brain refuses changed_line_left_out), and the label counts the lines sent. Disabled with why for a take
 * sung before line takes and a take out of date as a whole; while Sing runs on the song, it waits for it (the label says so).
 */
export function resingMenu(
  sel: { start: number; end: number } | undefined,
  stale: readonly LineRange[],
  lines: readonly LineRange[],
  opts: { lineTakes: boolean; singing: boolean; whole?: string | undefined; sharedBy?: readonly string[] },
): ResingItem[] {
  const shared = sharedTakeWords(opts.sharedBy ?? []);
  if (!opts.lineTakes || opts.whole !== undefined) {
    return [{ label: sel ? 'Re-sing these lines' : 'Re-sing the changed lines', indexes: [], disabled: opts.lineTakes ? opts.whole! : OLD_TAKE }];
  }
  const staleIdx = lines.flatMap((l, i) => (stale.some((s) => sameRange(s, l)) ? [i] : []));
  const touched = sel ? lines.flatMap((l, i) => (selectionTakes(sel, l) ? [i] : [])) : [];
  const after = opts.singing ? AFTER_SING : '';
  if (touched.length > 0) {
    const indexes = [...new Set([...touched, ...staleIdx])].sort((a, b) => a - b);
    return [{ label: `Re-sing these lines (${indexes.length})${shared}${after}`, indexes }];
  }
  if (staleIdx.length > 0) return [{ label: `Re-sing the changed lines (${staleIdx.length})${shared}${after}`, indexes: staleIdx }];
  return [];
}

export interface VocalMenuInput {
  /** Whether the vocal tracks show their melody. */
  readonly melodyShown: boolean;
  readonly lyricsWritten: boolean;
  readonly hasSungTakes: boolean;
  /** The song's sing task while it runs. */
  readonly singTask: BackgroundTask | undefined;
  /** The song's Write lyrics task while it runs or waits to go in. */
  readonly lyricsTask: BackgroundTask | undefined;
  /** The song's Transcribe melody task while it runs or waits to go in. */
  readonly transcribeTask: BackgroundTask | undefined;
  /** How many sections have notes in the Vocal lane (what a recording can be transcribed into). */
  readonly sungSections: number;
}

export interface MenuState {
  readonly disabled: boolean;
  readonly hint: string;
}

export interface VocalMenu {
  readonly writeMelody: MenuState;
  readonly writeLyrics: MenuState;
  readonly sing: MenuState & { readonly label: 'Sing' | 'Sing again' };
  /** A recording the user brings of one section, back into the Vocal lane. */
  readonly transcribe: MenuState;
}

const ALREADY_SINGING = 'Already singing';
const ALREADY_TRANSCRIBING = 'Already transcribing';
const ALREADY_WRITING_LYRICS = 'Already writing lyrics';

/** What the lead vocal's menu offers now, and why an item cannot be used. */
export function vocalMenu(i: VocalMenuInput): VocalMenu {
  const singing = i.singTask !== undefined;
  // Always there (owner, 2026-11-27): with a melody shown it writes another, and the words go.
  const writeMelody: MenuState = singing
    ? { disabled: true, hint: ALREADY_SINGING }
    : i.lyricsTask?.state === 'running' || i.lyricsTask?.state === 'ready'
      ? { disabled: true, hint: ALREADY_WRITING_LYRICS }
      : !i.melodyShown
        ? { disabled: false, hint: '' }
        : { disabled: false, hint: i.lyricsWritten ? 'a new one · the words go' : 'a new one' };
  const writeLyrics: MenuState = singing
    ? { disabled: true, hint: ALREADY_SINGING }
    : !i.melodyShown
      ? { disabled: true, hint: 'write a melody first' }
      : i.lyricsTask?.state === 'running'
        ? { disabled: true, hint: 'already writing' }
        : i.lyricsTask?.state === 'ready'
          ? { disabled: true, hint: 'ready · goes in when you stop' }
          : { disabled: false, hint: 'in the background' };
  const label = i.hasSungTakes ? 'Sing again' : 'Sing';
  const transcribing = i.transcribeTask?.state === 'running';
  const sing: VocalMenu['sing'] = singing
    ? { label, disabled: true, hint: ALREADY_SINGING }
    : transcribing
      ? { label, disabled: true, hint: ALREADY_TRANSCRIBING }
      : i.lyricsTask?.state === 'running'
        ? { label, disabled: true, hint: ALREADY_WRITING_LYRICS }
        : i.lyricsTask?.state === 'ready'
          ? // Singing now would sing the old words, and the sing fails when the new ones go in.
            { label, disabled: true, hint: 'new lyrics go in when playback stops' }
          : !i.melodyShown
          ? { label, disabled: true, hint: 'write a melody first' }
          : !i.lyricsWritten
            ? { label, disabled: true, hint: 'Write lyrics first' }
            : { label, disabled: false, hint: 'in the background' };
  const transcribe: MenuState = singing
    ? { disabled: true, hint: ALREADY_SINGING }
    : !i.melodyShown
      ? { disabled: true, hint: 'write a melody first' }
      : i.sungSections === 0
        ? { disabled: true, hint: 'no sung sections' }
        : transcribing
          ? { disabled: true, hint: ALREADY_TRANSCRIBING }
          : i.transcribeTask?.state === 'ready'
            ? { disabled: true, hint: 'ready · goes in when you stop' }
            : { disabled: false, hint: 'from a recording' };
  return { writeMelody, writeLyrics, sing, transcribe };
}

/** The sections a recording can be transcribed into: those with notes in the Vocal lane, in song order. */
export function transcribeSections(song: Pick<Song, 'songStructure' | 'arrangement'>): string[] {
  return song.songStructure
    .map((s) => s.name)
    .filter((name) =>
      (song.arrangement[name]?.overrides?.['Vocal']?.bars ?? []).some((b) =>
        Object.values(b.notes ?? {}).some((evs) => (evs ?? []).some((e) => (e as { type?: string }).type === 'vocalNote')),
      ),
    );
}

/** Bytes as base64 (a recording's upload body), in chunks so a large file does not overflow the call stack. */
export function bytesToBase64(bytes: Uint8Array): string {
  let text = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) text += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(text);
}

/**
 * Starts Sing or Transcribe melody on the saved song: unsaved edits are saved first (as Export does for stems), so the
 * task's song is the project's and its result can go in (a result is refused when a sung section differs from the
 * song it was started from).
 */
export async function startOnSaved<T>(o: {
  dirty: boolean;
  songId: string;
  song: Song;
  save: () => Promise<{ id: string; song: Song }>;
  start: (songId: string, song: Song) => Promise<T>;
}): Promise<T> {
  if (!o.dirty) return o.start(o.songId, o.song);
  const saved = await o.save();
  return o.start(saved.id, saved.song);
}

/** The song's rap words (section → lines; docs/superpowers/specs/2026-11-28-rap-like-singing-design.md). */
export function rapLyricsIn(song: Pick<Song, 'generator'>): Record<string, string[]> {
  const raw = (song.generator?.params as { params?: { rapLyrics?: unknown } } | undefined)?.params?.rapLyrics;
  if (raw === undefined) return {};
  if (typeof raw !== 'object' || raw === null || Object.values(raw).some((l) => !Array.isArray(l) || l.some((x) => typeof x !== 'string'))) {
    throw new Error("the song's rapLyrics are not section → lines");
  }
  return raw as Record<string, string[]>;
}

/** Add vocal FX needs this (the brain answers no_takes otherwise). */
export const NO_FRESH_LEAD_TAKE = 'Sing the lead vocal first';

/** Whether the lead vocal has a take that plays: a SoulX take on Vocal, not muted, sung over the section as it is
 *  now (`stale`: staleTakes of the song). The same test as playingLeadTakes in the brain. */
export function hasFreshLeadTake(song: Pick<Song, 'aiArtifacts'>, stale: ReadonlySet<string>): boolean {
  return song.aiArtifacts.some(
    (a) =>
      a.kind === 'soulx-vocal' &&
      a.attachedTo.scope === 'segment' &&
      a.attachedTo.instrument === 'Vocal' &&
      a.muted !== true &&
      !stale.has(takeKey('Vocal', a.attachedTo.segment)),
  );
}

/** Add vocal FX and Vocal FX… on the lead vocal's menu (docs/superpowers/specs/2026-11-29-vocal-fx-design.md). The
 *  list also opens without a fresh take when the song has effects, so out-of-date ones can be seen. */
export function vocalFxMenu(i: { readonly genre: string | undefined; readonly freshLeadTake: boolean; readonly hasVocalFx: boolean; readonly task: BackgroundTask | undefined }): {
  readonly add: MenuState;
  readonly list: MenuState;
} {
  const add: MenuState = !i.freshLeadTake
    ? { disabled: true, hint: NO_FRESH_LEAD_TAKE }
    : i.task?.state === 'running'
      ? { disabled: true, hint: 'already adding' }
      : i.task?.state === 'ready'
        ? { disabled: true, hint: 'ready · goes in when you stop' }
        : { disabled: false, hint: 'in the background' };
  const list: MenuState = i.freshLeadTake || i.hasVocalFx ? { disabled: false, hint: '' } : { disabled: true, hint: NO_FRESH_LEAD_TAKE };
  return { add, list };
}

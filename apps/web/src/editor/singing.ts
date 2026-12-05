import type { Song } from '@casperaki/song-schema';
import { producedVocals } from '@casperaki/song-schema/genres';
import { ACE_LAYER_KIND } from '@casperaki/song-schema/ace-layer';
import { SUNG_TAKE_KINDS, vocalTakeCanonical } from '@casperaki/song-schema/vocal-take-input';

import type { BackgroundTask } from '../api/tasks';

/** Whether the section has its lyrics written first: a rhythm bent to its words (generator params `lyricRhythms`,
 *  docs/superpowers/specs/2026-11-27-lyrics-first-singing-design.md), stored for its type ("chorus") or for the
 *  section itself when it has words of its own ("verse2"), so New rhythm applies to it. */
export function lyricsFirstType(song: { readonly generator?: { readonly params?: unknown } }, section: string): boolean {
  const recuts = (song.generator?.params as { params?: { lyricRhythms?: Record<string, unknown> } } | undefined)?.params?.lyricRhythms;
  return recuts !== undefined && (section in recuts || section.replace(/\d+$/u, '') in recuts);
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
 * there): `takeKey(instrument, section)` of each. Same test as isTakeFresh in @casperaki/song-schema, hashed in the browser.
 */
export async function staleTakes(song: Song): Promise<Set<string>> {
  const stale = new Set<string>();
  // ACE layer clips (docs/superpowers/specs/2026-11-25-ace-layer-design.md) carry the same fingerprint as sung takes.
  const aceClips = song.aiArtifacts.filter((a) => a.kind === ACE_LAYER_KIND && a.attachedTo.scope === 'segment' && a.attachedTo.instrument !== undefined);
  for (const a of [...sungTakes(song), ...aceClips]) {
    const at = a.attachedTo;
    if (at.scope !== 'segment' || at.instrument === undefined) throw new Error(`staleTakes: take "${a.id}" is not attached to a section and instrument`);
    const stored = a.conditioning?.hashes?.[0];
    if (stored === undefined) throw new Error(`staleTakes: take "${a.id}" has no conditioning.hashes[0] fingerprint`);
    if (stored !== (await sha256Hex(vocalTakeCanonical(song, at.segment, at.instrument)))) stale.add(takeKey(at.instrument, at.segment));
  }
  return stale;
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
/** Vocal effects are for the produced-vocal genres only (song-schema producedVocals, owner 2026-12-05). */
export const VOCAL_FX_GENRES_HINT = 'Dance, Bright Pop and Latin only';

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
  const add: MenuState = !producedVocals(i.genre)
    ? { disabled: true, hint: VOCAL_FX_GENRES_HINT }
    : !i.freshLeadTake
    ? { disabled: true, hint: NO_FRESH_LEAD_TAKE }
    : i.task?.state === 'running'
      ? { disabled: true, hint: 'already adding' }
      : i.task?.state === 'ready'
        ? { disabled: true, hint: 'ready · goes in when you stop' }
        : { disabled: false, hint: 'in the background' };
  const list: MenuState = i.freshLeadTake || i.hasVocalFx ? { disabled: false, hint: '' } : { disabled: true, hint: NO_FRESH_LEAD_TAKE };
  return { add, list };
}

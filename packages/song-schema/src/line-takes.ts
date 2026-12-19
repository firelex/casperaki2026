import type { Song } from './schemas/song.js';
import type { AIArtifact } from './schemas/ai-artifact.js';
import { stableStringify } from './canonical/stringify.js';
import { vocalTakeCanonical } from './vocal-take-input.js';
import { laneSungNotes, laneTimedNotes, leadSungNotes, LEAD_LANE, sungLines, SungNotesError, type SungNote } from './sung-lines.js';
import { lyricLines, type VocalBarsLike } from './lyric-lines.js';
import { beatsPerBar, timeSignatureOf } from './time-signature.js';

// Line takes (docs/superpowers/specs/2026-12-11-line-takes-design.md): which lines of a sung take are out of date.
// Pure and browser-safe (no node: imports): the hash is passed in (node:crypto in vocal-takes.ts, WebCrypto in the web).

const EPS = 1e-6;

/** One recorded line of a sung take (the artifact's `lines`). */
export interface TakeLine {
  index: number;
  startBeat: number;
  endBeat: number;
  fingerprint: string;
  fitTo: number | null;
  uri: string;
  sha256: string;
  startSample: number;
  sampleRate: number;
  parts?: TakeLinePart[];
}

/** One part of a recorded line (TakeLine.parts): a lyric line of it, as linePartsOf splits it. */
export interface TakeLinePart {
  startBeat: number;
  endBeat: number;
  fingerprint: string;
  fitTo: number | null;
}

/** The least rest (beats) between two lyric lines of one sung line for a re-sing to cut there: keep one part's
 *  recording and put the newly sung other part in (owner 2026-12-13: re-singing "If I was boss" re-sang the line
 *  before it, sung with it as one). Lyric lines running on with less rest are one part. */
export const MIN_CUT_REST = 0.25;

/** What a line was sung as: its notes (beats from the section start). What it was fitted against is recorded apart
 *  (TakeLine.fitTo), since more room after a line leaves it as sung. */
export function lineCanonical(notes: readonly SungNote[]): string {
  return stableStringify({
    notes: notes.map((n) => ({ start: n.start, duration: n.duration, midi: n.midi, word: n.word, phonemes: [...n.phonemes] })),
  });
}

/** The most a sung line uses after its written end (apps/models vocals soulx.py): its last note held on up to
 *  CODA_BEATS, BREATH_BEATS kept clear before the next line, and SIB_TAIL_S more for a line ending in "s". */
const LINE_CODA_BEATS = 1;
const LINE_BREATH_BEATS = 0.5;
const LINE_SIB_TAIL_S = 0.3;

/** Whether a line ending at `lineEnd` (beats), fitted against `recorded`, still fits with the room it has now
 *  (`current`; null: no limit). Less room than it was fitted to makes it out of date only where the singer used that
 *  room: the line takes at most LINE_CODA_BEATS + LINE_BREATH_BEATS + LINE_SIB_TAIL_S after its end, so the next line
 *  coming earlier but still past that leaves it as sung (owner 2026-12-12: line 3 greyed with plenty of space). */
export function roomStillFits(recorded: number | null, current: number | null, lineEnd: number, bpm: number): boolean {
  if (current === null) return true;
  if (recorded === null) return false;
  const used = lineEnd + LINE_CODA_BEATS + LINE_BREATH_BEATS + (LINE_SIB_TAIL_S * bpm) / 60;
  return current >= Math.min(recorded, used) - EPS;
}

type LaneBar = { notes?: Record<string, readonly unknown[] | undefined> } & Record<string, unknown>;

/**
 * The text a take with lines keeps as its section fingerprint: tempo, the section's bars with chords, and the Vocal
 * lane without its lead notes (the lane's vocal notes), whose sung part each line's fingerprint carries (lineCanonical:
 * start, duration, pitch, word, phonemes, all the singer gets). So adding, deleting or changing a lead note greys only
 * the lines it is in (staleLinesWith); a lead note's other properties (endOfPhrase: where the lyrics view breaks a line)
 * are display only and count nowhere. Any other event in the lane still counts, so does tempo and chords.
 */
export function sectionCanonicalForLines(song: Song, segment: string, track: string): string {
  const section = song.songStructure.find((s) => s.name === segment);
  if (!section) throw new Error(`sectionCanonicalForLines: song has no segment "${segment}" in songStructure`);
  const payload = song.arrangement[segment];
  if (!payload) throw new Error(`sectionCanonicalForLines: song has no arrangement for segment "${segment}"`);
  const lane = payload.overrides[track] as { bars?: LaneBar[] } | undefined;
  if (lane === undefined) return stableStringify({ bpm: song.bpm, bars: section.bars, lane: null });
  // A bar without notes and one whose notes were all lead notes read the same: adding or deleting a lead note in an
  // empty bar changes nothing here.
  const bars = (lane.bars ?? []).map((bar) => {
    const notes: Record<string, unknown[]> = {};
    for (const [key, evs] of Object.entries(bar.notes ?? {})) {
      const kept = (evs ?? []).filter((e) => (e as { type?: string }).type !== 'vocalNote');
      if (kept.length > 0) notes[key] = kept;
    }
    return { ...bar, notes };
  });
  return stableStringify({ bpm: song.bpm, bars: section.bars, lane: { ...lane, bars } });
}

/** The backing lanes that sing the lead's words in a section. */
const BACKING_LANES = ['Backing vocals 1', 'Backing vocals 2'] as const;

/** Beats from the end of a section to the first lead note of the next section with a melody (sung now or not), null
 *  when none follows. The singer fits the section's last phrase against it (owner, 2026-11-27: "space" was cut off at
 *  the bar line); the one copy of the rule, used by Sing (apps/brain sing/plan.ts) and the line staleness. */
export function restAfterOf(song: Song, segment: string): number | null {
  const structure = song.songStructure;
  const at = structure.findIndex((x) => x.name === segment);
  if (at < 0) throw new Error(`restAfterOf: song has no segment "${segment}" in songStructure`);
  let beats = 0;
  for (const next of structure.slice(at + 1)) {
    const first = laneTimedNotes(song, next.name, LEAD_LANE)[0];
    if (first !== undefined) return beats + first.start;
    beats += next.bars.length * beatsPerBar(timeSignatureOf(song));
  }
  return null;
}

const median = (xs: readonly number[]): number => {
  const v = [...xs].sort((a, b) => a - b);
  const mid = v.length / 2;
  return v.length % 2 ? v[Math.floor(mid)]! : (v[mid - 1]! + v[mid]!) / 2;
};

/** Every sung backing note must lie within F3..A5. */
const LOWEST_SUNG = 53;
const HIGHEST_SUNG = 81;
/** Whole-octave shifts a backing line may take, lowest first (a tie goes to the lower). */
const BACKING_SHIFTS = [-24, -12, 0, 12, 24] as const;
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (midi: number) => `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;

/** No octave shift puts a backing line within the singable range. */
export class BackingShiftError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackingShiftError';
  }
}

/**
 * A backing line's own octave (semitones added to its lane notes): the shift whose median note is nearest the lead's
 * median in the same section, among shifts that keep every note of the line within F3..A5; a tie goes to the lower
 * shift. No shift fits: BackingShiftError naming the line (`where`: "<track> in <section>") and its range.
 */
export function backingShift(line: readonly number[], lead: readonly number[], where: string): number {
  if (line.length === 0) throw new Error(`${where}: a backing line without notes`);
  if (lead.length === 0) throw new Error(`${where}: no lead in the section to place the backing line against`);
  const lo = Math.min(...line);
  const hi = Math.max(...line);
  const leadMedian = median(lead);
  const lineMedian = median(line);
  let best: number | undefined;
  for (const d of BACKING_SHIFTS) {
    if (lo + d < LOWEST_SUNG || hi + d > HIGHEST_SUNG) continue;
    if (best === undefined || Math.abs(lineMedian + d - leadMedian) < Math.abs(lineMedian + best - leadMedian)) best = d;
  }
  if (best === undefined) {
    throw new BackingShiftError(
      `${where} spans ${noteName(lo)}-${noteName(hi)}, which no octave shift puts within the singable range ${noteName(LOWEST_SUNG)}-${noteName(HIGHEST_SUNG)}`,
    );
  }
  return best;
}

/** What Sing sings a section as: the lead notes as sung and the backing lines on the lead's phrased timing, each moved
 *  by its octave shift; `key` says what the section sings (length, lead, backings). Sections with the same key share
 *  one take (plan.ts `reuses`, takeSections): the one copy of the rule. */
export function sungSection(song: Song, segment: string): { key: string; notes: SungNote[]; backings: { track: string; shift: number; notes: { start: number; duration: number; midi: number }[] }[] } {
  const own = song.songStructure.find((x) => x.name === segment);
  if (!own) throw new Error(`sungSection: song has no segment "${segment}" in songStructure`);
  const written = laneSungNotes(song, segment, LEAD_LANE);
  const { notes } = leadSungNotes(song, segment);
  // A backing note on a lead note's rhythm takes that note's phrased timing.
  const timing = new Map(written.map((n, i) => [`${n.start}:${n.duration}`, notes[i]!]));
  const backings: { track: string; shift: number; notes: { start: number; duration: number; midi: number }[] }[] = [];
  for (const track of BACKING_LANES) {
    const line = laneTimedNotes(song, segment, track).map((n) => {
      const to = timing.get(`${n.start}:${n.duration}`);
      return to ? { ...n, start: to.start, duration: to.duration } : n;
    });
    if (line.length === 0) continue;
    const shift = backingShift(line.map((n) => n.midi), notes.map((n) => n.midi), `${track} in ${segment}`);
    backings.push({ track, shift, notes: line.map((n) => ({ ...n, midi: n.midi + shift })) });
  }
  return { key: stableStringify([own.bars.length, notes, backings.map((l) => [l.track, l.notes])]), notes, backings };
}

/** The sections that share a take with `segment` (itself included): every section with a melody sung exactly as it is
 *  (same length, same lead notes and words, same backing lines). */
export function takeSections(song: Song, segment: string): string[] {
  const key = sungSection(song, segment).key;
  return song.songStructure
    .map((s) => s.name)
    .filter((name) => {
      if (name === segment) return true;
      if (laneTimedNotes(song, name, LEAD_LANE).length === 0) return false;
      try {
        return sungSection(song, name).key === key;
      } catch (e) {
        // a section that cannot be sung yet (notes without words, a backing line out of range) shares no take
        if (e instanceof SungNotesError || e instanceof BackingShiftError) return false;
        throw e;
      }
    });
}

/** The rest the singer sings `segment`'s last phrase into, in beats from its end: the least rest after (restAfterOf)
 *  over every section sharing its take (takeSections, sung now or not), null when nothing is sung after any of them.
 *  The one rule for what Sing sends (plan.ts), what it records and what the line staleness recomputes. */
export function takeRestAfter(song: Song, segment: string): number | null {
  let least: number | null = null;
  for (const name of takeSections(song, segment)) {
    const rest = restAfterOf(song, name);
    if (rest !== null && (least === null || rest < least)) least = rest;
  }
  return least;
}

/** What the last line of `segment`'s take is fitted against, in beats from the section start (takeRestAfter), null
 *  when nothing is sung after. */
function lastLineFitTo(song: Song, segment: string): number | null {
  const sectionBeats = song.songStructure.find((x) => x.name === segment)!.bars.length * beatsPerBar(timeSignatureOf(song));
  const least = takeRestAfter(song, segment);
  return least === null ? null : sectionBeats + least;
}

/** A section's current lines as the singer would get them now: range, notes and what each is fitted against. */
export function currentLines(song: Song, segment: string): { startBeat: number; endBeat: number; notes: SungNote[]; fitTo: number | null }[] {
  const { notes } = leadSungNotes(song, segment);
  const after = lastLineFitTo(song, segment);
  return sungLines(notes, timeSignatureOf(song)).map((group, g, all) => {
    const own = group.map((i) => notes[i]!);
    const next = all[g + 1];
    const fitTo = next !== undefined ? notes[next[0]!]!.start : after;
    const last = own.at(-1)!;
    return { startBeat: own[0]!.start, endBeat: last.start + last.duration, notes: own, fitTo };
  });
}

/** The lyric lines' first beats in a section (lyricLines over its Vocal lane): where a sung line may be cut in parts. */
export function lyricLineStartsOf(song: Song, segment: string): number[] {
  const bars = song.arrangement[segment]?.overrides?.[LEAD_LANE]?.bars as VocalBarsLike | undefined;
  if (bars === undefined) throw new Error(`lyricLineStartsOf: ${segment} has no ${LEAD_LANE} lane`);
  return lyricLines(bars, timeSignatureOf(song)).map((l) => l[0]!.start);
}

/** A sung line's parts (positions into `notes`, the line's notes in time order): split before a note that starts a
 *  lyric line (`lyricStarts`) with a rest of MIN_CUT_REST beats or more before it. One part when there is no such cut. */
export function linePartsOf(notes: readonly { start: number; duration: number }[], lyricStarts: readonly number[]): number[][] {
  const parts: number[][] = [];
  notes.forEach((n, i) => {
    const prev = notes[i - 1];
    const cut = prev !== undefined && lyricStarts.some((s) => Math.abs(s - n.start) < EPS) && n.start - (prev.start + prev.duration) >= MIN_CUT_REST - EPS;
    if (i === 0 || cut) parts.push([]);
    parts[parts.length - 1]!.push(i);
  });
  return parts;
}

/** A section's current parts (every line's linePartsOf, in order): its line, range, notes and room (the next part's
 *  first note; for a line's last part the line's own fitTo). */
export function currentParts(song: Song, segment: string): { line: number; startBeat: number; endBeat: number; notes: SungNote[]; fitTo: number | null }[] {
  const starts = lyricLineStartsOf(song, segment);
  return currentLines(song, segment).flatMap((l, k) => {
    const parts = linePartsOf(l.notes, starts);
    return parts.map((p, j) => {
      const own = p.map((i) => l.notes[i]!);
      const last = own.at(-1)!;
      const next = parts[j + 1];
      return { line: k, startBeat: own[0]!.start, endBeat: last.start + last.duration, notes: own, fitTo: next !== undefined ? l.notes[next[0]!]!.start : l.fitTo };
    });
  });
}

/** The parts of a take's current lines (currentParts), each with the recording it can be kept from (`from`: a fresh
 *  line, or a recorded line holding a part with the same range and notes whose room still fits) or none. A line out of
 *  date with every part keepable is out of date as a whole (its parts come from recordings that were not sung together):
 *  none of its parts is kept. */
export function partStatesWith(
  song: Song,
  take: AIArtifact,
  hash: (text: string) => string,
): { line: number; startBeat: number; endBeat: number; fitTo: number | null; from: TakeLine | undefined }[] {
  const at = take.attachedTo;
  if (at.scope !== 'segment') throw new Error(`partStates: artifact "${take.id}" is not attached to a segment`);
  const recorded = take.lines;
  if (recorded === undefined) throw new Error(`partStates: artifact "${take.id}" has no recorded lines`);
  const { fresh } = staleLinesWith(song, take, hash);
  const lines = currentLines(song, at.segment);
  const same = (a: { startBeat: number; endBeat: number }, b: { startBeat: number; endBeat: number }) => Math.abs(a.startBeat - b.startBeat) < EPS && Math.abs(a.endBeat - b.endBeat) < EPS;
  const states = currentParts(song, at.segment).map((p) => {
    const whole = fresh.find((l) => same(l, lines[p.line]!));
    if (whole !== undefined) return { line: p.line, startBeat: p.startBeat, endBeat: p.endBeat, fitTo: p.fitTo, from: whole };
    const fp = hash(lineCanonical(p.notes));
    const from = recorded.find((l) => l.parts?.some((q) => same(q, p) && q.fingerprint === fp && roomStillFits(q.fitTo, p.fitTo, p.endBeat, song.bpm)));
    return { line: p.line, startBeat: p.startBeat, endBeat: p.endBeat, fitTo: p.fitTo, from };
  });
  return states.map((s) => {
    if (fresh.some((l) => same(l, lines[s.line]!))) return s;
    const all = states.filter((x) => x.line === s.line);
    return all.every((x) => x.from !== undefined) ? { ...s, from: undefined } : s;
  });
}

/** The song with every sung take's recorded lines that still match the song (staleLinesWith's fresh) and were recorded
 *  before lines kept their parts given their parts (linePartsOf over the current notes, each with its fingerprint and
 *  room: the next part's first note, the last part the line's recorded room), so an edit to one lyric line of a sung
 *  line leaves the other's recording in place (owner 2026-12-13: shortening a note of "I said please relax" put "He
 *  walked in frowning" out of date too). Lines that already have parts, or no longer match, stay as they are. */
export function withLinePartsWith(song: Song, hash: (text: string) => string): Song {
  let changed = false;
  const aiArtifacts = song.aiArtifacts.map((take) => {
    const at = take.attachedTo;
    if (take.lines === undefined || at.scope !== 'segment' || !take.lines.some((l) => l.parts === undefined) || !isTakeFreshWith(song, take, hash)) return take;
    const { fresh } = staleLinesWith(song, take, hash);
    const current = currentLines(song, at.segment);
    const starts = lyricLineStartsOf(song, at.segment);
    const lines = take.lines.map((l) => {
      if (l.parts !== undefined || !fresh.includes(l)) return l;
      const cur = current.find((c) => Math.abs(c.startBeat - l.startBeat) < EPS && Math.abs(c.endBeat - l.endBeat) < EPS);
      if (cur === undefined) throw new Error(`withLineParts: artifact "${take.id}" line ${l.index} matches the song but no current line has its range`);
      const split = linePartsOf(cur.notes, starts);
      const parts = split.map((p, j) => {
        const own = p.map((i) => cur.notes[i]!);
        const end = own.at(-1)!;
        const next = split[j + 1];
        return { startBeat: own[0]!.start, endBeat: end.start + end.duration, fingerprint: hash(lineCanonical(own)), fitTo: next !== undefined ? cur.notes[next[0]!]!.start : l.fitTo };
      });
      changed = true;
      // a fingerprint is a sha256 hex, as the schema brands it
      return { ...l, parts: parts as NonNullable<typeof l.parts> };
    });
    return { ...take, lines };
  });
  return changed ? { ...song, aiArtifacts } : song;
}

/** The lines of a take that are out of date against the song (current lines matched to the recorded ones by their
 *  first-note start and end beat, never by number; stale when unmatched, the fingerprint of its notes differs, or it
 *  has less room after it than it was fitted to: roomStillFits), and the recorded lines still matching. */
export function staleLinesWith(song: Song, take: AIArtifact, hash: (text: string) => string): { stale: { startBeat: number; endBeat: number }[]; fresh: TakeLine[] } {
  const at = take.attachedTo;
  if (at.scope !== 'segment') throw new Error(`staleLines: artifact "${take.id}" is not attached to a segment`);
  const lines = take.lines;
  if (lines === undefined) throw new Error(`staleLines: artifact "${take.id}" has no recorded lines`);
  const stale: { startBeat: number; endBeat: number }[] = [];
  const fresh: TakeLine[] = [];
  for (const cur of currentLines(song, at.segment)) {
    const rec = lines.find((l) => Math.abs(l.startBeat - cur.startBeat) < EPS && Math.abs(l.endBeat - cur.endBeat) < EPS);
    if (rec !== undefined && rec.fingerprint === hash(lineCanonical(cur.notes)) && roomStillFits(rec.fitTo, cur.fitTo, cur.endBeat, song.bpm)) fresh.push(rec);
    else stale.push({ startBeat: cur.startBeat, endBeat: cur.endBeat });
  }
  return { stale, fresh };
}

/** Every line text staleLinesWith hashes for the take, hashed by `hash` ahead (a hash that returns a Promise: WebCrypto
 *  in the web), as a lookup the synchronous logic can use. */
async function lineDigests(song: Song, take: AIArtifact, hash: (text: string) => Promise<string>): Promise<(text: string) => string> {
  const at = take.attachedTo;
  if (at.scope !== 'segment') throw new Error(`staleLines: artifact "${take.id}" is not attached to a segment`);
  const texts = [...currentLines(song, at.segment).map((l) => lineCanonical(l.notes)), ...currentParts(song, at.segment).map((p) => lineCanonical(p.notes))];
  const digests = new Map(await Promise.all(texts.map(async (t) => [t, await hash(t)] as const)));
  return (text) => {
    const d = digests.get(text);
    if (d === undefined) throw new Error(`staleLines: artifact "${take.id}": a line was hashed that was not hashed ahead`);
    return d;
  };
}

/** staleLinesWith with a hash that returns a Promise (WebCrypto in the browser): the same rule, the same answer. */
/** partStatesWith with a hash that returns a Promise (WebCrypto in the browser). */
export async function partStatesAsync(song: Song, take: AIArtifact, hash: (text: string) => Promise<string>): Promise<ReturnType<typeof partStatesWith>> {
  return partStatesWith(song, take, await lineDigests(song, take, hash));
}

export async function staleLinesAsync(song: Song, take: AIArtifact, hash: (text: string) => Promise<string>): Promise<{ stale: { startBeat: number; endBeat: number }[]; fresh: TakeLine[] }> {
  return staleLinesWith(song, take, await lineDigests(song, take, hash));
}

/** Whether every vocal note of the track's lane in the section has its word and phonemes (laneSungNotes reads it). */
function leadHasWords(song: Song, segment: string, track: string): boolean {
  const bars = (song.arrangement[segment]?.overrides?.[track]?.bars ?? []) as unknown as readonly { notes?: Record<string, readonly unknown[] | undefined> }[];
  return bars.every((bar) =>
    Object.values(bar.notes ?? {}).every((evs) =>
      (evs ?? []).every((e) => {
        const ev = e as { type?: string; fullWord?: string; vocaloidPhonemes?: readonly string[] };
        return ev.type !== 'vocalNote' || (Boolean(ev.fullWord) && ev.vocaloidPhonemes !== undefined && ev.vocaloidPhonemes.length > 0);
      }),
    ),
  );
}

/** Whether a line take's section can be read as sung now: it has lead notes, each with its word and phonemes
 *  (leadHasWords), and the section can be sung as it stands (sungSection: a backing line out of the singable range is a
 *  BackingShiftError). Otherwise its lines cannot be told apart (currentLines, takeRestAfter) and the take is out of
 *  date as a whole. */
function leadSingable(song: Song, segment: string, track: string): boolean {
  if (laneTimedNotes(song, segment, LEAD_LANE).length === 0) return false;
  if (!leadHasWords(song, segment, track)) return false;
  try {
    sungSection(song, segment);
    return true;
  } catch (e) {
    if (e instanceof SungNotesError || e instanceof BackingShiftError) return false;
    throw e;
  }
}

/** What a take's stored fingerprint (conditioning.hashes[0]) is compared against: the text to hash now, or null when
 *  the take is out of date whatever the hash. A take with lines: the section without its lead notes
 *  (sectionCanonicalForLines), out of date as a whole while its lead cannot be read as sung (leadSingable: no lead
 *  notes, a note without a word or its phonemes, a backing line out of range: its lines cannot be told apart until it
 *  can be sung again). A take without: tempo, chords and the
 *  track's whole lane (vocalTakeCanonical). */
function takeFreshness(song: Song, artifact: AIArtifact): { stored: string; text: string | null } {
  const at = artifact.attachedTo;
  if (at.scope !== 'segment' || at.instrument === undefined) {
    throw new Error(`isTakeFresh: artifact "${artifact.id}" is not attached to a segment and instrument`);
  }
  const stored = artifact.conditioning?.hashes?.[0];
  if (stored === undefined) {
    throw new Error(`isTakeFresh: artifact "${artifact.id}" has no conditioning.hashes[0] fingerprint`);
  }
  if (artifact.lines !== undefined) {
    return { stored, text: leadSingable(song, at.segment, at.instrument) ? sectionCanonicalForLines(song, at.segment, at.instrument) : null };
  }
  return { stored, text: vocalTakeCanonical(song, at.segment, at.instrument) };
}

/** Whether a sung take still fits the song (takeFreshness), hashed by `hash` (node:crypto in vocal-takes.ts isTakeFresh). */
export function isTakeFreshWith(song: Song, artifact: AIArtifact, hash: (text: string) => string): boolean {
  const { stored, text } = takeFreshness(song, artifact);
  return text !== null && stored === hash(text);
}

/** isTakeFreshWith with a hash that returns a Promise (WebCrypto in the browser). */
export async function isTakeFreshAsync(song: Song, artifact: AIArtifact, hash: (text: string) => Promise<string>): Promise<boolean> {
  const { stored, text } = takeFreshness(song, artifact);
  return text !== null && stored === (await hash(text));
}

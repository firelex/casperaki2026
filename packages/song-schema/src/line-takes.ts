import type { Song } from './schemas/song.js';
import type { AIArtifact } from './schemas/ai-artifact.js';
import { stableStringify } from './canonical/stringify.js';
import { laneTimedNotes, leadSungNotes, LEAD_LANE, sungLines, type SungNote } from './sung-lines.js';

// Line takes (docs/superpowers/specs/2026-12-11-line-takes-design.md): which lines of a sung take are out of date.
// Pure and browser-safe (no node: imports): the hash is passed in (node:crypto in vocal-takes.ts, WebCrypto in the web).

const BEATS_PER_BAR = 4;
const EPS = 1e-6;

/** One recorded line of a sung take (the artifact's `lines`). */
export interface TakeLine {
  index: number;
  startBeat: number;
  endBeat: number;
  fingerprint: string;
  uri: string;
  sha256: string;
  startSample: number;
  sampleRate: number;
}

/** What a line was sung as: its notes (beats from the section start) and what it is fitted against, `fitTo`: the next
 *  line's first note start, or for a section's last line the next section's first sung note (beats from this
 *  section's start), null when nothing is sung after. */
export function lineCanonical(notes: readonly SungNote[], fitTo: number | null): string {
  return stableStringify({
    notes: notes.map((n) => ({ start: n.start, duration: n.duration, midi: n.midi, word: n.word, phonemes: [...n.phonemes] })),
    fitTo,
  });
}

type LaneBar = { notes?: Record<string, readonly unknown[] | undefined> } & Record<string, unknown>;
const VOCAL_NOTE_OWN = new Set(['note', 'start', 'duration', 'fullWord', 'vocaloidPhonemes']);

/** The text a take with lines keeps as its section fingerprint: tempo, the section's bars with chords, and the Vocal
 *  lane without the lead notes' pitch, timing and words (the lines carry those). */
export function sectionCanonicalForLines(song: Song, segment: string, track: string): string {
  const section = song.songStructure.find((s) => s.name === segment);
  if (!section) throw new Error(`sectionCanonicalForLines: song has no segment "${segment}" in songStructure`);
  const payload = song.arrangement[segment];
  if (!payload) throw new Error(`sectionCanonicalForLines: song has no arrangement for segment "${segment}"`);
  const lane = payload.overrides[track] as { bars?: LaneBar[] } | undefined;
  if (lane === undefined) return stableStringify({ bpm: song.bpm, bars: section.bars, lane: null });
  const bars = (lane.bars ?? []).map((bar) => {
    if (bar.notes === undefined) return bar;
    const notes: Record<string, unknown[]> = {};
    const extras: string[] = [];
    for (const [key, evs] of Object.entries(bar.notes)) {
      const kept: unknown[] = [];
      for (const e of evs ?? []) {
        if ((e as { type?: string }).type === 'vocalNote') {
          extras.push(stableStringify(Object.fromEntries(Object.entries(e as object).filter(([k]) => !VOCAL_NOTE_OWN.has(k)))));
        } else kept.push(e);
      }
      if (kept.length > 0) notes[key] = kept;
    }
    return { ...bar, notes, vocalNoteExtras: extras.sort() };
  });
  return stableStringify({ bpm: song.bpm, bars: section.bars, lane: { ...lane, bars } });
}

/** Beats from the section start to the next section's first sung lead note, null when none follows. */
function nextSungBeat(song: Song, segment: string): number | null {
  const structure = song.songStructure;
  let beats = 0;
  for (const s of structure.slice(structure.findIndex((x) => x.name === segment))) {
    if (s.name !== segment) {
      const first = laneTimedNotes(song, s.name, LEAD_LANE)[0];
      if (first !== undefined) return beats + first.start;
    }
    beats += s.bars.length * BEATS_PER_BAR;
  }
  return null;
}

/** A section's current lines as the singer would get them now: range, notes and what each is fitted against. */
export function currentLines(song: Song, segment: string): { startBeat: number; endBeat: number; notes: SungNote[]; fitTo: number | null }[] {
  const { notes } = leadSungNotes(song, segment);
  const after = nextSungBeat(song, segment);
  return sungLines(notes).map((group, g, all) => {
    const own = group.map((i) => notes[i]!);
    const next = all[g + 1];
    const fitTo = next !== undefined ? notes[next[0]!]!.start : after;
    const last = own.at(-1)!;
    return { startBeat: own[0]!.start, endBeat: last.start + last.duration, notes: own, fitTo };
  });
}

/** The lines of a take that are out of date against the song (current lines matched to the recorded ones by their
 *  first-note start and end beat, never by number; stale when unmatched or the fingerprint differs), and the recorded
 *  lines still matching. */
export function staleLinesWith(song: Song, take: AIArtifact, hash: (text: string) => string): { stale: { startBeat: number; endBeat: number }[]; fresh: TakeLine[] } {
  const at = take.attachedTo;
  if (at.scope !== 'segment') throw new Error(`staleLines: artifact "${take.id}" is not attached to a segment`);
  const lines = take.lines;
  if (lines === undefined) throw new Error(`staleLines: artifact "${take.id}" has no recorded lines`);
  const stale: { startBeat: number; endBeat: number }[] = [];
  const fresh: TakeLine[] = [];
  for (const cur of currentLines(song, at.segment)) {
    const rec = lines.find((l) => Math.abs(l.startBeat - cur.startBeat) < EPS && Math.abs(l.endBeat - cur.endBeat) < EPS);
    if (rec !== undefined && rec.fingerprint === hash(lineCanonical(cur.notes, cur.fitTo))) fresh.push(rec);
    else stale.push({ startBeat: cur.startBeat, endBeat: cur.endBeat });
  }
  return { stale, fresh };
}

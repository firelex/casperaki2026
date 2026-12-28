/**
 * Notes → ABC notation (https://abcnotation.com/wiki/abc:standard:v2.1), for
 * the detail view's read-only score (rendered with abcjs). Pure, so it can be
 * tested.
 *
 * What it does with the engine's notes:
 *   - quantises onsets and ends to 16ths (the engine humanises timing a little);
 *   - splits them onto a grand staff at middle C (treble ≥ C4, bass below), or
 *     one staff in the right clef when the part sits on one side;
 *   - per staff, notes that start together form a chord, held until the next
 *     onset on that staff or the chord's earliest end; gaps become rests;
 *   - splits durations into written values (whole, dotted half, half, …) and
 *     ties them, including across barlines;
 *   - spells pitches for the key (flats in flat keys); a note outside the key
 *     is named after the chord sounding with it when it belongs to that chord
 *     (Ab over Ab, G# over E7), otherwise as a natural when one fits (E in Eb),
 *     else by the usual rule (#4 and, in minor, the raised 6th and 7th as
 *     sharps; b2, b3, b6, b7 as flats); accidentals
 *     are written only where they differ from the key signature or from an
 *     earlier accidental in the same bar;
 *   - a vocal part (option `voice`) is always one treble staff, whatever its range;
 *   - a sung part (notes with syllables) stays on one staff, with its lyrics
 *     under the notes (ABC w: lines): a syllable on a note's first written
 *     piece, held (_) over its tied pieces, skipped (*) on a note without one;
 *   - in the song's metre (option `timeSignature`, required), written in the M: field; in six-eight the eighths are
 *     beamed in groups of three (written together, a space between the dotted-quarter groups) and the tempo is given in
 *     dotted quarters;
 *   - for the piano school (options `staffOf`, `grandStaff`): the hand (not the pitch) choosing
 *     the staff, both staves always drawn with whole-bar rests, each staff's words under it, dynamics (!p! / !f!) on
 *     the note where they start, both hands' fingers above their notes, and words that keep their capitals (keepCase).
 */

import { beatsPerBar, parseTimeSignature, shownTempo, type TimeSignature } from '@casperaki/song-schema/time-signature';

export interface ScoreNote {
  readonly pitch: number;
  /** Beats from the start of the passage. */
  readonly start: number;
  readonly length: number;
  /** The syllable sung on this note (vocal parts), as the song stores it: "Drea-" continues into the next note's syllable. */
  readonly lyric?: string;
  /** The finger that plays it (1 thumb .. 5; the learn view), written above it. */
  readonly finger?: number;
  /** A dynamic that starts at this note (p soft, f loud), written once, on it. */
  readonly dynamic?: 'p' | 'f';
}

const STEPS_PER_BEAT = 4; // 16ths
/** A 6/8 beam group (a dotted quarter), in 16ths. */
const COMPOUND_GROUP = 6;

/** The tempo the score is timed at (abcjs's TimingCallbacks `qpm`, counted in the metre's beat: the dotted quarter in
 *  6/8, a whole number since abcjs reads it with parseInt) and the quarter-note tempo that comes to, for turning the
 *  score's milliseconds into beats and back. A metre counted in quarters: the song's bpm as it is. */
export function scoreTempo(ts: TimeSignature, bpm: number): { qpm: number; quarterBpm: number } {
  const shown = shownTempo(ts, bpm);
  if (shown.unit === 'dotted quarter') return { qpm: shown.value, quarterBpm: shown.value * 1.5 };
  return { qpm: bpm, quarterBpm: bpm };
}
/** Written lengths in 16ths, longest first (whole, dotted half, half, dotted quarter, quarter, dotted 8th, 8th, 16th). */
const WRITTEN = [16, 12, 8, 6, 4, 3, 2, 1];
const SPLIT_PITCH = 60; // middle C

const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const FLAT_ORDER = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
const MAJOR_FIFTHS: Record<string, number> = {
  C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7,
  'A#': -2, 'D#': -3, 'G#': -4,
};
const MINOR_FIFTHS: Record<string, number> = {
  A: 0, E: 1, B: 2, 'F#': 3, 'C#': 4, 'G#': 5, 'D#': 6, 'A#': 7, D: -1, G: -2, C: -3, F: -4, Bb: -5, Eb: -6, Ab: -7,
  Db: -4, Gb: -5,
};

export interface KeySig {
  /** ABC K: field value ("Eb", "F#m"). */
  readonly abc: string;
  /** Sharps (> 0) or flats (< 0). */
  readonly fifths: number;
  /** A minor key (the signature is its relative major's). */
  readonly minor: boolean;
}

/** Read a song key ("C", "Am", "F#m", "Bb", "A minor", "Eb major"). */
export function parseKey(key: string): KeySig {
  const m = /^([A-Ga-g])([#b]?)\s*(m|min|minor|maj|major)?$/u.exec(key.trim());
  if (!m) throw new Error(`Unrecognised key "${key}"`);
  const tonic = m[1]!.toUpperCase() + m[2]!;
  const minor = m[3] !== undefined && m[3].startsWith('m') && !m[3].startsWith('maj');
  const fifths = (minor ? MINOR_FIFTHS : MAJOR_FIFTHS)[tonic];
  if (fifths === undefined) throw new Error(`No key signature for "${key}"`);
  // ABC has no A#/D#/G# major or Db/Gb minor key: name them by their enharmonic signature.
  return { abc: `${tonic}${minor ? 'm' : ''}`, fifths, minor };
}

/** The accidental (-1, 0, 1) the key signature gives each letter. */
function keyAccidentals(fifths: number): Record<string, number> {
  const acc: Record<string, number> = { C: 0, D: 0, E: 0, F: 0, G: 0, A: 0, B: 0 };
  if (fifths > 0) for (const l of SHARP_ORDER.slice(0, fifths)) acc[l] = 1;
  if (fifths < 0) for (const l of FLAT_ORDER.slice(0, -fifths)) acc[l] = -1;
  return acc;
}

const SHARP_NAMES: [string, number][] = [['C', 0], ['C', 1], ['D', 0], ['D', 1], ['E', 0], ['F', 0], ['F', 1], ['G', 0], ['G', 1], ['A', 0], ['A', 1], ['B', 0]];
const FLAT_NAMES: [string, number][] = [['C', 0], ['D', -1], ['D', 0], ['E', -1], ['E', 0], ['F', 0], ['G', -1], ['G', 0], ['A', -1], ['A', 0], ['B', -1], ['B', 0]];

interface Spelled {
  readonly letter: string;
  readonly acc: number;
  readonly octave: number;
}

/** Letter, accidental and octave (C4 = 60 → octave 4) of a MIDI pitch by the key's side (sharps or flats). */
function keySpell(pitch: number, fifths: number): Spelled {
  const pc = ((pitch % 12) + 12) % 12;
  const [letter, acc] = (fifths < 0 ? FLAT_NAMES : SHARP_NAMES)[pc]!;
  return { letter, acc, octave: Math.floor(pitch / 12) - 1 };
}

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const NATURAL_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const MAJOR_DEGREES = new Set([0, 2, 4, 5, 7, 9, 11]);

/** `pitch` moved `steps` places up the staff (down when negative), landing on the key signature's note there: a note
 *  dragged in the score (owner 2026-12-11). */
export function stepInKey(pitch: number, steps: number, key: string): number {
  if (!Number.isInteger(steps)) throw new Error(`stepInKey: ${steps} is not a whole number of staff steps`);
  const { fifths } = parseKey(key);
  const { letter, octave } = keySpell(pitch, fifths);
  const at = octave * 7 + LETTERS.indexOf(letter) + steps;
  const to = LETTERS[((at % 7) + 7) % 7]!;
  return (Math.floor(at / 7) + 1) * 12 + NATURAL_PC[to]! + keyAccidentals(fifths)[to]!;
}

/** A letter with the accidental that makes it `pitch`, or undefined beyond one sharp or flat. */
function asLetter(pitch: number, letter: string): Spelled | undefined {
  const pc = ((pitch % 12) + 12) % 12;
  const acc = ((pc - NATURAL_PC[letter]! + 18) % 12) - 6;
  if (Math.abs(acc) > 1) return undefined;
  return { letter, acc, octave: Math.floor((pitch - acc) / 12) - 1 };
}

/** Semitones above the root → letters above the root, for the intervals a chord symbol can hold. */
const INTERVAL_STEPS: Record<number, number> = { 0: 0, 1: 1, 2: 1, 3: 2, 4: 2, 5: 3, 6: 4, 7: 4, 9: 5, 10: 6, 11: 6 };

/** The tones of a chord symbol ("Ab", "E7", "Bm7b5", "Gsus4", "Cmaj9", "D/F#") as semitones above its root. */
function chordIntervals(suffix: string): Set<number> {
  const q = suffix.replace(/\/.*$/u, '');
  const minor = /^m(?!aj)/u.test(q);
  const dim = /dim|^o|m7b5|ø/u.test(q);
  const out = new Set([0]);
  if (/sus2/u.test(q)) out.add(2);
  else if (/sus/u.test(q)) out.add(5);
  else out.add(minor || dim ? 3 : 4);
  out.add(dim || /b5/u.test(q) ? 6 : /aug|\+|#5/u.test(q) ? 8 : 7);
  if (/maj7|maj9|maj13|M7/u.test(q)) out.add(11);
  else if (/dim7|o7/u.test(q)) out.add(9);
  else if (/7|9|11|13/u.test(q)) out.add(10);
  if (/6|13/u.test(q)) out.add(9);
  if (/9/u.test(q)) out.add(/b9/u.test(q) ? 1 : 2);
  if (/11/u.test(q)) out.add(5);
  return out;
}

/** A pitch outside the key named as a tone of the chord sounding with it, when it is one. */
function chordSpell(pitch: number, chord: string): Spelled | undefined {
  const m = /^([A-G])([#b]?)(.*)$/u.exec(chord.trim());
  if (!m) return undefined;
  const rootPc = (NATURAL_PC[m[1]!]! + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
  const interval = (((pitch - rootPc) % 12) + 12) % 12;
  if (!chordIntervals(m[3]!).has(interval)) return undefined;
  const steps = interval === 8 ? 4 : INTERVAL_STEPS[interval];
  if (steps === undefined) return undefined;
  return asLetter(pitch, LETTERS[(LETTERS.indexOf(m[1]!) + steps) % 7]!);
}

/** Letter, accidental and octave of a MIDI pitch, spelled for the key and the chord sounding with it (see top). */
function spell(pitch: number, key: KeySig, chord?: string): Spelled {
  const majorTonic = (((key.fifths * 7) % 12) + 12) % 12;
  const degree = (((pitch - majorTonic) % 12) + 12) % 12;
  if (MAJOR_DEGREES.has(degree)) return keySpell(pitch, key.fifths);
  const byChord = chord === undefined ? undefined : chordSpell(pitch, chord);
  if (byChord) return byChord;
  // Raised from the key note below, or lowered from the one above. A natural wins (E in Eb, F in G); otherwise #4
  // and, in minor, the raised 6th and 7th (degrees 6 and 8 of the relative major) are sharps, the rest flats.
  const raised = asLetter(pitch, keySpell(pitch - 1, key.fifths).letter);
  const lowered = asLetter(pitch, keySpell(pitch + 1, key.fifths).letter);
  if (raised?.acc === 0) return raised;
  if (lowered?.acc === 0) return lowered;
  const sharp = degree === 6 || (key.minor && degree === 8);
  return (sharp ? raised : lowered) ?? keySpell(pitch, key.fifths);
}

/** ABC pitch letters and octave marks: C4 = "C", C5 = "c", C6 = "c'", C3 = "C,". */
function abcLetter(letter: string, octave: number): string {
  if (octave >= 5) return letter.toLowerCase() + "'".repeat(octave - 5);
  return letter + ','.repeat(4 - octave);
}

/** Split a duration (16ths) starting at bar position `pos` into written pieces that don't cross barlines (`bar` 16ths a bar). */
function pieces(pos: number, length: number, bar: number): number[] {
  const out: number[] = [];
  let p = pos;
  let left = length;
  while (left > 0) {
    const toBar = bar - (p % bar);
    const chunk = Math.min(left, toBar);
    // Largest written value that fits.
    let rest = chunk;
    while (rest > 0) {
      const w = WRITTEN.find((v) => v <= rest)!;
      out.push(w);
      rest -= w;
    }
    p += chunk;
    left -= chunk;
  }
  return out;
}

interface Event {
  readonly start: number; // 16ths
  readonly length: number; // 16ths
  readonly pitches: readonly number[]; // empty: rest
  /** Tied to the next event (a note split where a chord symbol changes). */
  readonly tieNext?: boolean;
  /** The syllable sung on it (sung parts). */
  readonly lyric?: string;
  /** The continuation of a note split by splitAt (its syllable is on the first part). */
  readonly held?: boolean;
  /** The finger of each pitch (in `pitches` order; the learn view). */
  readonly fingers?: readonly (number | undefined)[];
  /** The dynamic starting on it. */
  readonly dynamic?: 'p' | 'f';
}

/** The marks only a note's first written part carries (its syllable, fingers and dynamic). */
function firstPartMarks(ev: Event): Partial<Event> {
  return {
    ...(ev.lyric !== undefined ? { lyric: ev.lyric } : {}),
    ...(ev.fingers ? { fingers: ev.fingers } : {}),
    ...(ev.dynamic ? { dynamic: ev.dynamic } : {}),
  };
}

/** Events split at the given 16th positions (where chord symbols go), notes tied across the split. */
function splitAt(events: readonly Event[], at: ReadonlySet<number>): Event[] {
  const out: Event[] = [];
  for (const ev of events) {
    let start = ev.start;
    const end = ev.start + ev.length;
    for (let p = start + 1; p < end; p++) {
      if (!at.has(p)) continue;
      const first = start === ev.start;
      out.push({ start, length: p - start, pitches: ev.pitches, tieNext: ev.pitches.length > 0, ...(first ? firstPartMarks(ev) : {}), ...(!first || ev.held ? { held: true } : {}) });
      start = p;
    }
    const first = start === ev.start;
    out.push({ start, length: end - start, pitches: ev.pitches, ...(ev.tieNext ? { tieNext: true } : {}), ...(first ? firstPartMarks(ev) : {}), ...(!first || ev.held ? { held: true } : {}) });
  }
  return out;
}

/** One staff's notes as a sequence of chords and rests covering [0, total). */
function staffEvents(notes: readonly ScoreNote[], total: number): Event[] {
  const q = notes
    .map((n) => {
      const s = Math.max(0, Math.round(n.start * STEPS_PER_BEAT));
      const e = Math.min(total, Math.max(s + 1, Math.round((n.start + n.length) * STEPS_PER_BEAT)));
      return { pitch: n.pitch, s, e, lyric: n.lyric, finger: n.finger, dynamic: n.dynamic };
    })
    .filter((n) => n.s < total);
  const onsets = [...new Set(q.map((n) => n.s))].sort((a, b) => a - b);
  const events: Event[] = [];
  let pos = 0;
  onsets.forEach((s, i) => {
    if (s > pos) events.push({ start: pos, length: s - pos, pitches: [] });
    const group = q.filter((n) => n.s === s);
    const next = onsets[i + 1] ?? total;
    const end = Math.min(next, ...group.map((n) => n.e));
    const lyric = group.find((n) => n.lyric !== undefined)?.lyric;
    const pitches = [...new Set(group.map((n) => n.pitch))].sort((a, b) => a - b);
    const fingers = pitches.map((p) => group.find((n) => n.pitch === p && n.finger !== undefined)?.finger);
    const dynamics = [...new Set(group.flatMap((n) => (n.dynamic ? [n.dynamic] : [])))];
    if (dynamics.length > 1) throw new Error(`notesToAbc: notes starting together at 16th ${s} have different dynamics (${dynamics.join(', ')})`);
    events.push({
      start: s,
      length: end - s,
      pitches,
      ...(lyric !== undefined ? { lyric } : {}),
      ...(fingers.some((f) => f !== undefined) ? { fingers } : {}),
      ...(dynamics[0] ? { dynamic: dynamics[0] } : {}),
    });
    pos = end;
  });
  if (pos < total) events.push({ start: pos, length: total - pos, pitches: [] });
  return events;
}

/** One staff's measures (ABC, without barlines). Accidentals are tracked per bar (letter + octave).
 *  With `mergeRests`, runs of empty bars become one multi-bar rest measure (Z<n>). */
function staffMeasures(
  events: readonly Event[],
  STEPS_PER_BAR: number,
  key: KeySig,
  marks: ReadonlyMap<number, string>,
  mergeRests: boolean,
  chords: ReadonlyMap<number, string> = new Map(),
  spellBy: ReadonlyMap<number, string> = chords,
  lyrics = false,
  keepCase = false,
  beamGroup = 0,
): string[] {
  const keyAcc = keyAccidentals(key.fifths);
  const chordPositions = [...spellBy.keys()].sort((a, b) => a - b);
  /** The chord sounding at a 16th position (the last one at or before it). */
  const soundingAt = (at: number) => {
    let found: string | undefined;
    for (const p of chordPositions) {
      if (p > at) break;
      found = spellBy.get(p);
    }
    return found;
  };
  let sounding: string | undefined;
  let barAcc = new Map<string, number>();
  let out = '';
  let pos = 0;
  const pitchText = (p: number) => {
    const { letter, acc, octave } = spell(p, key, sounding);
    const slot = `${letter}${octave}`;
    const current = barAcc.get(slot) ?? keyAcc[letter]!;
    const mark = acc === current ? '' : acc === 1 ? '^' : acc === -1 ? '_' : '=';
    barAcc.set(slot, acc);
    return mark + abcLetter(letter, octave);
  };
  for (const ev of events) {
    // Whole empty bars become multi-bar rests (Z<n>), broken at labelled bars.
    if (ev.pitches.length === 0 && mergeRests) {
      let start = ev.start;
      let len = ev.length;
      const lead = (STEPS_PER_BAR - (start % STEPS_PER_BAR)) % STEPS_PER_BAR;
      if (lead > 0 && lead < len) {
        for (const w of pieces(start, lead, STEPS_PER_BAR)) {
          out += `z${w === 1 ? '' : w} `;
          pos += w;
        }
        start += lead;
        len -= lead;
      }
      if (start % STEPS_PER_BAR === 0 && len >= STEPS_PER_BAR) {
        let bars = Math.floor(len / STEPS_PER_BAR);
        let bar = start / STEPS_PER_BAR;
        while (bars > 0) {
          let run = 1;
          while (run < bars && !marks.has(bar + run)) run++;
          if (pos > 0) {
            out += BAR;
            barAcc = new Map();
          }
          const mark = marks.get(bar);
          if (mark) out += `"^${mark.replace(/"/gu, "'")}"`;
          out += run === 1 ? `z${STEPS_PER_BAR} ` : `Z${run} `;
          pos += run * STEPS_PER_BAR;
          bar += run;
          bars -= run;
        }
        const tail = len % STEPS_PER_BAR;
        if (tail === 0) continue;
        start += len - tail;
        len = tail;
      }
      if (start !== ev.start || len !== ev.length) {
        for (const w of pieces(start, len, STEPS_PER_BAR)) {
          if (pos > 0 && pos % STEPS_PER_BAR === 0) {
            out += BAR;
            barAcc = new Map();
          }
          const tailMark = pos % STEPS_PER_BAR === 0 ? marks.get(pos / STEPS_PER_BAR) : undefined;
          if (tailMark) out += `"^${tailMark.replace(/"/gu, "'")}"`;
          out += `z${w === 1 ? '' : w} `;
          pos += w;
        }
        continue;
      }
    }
    const parts = pieces(ev.start, ev.length, STEPS_PER_BAR);
    parts.forEach((len, i) => {
      if (pos > 0 && pos % STEPS_PER_BAR === 0) {
        out += BAR;
        barAcc = new Map();
      }
      const dur = len === 1 ? '' : String(len);
      // A label above the bar (e.g. the section name), on its first note or rest.
      const mark = pos % STEPS_PER_BAR === 0 ? marks.get(pos / STEPS_PER_BAR) : undefined;
      if (mark) out += `"^${mark.replace(/"/gu, "'")}"`;
      const chord = chords.get(pos);
      if (chord) out += `"${chord.replace(/"/gu, "'")}"`;
      sounding = soundingAt(pos);
      if (ev.pitches.length === 0) out += `z${dur} `;
      else {
        // Fingers above the first written part of a note, on either staff (abcjs stacks a chord's); a dynamic goes on
        // the same first part.
        const first = i === 0 && !ev.held;
        const fingered = first ? ev.fingers : undefined;
        const body = ev.pitches.map((p, k) => (fingered?.[k] !== undefined ? `!${fingered[k]}!` : '') + pitchText(p)).join('');
        const dynamic = first && ev.dynamic ? `!${ev.dynamic}!` : '';
        const tie = i < parts.length - 1 || ev.tieNext ? '-' : '';
        // 6/8 (beamGroup > 0): notes inside a dotted-quarter group written together, so abcjs beams them.
        const gap = beamGroup > 0 && (pos + len) % beamGroup !== 0 ? '' : ' ';
        out += `${dynamic}${ev.pitches.length > 1 ? `[${body}]` : body}${dur}${tie}${gap}`;
        // The syllable under this written note (taken out into the w: line by abcLines).
        if (lyrics) out += `${LYRIC_OPEN}${i > 0 || ev.held ? '_' : ev.lyric !== undefined ? lyricToken(ev.lyric, keepCase) : '*'}${LYRIC_CLOSE}`;
      }
      pos += len;
    });
  }
  return out.split(BAR).map((m) => m.trim());
}

/** Internal barline marker while building a staff (split into measures afterwards). */
const BAR = '\u0001';
/** Internal markers around a note's lyric token while building a staff (moved into w: lines by abcLines). */
const LYRIC_OPEN = '\u0002';
const LYRIC_CLOSE = '\u0003';
const LYRIC_RE = /\u0002([^\u0003]*)\u0003/gu;
const MEASURES_PER_LINE = 4;

/**
 * A stored syllable as an ABC lyric token: lower case (but "I", "I'm", …) unless `keepCase`, a trailing
 * "-" kept (the word goes on), spaces as "~", and the characters ABC lyrics reserve removed.
 */
function lyricToken(syllable: string, keepCase: boolean): string {
  const cont = syllable.endsWith('-');
  let t = syllable.replace(/-+$/u, '').replace(/[_*|\\%"]/gu, '').trim().replace(/-/gu, '\\-').replace(/\s+/gu, '~');
  if (!keepCase) t = t.replace(/[^~\\-]+/gu, (w) => (/^I($|')/u.test(w) ? w : w.toLowerCase()));
  if (t === '') return '*';
  return cont ? `${t}-` : t;
}

/** Measures as ABC lines, four a line; the last ends the piece. With lyrics, each line's syllables (w:) follow it. */
function abcLines(measures: readonly string[], perLine = MEASURES_PER_LINE): { music: string; words: string | undefined }[] {
  const lines: { music: string; words: string | undefined }[] = [];
  for (let i = 0; i < measures.length; i += perLine) {
    const last = i + perLine >= measures.length;
    const text = `${measures.slice(i, i + perLine).join(' | ')} ${last ? '|]' : '|'}`;
    const tokens = [...text.matchAll(LYRIC_RE)].map((m) => m[1]!);
    const words = tokens.length ? tokens.map((t) => (t.endsWith('-') ? t : `${t} `)).join('').trim() : undefined;
    lines.push({ music: text.replace(LYRIC_RE, '').replace(/ {2,}/gu, ' '), words });
  }
  return lines;
}

/** The Q: field: quarter notes a minute, or dotted quarters in 6/8 (as shownTempo rounds them). */
export function tempoField(ts: TimeSignature, bpm: number): string {
  const shown = shownTempo(ts, bpm);
  return shown.unit === 'dotted quarter' ? `Q:3/8=${shown.value}` : `Q:1/4=${Math.round(bpm)}`;
}

/** The passage as an ABC tune on a grand staff. `beats` is its length (whole bars). */
export function notesToAbc<N extends ScoreNote>(
  notes: readonly N[],
  opts: {
    beats: number;
    key: string;
    bpm?: number;
    /** Labels above bars (0-based bar index → text), e.g. section names. */
    marks?: ReadonlyMap<number, string>;
    /** Tune title (T:), e.g. for a printed score. */
    title?: string;
    /** Second title line (subtitle), e.g. which part this is. */
    subtitle?: string;
    /** Number every bar (whole-song scores). */
    barNumbers?: boolean;
    /** Chord symbols above the top staff (16th position from the start → symbol); rests are then not merged. */
    chords?: ReadonlyMap<number, string>;
    /** Every bar on one line (the band view's melody, scrolling sideways). */
    oneLine?: boolean;
    /** The metre: common time, three-four (the waltz; the piano school's waltz exercises) or six-eight. */
    timeSignature: TimeSignature;
    /** The staff each note goes on (the piano school: the hand decides, so the notes carry their hand); by pitch at
     *  middle C when absent. */
    staffOf?: (n: N) => 'treble' | 'bass';
    /** Always both staves, a whole-bar rest in each empty bar, and each staff's words under it (the piano school). */
    grandStaff?: boolean;
    /** A vocal part: always one staff in the treble clef (owner, 2026-12-28), never a grand staff or the bass clef,
     *  whatever its range (low notes go on ledger lines below it). */
    voice?: boolean;
    /** Keep the words' capitals as stored (the piano school); lower case (but "I") when absent. */
    keepCase?: boolean;
    /** Bars a line (the piano school's full-screen score); four when absent. */
    barsPerLine?: number;
  },
): string {
  if (opts.barsPerLine !== undefined && !(Number.isInteger(opts.barsPerLine) && opts.barsPerLine >= 1)) {
    throw new Error(`notesToAbc: barsPerLine must be a whole number of bars, got ${opts.barsPerLine}`);
  }
  const ts = parseTimeSignature(opts.timeSignature);
  const keepCase = opts.keepCase === true;
  const STEPS_PER_BAR = beatsPerBar(ts) * STEPS_PER_BEAT;
  const beamGroup = ts === '6/8' ? COMPOUND_GROUP : 0;
  const total = Math.round(opts.beats * STEPS_PER_BEAT);
  if (total <= 0 || total % STEPS_PER_BAR !== 0) throw new Error(`notesToAbc: ${opts.beats} beats is not whole bars of ${ts}`);
  const key = parseKey(opts.key);
  if (opts.voice && (opts.grandStaff || opts.staffOf)) throw new Error('notesToAbc: a vocal part (voice) is one treble staff; it takes no grandStaff or staffOf');
  const staffOf: (n: N) => 'treble' | 'bass' = opts.voice ? () => 'treble' : (opts.staffOf ?? ((n) => (n.pitch >= SPLIT_PITCH ? 'treble' : 'bass')));
  const staves = notes.map((n) => {
    const staff = staffOf(n);
    if (staff !== 'treble' && staff !== 'bass') throw new Error(`notesToAbc: staffOf gave "${String(staff)}" for the note at beat ${n.start} (pitch ${n.pitch}); it must be "treble" or "bass"`);
    return staff;
  });
  const treble = notes.filter((_, i) => staves[i] === 'treble');
  const bass = notes.filter((_, i) => staves[i] === 'bass');
  const marks = opts.marks ?? new Map<number, string>();
  const perLine = opts.oneLine ? Number.MAX_SAFE_INTEGER : (opts.barsPerLine ?? MEASURES_PER_LINE);
  const head = [
    'X:1',
    ...(opts.title ? [`T:${opts.title.replace(/\n/gu, ' ')}`] : []),
    ...(opts.subtitle ? [`T:${opts.subtitle.replace(/\n/gu, ' ')}`] : []),
    `M:${ts}`,
    'L:1/16',
    ...(opts.barNumbers ? ['%%barnumbers 1'] : []),
    ...(opts.bpm ? [tempoField(ts, opts.bpm)] : []),
  ];
  // A part that sits on one staff gets just that staff, in its clef; so does a sung
  // part (its lyrics go under one staff). Lines are broken here (four measures
  // each), not by abcjs: its line wrapping renumbers bars without counting
  // multi-bar rests.
  const sung = notes.some((n) => n.lyric !== undefined);
  if (!opts.grandStaff && (bass.length === 0 || treble.length === 0 || sung)) {
    const clef = treble.length === 0 && bass.length > 0 ? 'bass' : 'treble';
    const chords = opts.chords ?? new Map<number, string>();
    const events = chords.size ? splitAt(staffEvents(notes, total), new Set(chords.keys())) : staffEvents(notes, total);
    const lines = abcLines(staffMeasures(events, STEPS_PER_BAR, key, marks, chords.size === 0, chords, chords, sung, keepCase, beamGroup), perLine);
    return [...head, `V:1 clef=${clef}`, `K:${key.abc}`, ...lines.flatMap((l) => [`[V:1] ${l.music}`, ...(l.words !== undefined ? [`w: ${l.words}`] : [])])].join('\n');
  }
  // Grand staff: bar by bar on both staves (no multi-bar rests), so their lines align. Each staff's words (w:) follow
  // its own line; a staff with no words in a line has no w: line there.
  const chords = opts.chords ?? new Map<number, string>();
  const upEvents = chords.size ? splitAt(staffEvents(treble, total), new Set(chords.keys())) : staffEvents(treble, total);
  const upSung = treble.some((n) => n.lyric !== undefined);
  const downSung = bass.some((n) => n.lyric !== undefined);
  const up = abcLines(staffMeasures(upEvents, STEPS_PER_BAR, key, marks, false, chords, chords, upSung, keepCase, beamGroup), perLine);
  const down = abcLines(staffMeasures(staffEvents(bass, total), STEPS_PER_BAR, key, new Map(), false, new Map(), chords, downSung, keepCase, beamGroup), perLine);
  const withWords = (voice: 1 | 2, l: { music: string; words: string | undefined }) => [`[V:${voice}] ${l.music}`, ...(l.words !== undefined ? [`w: ${l.words}`] : [])];
  return [
    ...head,
    '%%score {1 2}',
    'V:1 clef=treble',
    'V:2 clef=bass',
    `K:${key.abc}`,
    ...up.flatMap((l, i) => [...withWords(1, l), ...withWords(2, down[i]!)]),
  ].join('\n');
}

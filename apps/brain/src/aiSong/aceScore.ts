// Reads the score ACE Music Flash writes (ABC notation; the AI songwriting journey,
// docs/superpowers/specs/2026-12-18-ai-songwriting-design.md) into what a Casperaki song needs: its tempo and key, and
// its sections in order, each with its bars' chords (one per pulse of the song's metre: a chord a beat in common time
// and three-four, one a dotted quarter in six-eight) and the vocal melody (beats, quarter notes, from the section start).
//
// The song's metre is asked of ACE (aceMusicClient) and the score must be in it (METRES): a common-time song reads
// common time or two-four, a waltz three-four, a jig six-eight. A beat is a quarter note in every metre
// (docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md): a three-four and a six-eight bar both hold three.
//
// ACE's scores look like this: a header (M:4/4, L:1/16 or 1/32, Q:1/4=120, two voices "Vocal" and "Ins", K:C), then
// sections, each opened by a comment naming it ("% verse") and holding blocks of bars per voice ("V: Vocal" then its
// bars, "V: Ins" then its bars). Chord names sit in quotes over the vocal line ("C"e2g2...). The instrument line ("Ins")
// is not used: the genre's own arrangement plays around the vocal (owner 2026-12-18).
//
// Anything the reader does not know (a metre other than the song's, a key change, a tuplet other than a triplet, a bar of
// the wrong length) is an error naming it: a score read wrongly would give a song with a wrong melody and nobody would know why.

import { beatsPerBar, beatsPerPulse, ChordSymbolSchema, parseTimeSignature, pulsesPerBar, type TimeSignature } from '@casperaki/song-schema';

/** The section kinds a Casperaki song has (packages/arrangement structure/index.ts SECTION_TYPES). */
export type SectionType = 'intro' | 'verse' | 'preChorus' | 'chorus' | 'bridge' | 'break' | 'outro';

export interface ScoreNote {
  /** Beats from the section's start. */
  readonly start: number;
  readonly duration: number;
  readonly midi: number;
}

export interface ScoreSection {
  /** As the score names it ("verse", "pre-chorus"). */
  readonly label: string;
  readonly type: SectionType;
  /** The Casperaki section name: its type and its number among the sections of that type ("verse2"). */
  readonly name: string;
  /** One list per bar, one chord per pulse of the song's metre. */
  readonly chords: readonly (readonly string[])[];
  /** The vocal melody, in order, without overlaps. */
  readonly vocal: readonly ScoreNote[];
}

export interface AceScore {
  /** The song's metre, which the score is in. */
  readonly timeSignature: TimeSignature;
  /** Quarter notes a minute. */
  readonly bpm: number;
  /** A Casperaki key: "C", "Eb", "F#m". */
  readonly key: string;
  readonly sections: readonly ScoreSection[];
}

/** The score metres a song of each metre reads, as beats (quarter notes) in a score bar: a common-time song reads
 *  common time, and two-four (two of its bars make a common-time bar; ACE writes slow songs in two-four even when asked
 *  for four beats a bar); a waltz reads three-four and a jig six-eight, one score bar a song bar. */
const METRES: Readonly<Record<TimeSignature, Readonly<Record<string, number>>>> = { '4/4': { '4/4': 4, C: 4, '2/4': 2 }, '3/4': { '3/4': 3 }, '6/8': { '6/8': 3 } };
const EPS = 1e-6;
const TONICS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;
const LETTER_PC: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** Sharps (+) or flats (-) in each major key's signature. */
const MAJOR_SIGNATURES: Readonly<Record<string, number>> = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7 };
/** Each minor key's relative major. */
const RELATIVE_MAJOR: Readonly<Record<string, string>> = { A: 'C', E: 'G', B: 'D', 'F#': 'A', 'C#': 'E', 'G#': 'B', 'D#': 'F#', 'A#': 'C#', D: 'F', G: 'Bb', C: 'Eb', F: 'Ab', Bb: 'Db', Eb: 'Gb', Ab: 'Cb' };
const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const FLAT_ORDER = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];

/** How the score's section names map to Casperaki's section kinds; a name not listed is an error. */
const SECTION_LABELS: readonly { readonly match: RegExp; readonly type: SectionType }[] = [
  { match: /^intro/u, type: 'intro' },
  { match: /^verse/u, type: 'verse' },
  { match: /^pre[- ]?chorus/u, type: 'preChorus' },
  { match: /^(?:chorus|hook|refrain|post[- ]?chorus)/u, type: 'chorus' },
  { match: /^bridge/u, type: 'bridge' },
  { match: /^(?:break|breakdown|inst|instrumental|interlude|solo|drop|build)/u, type: 'break' },
  { match: /^(?:outro|ending|coda)/u, type: 'outro' },
];

export function sectionTypeOf(label: string): SectionType {
  const l = label.trim().toLowerCase();
  const found = SECTION_LABELS.find((s) => s.match.test(l));
  if (!found) throw new Error(`the AI's score has a section called "${label}", which is not a kind of section Casperaki knows`);
  return found.type;
}

/** "C", "Bb", "F#m", "A minor" → the key's tonic pitch class, its mode and its signature (letter → semitones). */
function readKey(field: string): { key: string; signature: Readonly<Record<string, number>> } {
  const m = /^([A-G])([#b]?)\s*(m|min|minor|maj|major)?$/u.exec(field.trim());
  if (!m) throw new Error(`the AI's score is in the key "${field}", which Casperaki cannot read (a major or minor key is needed)`);
  const tonic = `${m[1]!}${m[2]!}`;
  const minor = m[3] !== undefined && m[3].startsWith('m') && !m[3].startsWith('maj');
  const major = minor ? RELATIVE_MAJOR[tonic] : tonic;
  if (major === undefined || MAJOR_SIGNATURES[major] === undefined) throw new Error(`the AI's score is in ${field}, a key with no usual signature`);
  const count = MAJOR_SIGNATURES[major]!;
  const signature: Record<string, number> = {};
  (count >= 0 ? SHARP_ORDER : FLAT_ORDER).slice(0, Math.abs(count)).forEach((letter) => (signature[letter] = count >= 0 ? 1 : -1));
  const pc = (LETTER_PC[m[1]!]! + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
  return { key: `${TONICS[pc]!}${minor ? 'm' : ''}`, signature };
}

function readFraction(text: string, what: string): number {
  const m = /^\s*(\d+)\s*\/\s*(\d+)\s*$/u.exec(text);
  if (!m) throw new Error(`the AI's score has ${what} "${text}", which is not a fraction`);
  return Number(m[1]) / Number(m[2]);
}

/** The beats per minute of a Q: field ("1/4=120"; another beat unit is counted in quarter notes). */
function readTempo(field: string): number {
  const m = /^\s*(\d+\/\d+)\s*=\s*(\d+(?:\.\d+)?)\s*$/u.exec(field);
  if (!m) throw new Error(`the AI's score has the tempo "${field}", which Casperaki cannot read`);
  return Math.round(Number(m[2]) * readFraction(m[1]!, 'a tempo unit') * 4);
}

interface RawSection {
  readonly label: string;
  vocal: string;
  hasVocal: boolean;
}

/** The score's header fields and its sections' vocal lines (the Ins line is skipped). */
function split(abc: string): { fields: Map<string, string>; sections: RawSection[] } {
  const fields = new Map<string, string>();
  const sections: RawSection[] = [];
  let voice: string | undefined;
  let inBody = false;
  for (const raw of abc.split(/\r?\n/u)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('%')) {
      const label = line.replace(/^%+/u, '').trim();
      if (!label) continue;
      sections.push({ label, vocal: '', hasVocal: false });
      voice = undefined;
      continue;
    }
    const field = /^([A-Za-z]):\s*(.*)$/u.exec(line);
    if (field) {
      const [, name, value] = field as unknown as [string, string, string];
      if (name === 'V') {
        voice = value.trim().split(/\s+/u)[0];
        if (inBody || sections.length > 0) {
          inBody = true;
          if (voice === 'Vocal') {
            const current = sections[sections.length - 1];
            if (!current) throw new Error("the AI's score has music before its first section name");
            current.hasVocal = true;
          }
        }
        continue;
      }
      if (inBody || sections.length > 0) throw new Error(`the AI's score changes "${name}:" (${value}) in the middle of the song, which Casperaki cannot follow`);
      fields.set(name, value);
      continue;
    }
    // A music line.
    const current = sections[sections.length - 1];
    if (!current) throw new Error("the AI's score has music before its first section name");
    if (voice === undefined) throw new Error(`the AI's score has music in ${current.label} that belongs to no voice`);
    inBody = true;
    if (voice === 'Vocal') current.vocal += ` ${line}`;
  }
  return { fields, sections };
}

interface Event {
  /** Beats from the song's start. */
  readonly at: number;
}
interface ChordEvent extends Event {
  readonly chord: string;
}
interface NoteEvent extends Event {
  readonly duration: number;
  readonly midi: number;
  readonly tie: boolean;
}

/** The length factor after a note ("2", "/", "3/2", "//"). */
function readLength(s: string, i: number): { factor: number; next: number } {
  const m = /^(\d*)((?:\/\d*)*)/u.exec(s.slice(i))!;
  let factor = m[1] ? Number(m[1]) : 1;
  for (const part of m[2]!.match(/\/\d*/gu) ?? []) factor /= part.length > 1 ? Number(part.slice(1)) : 2;
  return { factor, next: i + m[0].length };
}

/** One section's vocal line: its score bars (each checked to be `barBeats` long), chords and notes, from `start` beats. */
function readVoice(text: string, label: string, unitBeats: number, barBeats: number, signature: Readonly<Record<string, number>>, start: number): { bars: number; chords: ChordEvent[]; notes: NoteEvent[] } {
  const chords: ChordEvent[] = [];
  const notes: NoteEvent[] = [];
  let bars = 0;
  let inBar = 0; // beats so far in the open bar
  let accidentals = new Map<string, number>();
  let tuplet = 0; // notes left in a triplet
  const where = () => `bar ${bars + 1} of ${label}`;
  const closeBar = () => {
    if (inBar < EPS) return; // a bar line right after another (or at the start)
    if (Math.abs(inBar - barBeats) > EPS) throw new Error(`the AI's score has ${inBar} beats in ${where()} instead of ${barBeats}`);
    bars++;
    inBar = 0;
    accidentals = new Map();
  };
  const at = () => start + bars * barBeats + inBar;
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (/\s/u.test(c)) {
      i++;
      continue;
    }
    if (c === '"') {
      const end = text.indexOf('"', i + 1);
      if (end < 0) throw new Error(`the AI's score has an unclosed chord name in ${where()}`);
      const name = text.slice(i + 1, end).trim();
      const parsed = ChordSymbolSchema.safeParse(name);
      if (!parsed.success) throw new Error(`the AI's score has the chord "${name}" in ${where()}, which Casperaki cannot read`);
      chords.push({ at: at(), chord: parsed.data });
      i = end + 1;
      continue;
    }
    if (c === '|' || c === ':' || c === ']' || (c === '[' && text[i + 1] === '|')) {
      // |, ||, |], [|, :|, |:, ::
      closeBar();
      i++;
      continue;
    }
    if (c === 'Z') {
      if (inBar > EPS) throw new Error(`the AI's score has a rest of whole bars in the middle of ${where()}`);
      const m = /^\d*/u.exec(text.slice(i + 1))!;
      bars += m[0] ? Number(m[0]) : 1;
      i += 1 + m[0].length;
      continue;
    }
    if (c === '(') {
      if (text[i + 1] !== '3' || /[:\d]/u.test(text[i + 2] ?? '')) throw new Error(`the AI's score has a tuplet "${text.slice(i, i + 4)}" in ${where()}; Casperaki reads triplets only`);
      tuplet = 3;
      i += 2;
      continue;
    }
    if (c === 'z' || c === 'x') {
      const { factor, next } = readLength(text, i + 1);
      let beats = factor * unitBeats;
      if (tuplet > 0) {
        beats *= 2 / 3;
        tuplet--;
      }
      inBar += beats;
      i = next;
      continue;
    }
    const note = /^(\^\^|\^|__|_|=)?([A-Ga-g])([',]*)/u.exec(text.slice(i));
    if (note) {
      const [whole, accidental, letter, octaves] = note as unknown as [string, string | undefined, string, string];
      const upper = letter.toUpperCase();
      const octave = (letter === upper ? 0 : 1) + [...octaves].reduce((n, o) => n + (o === "'" ? 1 : -1), 0);
      const pitchKey = `${upper}${octave}`;
      if (accidental !== undefined) accidentals.set(pitchKey, { '^^': 2, '^': 1, '__': -2, '_': -1, '=': 0 }[accidental]!);
      const alter = accidentals.get(pitchKey) ?? signature[upper] ?? 0;
      const midi = 60 + LETTER_PC[upper]! + 12 * octave + alter;
      const { factor, next } = readLength(text, i + whole.length);
      let beats = factor * unitBeats;
      if (tuplet > 0) {
        beats *= 2 / 3;
        tuplet--;
      }
      const tie = text[next] === '-';
      notes.push({ at: at(), duration: beats, midi, tie });
      inBar += beats;
      i = next + (tie ? 1 : 0);
      continue;
    }
    throw new Error(`the AI's score has "${text.slice(i, i + 8)}" in ${where()}, which Casperaki cannot read`);
  }
  closeBar();
  return { bars, chords, notes };
}

/** Tied notes joined (a tie into another pitch, or into a rest, simply ends the note). */
function joinTies(notes: readonly NoteEvent[]): NoteEvent[] {
  const out: NoteEvent[] = [];
  for (const n of notes) {
    const prev = out[out.length - 1];
    if (prev && prev.tie && prev.midi === n.midi && Math.abs(prev.at + prev.duration - n.at) < EPS) {
      out[out.length - 1] = { ...prev, duration: prev.duration + n.duration, tie: n.tie };
      continue;
    }
    out.push(n);
  }
  return out;
}

/** The score `abc`, read for a song in the metre `ts` (the metre ACE was asked for). */
export function parseAceScore(abc: string, ts: TimeSignature): AceScore {
  const songMetre = parseTimeSignature(ts);
  const songBar = beatsPerBar(songMetre);
  const { fields, sections: raw } = split(abc);
  const metre = fields.get('M');
  if (metre === undefined) throw new Error("the AI's score has no metre (M:)");
  const barBeats = METRES[songMetre][metre.trim()];
  if (barBeats === undefined) throw new Error(`the AI's score is in ${metre.trim()}; this song is in ${songMetre}`);
  const unit = fields.get('L');
  if (unit === undefined) throw new Error("the AI's score has no note unit (L:)");
  const unitBeats = readFraction(unit, 'the note unit') * 4;
  const tempo = fields.get('Q');
  if (tempo === undefined) throw new Error("the AI's score has no tempo (Q:)");
  const keyField = fields.get('K');
  if (keyField === undefined) throw new Error("the AI's score has no key (K:)");
  const { key, signature } = readKey(keyField);
  if (raw.length === 0) throw new Error("the AI's score has no sections");

  // Every section's vocal line, laid end to end.
  let at = 0;
  const read = raw.map((s) => {
    if (!s.hasVocal) throw new Error(`the AI's score has no vocal line in ${s.label}`);
    // A 2/4 song that opens with an odd bar (a pickup bar) starts half a 4/4 bar later: a rest before it keeps every
    // later downbeat on a 4/4 downbeat. An odd number of 2/4 bars later in the song is an error (padding there would put
    // a gap into the music). A three-four or six-eight score bar is a song bar, so this never pads.
    const first = readVoice(s.vocal, s.label, unitBeats, barBeats, signature, at);
    const padded = at === 0 && (first.bars * barBeats) % songBar !== 0 ? readVoice(`z${(songBar - ((first.bars * barBeats) % songBar)) / unitBeats}| ${s.vocal}`, s.label, unitBeats, barBeats, signature, at) : undefined;
    const voice = padded ?? first;
    const beats = voice.bars * barBeats;
    if (beats % songBar !== 0) throw new Error(`the AI's score has ${voice.bars} bars of ${metre.trim()} in ${s.label}, which do not make whole ${songMetre} bars`);
    const r = { ...voice, bars: beats / songBar };
    if (r.bars === 0) throw new Error(`the AI's score has no bars in ${s.label}`);
    if (r.bars > 64) throw new Error(`the AI's score has ${r.bars} bars in ${s.label}; a Casperaki section has at most 64`);
    const from = at;
    at += beats;
    return { ...r, label: s.label, from };
  });
  const allChords = read.flatMap((r) => r.chords);
  if (allChords.length === 0) throw new Error("the AI's score has no chords");
  // A beat before the song's first chord name is heard over that chord (ABC leaves it unnamed).
  const chordAt = (beat: number): string => {
    let chord = allChords[0]!.chord;
    for (const c of allChords) {
      if (c.at <= beat + EPS) chord = c.chord;
      else break;
    }
    return chord;
  };

  const counts = new Map<SectionType, number>();
  const sections = read.map((r): ScoreSection => {
    const type = sectionTypeOf(r.label);
    const n = (counts.get(type) ?? 0) + 1;
    counts.set(type, n);
    const end = r.from + r.bars * songBar;
    const vocal = joinTies(r.notes).map((note) => ({
      start: note.at - r.from,
      duration: Math.min(note.duration, end - note.at),
      midi: note.midi,
    }));
    return {
      label: r.label,
      type,
      name: `${type}${n}`,
      chords: Array.from({ length: r.bars }, (_, bar) => Array.from({ length: pulsesPerBar(songMetre) }, (_, pulse) => chordAt(r.from + bar * songBar + pulse * beatsPerPulse(songMetre)))),
      vocal,
    };
  });
  return { timeSignature: songMetre, bpm: readTempo(tempo), key, sections };
}

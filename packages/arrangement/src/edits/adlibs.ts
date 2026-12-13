// Ad-libs sung by SoulX (docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md): the phrases the app writes on the
// "Ad-libs" vocal lane, and how they were made (generator param `adlibs`, for Edit ad-libs).
//
// Owner 2026-12-13: "Ad-libs should generally overlap with the singing voice, not just sing in the breaks. The melody
// needs to work with the main melody of course." So the phrases go mostly over the lead's held notes (half a beat after
// the held word starts, so the word is heard first) and into its rests. Every ad-lib note is a note of the chord under
// it, and against every lead note sounding with it a third, fifth, sixth or octave above it; over a rest only the chord
// and the range bind it.

import { createRng, parseChord, type Rng } from '@casperaki/music-theory';
import { ADLIBS_PARAM, ADLIBS_TRACK, AdlibsSettingsSchema, currentLines, leadSungNotes, parseSong, SUNG_TAKE_KINDS, type AdlibsSettings, type AIArtifact, type Song } from '@casperaki/song-schema';

import { TrackEditError } from './track-edits.js';
import { takeArtifact, type SungTake } from './vocal-edits.js';
import { beatKey, pronounceLine, syllablesForNotes, wordsOf } from '../vocals/written-lyrics.js';

/** Semitones above a lead note an ad-lib note may sound: thirds, fifths, sixths, octaves and compound thirds. */
const CONSONANT = new Set([3, 4, 7, 8, 9, 12, 15, 16]);
/** A lead note this long (beats) or longer is held: a phrase may go over it. A rest this long takes a phrase too. */
const SLOT_BEATS = 1;
/** Over a held note the phrase starts this many beats after the held word. */
const AFTER_WORD = 0.5;
/** A phrase may run this many beats past its slot's end. */
const SLOT_SPILL = 0.5;
/** The share of slots that take a phrase. */
const FILL = 2 / 3;
/** Each syllable's length (beats), the last one's. */
const SYLLABLE_BEATS = 0.5;
const LAST_BEATS = 1;
/** The phrase's first note aims this many semitones above the lead note before it. */
const AIM_ABOVE = 4;
/** How far above the lead's highest note the ad-libs may go. */
const RANGE_ABOVE = 9;
const EPS = 1e-6;

/** `xs` in an order drawn from `rng` (Fisher-Yates). */
function shuffled<T>(rng: Rng, xs: readonly T[]): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

interface Syllable {
  readonly fullWord: string;
  readonly phonemes: readonly string[];
}
interface Placed {
  readonly start: number;
  readonly duration: number;
  readonly midi: number;
  readonly syllable: Syllable;
  readonly last: boolean;
}

/** A line's syllables as the lyric writer splits them; an unknown word is refused, naming it. */
function lineSyllables(text: string): Syllable[] {
  const read = pronounceLine(text);
  const words = wordsOf(text);
  const unknown = words.filter((_, i) => read[i] === undefined);
  if (unknown.length > 0) throw new TrackEditError(400, 'unknown_word', `The ad-lib "${text}" has a word the singer does not know: ${unknown.join(', ')}.`);
  const count = read.reduce((a, p) => a + p!.syllables.length, 0);
  return syllablesForNotes([text], count).map((s) => ({ fullWord: s.fullWord, phonemes: s.vocaloidPhonemes }));
}

/** The pitch classes of the chord under `beat` (beats from the section start). */
function chordAt(section: Song['songStructure'][number], beat: number): number[] {
  const chord = section.bars[Math.floor(beat / 4)]?.chords[Math.floor(beat % 4)];
  if (chord === undefined) throw new Error(`writeAdlibs: ${section.name} has no chord at beat ${beat}`);
  const c = parseChord(chord);
  return c.intervals.map((i) => (c.root + i) % 12);
}

/** One section's phrases: the lines placed from `next` on; how many lines it placed. */
function sectionPhrases(song: Song, name: string, lines: readonly Syllable[][], next: number, rng: Rng): { placed: Placed[]; used: number } {
  const section = song.songStructure.find((s) => s.name === name)!;
  const lead = leadSungNotes(song, name).notes;
  const end = section.bars.length * 4;
  const lo = Math.min(...lead.map((n) => n.midi));
  const hi = Math.max(...lead.map((n) => n.midi)) + RANGE_ABOVE;
  // The slots: over each lead line (a phrase starting half a beat after one of its words, the line's held notes first
  // and the rest in random order: one phrase a line), and each rest of a beat or more (up to the next note or the
  // section's end).
  const slots: { from: number[]; to: number }[] = [];
  const lines_ = currentLines(song, name);
  for (const [i, line] of lines_.entries()) {
    // the words' ends: a phrase starting over the singing may run on into the rest after the line
    const words = line.notes.filter((n) => n.start + AFTER_WORD < line.endBeat - EPS).map((n) => ({ at: n.start + AFTER_WORD, held: n.duration >= SLOT_BEATS - EPS }));
    const held = shuffled(rng, words.filter((w) => w.held).map((w) => w.at));
    const rest = shuffled(rng, words.filter((w) => !w.held).map((w) => w.at));
    slots.push({ from: [...held, ...rest], to: lines_[i + 1]?.startBeat ?? end });
  }
  lead.forEach((n, i) => {
    const restEnd = lead[i + 1]?.start ?? end;
    if (restEnd - (n.start + n.duration) >= SLOT_BEATS - EPS) slots.push({ from: [n.start + n.duration], to: restEnd });
  });
  slots.sort((a, b) => Math.min(...a.from) - Math.min(...b.from));
  const sounding = (t: number, d: number) => lead.filter((n) => n.start < t + d - EPS && t < n.start + n.duration - EPS);
  const before = (t: number) => [...lead].reverse().find((n) => n.start <= t + EPS);
  const placed: Placed[] = [];
  let used = 0;
  let busyUntil = 0;
  for (const slot of slots) {
    if (rng.next() >= FILL) continue;
    const syl = lines[(next + used) % lines.length]!;
    const length = SYLLABLE_BEATS * (syl.length - 1) + LAST_BEATS;
    for (const from of slot.from) {
      if (from < busyUntil - EPS || from + length > Math.min(slot.to + SLOT_SPILL, end) + EPS) continue;
      const phrase = phraseAt(from);
      if (phrase === undefined) continue;
      placed.push(...phrase);
      used++;
      busyUntil = from + length;
      break;
    }
  }
  return { placed, used };

  /** The line's phrase sung from `from`, or undefined when a note has no pitch that fits. */
  function phraseAt(from: number): Placed[] | undefined {
    const syl = lines[(next + used) % lines.length]!;
    const phrase: Placed[] = [];
    let prev: number | undefined;
    for (const [k, s] of syl.entries()) {
      const start = from + k * SYLLABLE_BEATS;
      const duration = k === syl.length - 1 ? LAST_BEATS : SYLLABLE_BEATS;
      const pcs = chordAt(section, start);
      const under = sounding(start, duration);
      const floor = Math.max(lo, ...under.map((n) => n.midi + 3));
      const allowed: number[] = [];
      for (let m = floor; m <= hi; m++) {
        if (!pcs.includes(((m % 12) + 12) % 12)) continue;
        if (under.every((n) => CONSONANT.has(m - n.midi))) allowed.push(m);
      }
      if (allowed.length === 0) return undefined;
      const aim = prev ?? (before(start)?.midi ?? lo) + AIM_ABOVE;
      const midi = allowed.reduce((best, m) => (Math.abs(m - aim) < Math.abs(best - aim) ? m : best));
      phrase.push({ start, duration, midi, syllable: s, last: k === syl.length - 1 });
      prev = midi;
    }
    return phrase;
  }
}

/**
 * The song with its ad-libs written: the "Ad-libs" lane (a vocal lane, as "Backing vocals 1") in the sections chosen,
 * replacing any before, and how they were made kept in the generator params. `empty`: the chosen sections where no
 * phrase fitted. A section the lead does not sing, or an unknown word, is refused.
 */
export function writeAdlibs(song: Song, input: AdlibsSettings): { song: Song; empty: string[] } {
  const settings = AdlibsSettingsSchema.parse(input);
  for (const name of settings.sections) {
    if (!song.songStructure.some((s) => s.name === name)) throw new TrackEditError(400, 'unknown_section', `The song has no section "${name}".`);
    if (leadSungNotes(song, name).notes.length === 0) throw new TrackEditError(400, 'not_sung', `The lead does not sing in ${name}: ad-libs go where it sings.`);
  }
  const lines = settings.lines.map(lineSyllables);
  const rng = createRng(`${String(song.generator?.seed ?? '')}/adlibs/${settings.take}`);
  const base = removeAdlibs(song);
  const order = base.songStructure.map((s) => s.name).filter((n) => settings.sections.includes(n));
  // built loosely, then checked whole by parseSong
  const arrangement: Record<string, unknown> = { ...base.arrangement };
  const empty: string[] = [];
  let next = 0;
  for (const name of order) {
    const { placed, used } = sectionPhrases(base, name, lines, next, rng);
    next += used;
    if (placed.length === 0) {
      empty.push(name);
      continue;
    }
    const section = base.songStructure.find((s) => s.name === name)!;
    const bars: { notes: Record<string, unknown[]> }[] = section.bars.map(() => ({ notes: {} }));
    for (const p of placed) {
      const bar = Math.floor(p.start / 4 + EPS);
      (bars[bar]!.notes[beatKey(p.start - bar * 4)] ??= []).push({
        type: 'vocalNote',
        note: p.midi,
        duration: p.duration,
        fullWord: p.syllable.fullWord,
        vocaloidPhonemes: [...p.syllable.phonemes],
        ...(p.last ? { endOfPhrase: true } : {}),
      });
    }
    const a = base.arrangement[name]!;
    arrangement[name] = { ...a, instruments: { ...a.instruments, [ADLIBS_TRACK]: true }, overrides: { ...a.overrides, [ADLIBS_TRACK]: { bars } } };
  }
  const block = base.generator!.params as Record<string, unknown> & { params?: Record<string, unknown> };
  const out = {
    ...base,
    arrangement,
    instrumentDefinitions: [...base.instrumentDefinitions, { id: 'dev-vocal-adlibs', instrumentGroup: 'Vocal', lowLevelType: 'Vocal', name: ADLIBS_TRACK, shortName: 'Ad-libs', type: 'VocaloidPlaceholder' }],
    generator: { ...base.generator!, params: { ...block, params: { ...(block.params ?? {}), [ADLIBS_PARAM]: settings } } },
  };
  return { song: parseSong(out), empty };
}

/** The song without its ad-libs: the lane, its definition, how they were made and their sung takes. */
export function removeAdlibs(song: Song): Song {
  const arrangement = Object.fromEntries(
    Object.entries(song.arrangement).map(([name, a]) => {
      const { [ADLIBS_TRACK]: _o, ...overrides } = a.overrides;
      const { [ADLIBS_TRACK]: _i, ...instruments } = a.instruments;
      return [name, { ...a, overrides, instruments }];
    }),
  );
  const block = song.generator?.params as (Record<string, unknown> & { params?: Record<string, unknown> }) | undefined;
  const inner = { ...(block?.params ?? {}) };
  delete inner[ADLIBS_PARAM];
  return {
    ...song,
    arrangement,
    instrumentDefinitions: song.instrumentDefinitions.filter((d) => d.name !== ADLIBS_TRACK),
    aiArtifacts: song.aiArtifacts.filter((a) => !((SUNG_TAKE_KINDS as readonly string[]).includes(a.kind) && a.attachedTo.scope === 'segment' && a.attachedTo.instrument === ADLIBS_TRACK)),
    ...(song.generator && block ? { generator: { ...song.generator, params: { ...block, params: inner } } } : {}),
  };
}

/** The song with these ad-lib takes (sung by "Sing ad-libs") replacing the Ad-libs takes of their sections; the other
 *  takes stay. A take for another track is refused. */
export function applyAdlibTakes(song: Song, takes: readonly SungTake[]): Song {
  for (const t of takes) {
    if (t.track !== ADLIBS_TRACK) throw new Error(`applyAdlibTakes: a take of ${t.track} in ${t.segment}: only ${ADLIBS_TRACK} takes go here`);
  }
  const segments = new Set(takes.map((t) => t.segment));
  const replaced = (a: AIArtifact) =>
    (SUNG_TAKE_KINDS as readonly string[]).includes(a.kind) && a.attachedTo.scope === 'segment' && a.attachedTo.instrument === ADLIBS_TRACK && segments.has(a.attachedTo.segment);
  return parseSong({ ...song, aiArtifacts: [...song.aiArtifacts.filter((a) => !replaced(a)), ...takes.map((t) => takeArtifact(song, t))] });
}

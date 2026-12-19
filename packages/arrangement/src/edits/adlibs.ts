// Ad-libs sung by SoulX (docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md): the phrases the app writes on the
// "Ad-libs" vocal lane, and how they were made (generator param `adlibs`, for Edit ad-libs).
//
// Owner 2026-12-13: "Ad-libs should generally overlap with the singing voice, not just sing in the breaks. The melody
// needs to work with the main melody of course." and later "the ad libs need to sing over the whole melody not just in
// breaks. If there's not enough words, we need to repeat them." So the phrases follow one another through the lead's
// melody, the lines repeated in turn. Every ad-lib note is a note of every chord it sounds over, in the ad-lib singer's
// range, and a third, fifth, sixth or octave above every lead note sounding with it (owner: "higher rather than lower").

import { createRng, parseChord, type Rng } from '@casperaki/music-theory';
import { ADLIBS_PARAM, ADLIBS_TRACK, adlibsOf, AdlibsSettingsSchema, beatsPerBar, beatsPerPulse, chordAtBeat, currentLines, FOUR_FOUR, leadSungNotes, parseSong, SUNG_TAKE_KINDS, timeSignatureOf, type AdlibsSettings, type AIArtifact, type Song, type TimeSignature } from '@casperaki/song-schema';

import { TrackEditError } from './track-edits.js';
import { takeArtifact, type SungTake } from './vocal-edits.js';
import { beatKey, pronounceLine, syllablesForNotes, wordsOf } from '../vocals/written-lyrics.js';

/** Semitones above a lead note an ad-lib note may sound: thirds, fifths, sixths, octaves and compound thirds. */
const CONSONANT = new Set([3, 4, 7, 8, 9, 12, 15, 16]);
/** The first phrase starts this many beats after the lead's first word, so the word is heard first. */
const AFTER_WORD = 0.5;
/** The last phrase may run this many beats past the end of the lead's last note. */
const SLOT_SPILL = 0.5;
/** The gaps (beats) between one phrase and the next; each drawn from these. */
const GAPS = [0.5, 1];
/** Each syllable's length (beats), the last one's. */
const SYLLABLE_BEATS = 0.5;
const LAST_BEATS = 1;
/** A phrase's first note aims this many semitones above (a third) the lead note before it. */
const AIM_ABOVE = 4;
/** The ad-lib singer's range (MIDI, inclusive), from their voice (the brain measures it on their reference). */
export interface AdlibRange {
  readonly low: number;
  readonly high: number;
}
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

/** The pitch classes in every chord sounding from `start` for `duration` beats (from the section start, in the metre
 *  `ts`: a chord a pulse): a held note must fit each chord it lasts into, not only the one it starts on. */
function chordsOver(ts: TimeSignature, section: Song['songStructure'][number], start: number, duration: number): number[] {
  const per = beatsPerBar(ts);
  const pulse = beatsPerPulse(ts);
  let pcs: number[] | undefined;
  // Pulses line up with bar lines in every metre (a bar is a whole number of them), so pulse k starts at k * pulse.
  for (let k = Math.floor(start / pulse + EPS); k * pulse < start + duration - EPS; k++) {
    const b = k * pulse;
    const bar = Math.floor(b / per + EPS);
    const chords = section.bars[bar]?.chords;
    const inBar = b - bar * per;
    const chord = chords && (ts === FOUR_FOUR ? inBar < chords.length : chords.length > 0) ? chordAtBeat(ts, chords, inBar) : undefined;
    if (chord === undefined) throw new Error(`writeAdlibs: ${section.name} has no chord at beat ${b}`);
    const c = parseChord(chord);
    const here = c.intervals.map((i) => (c.root + i) % 12);
    pcs = pcs === undefined ? here : pcs.filter((p) => here.includes(p));
  }
  if (pcs === undefined) throw new Error(`writeAdlibs: a note of no length at beat ${start} in ${section.name}`);
  return pcs;
}

/** A line's length sung as a phrase (beats). */
const phraseLength = (syl: readonly Syllable[]) => SYLLABLE_BEATS * (syl.length - 1) + LAST_BEATS;

/** One section's phrases: the lines placed from `next` on; how many lines it placed. */
function sectionPhrases(song: Song, name: string, lines: readonly Syllable[][], next: number, rng: Rng, range: AdlibRange): { placed: Placed[]; used: number } {
  const section = song.songStructure.find((s) => s.name === name)!;
  const lead = leadSungNotes(song, name).notes;
  const end = section.bars.length * beatsPerBar(timeSignatureOf(song));
  // Owner 2026-12-13: "the ad libs need to sing over the whole melody not just in breaks. If there's not enough
  // words, we need to repeat them." So the phrases follow one another from half a beat after the lead's first word to
  // the end of its last line (or the section's end), the lines over and over in turn, a short gap between phrases
  // (drawn per take); a phrase that would fall wholly in a rest waits for the lead's next word. Where no pitch fits (no consonant note in the chord and the singer's range), the phrase waits
  // half a beat and tries again.
  const sounding = (t: number, d: number) => lead.filter((n) => n.start < t + d - EPS && t < n.start + n.duration - EPS);
  const before = (t: number) => [...lead].reverse().find((n) => n.start <= t + EPS);
  const placed: Placed[] = [];
  let used = 0;
  if (lead.length === 0) return { placed, used };
  const last = lead.at(-1)!;
  const until = Math.min(end, last.start + last.duration + SLOT_SPILL);
  let from = lead[0]!.start + AFTER_WORD;
  for (;;) {
    const first = lines[(next + used) % lines.length]!;
    if (from + phraseLength(first) > until + EPS) break;
    // a phrase wholly in a rest of the lead waits for its next word: the ad-libs go with the singing
    if (sounding(from, phraseLength(first)).length === 0) {
      const nextWord = lead.find((n) => n.start > from + EPS);
      if (nextWord === undefined) break;
      from = nextWord.start + AFTER_WORD;
      continue;
    }
    // the next line in turn, or when no pitch fits it here, the first of the following lines that fits
    let sung: { phrase: Placed[]; skip: number } | undefined;
    for (let k = 0; k < lines.length && sung === undefined; k++) {
      const syl = lines[(next + used + k) % lines.length]!;
      if (from + phraseLength(syl) > until + EPS) continue;
      const phrase = phraseAt(syl, from);
      if (phrase !== undefined) sung = { phrase, skip: k };
    }
    if (sung === undefined) {
      from += SYLLABLE_BEATS;
      continue;
    }
    placed.push(...sung.phrase);
    used += sung.skip + 1;
    const ends = sung.phrase.at(-1)!.start + sung.phrase.at(-1)!.duration;
    // the shortest gap when the lead is singing right after the phrase, so the ad-libs stay with it
    const gap = GAPS[rng.int(0, GAPS.length - 1)]!;
    from = ends + (sounding(ends, SYLLABLE_BEATS).length > 0 ? GAPS[0]! : gap);
  }
  return { placed, used };

  /** The line's phrase sung from `from`, above the lead (a third, fifth, sixth or octave over every lead note sounding
   *  with it; owner 2026-12-13: "higher rather than lower"); undefined when that does not fit the singer's range or the
   *  chords. */
  function phraseAt(syl: readonly Syllable[], from: number): Placed[] | undefined {
    const phrase: Placed[] = [];
    const leadBefore = before(from);
    if (leadBefore === undefined) throw new Error(`writeAdlibs: a phrase in ${name} at beat ${from}, before the lead's first note`);
    let aim = leadBefore.midi + AIM_ABOVE;
    for (const [k, s] of syl.entries()) {
      const start = from + k * SYLLABLE_BEATS;
      const duration = k === syl.length - 1 ? LAST_BEATS : SYLLABLE_BEATS;
      const pcs = chordsOver(timeSignatureOf(song), section, start, duration);
      const under = sounding(start, duration);
      const allowed: number[] = [];
      for (let m = range.low; m <= range.high; m++) {
        if (!pcs.includes(((m % 12) + 12) % 12)) continue;
        if (under.every((n) => CONSONANT.has(m - n.midi))) allowed.push(m);
      }
      if (allowed.length === 0) return undefined;
      const midi = allowed.reduce((best, m) => (Math.abs(m - aim) < Math.abs(best - aim) ? m : best));
      phrase.push({ start, duration, midi, syllable: s, last: k === syl.length - 1 });
      aim = midi;
    }
    return phrase;
  }
}

/**
 * The song with its ad-libs written: the "Ad-libs" lane (a vocal lane, as "Backing vocals 1") in the sections chosen,
 * replacing any before, and how they were made kept in the generator params. `empty`: the chosen sections where no
 * phrase fitted. A section the lead does not sing, or an unknown word, is refused.
 */
export function writeAdlibs(song: Song, input: AdlibsSettings, range: AdlibRange): { song: Song; empty: string[] } {
  if (!(Number.isInteger(range.low) && Number.isInteger(range.high) && range.low < range.high)) throw new Error(`writeAdlibs: the singer's range ${range.low}..${range.high} is not a range of MIDI notes`);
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
  const per = beatsPerBar(timeSignatureOf(base));
  let next = 0;
  for (const name of order) {
    const { placed, used } = sectionPhrases(base, name, lines, next, rng, range);
    next += used;
    if (placed.length === 0) {
      empty.push(name);
      continue;
    }
    const section = base.songStructure.find((s) => s.name === name)!;
    const bars: { notes: Record<string, unknown[]> }[] = section.bars.map(() => ({ notes: {} }));
    for (const p of placed) {
      const bar = Math.floor(p.start / per + EPS);
      (bars[bar]!.notes[beatKey(p.start - bar * per)] ??= []).push({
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

/**
 * The song without its ad-libs: the lane, its definition, how they were made and every clip on the Ad-libs track (sung
 * takes, and old ACE ad-libs clips). With `sections`, only there: the other sections keep theirs, and the ad-libs
 * settings lose those sections (all of them gone: nothing of the ad-libs is left).
 */
export function removeAdlibs(song: Song, sections?: readonly string[]): Song {
  const settings = adlibsOf(song);
  const left = sections === undefined || settings === undefined ? [] : settings.sections.filter((n) => !sections.includes(n));
  const from = (name: string) => sections === undefined || left.length === 0 || sections.includes(name);
  const arrangement = Object.fromEntries(
    Object.entries(song.arrangement).map(([name, a]) => {
      if (!from(name)) return [name, a];
      const { [ADLIBS_TRACK]: _o, ...overrides } = a.overrides;
      const { [ADLIBS_TRACK]: _i, ...instruments } = a.instruments;
      return [name, { ...a, overrides, instruments }];
    }),
  );
  const aiArtifacts = song.aiArtifacts.filter((a) => !(a.attachedTo.scope === 'segment' && a.attachedTo.instrument === ADLIBS_TRACK && from(a.attachedTo.segment)));
  const block = song.generator?.params as (Record<string, unknown> & { params?: Record<string, unknown> }) | undefined;
  const inner = { ...(block?.params ?? {}) };
  if (left.length === 0) delete inner[ADLIBS_PARAM];
  else inner[ADLIBS_PARAM] = { ...settings!, sections: left };
  return parseSong({
    ...song,
    arrangement,
    instrumentDefinitions: left.length === 0 ? song.instrumentDefinitions.filter((d) => d.name !== ADLIBS_TRACK) : song.instrumentDefinitions,
    aiArtifacts,
    ...(song.generator && block ? { generator: { ...song.generator, params: { ...block, params: inner } } } : {}),
  });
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

// Vocal chops in the drop (EDM, Bubblegum; owner 2026-12-02: "vocal chops in the drop" over the drops of both reference
// songs, "please go ahead", and "the vocal chops track should be visible in the app, too"). After Sing, the syllables
// two held words of the sung chorus are cut from its take (a section's own chops may sing a line's held syllables in
// order instead: chopSyllables), each re-pitched to the chord under it (by playing it faster or
// slower, the classic pitched-chop sound) and laid out in a club rhythm over every drop. The result is one clip on a
// "Vocal chops" track (an uploaded-track artifact: the app shows, mutes, moves and mixes it like one), from the first
// drop's start to the last drop's end, silent between drops. Sing makes it again whenever it runs (the chorus take
// may have changed); a song whose genre has no drop, or whose chorus is not sung yet, gets none.

import { createHash } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { addUserAudioTrack, deleteUserAudioTrack, generatorParams } from '@casperaki/arrangement';
import { createRng, parseChord, parseKey, scalePitchClasses, type Rng } from '@casperaki/music-theory';
import { beatsPerBar, beatsPerPulse, CHOP_ECHO_BEATS, chopOverlaps, ChopOnClipSchema, ChopOptionsSchema, generationRecipe, isTakeFresh, type ChopOptions, LufsSchema, sectionStartSec, Sha256Schema, timeSignatureOf, userAudioTracks, type AIArtifact, type Song } from '@casperaki/song-schema';
import { linesOf, TAKE_DELAY_MS } from '@casperaki/song-schema/vocal-fx-moments';

import { integratedLoudness } from '../audio/loudness.js';

/** The track the chops play on. */
export const VOCAL_CHOPS_TRACK = 'Vocal chops';

export const DropChopsSchema = z
  // chops: the single chops on the clip (renderChops), for the track to draw and edit one by one; absent in Sing
  // results stored before 2026-12-13
  .object({ sha256: Sha256Schema, durationSeconds: z.number().positive(), lufs: LufsSchema, startSec: z.number().min(0), chops: z.array(ChopOnClipSchema).optional() })
  .strict();
export type DropChops = z.infer<typeof DropChopsSchema>;

const RATE = 44100;
/** The riff's grid: sixteenths, four a beat (a bar holds 16 of them in common time, 12 in three-four and six-eight). */
const STEPS_PER_BEAT = 4;
/** The riffs below are written over two common-time bars of 16 sixteenths. */
const RIFF_BAR_STEPS = 16;
const ATTACK_SEC = 0.003;
const RELEASE_SEC = 0.02;
/** The chops peak here (linear, before the mix). */
const PEAK = 0.7;

// Measured on Kygo & Selena Gomez "It Ain't Me" (owner 2026-12-03: "they do a bit more than just the chops, they have
// some further processing"): the chops are a riff of their own, not chord stabs: 2 bars of four neighbouring scale
// notes in the singer's range, entering on the "and" of beats 1, 3 and 4 (16ths 2, 10, 14) with 16th pickups, held
// legato to the next note; a beat gate cuts every beat by about 18 dB for one 16th (30 ms ramps); now and then a short
// blip an octave up; a short wide ambience 15-20 dB under the centred dry chops, no long tail.

/** Riff onsets over two bars (16th steps, 0-31). One per song. */
const RIFFS: readonly (readonly number[])[] = [
  [2, 10, 14, 18, 26, 30], // measured
  [2, 3, 10, 14, 18, 26, 28, 30],
  [2, 10, 12, 13, 14, 18, 26, 30],
  [2, 10, 14, 18, 19, 26, 29, 30],
];
/** The simpler rhythms' onsets over two bars (16th steps): every beat, or beats 1 and 3. */
const SIMPLE_RHYTHMS = { beats: [0, 4, 8, 12, 16, 20, 24, 28], halves: [0, 8, 16, 24] } as const;
/** A riff written over two common-time bars (`onsets`, sixteenths 0 to 31) in bars of `stepsPerBar` sixteenths: each
 *  bar keeps the onsets that fall inside it (a three-four bar of 12 drops those on beat 4). In common time the riff is
 *  as written. */
export function riffInMetre(stepsPerBar: number, onsets: readonly number[]): number[] {
  if (!Number.isInteger(stepsPerBar) || stepsPerBar < 1 || stepsPerBar > RIFF_BAR_STEPS) throw new Error(`riffInMetre: a bar of ${stepsPerBar} sixteenths`);
  return onsets.filter((o) => o % RIFF_BAR_STEPS < stepsPerBar).map((o) => Math.floor(o / RIFF_BAR_STEPS) * stepsPerBar + (o % RIFF_BAR_STEPS));
}
/** The beat gate: depth, length (beats) and ramp. */
const GATE_DB = -18;
const GATE_BEATS = 0.25;
const GATE_RAMP_SEC = 0.025;
/** A blip an octave up before a held note, in this share of riffs; its length (seconds). */
const BLIP_SHARE = 0.4;
const BLIP_SEC = 0.13;
/** The ambience: its level under the dry chops (measured 15-20 dB under the notes, but the reference spreads much wider
 *  overall, side 5-7.5 dB under the middle; 10 dB brings ours closer) and its decay time (seconds to -60 dB). */
const WET_DB = -10;
const WET_RT60 = 0.38;

interface Syllable {
  /** Where it starts in the take (seconds) and how long it is sung (seconds). */
  readonly fromSec: number;
  readonly lengthSec: number;
  readonly midi: number;
  readonly word: string;
  /** Of it, the lead-in before the word's beat (seconds in the take; withConsonants): the chop is placed that much
   *  before its beat, so the word lands on it. */
  readonly preSec?: number;
}

/** The playing lead takes of the song's sections (segment → take). */
function leadTakes(song: Song): Map<string, AIArtifact> {
  const out = new Map<string, AIArtifact>();
  for (const a of song.aiArtifacts) {
    if (a.kind !== 'soulx-vocal' || a.attachedTo.scope !== 'segment' || a.attachedTo.instrument !== 'Vocal') continue;
    if (a.muted === true || !isTakeFresh(song, a)) continue;
    out.set(a.attachedTo.segment, a);
  }
  return out;
}

/** The section type of the song's drop: its generation recipe's (songs made before EDM's club rules have none). A song
 *  without a genre has none. */
export function dropOf(song: Song): string | undefined {
  if (song.genre === undefined) return undefined;
  return generationRecipe(song.genre, generatorParams(song).params)?.drop?.sectionType;
}

const typeOf = (name: string) => /^[A-Za-z]+/u.exec(name)?.[0] ?? name;

/** Which syllables the chops sing (owner 2026-12-13, chosen in the Vocal chops dialog): 'line', the held syllables of
 *  one line in the order sung, so the words can just be guessed (as in "It Ain't Me"); 'pair', two held words
 *  alternating (the drop chops' way since 2026-12-03). */
export type ChopSyllables = 'line' | 'pair';
export const CHOP_SYLLABLES = ['line', 'pair'] as const;

/** Syllables held at least this long (beats) can be chopped: shorter ones make clipped blips. */
const MIN_SYLLABLE_BEATS = 0.4;
/** 'pair': the chops alternate between this many syllables (measured: two takes per pitch, reused within a phrase). */
const PAIR = 2;

/** A held syllable of a sung section (one that can be chopped), in sung order, with its line (0-based) and length. */
export interface HeldSyllable extends Syllable {
  readonly line: number;
  readonly beats: number;
  /** Where the sung note before it ends and the one after it starts, in the take (seconds), short notes too; none at
   *  the section's edges. A chop's consonant margins stop there (withConsonants). */
  readonly prevEndSec?: number;
  readonly nextStartSec?: number;
  /** How long before its beat the next sung word's first sound starts (consonantLeadSec). */
  readonly nextLeadSec?: number;
}

/** Every held syllable (sung at least MIN_SYLLABLE_BEATS) of the sung section `segment`, in sung order. */
export function heldSyllables(song: Song, segment: string): HeldSyllable[] {
  const spb = 60 / song.bpm;
  const delay = TAKE_DELAY_MS / 1000;
  // every sung note of the section in order, held or not: the neighbours of the held ones
  const sung = linesOf(song)
    .filter((l) => l.segment === segment)
    .flatMap((line, k) => line.notes.map((n, i) => ({ n, k, beats: line.sungEnds[i]! - n.start })));
  return sung.flatMap(({ n, k, beats }, j) => {
    const word = (n.word ?? '').replace(/[^A-Za-z']/gu, '');
    if (beats < MIN_SYLLABLE_BEATS || !word) return [];
    const prev = sung[j - 1];
    const next = sung[j + 1];
    return [
      {
        fromSec: n.start * spb + delay,
        lengthSec: beats * spb,
        midi: n.midi,
        word,
        line: k,
        beats,
        ...(prev ? { prevEndSec: (prev.n.start + prev.beats) * spb + delay } : {}),
        ...(next ? { nextStartSec: next.n.start * spb + delay, nextLeadSec: consonantLeadSec(next.n.phonemes ?? []) } : {}),
      },
    ];
  });
}

/** The held syllables (indexes into heldSyllables) a style picks (ChopSyllables), the song title's words first (a song
 *  may have no title). 'line': every held syllable of the line holding most title words (else of the line with most
 *  held syllables), in order; 'pair': the two best held words (title words, then the longest), distinct. */
export function chopPreset(song: Song, held: readonly HeldSyllable[], style: ChopSyllables): number[] {
  const titleWords = new Set((song.title ?? '').toLowerCase().split(/[^a-z']+/u).filter(Boolean));
  const titled = (x: HeldSyllable) => titleWords.has(x.word.toLowerCase());
  if (style === 'line') {
    const lines = [...new Set(held.map((x) => x.line))];
    const score = (line: number) => {
      const xs = held.filter((x) => x.line === line);
      return xs.filter(titled).length * 1000 + xs.length;
    };
    const best = lines.reduce<number | undefined>((a, l) => (a === undefined || score(l) > score(a) ? l : a), undefined);
    return best === undefined ? [] : held.flatMap((x, i) => (x.line === best ? [i] : []));
  }
  const out: number[] = [];
  const ranked = held.map((x, i) => ({ x, i })).sort((a, b) => (titled(b.x) ? 10 : 0) + b.x.beats - ((titled(a.x) ? 10 : 0) + a.x.beats));
  for (const { x, i } of ranked) {
    if (out.length >= PAIR) break;
    if (!out.some((o) => held[o]!.word.toLowerCase() === x.word.toLowerCase())) out.push(i);
  }
  return out;
}

/** The syllables to chop from a sung section in a style (chopPreset over heldSyllables). */
export function chopSyllables(song: Song, segment: string, style: ChopSyllables): Syllable[] {
  const held = heldSyllables(song, segment);
  return chopPreset(song, held, style).map((i) => held[i]!);
}

/** A chop takes this much of the take before its syllable's written start (its first consonant, sung before the
 *  beat) and after its written end (its last consonant): owner 2026-12-13, "was" and "boss" of "If I was boss" came out
 *  short and hardly audible ("extend the chops a bit to pick up the consonants"). The chop is placed CHOP_PRE_SEC
 *  early, so its vowel stays on the beat. */
export const CHOP_PRE_SEC = 0.06;
export const CHOP_POST_SEC = 0.12;

/** How long a sung consonant takes, by kind (seconds): a stop's burst is short, a nasal, liquid or glide a little
 *  longer, a hiss (fricative or affricate) longest. Estimates, not measured on the takes. */
const CONSONANT_SEC = { stop: 0.02, voiced: 0.035, breath: 0.04, hiss: 0.07 } as const;
const STOPS = new Set(['p', 'b', 't', 'd', 'k', 'g']);
const HISSES = new Set(['s', 'z', 'sh', 'zh', 'f', 'v', 'th', 'dh', 'ch', 'jh']);
/** The longest lead of consonants before a vowel (a cluster like "str"). */
const MAX_LEAD_SEC = 0.12;

/** How long before its beat a sung word's first sound starts: its consonants before the first vowel (Vocaloid
 *  phonemes; vowels carry a stress digit), sung ahead so the vowel lands on the beat. 0 for a word starting on a vowel. */
export function consonantLeadSec(phonemes: readonly string[]): number {
  let sec = 0;
  for (const p of phonemes) {
    if (/\d/u.test(p)) break;
    sec += STOPS.has(p) ? CONSONANT_SEC.stop : HISSES.has(p) ? CONSONANT_SEC.hiss : p === 'hh' ? CONSONANT_SEC.breath : CONSONANT_SEC.voiced;
  }
  return Math.min(MAX_LEAD_SEC, sec);
}

/** A held syllable with its consonants: up to CHOP_PRE_SEC earlier and CHOP_POST_SEC longer, never into the sung
 *  word before it (not before its end) or after it (not past where its first sound starts: consonantLeadSec before
 *  its beat; CHOP_PRE_SEC when its phonemes are not known): owner 2026-12-13, "the" sung straight into "shots" took the start of "shots" along, heard twice ("dirty chops"). */
export function withConsonants(s: Syllable & { readonly prevEndSec?: number; readonly nextStartSec?: number; readonly nextLeadSec?: number }): Syllable {
  const pre = Math.max(0, Math.min(CHOP_PRE_SEC, s.fromSec, s.prevEndSec === undefined ? Infinity : s.fromSec - s.prevEndSec));
  const end = s.fromSec + s.lengthSec;
  // where the next word's first sound starts (owner 2026-12-13: "extend until the next phoneme")
  const nextSound = s.nextStartSec === undefined ? undefined : s.nextStartSec - (s.nextLeadSec ?? CHOP_PRE_SEC);
  const post = Math.max(0, Math.min(CHOP_POST_SEC, nextSound === undefined ? Infinity : nextSound - end));
  const cut = nextSound === undefined ? 0 : Math.max(0, end - nextSound);
  return { fromSec: s.fromSec - pre, lengthSec: s.lengthSec + pre + post - cut, midi: s.midi, word: s.word, preSec: pre };
}

/** A 16-bit PCM WAV's samples as floats (first channel). */
function readWav(buf: Buffer): Float32Array {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('dropChops: the take is not a WAV file');
  let p = 12;
  let channels = 0;
  let bits = 0;
  while (p + 8 <= buf.length) {
    const id = buf.toString('ascii', p, p + 4);
    const size = buf.readUInt32LE(p + 4);
    if (id === 'fmt ') {
      channels = buf.readUInt16LE(p + 10);
      bits = buf.readUInt16LE(p + 22);
    } else if (id === 'data') {
      if (bits !== 16 || channels < 1) throw new Error(`dropChops: the take must be 16-bit PCM (got ${bits} bits, ${channels} channels)`);
      const frames = Math.floor(size / (2 * channels));
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i++) out[i] = buf.readInt16LE(p + 8 + i * 2 * channels) / 32768;
      return out;
    }
    p += 8 + size + (size % 2);
  }
  throw new Error('dropChops: the take WAV has no data');
}

/** Interleaved samples as a 16-bit PCM WAV of `channels` channels. */
function writeWav(samples: Float32Array, channels: number): Buffer {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write('WAVEfmt ', 8, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(RATE, 24);
  buf.writeUInt32LE(RATE * 2 * channels, 28);
  buf.writeUInt16LE(2 * channels, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i]! * 32767))), 44 + i * 2);
  return buf;
}

/** Adds one chop: the syllable played at `ratio` speed (its pitch moved by the same), `lengthSec` long, at `atSec`. */
function addChop(out: Float32Array, take: Float32Array, s: Syllable, ratio: number, atSec: number, lengthSec: number): void {
  const n = Math.min(Math.round(lengthSec * RATE), Math.floor((s.lengthSec * RATE) / ratio));
  const at = Math.round(atSec * RATE);
  const from = s.fromSec * RATE;
  const attack = ATTACK_SEC * RATE;
  const release = RELEASE_SEC * RATE;
  for (let i = 0; i < n && at + i < out.length; i++) {
    const x = from + i * ratio;
    const k = Math.floor(x);
    if (k + 1 >= take.length) break;
    const v = take[k]! + (take[k + 1]! - take[k]!) * (x - k);
    const env = Math.min(1, i / attack, (n - i) / release);
    out[at + i]! += v * env;
  }
}

/** The riff's four notes (MIDI): neighbouring notes of the song's scale around the syllables' sung pitch. */
export function riffNotes(key: string, around: number): number[] {
  const pcs = scalePitchClasses(parseKey(key));
  const inScale = (m: number) => pcs.includes(((m % 12) + 12) % 12);
  let centre = around;
  while (!inScale(centre)) centre--;
  const notes = [centre];
  for (let m = centre - 1; notes.length < 2; m--) if (inScale(m)) notes.unshift(m);
  for (let m = centre + 1; notes.length < 4; m++) if (inScale(m)) notes.push(m);
  return notes;
}

/** `midi` moved to the nearest note of `chord` (a chord symbol); a tie goes down. */
export function nearestChordNote(midi: number, chord: string): number {
  const c = parseChord(chord);
  const pcs = c.intervals.map((i) => (c.root + i) % 12);
  for (let d = 0; d <= 6; d++) {
    for (const m of [midi - d, midi + d]) if (pcs.includes(((m % 12) + 12) % 12)) return m;
  }
  throw new Error(`nearestChordNote: the chord ${chord} has no note within a tritone of ${midi}`);
}

/** A riff's pitches (indexes into its four notes), one per onset: mostly steps between neighbours, held notes and
 *  repeats now and then; it starts on the second or third note and ends on the second. */
function riffMelody(rng: Rng, onsets: number): number[] {
  const out = [rng.pick([1, 2])];
  for (let i = 1; i < onsets - 1; i++) {
    const prev = out[i - 1]!;
    const options = [prev - 1, prev, prev + 1, prev + 2].filter((x) => x >= 0 && x <= 3);
    out.push(rng.pickWeighted(options, options.map((x) => (x === prev ? 1 : Math.abs(x - prev) === 1 ? 3 : 1))));
  }
  out.push(1);
  return out;
}

/** The beat gate: every beat cut by GATE_DB for GATE_BEATS, with short ramps. */
export function gate(out: Float32Array, spb: number, offsetSec: number): void {
  const low = 10 ** (GATE_DB / 20);
  const ramp = GATE_RAMP_SEC * RATE;
  const hold = GATE_BEATS * spb * RATE;
  const beat = spb * RATE;
  const offset = offsetSec * RATE;
  for (let i = 0; i < out.length; i++) {
    const t = (((i + offset) % beat) + beat) % beat;
    const down = t < ramp ? t / ramp : t < hold ? 1 : t < hold + ramp ? 1 - (t - hold) / ramp : 0;
    out[i]! *= 1 - down * (1 - low);
  }
}

/** A short stereo ambience of `dry` (two sets of comb and allpass filters, as Freeverb, tuned apart per side). */
function ambience(dry: Float32Array, side: 0 | 1): Float32Array {
  // Each side its own delays, so the two reverbs do not match and the ambience spreads wide.
  const combs = side === 0 ? [1116, 1277, 1422, 1557] : [1188, 1356, 1491, 1617];
  const allpasses = side === 0 ? [556, 341] : [441, 225];
  const out = new Float32Array(dry.length);
  for (const d of combs) {
    const g = 10 ** ((-3 * d) / RATE / WET_RT60);
    const buf = new Float32Array(d);
    let p = 0;
    let lp = 0;
    for (let i = 0; i < dry.length; i++) {
      const y = buf[p]!;
      lp = y * 0.7 + lp * 0.3;
      buf[p] = dry[i]! + lp * g;
      out[i]! += y / combs.length;
      p = (p + 1) % d;
    }
  }
  for (const d of allpasses) {
    const buf = new Float32Array(d);
    let p = 0;
    for (let i = 0; i < out.length; i++) {
      const b = buf[p]!;
      const x = out[i]!;
      buf[p] = x + b * 0.5;
      out[i] = b - x;
      p = (p + 1) % d;
    }
  }
  return out;
}

export { ChopOptionsSchema, type ChopOptions };

/** The drop chops' way (as before the dialog): the pair, the song's riff, stutter, some blips, no filter. */
const DROP_OPTIONS = { variation: 0, stutter: true, blips: 'some', lowpassHz: null, delay: null, gapsOnly: false, fifth: 0, notes: 'scale', rhythm: 'riff' } as const;

/** A 12 dB/octave low-pass (RBJ biquad, Q 0.707) over `x`, in place. */
/** The chops' Low-pass choice: 4, 2 and 1 kHz take the edge off (12 dB an octave); 500 and 250 Hz are the muffled,
 *  through-the-wall sound (owner 2026-12-13: "a true low-pass filter effect"), the filter run twice (24 dB an octave). */
export function chopsLowpass(x: Float32Array, hz: number): void {
  lowpass(x, hz);
  if (hz < 1000) lowpass(x, hz);
}

export function lowpass(x: Float32Array, hz: number): void {
  const w = (2 * Math.PI * hz) / RATE;
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const cos = Math.cos(w);
  const a0 = 1 + alpha;
  const b0 = (1 - cos) / 2 / a0;
  const b1 = (1 - cos) / a0;
  const a1 = (-2 * cos) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    const y = b0 * v + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = v;
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
}

/** The echo (delay option): each repeat this much quieter (linear), this many of them, under the chops by WET; their
 *  highs taken off above ECHO_LOWPASS_HZ so they sit behind the chops. */
const ECHO_FEEDBACK = 0.45;
const ECHO_REPEATS = 6;
const ECHO_WET_DB = -6;
const ECHO_LOWPASS_HZ = 3000;
const ECHO_BEATS = CHOP_ECHO_BEATS;

/** A tempo-synced echo of `dry`, bouncing left and right (the first repeat on the left): the two sides' echoes. */
export function pingPong(dry: Float32Array, spb: number, every: keyof typeof ECHO_BEATS): [Float32Array, Float32Array] {
  const src = dry.slice();
  lowpass(src, ECHO_LOWPASS_HZ);
  const sides: [Float32Array, Float32Array] = [new Float32Array(dry.length), new Float32Array(dry.length)];
  const step = Math.round(ECHO_BEATS[every] * spb * RATE);
  let g = 10 ** (ECHO_WET_DB / 20);
  for (let k = 1; k <= ECHO_REPEATS; k++) {
    const side = sides[(k - 1) % 2]!;
    for (let i = k * step; i < dry.length; i++) side[i]! += src[i - k * step]! * g;
    g *= ECHO_FEEDBACK;
  }
  return sides;
}

/** The fade in and out of the chops around the lead's lines (gapsOnly), seconds. */
const GAP_RAMP_SEC = 0.03;

/** Silences `x` (starting `startSec` into the song) where the section `segment`'s lead sings a line (its first note's
 *  start to its last note's sung end), with short ramps. */
export function silenceUnderLines(x: Float32Array, song: Song, segment: string, startSec: number): void {
  const spb = 60 / song.bpm;
  const at = sectionStartSec(song, segment) - startSec;
  const ramp = Math.round(GAP_RAMP_SEC * RATE);
  for (const line of linesOf(song).filter((l) => l.segment === segment)) {
    const from = Math.round((at + line.notes[0]!.start * spb) * RATE);
    const to = Math.round((at + line.sungEnds.at(-1)! * spb) * RATE);
    for (let i = Math.max(0, from - ramp); i < Math.min(x.length, to + ramp); i++) {
      const g = i < from ? (from - i) / ramp : i >= to ? (i - to) / ramp : 0;
      x[i]! *= g;
    }
  }
}

/** The chops of a song's drops (a stereo WAV from the first drop's start), or why there are none. */
export function renderDropChops(song: Song, take: Float32Array, chorus: string, rng: Rng): { wav: Buffer; startSec: number; frames: number; chops: PlacedChop[] } | string {
  const drop = dropOf(song);
  if (!drop) return 'the genre has no drop';
  const drops = song.songStructure.filter((s) => typeOf(s.name) === drop);
  if (drops.length === 0) return 'the song has no drop';
  const held = heldSyllables(song, chorus);
  const pick = chopPreset(song, held, 'pair');
  if (pick.length === 0) return `${chorus} has no held syllable to chop`;
  return renderChops(song, take, chorus, drops, rng, { pick, ...DROP_OPTIONS });
}

/** Chops of the sung section `chorus` (its take, mono 44.1 kHz) over the sections `drops` (in song order): one clip
 *  from the first one's start to the last one's end, silent between them; or why there are none. */
/** One chop placed on the clip (docs/superpowers/specs/2026-12-13-chop-by-chop-design.md): its key, where it starts in
 *  the clip and how long it is (seconds), its word. */
export interface PlacedChop {
  readonly key: string;
  readonly atSec: number;
  readonly lengthSec: number;
  readonly word: string;
}

export function renderChops(song: Song, take: Float32Array, chorus: string, drops: readonly Song['songStructure'][number][], rng: Rng, opts: ChopOptions): { wav: Buffer; startSec: number; frames: number; chops: PlacedChop[] } | string {
  const held = heldSyllables(song, chorus);
  const missing = opts.pick.find((i) => i >= held.length);
  if (missing !== undefined) throw new Error(`renderChops: ${chorus} has ${held.length} held syllables, no syllable ${missing}`);
  const syl: Syllable[] = opts.pick.map((i) => withConsonants(held[i]!));
  // the same syllables running into the next sung word (their margins whole, past the neighbours: ChopOptions.overlap)
  const sylInto: Syllable[] = opts.pick.map((i) => {
    const { prevEndSec: _p, nextStartSec: _n, nextLeadSec: _l, ...alone } = held[i]!;
    return withConsonants(alone);
  });
  const ts = timeSignatureOf(song);
  const per = beatsPerBar(ts);
  const stepsPerBar = per * STEPS_PER_BEAT;
  const spb = 60 / song.bpm;
  const step = spb / STEPS_PER_BEAT;
  const startSec = sectionStartSec(song, drops[0]!.name);
  const last = drops.at(-1)!;
  const endSec = sectionStartSec(song, last.name) + last.bars.length * per * spb;
  // the whole riff (its level sets the clip's) and the chops kept (not muted or removed: owner 2026-12-13, "remove or
  // mute individual chops"); the riff's draws are the same either way, so every chop keeps its key
  const all = new Float32Array(Math.ceil((endSec - startSec) * RATE));
  const dry = new Float32Array(all.length);
  const off = new Set([...(opts.muted ?? []), ...(opts.removed ?? [])]);
  const removed = new Set(opts.removed ?? []);
  const chops: PlacedChop[] = [];
  const place = (key: string, s: Syllable, ratio: number, atSec: number, lengthSec: number) => {
    addChop(all, take, s, ratio, atSec, lengthSec);
    if (!off.has(key)) addChop(dry, take, s, ratio, atSec, lengthSec);
    if (!removed.has(key)) chops.push({ key, atSec, lengthSec: Math.min(lengthSec, all.length / RATE - atSec), word: s.word });
  };
  // One riff a song (onsets and pitches), its second round with a new ending: a 4-bar phrase.
  // the song's syncopated riff is drawn whatever the rhythm, so the riff's notes stay the same draws
  const drawn = rng.pick(RIFFS);
  const rhythm = opts.rhythm ?? 'riff';
  const onsets: readonly number[] = riffInMetre(stepsPerBar, rhythm === 'riff' ? drawn : SIMPLE_RHYTHMS[rhythm]);
  // a fifth lower or higher: the riff's centre moved by 7 semitones, its notes still the scale's
  const notes = riffNotes(song.key, Math.round(syl.reduce((a, s) => a + s.midi, 0) / syl.length) + 7 * (opts.fifth ?? 0));
  const first = riffMelody(rng, onsets.length);
  // chops made before these were kept: as sung, on scale notes (octave: chops made while it was offered)
  const octave = opts.octave ?? 0;
  const notes_ = opts.notes ?? 'scale';
  const second = [...first.slice(0, -2), ...riffMelody(rng, 3).slice(1)];
  for (const d of drops) {
    const dropStart = sectionStartSec(song, d.name) - startSec;
    for (let bar = 0; bar + 1 < d.bars.length; bar += 2) {
      const melody = (bar / 2) % 2 === 0 ? first : second;
      const at = dropStart + bar * per * spb;
      const blipped = opts.blips === 'every' || (opts.blips === 'some' && rng.next() < BLIP_SHARE);
      const blipBefore = blipped ? rng.int(1, onsets.length - 1) : -1;
      onsets.forEach((o, i) => {
        const next = onsets[i + 1] ?? 2 * stepsPerBar;
        const scaleNote = notes[melody[i]!]!;
        // the chord under the onset (a chord per pulse of the metre), with the riff on chord notes
        const barOf = bar + Math.floor(o / stepsPerBar);
        const chord = d.bars[barOf]?.chords[Math.floor((o % stepsPerBar) / STEPS_PER_BEAT / beatsPerPulse(ts))];
        // chord notes everywhere, or (scale) on the beat only
        const onChord = notes_ === 'chord' || o % STEPS_PER_BEAT === 0;
        if (onChord && chord === undefined) throw new Error(`renderChops: ${d.name} has no chord at bar ${barOf + 1}, step ${o % stepsPerBar}`);
        const target = (onChord ? nearestChordNote(scaleNote, chord!) : scaleNote) + 12 * octave;
        const key = `${d.name}:${bar}:${i}`;
        const s = (chopOverlaps(opts, key) ? sylInto : syl)[i % syl.length]!;
        if (i === blipBefore) {
          const b = syl[(i + 1) % syl.length]!;
          place(`${key}:blip`, b, 2 ** ((target + 12 - b.midi) / 12), at + o * step - BLIP_SEC - 0.02, BLIP_SEC);
        }
        // the word on its beat (owner 2026-12-13: after a rebuild every chop was early, the first late): the chop starts
        // its lead-in before the beat, as played at its pitch; at the riff's start the lead-in is cut short instead
        const ratio = 2 ** ((target - s.midi) / 12);
        const lead = (s.preSec ?? 0) / ratio;
        const from = at + o * step - lead;
        const early = Math.max(0, -from);
        const trimmed = early > 0 ? { ...s, fromSec: s.fromSec + early * ratio, lengthSec: s.lengthSec - early * ratio, preSec: (s.preSec ?? 0) - early * ratio } : s;
        place(key, trimmed, ratio, from + early, (next - o) * step + lead - early);
      });
    }
  }
  // the same processing on both; the kept chops scaled as the whole riff is, so taking one out leaves the rest as loud
  const finish = (x: Float32Array): Float32Array => {
    if (opts.stutter) gate(x, spb, startSec);
    if (opts.lowpassHz !== null) chopsLowpass(x, opts.lowpassHz);
    const echoes = opts.delay === null ? undefined : pingPong(x, spb, opts.delay);
    if (opts.gapsOnly) {
      for (const d of drops) {
        silenceUnderLines(x, song, d.name, startSec);
        for (const e of echoes ?? []) silenceUnderLines(e, song, d.name, startSec);
      }
    }
    const wetGain = 10 ** (WET_DB / 20);
    const sides = [ambience(x, 0), ambience(x, 1)];
    const out = new Float32Array(x.length * 2);
    for (let i = 0; i < x.length; i++) {
      out[2 * i] = x[i]! + sides[0]![i]! * wetGain + (echoes ? echoes[0][i]! : 0);
      out[2 * i + 1] = x[i]! + sides[1]![i]! * wetGain + (echoes ? echoes[1][i]! : 0);
    }
    return out;
  };
  const whole = finish(all);
  let peak = 0;
  for (const v of whole) peak = Math.max(peak, Math.abs(v));
  if (peak === 0) return 'the chops came out silent';
  const stereo = off.size === 0 ? whole : finish(dry);
  for (let i = 0; i < stereo.length; i++) stereo[i]! *= PEAK / peak;
  return { wav: writeWav(stereo, 2), startSec, frames: dry.length, chops: chops.sort((x, y) => x.atSec - y.atSec) };
}

export interface DropChopsContext {
  readonly ffmpegBin: string;
  readonly takesDir: string;
  readonly filesDir: string;
  /** Encodes a WAV as the takes' Ogg Vorbis. */
  readonly encode: (src: string, dest: string) => Promise<void>;
  /** Decodes a take to a mono 44.1 kHz 16-bit WAV (passed in: the Sing modules import this one). */
  readonly decodeMono: (src: string, dest: string) => Promise<void>;
}

/** The song's drop chops, stored as <sha256>.ogg in the takes directory, or why there are none. */
export async function makeDropChops(ctx: DropChopsContext, song: Song): Promise<DropChops | string> {
  if (!dropOf(song)) return 'the genre has no drop';
  const takes = leadTakes(song);
  const chorus = song.songStructure.map((s) => s.name).find((n) => typeOf(n) === 'chorus' && takes.has(n));
  if (!chorus) return 'no chorus is sung yet';
  const src = join(ctx.takesDir, `${takes.get(chorus)!.output.sha256}.ogg`);
  const wavIn = join(ctx.filesDir, 'chops-source.wav');
  await ctx.decodeMono(src, wavIn);
  // the rhythm drawn from the song's own seed, so singing again keeps it
  const rendered = renderDropChops(song, fromSectionStart(readWav(readFileSync(wavIn)), takes.get(chorus)!, song.bpm), chorus, createRng(`${String(generatorParams(song).seed)}:chops`));
  rmSync(wavIn);
  if (typeof rendered === 'string') return rendered;
  return storeChops(ctx, rendered);
}

/** A sung section's own vocal chops (Turn into vocal chops, owner 2026-12-13), stored as <sha256>.ogg in the takes
 *  directory, to play over the section in place of its singing; or why there are none (the section is not sung, or has
 *  no held syllable). The riff is drawn from the song's seed and the section, so making them again gives the same. */
export async function makeSectionChops(ctx: DropChopsContext, song: Song, section: string, opts: ChopOptions): Promise<DropChops | string> {
  const target = song.songStructure.find((s) => s.name === section);
  if (target === undefined) throw new Error(`makeSectionChops: the song has no section ${section}`);
  const take = leadTakes(song).get(section);
  if (take === undefined) return `${section} is not sung (or its singing is out of date or muted): sing it first`;
  const wavIn = join(ctx.filesDir, 'chops-source.wav');
  await ctx.decodeMono(join(ctx.takesDir, `${take.output.sha256}.ogg`), wavIn);
  const seed = `${String(generatorParams(song).seed)}:chops:${section}${opts.variation === 0 ? '' : `:${opts.variation}`}`;
  const rendered = renderChops(song, fromSectionStart(readWav(readFileSync(wavIn)), take, song.bpm), section, [target], createRng(seed), opts);
  rmSync(wavIn);
  if (typeof rendered === 'string') return rendered;
  return storeChops(ctx, rendered);
}

/** A take's samples from its section's start: a take sung with a lead-in (a pickup, owner 2026-12-13) loses that bar
 *  (chops are cut and placed in seconds from the section start; a pickup word is not chopped). */
export function fromSectionStart(x: Float32Array, take: { readonly leadInBeats?: number }, bpm: number): Float32Array {
  if (take.leadInBeats === undefined) return x;
  const skip = Math.round(((take.leadInBeats * 60) / bpm) * RATE);
  if (skip >= x.length) throw new Error(`dropChops: the take is shorter than its ${take.leadInBeats}-beat lead-in`);
  return x.subarray(skip);
}

/** Rendered chops encoded and stored as <sha256>.ogg in the takes directory. */
async function storeChops(ctx: DropChopsContext, rendered: { wav: Buffer; startSec: number; frames: number; chops: PlacedChop[] }): Promise<DropChops> {
  const wav = join(ctx.filesDir, 'chops.wav');
  writeFileSync(wav, rendered.wav);
  const ogg = join(ctx.filesDir, 'chops.ogg');
  await ctx.encode(wav, ogg);
  const sha256 = createHash('sha256').update(readFileSync(ogg)).digest('hex');
  const lufs = await integratedLoudness(ctx.ffmpegBin, ogg);
  renameSync(ogg, join(ctx.takesDir, `${sha256}.ogg`));
  rmSync(wav);
  return DropChopsSchema.parse({ sha256, durationSeconds: rendered.frames / RATE, lufs, startSec: rendered.startSec, chops: rendered.chops });
}

/** The song's lead synth parts (instrument group leadSynths: "Synths", "Synths 2"). */
const leadSynths = (song: Song) => new Set(song.instrumentDefinitions.filter((d) => d.instrumentGroup === 'leadSynths').map((d) => d.name));

/** The drop's lead (owner 2026-12-05: "the vocal chops are mutually exclusive with a synth drop - only one drop", then
 *  "Maybe we can also have synths together with vocal chops - doesn't sound bad after all", "Three-way draw sounds
 *  right"): 'chops', 'synths' or 'both', a third each, drawn from the song's seed, so singing again draws the same.
 *  Drops with no lead synth playing get the chops. */
export function dropLeadOf(song: Song): 'chops' | 'synths' | 'both' {
  const drop = dropOf(song);
  if (drop === undefined) throw new Error(`dropLeadOf: the genre "${song.genre ?? ''}" has no drop`);
  const leads = leadSynths(song);
  const played = song.songStructure.some((s) => typeOf(s.name) === drop && Object.entries(song.arrangement[s.name]?.instruments ?? {}).some(([n, on]) => on && leads.has(n)));
  if (!played) return 'chops';
  const x = createRng(`${String(generatorParams(song).seed)}:drop-lead`).next();
  return x < 1 / 3 ? 'chops' : x < 2 / 3 ? 'synths' : 'both';
}

/** The song with its drop chops on the Vocal chops track (an earlier chops track replaced); when the chops alone lead
 *  the drop (dropLeadOf 'chops'), its drops' lead synths off. */
export function withDropChops(song: Song, chops: DropChops): Song {
  const cleared = userAudioTracks(song).some((a) => a.attachedTo.instrument === VOCAL_CHOPS_TRACK) ? deleteUserAudioTrack(song, VOCAL_CHOPS_TRACK) : song;
  const drop = dropOf(cleared);
  const leads = dropLeadOf(cleared) === 'chops' ? leadSynths(cleared) : new Set<string>();
  const arrangement = Object.fromEntries(
    Object.entries(cleared.arrangement).map(([name, seg]) =>
      typeOf(name) === drop ? [name, { ...seg, instruments: Object.fromEntries(Object.entries(seg.instruments).map(([n, on]) => [n, leads.has(n) ? false : on])) }] : [name, seg],
    ),
  );
  return addUserAudioTrack({ ...cleared, arrangement }, { track: VOCAL_CHOPS_TRACK, group: 'vocals', startSec: chops.startSec, sha256: chops.sha256, durationSeconds: chops.durationSeconds, lufs: chops.lufs });
}

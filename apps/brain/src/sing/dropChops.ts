// Vocal chops in the drop (EDM, Bubblegum; owner 2026-12-02: "vocal chops in the drop" over the drops of both reference
// songs, "please go ahead", and "the vocal chops track should be visible in the app, too"). After Sing, a few held
// syllables of the sung chorus are cut from its take, each re-pitched to the chord under it (by playing it faster or
// slower, the classic pitched-chop sound) and laid out in a club rhythm over every drop. The result is one clip on a
// "Vocal chops" track (an uploaded-track artifact: the app shows, mutes, moves and mixes it like one), from the first
// drop's start to the last drop's end, silent between drops. Sing makes it again whenever it runs (the chorus take
// may have changed); a song whose genre has no drop, or whose chorus is not sung yet, gets none.

import { createHash } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { addUserAudioTrack, deleteUserAudioTrack, generatorParams } from '@casperaki/arrangement';
import { createRng, parseChord, type Rng } from '@casperaki/music-theory';
import { generationRecipe, isTakeFresh, LufsSchema, sectionStartSec, Sha256Schema, userAudioTracks, type AIArtifact, type Song } from '@casperaki/song-schema';
import { linesOf, TAKE_DELAY_MS } from '@casperaki/song-schema/vocal-fx-moments';

import { integratedLoudness } from '../audio/loudness.js';

/** The track the chops play on. */
export const VOCAL_CHOPS_TRACK = 'Vocal chops';

export const DropChopsSchema = z
  .object({ sha256: Sha256Schema, durationSeconds: z.number().positive(), lufs: LufsSchema, startSec: z.number().min(0) })
  .strict();
export type DropChops = z.infer<typeof DropChopsSchema>;

const RATE = 44100;
const BEATS_PER_BAR = 4;
/** Syllables held at least this long (beats) can be chopped. */
const MIN_SYLLABLE_BEATS = 0.4;
/** At most this many different syllables in a song's chops. */
const MAX_SYLLABLES = 3;
/** A chop moves at most this far (semitones) to its chord note. */
const MAX_SHIFT = 7;
const ATTACK_SEC = 0.003;
const RELEASE_SEC = 0.02;
/** The chops peak here (linear, before the mix). */
const PEAK = 0.7;

/** Chop rhythms: [beat in the bar, length in beats]. One per song. */
const RHYTHMS: readonly (readonly (readonly [number, number])[])[] = [
  // 3+3+2 sixteenths
  [[0, 0.5], [0.75, 0.5], [1.5, 0.25], [2, 0.5], [2.75, 0.5], [3.5, 0.25]],
  // the e and & of every beat
  [0, 1, 2, 3].flatMap((b) => [[b + 0.25, 0.2], [b + 0.5, 0.2]] as [number, number][]),
  // offbeats with a pickup
  [[0.5, 0.4], [1.5, 0.4], [2.5, 0.4], [3.25, 0.2], [3.5, 0.4]],
  // a call: the first half busy, the second half one held chop
  [[0, 0.25], [0.25, 0.25], [0.75, 0.5], [1.5, 0.5], [2.5, 1.25]],
];

interface Syllable {
  /** Where it starts in the take (seconds) and how long it is sung (seconds). */
  readonly fromSec: number;
  readonly lengthSec: number;
  readonly midi: number;
  readonly word: string;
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

/** The syllables to chop from a sung section: held ones, the song title's words first (a song may have no title), then
 *  the longest; distinct words. */
function syllables(song: Song, segment: string): Syllable[] {
  const spb = 60 / song.bpm;
  const titleWords = new Set((song.title ?? '').toLowerCase().split(/[^a-z']+/u).filter(Boolean));
  const all: (Syllable & { score: number })[] = [];
  for (const line of linesOf(song).filter((l) => l.segment === segment)) {
    line.notes.forEach((n, i) => {
      const beats = line.sungEnds[i]! - n.start;
      if (beats < MIN_SYLLABLE_BEATS) return;
      const word = (n.word ?? '').replace(/[^A-Za-z']/gu, '');
      if (!word) return;
      all.push({ fromSec: n.start * spb + TAKE_DELAY_MS / 1000, lengthSec: beats * spb, midi: n.midi, word, score: (titleWords.has(word.toLowerCase()) ? 10 : 0) + beats });
    });
  }
  const out: Syllable[] = [];
  for (const s of all.sort((a, b) => b.score - a.score)) {
    if (out.length >= MAX_SYLLABLES) break;
    if (!out.some((o) => o.word.toLowerCase() === s.word.toLowerCase())) out.push(s);
  }
  return out;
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

function writeWav(samples: Float32Array): Buffer {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write('WAVEfmt ', 8, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(RATE, 24);
  buf.writeUInt32LE(RATE * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i]! * 32767))), 44 + i * 2);
  return buf;
}

/** The chord note nearest the sung pitch (the shift in semitones), within MAX_SHIFT. */
function shiftTo(symbol: string, midi: number): number {
  const chord = parseChord(symbol);
  const pcs = chord.intervals.map((iv) => (chord.root + iv) % 12);
  let best: number | undefined;
  for (let d = -MAX_SHIFT; d <= MAX_SHIFT; d++) if (pcs.includes((((midi + d) % 12) + 12) % 12) && (best === undefined || Math.abs(d) < Math.abs(best))) best = d;
  if (best === undefined) throw new Error(`dropChops: no note of ${symbol} within ${MAX_SHIFT} semitones of MIDI ${midi}`);
  return best;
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

/** The chops of a song's drops, written to `dir` as a WAV, or why there are none. */
export function renderDropChops(song: Song, take: Float32Array, chorus: string, rng: Rng): { wav: Buffer; startSec: number } | string {
  const drop = dropOf(song);
  if (!drop) return 'the genre has no drop';
  const drops = song.songStructure.filter((s) => typeOf(s.name) === drop);
  if (drops.length === 0) return 'the song has no drop';
  const syl = syllables(song, chorus);
  if (syl.length === 0) return `${chorus} has no held syllable to chop`;
  const spb = 60 / song.bpm;
  const startSec = sectionStartSec(song, drops[0]!.name);
  const last = drops.at(-1)!;
  const endSec = sectionStartSec(song, last.name) + last.bars.length * BEATS_PER_BAR * spb;
  const out = new Float32Array(Math.ceil((endSec - startSec) * RATE));
  const rhythm = rng.pick(RHYTHMS);
  let hit = 0;
  for (const d of drops) {
    const dropStart = sectionStartSec(song, d.name) - startSec;
    d.bars.forEach((bar, b) => {
      for (const [beat, len] of rhythm) {
        // every fourth bar breathes in its second half
        if (b % 4 === 3 && beat >= 2) continue;
        const chord = bar.chords[Math.min(bar.chords.length - 1, Math.floor(beat))];
        if (!chord) throw new Error(`dropChops: ${d.name} bar ${b} has no chord`);
        const s = syl[hit % syl.length]!;
        hit++;
        addChop(out, take, s, 2 ** (shiftTo(chord, s.midi) / 12), dropStart + (b * BEATS_PER_BAR + beat) * spb, len * spb);
      }
    });
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  if (peak === 0) return 'the chops came out silent';
  for (let i = 0; i < out.length; i++) out[i]! *= PEAK / peak;
  return { wav: writeWav(out), startSec };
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
  const rendered = renderDropChops(song, readWav(readFileSync(wavIn)), chorus, createRng(`${String(generatorParams(song).seed)}:chops`));
  rmSync(wavIn);
  if (typeof rendered === 'string') return rendered;
  const wav = join(ctx.filesDir, 'chops.wav');
  writeFileSync(wav, rendered.wav);
  const ogg = join(ctx.filesDir, 'chops.ogg');
  await ctx.encode(wav, ogg);
  const sha256 = createHash('sha256').update(readFileSync(ogg)).digest('hex');
  const lufs = await integratedLoudness(ctx.ffmpegBin, ogg);
  renameSync(ogg, join(ctx.takesDir, `${sha256}.ogg`));
  rmSync(wav);
  return DropChopsSchema.parse({ sha256, durationSeconds: (rendered.wav.length - 44) / 2 / RATE, lufs, startSec: rendered.startSec });
}

/** The song with its drop chops on the Vocal chops track (an earlier chops track replaced). */
export function withDropChops(song: Song, chops: DropChops): Song {
  const cleared = userAudioTracks(song).some((a) => a.attachedTo.instrument === VOCAL_CHOPS_TRACK) ? deleteUserAudioTrack(song, VOCAL_CHOPS_TRACK) : song;
  return addUserAudioTrack(cleared, { track: VOCAL_CHOPS_TRACK, group: 'vocals', startSec: chops.startSec, sha256: chops.sha256, durationSeconds: chops.durationSeconds, lufs: chops.lufs });
}

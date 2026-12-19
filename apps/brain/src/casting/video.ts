// The casting video's input for the video engine (@casperaki/video's CastingVideoInput,
// docs/superpowers/plans/2026-11-28-casting-5-scenes.md, Task 4): the latest casting soundtrack (its mixed WAV and its
// timeline), the song as it was when the soundtrack was made (its timing and words for the performance), the singer's
// avatar and the four judges' VRM files. Pure apart from the judges' files being checked: the soundtrack's levels come
// in measured.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { rapLyricsOf, rapSections } from '@casperaki/arrangement';
import { CastingVideoInputSchema, JUDGE_IDS, type CastingVideoInput } from '@casperaki/video';
import { ACE_LAYER_KIND, aceInstrumentOfTrack, isTakeFresh, secondsPerBar, SUNG_TAKE_KINDS, timeSignatureOf, type Song } from '@casperaki/song-schema';

import { takeShaOf } from '../takeUri.js';
import { wavLevels } from '../routes/renders.js';
import { engineAvatarId, lyricLinesWithWords, songTiming } from '../video/videoInput.js';
import { cutLyrics, cutOf, cutRap, cutSections, type PerformanceCut } from './performanceCut.js';
import type { CastingTimeline, PendingStageTimeline } from './timeline.js';

/** A judge's person: <judgesVrmDir>/<id>.vrm (~/casperaki-data/judges/vrm). */
export const judgeVrmPath = (judgesVrmDir: string, id: string): string => join(judgesVrmDir, `${id}.vrm`);

/** The judges' VRM files that are missing (absolute paths), none when all four are there. */
export function missingJudgeVrms(judgesVrmDir: string): string[] {
  return JUDGE_IDS.map((id) => judgeVrmPath(judgesVrmDir, id)).filter((f) => !existsSync(f));
}

/** The singer as the engine draws it: an anime avatar's recipe or a realistic avatar's VRM file. */
export type CastingSinger = CastingVideoInput['singer'];

/**
 * The song's levels for the performance, in performance time from its start: the soundtrack's own loudness over the part of
 * it where the song plays (from performance.videoStartSeconds, for the song's length plus its fade).
 *
 * This is the master (the dancing's energy); the singer's and the rapper's voices come from their own takes
 * (takeLevels).
 */
export function performanceLevels(soundtrackLevels: readonly number[], timeline: Pick<CastingTimeline, 'binSeconds' | 'performance'>): number[] {
  const { binSeconds, performance } = timeline;
  const from = Math.round(performance.videoStartSeconds / binSeconds);
  const count = Math.ceil((performance.songToSeconds + performance.fadeSeconds) / binSeconds);
  if (from + count > soundtrackLevels.length) {
    throw new Error(
      `casting video: the soundtrack has ${soundtrackLevels.length} level bins (${(soundtrackLevels.length * binSeconds).toFixed(1)} s), but the performance runs to ${((from + count) * binSeconds).toFixed(1)} s`,
    );
  }
  return soundtrackLevels.slice(from, from + count);
}

const round = (s: number) => Math.round(s * 1000) / 1000;

/** The song's rapped sections (song structure names), for the performance cut. */
export const rappedSections = (song: Song): string[] => rapSections(song);

/** The song's rapped sections (song time, cut at `toSeconds`), each with its rap lines (empty when no words were
 *  written). */
export function rapParts(song: Song, toSeconds: number): { name: string; startSeconds: number; endSeconds: number; lines: string[] }[] {
  const rapped = new Set(rapSections(song));
  const words = rapLyricsOf(song);
  const secPerBar = secondsPerBar(timeSignatureOf(song), song.bpm);
  const out: { name: string; startSeconds: number; endSeconds: number; lines: string[] }[] = [];
  let bar = 0;
  for (const seg of song.songStructure) {
    const bars = seg.lengthInBars ?? seg.bars.length;
    const start = bar * secPerBar;
    const end = (bar + bars) * secPerBar;
    bar += bars;
    if (rapped.has(seg.name) && start < toSeconds) out.push({ name: seg.name, startSeconds: round(start), endSeconds: round(Math.min(end, toSeconds)), lines: words[seg.name] ?? [] });
  }
  return out;
}

/** The rapped parts the casting's recut performance keeps (performance time), each with its rap lines; the parts cut
 *  away are dropped. */
export function performedRap(song: Song, cut: PerformanceCut): { name: string; startSeconds: number; endSeconds: number; lines: string[] }[] {
  return cutRap(cut, rapParts(song, Number.POSITIVE_INFINITY));
}

/** The words shown during the performance (performance time), each line with its words' starts (the karaoke ball lands
 *  on them): the sung lines the cut keeps outside the rap parts (words timed by their notes), and in each rap part its
 *  rap lines spread evenly over it (their words spread evenly over each line). */
export function performanceLyrics(song: Song, cut: PerformanceCut, rap: ReturnType<typeof performedRap>): CastingVideoInput['song']['lyrics'] {
  const inRap = (a: number, b: number) => rap.some((r) => a < r.endSeconds && b > r.startSeconds);
  const sung = cutLyrics(cut, lyricLinesWithWords(song)).filter((l) => !inRap(l.startSeconds, l.endSeconds));
  const rapped = rap.flatMap((r) => {
    const each = (r.endSeconds - r.startSeconds) / Math.max(1, r.lines.length);
    return r.lines.map((text, i) => {
      const start = r.startSeconds + i * each;
      const tokens = text.split(/\s+/u).filter(Boolean);
      return { text, startSeconds: round(start), endSeconds: round(start + each), words: tokens.map((_, k) => round(start + (k * each) / tokens.length)) };
    });
  });
  return [...sung, ...rapped].sort((a, b) => a.startSeconds - b.startSeconds);
}

type Take = Song['aiArtifacts'][number];
/** The lead singer's takes: the sung takes on the "Vocal" track (not the backing vocals). */
const instrumentOf = (a: Take): string | undefined => (a.attachedTo.scope === 'segment' ? a.attachedTo.instrument : undefined);
export const isLeadTake = (a: Take): boolean => (SUNG_TAKE_KINDS as readonly string[]).includes(a.kind) && instrumentOf(a) === 'Vocal';
/** The rap's takes: the ACE layer clips on a rap track. */
export const isRapTake = (a: Take): boolean => a.kind === ACE_LAYER_KIND && aceInstrumentOfTrack(instrumentOf(a) ?? '') === 'rap';

/**
 * One voice's loudness per bin of `binSeconds` (song time, from its start to `toSeconds`), measured from its own takes:
 * each take that plays (not muted, still matching the song) is read from the takes folder and placed at its section's
 * start, as the render plays it (engine-adapter audio-clips). Bins with no take are silent.
 */
export function takeLevels(song: Song, isVoice: (a: Take) => boolean, o: { takesDir: string; ffmpegBin: string; binSeconds: number; toSeconds: number }): number[] {
  const out = new Array<number>(Math.max(1, Math.ceil(o.toSeconds / o.binSeconds))).fill(0);
  const secPerBar = secondsPerBar(timeSignatureOf(song), song.bpm);
  const starts = new Map<string, number>();
  let bar = 0;
  for (const seg of song.songStructure) {
    starts.set(seg.name, bar * secPerBar);
    bar += seg.lengthInBars ?? seg.bars.length;
  }
  const takes = song.aiArtifacts.filter((a) => isVoice(a) && a.attachedTo.scope === 'segment' && a.muted !== true && isTakeFresh(song, a));
  if (takes.length === 0) return out;
  const dir = mkdtempSync(join(tmpdir(), 'casting-takes-'));
  try {
    for (const a of takes) {
      const segment = a.attachedTo.scope === 'segment' ? a.attachedTo.segment : undefined;
      const start = segment === undefined ? undefined : starts.get(segment);
      if (start === undefined) throw new Error(`casting video: a take is on the section "${segment}", which the song does not have`);
      if (start >= o.toSeconds) continue;
      const sha = takeShaOf(a.output.uri, `casting video: the take ${a.id}`);
      if (!sha) throw new Error(`casting video: the take ${a.id} has an unknown uri "${a.output.uri}" (want vocal-take:<sha256>.ogg)`);
      const file = join(o.takesDir, `${sha}.ogg`);
      if (!existsSync(file)) throw new Error(`casting video: the take ${a.id} is missing from the takes folder (${file})`);
      const wav = join(dir, `${sha}.wav`);
      execFileSync(o.ffmpegBin, ['-loglevel', 'error', '-y', '-i', file, '-ac', '1', '-ar', '22050', '-c:a', 'pcm_s16le', wav]);
      const first = Math.round(start / o.binSeconds);
      wavLevels(wav, o.binSeconds).forEach((v, i) => {
        if (first + i < out.length) out[first + i] = Math.max(out[first + i]!, v);
      });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return out;
}

export interface CastingVideoInputArgs {
  /** The castingSoundtrack task's result: the timeline (with its extra fields, `music` and the like); or, for the live
   *  player's scene before the judges' part is made, a castingPerformance task's judges-pending timeline. */
  readonly timeline: CastingTimeline | PendingStageTimeline;
  /** The song as the soundtrack was made from it (the task's input). */
  readonly song: Song;
  readonly title: string;
  readonly artist: string;
  readonly outcome: CastingVideoInput['outcome'];
  /** Each judge's vote (the script's): the ones who say yes stand up at the end. */
  readonly votes: CastingVideoInput['votes'];
  /** The mixed soundtrack: its absolute path, its length and its loudness per bin of timeline.binSeconds. */
  readonly soundtrack: { readonly path: string; readonly seconds: number; readonly levels: readonly number[] };
  /** The singer's avatar: its id (made letters and digits here), the singer's name, and its recipe or VRM file. */
  readonly singer: { readonly avatarId: string; readonly name: string } & ({ readonly recipe: NonNullable<CastingSinger['recipe']> } | { readonly vrm: string });
  /** The backing dancers on the stage during the performance (the owner's other avatars), at most four. */
  readonly dancers: readonly CastingVideoInputArgs['singer'][];
  /** Who raps the performed rap parts, or null when the performed part has no rap (a mismatch throws). */
  readonly rapper: CastingVideoInputArgs['singer'] | null;
  /** Where the judges' VRM files are (<id>.vrm). */
  readonly judgesVrmDir: string;
  /** The singer's and the rapper's own voices over the performance (takeLevels through the cut: cutLevels), in
   *  performance time, in bins of the timeline's. */
  readonly voices: { readonly singer: readonly number[]; readonly rapper: readonly number[] };
}

/** `levels` cut or padded with silence to `bins`. */
const fitted = (levels: readonly number[], bins: number) => Array.from({ length: bins }, (_, i) => levels[i] ?? 0);

/** The engine's CastingVideoInput (checked with its schema: a bad field throws naming it). */
export function castingVideoInput(args: CastingVideoInputArgs): CastingVideoInput {
  const missing = missingJudgeVrms(args.judgesVrmDir);
  if (missing.length) throw new Error(`casting video: the judges' VRM files are missing: ${missing.join(', ')}`);
  const levels = performanceLevels(args.soundtrack.levels, args.timeline);
  // Everything in the performance is in its own time: the song's timing, words and rap through the cut.
  const cut = cutOf(args.timeline.songSpans);
  const timing = songTiming(args.song);
  const rap = performedRap(args.song, cut);
  if (rap.length > 0 && args.rapper === null) throw new Error(`casting video: the song is rapped in ${rap.map((r) => r.name).join(', ')}: choose a rapper`);
  if (rap.length === 0 && args.rapper !== null) throw new Error('casting video: a rapper was chosen, but the performed part of the song has no rap');
  return CastingVideoInputSchema.parse({
    title: args.title,
    artist: args.artist,
    audio: { path: args.soundtrack.path, durationSeconds: args.soundtrack.seconds },
    outcome: args.outcome,
    votes: args.votes,
    singer: { id: engineAvatarId(args.singer.avatarId), name: args.singer.name, ...('vrm' in args.singer ? { vrm: args.singer.vrm } : { recipe: args.singer.recipe }) },
    judges: JUDGE_IDS.map((id) => ({ id, vrm: judgeVrmPath(args.judgesVrmDir, id) })),
    dancers: args.dancers.map((d) => ({ id: engineAvatarId(d.avatarId), name: d.name, ...('vrm' in d ? { vrm: d.vrm } : { recipe: d.recipe }) })),
    rapper: args.rapper ? { id: engineAvatarId(args.rapper.avatarId), name: args.rapper.name, ...('vrm' in args.rapper ? { vrm: args.rapper.vrm } : { recipe: args.rapper.recipe }) } : null,
    song: {
      ...timing,
      sections: cutSections(cut, timing.sections),
      lyrics: performanceLyrics(args.song, cut, rap),
      rap: rap.map((r) => ({ startSeconds: r.startSeconds, endSeconds: r.endSeconds })),
      binSeconds: args.timeline.binSeconds,
      master: levels,
      voice: fitted(args.voices.singer, levels.length),
      rapVoice: fitted(args.voices.rapper, levels.length),
    },
    timeline: args.timeline,
  });
}

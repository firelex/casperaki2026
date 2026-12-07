// The casting video's soundtrack (docs/superpowers/plans/2026-11-28-casting-4-soundtrack.md): one 48 kHz stereo WAV
// as long as the timeline: "Poised and Ready" under the backstage narration (ducked under the voice, faded out at the
// door), "The Grand Entrance" whole at the stage door, the recut song (performanceCut.ts: its intro, pre-chorus and
// first chorus) then faded, and every spoken line at its time.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

import { FANFARE_EARLY, PANEL_ENTRY, type PendingStageTimeline, type ShowTimeline, type StageTimeline } from './timeline.js';

export interface SoundtrackFiles {
  /** Each line's WAV, by line id. */
  readonly lines: ReadonlyMap<string, string>;
  /** The performance's audio: the song recut (cutSongAudio), the fade's tail after it. */
  readonly song: string;
  readonly poised: string;
  readonly entrance: string;
  /** Each line's gain (linear), by line id: its speaker's, evening the voices out. */
  readonly gains: ReadonlyMap<string, number>;
  /** The applause after the song, and the music under the verdicts, each with the gain (linear) that brings it to its
   *  level (APPLAUSE_LUFS, BED_LUFS: the generated files' own loudness varies by 15 dB). */
  readonly applause: string;
  readonly applauseGain: number;
  /** Another applause clip for the very end, with its gain. */
  readonly finalApplause: string;
  readonly finalApplauseGain: number;
  readonly verdictBed: string;
  readonly bedGain: number;
  /** The music under the meeting after the fanfare (fading to zero before the song's second of silence). */
  readonly talkBed: string;
  readonly talkBedGain: number;
  /** The closing music ("Casting Show Logo Reveal"): under the last panorama, from the end of the last line. */
  readonly outro: string;
  readonly outroGain: number;
}

/** The applause's loudness (a little under the voices' -16), and how long it dies away once the judges start talking. */
export const APPLAUSE_LUFS = -18;
const APPLAUSE_FADE = 2.5;
/** The verdict music's loudness: quiet under the voices; it fades in after the applause and out at the end. */
export const BED_LUFS = -31;
/** The meeting's music sits a little louder (it was inaudible at -31 under the judges). */
export const TALK_BED_LUFS = -26;
/** How the verdict music ducks under the judges: about 5 dB while they talk, measured with real judge lines at -16
 *  LUFS over a verdict bed at -31 (owner 2026-12-07: "a bit louder again, not as loud as before"; the first setting,
 *  threshold 0.02 ratio 6, took it 14 dB down), back up between lines. */
const JUDGES_DUCK = 'threshold=0.05:ratio=2:attack=20:release=500';
/** The closing music's loudness: over the final applause, under nothing. */
export const OUTRO_LUFS = -18;
/** Where in their tracks the beds start: ACE's tracks open sparse and soft (about -33 dB for 15 s). */
export const TALK_BED_FROM = 12;
export const VERDICT_BED_FROM = 8;
const BED_FADE = 2;

/** The gain (linear) bringing a file to `targetLufs`. */
export function gainTo(ffmpegBin: string, file: string, targetLufs: number): number {
  return 10 ** ((targetLufs - loudness(ffmpegBin, [file])) / 20);
}

/** One of `files`, fixed by `key` (each script gets its own applause and verdict music, the same every time). */
export function pickFor(files: readonly string[], key: string, what: string): string {
  if (files.length === 0) throw new Error(`casting soundtrack: there is no ${what} to choose from`);
  let h = 0x811c9dc5;
  for (const ch of `${what}:${key}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return [...files].sort()[h % files.length]!;
}

/** The backstage music's level under the narration. */
const MUSIC_GAIN = 0.5;
/** The backstage music fades out under the fanfare over this long, from the fanfare's start. */
const MUSIC_CROSSFADE = 1;
/** The narrator sits into the music rather than cutting through it (the owner: "too compressed, cuts a tad too much
 *  through"): about 3 dB down, the music ducking gently under it. */
const NARRATION_GAIN = 0.7;
/** The judges in the meeting after the fanfare sit a little softer (the owner: "also a bit softer"): about 2 dB. */
const MEETING_GAIN = 0.8;

/** Integrated loudness (LUFS) of several files played one after another (a speaker's lines). */
export function loudness(ffmpegBin: string, files: readonly string[]): number {
  if (files.length === 0) throw new Error('casting soundtrack: no files to measure');
  for (const f of files) if (!existsSync(f)) throw new Error(`casting soundtrack: the file is missing: ${f}`);
  const inputs = files.flatMap((f) => ['-i', f]);
  const concat = `${files.map((_, i) => `[${i}:a]aresample=48000,aformat=channel_layouts=mono[a${i}]`).join(';')};${files.map((_, i) => `[a${i}]`).join('')}concat=n=${files.length}:v=0:a=1,ebur128=framelog=quiet[out]`;
  const res = spawnSync(ffmpegBin, ['-hide_banner', '-nostats', ...inputs, '-filter_complex', concat, '-map', '[out]', '-f', 'null', '-'], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`casting soundtrack: cannot measure loudness: ${(res.stderr ?? '').trim().split('\n').slice(-2).join(' ')}`);
  const m = /Integrated loudness:\s*I:\s*(-?[\d.]+) LUFS/u.exec(res.stderr ?? '');
  if (!m) throw new Error('casting soundtrack: ffmpeg gave no loudness');
  return Number(m[1]);
}

/** One gain per speaker (linear) bringing all their lines together to `targetLufs`: every voice at one loudness, each
 *  line keeping its own rise and fall. */
export function speakerGains(ffmpegBin: string, linesBySpeaker: ReadonlyMap<string, readonly string[]>, targetLufs: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const [speaker, files] of linesBySpeaker) out.set(speaker, 10 ** ((targetLufs - loudness(ffmpegBin, files)) / 20));
  return out;
}

/** How long an audio file is heard: its length without the silence at its end (quieter than -45 dB for 0.3 s or more). */
export function audibleSeconds(ffmpegBin: string, path: string): number {
  if (!existsSync(path)) throw new Error(`casting soundtrack: the file is missing: ${path}`);
  const res = spawnSync(ffmpegBin, ['-hide_banner', '-nostats', '-i', path, '-af', 'silencedetect=noise=-45dB:d=0.3', '-f', 'null', '-'], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`casting soundtrack: cannot measure ${path}: ${(res.stderr ?? '').trim().split('\n').slice(-2).join(' ')}`);
  const log = res.stderr ?? '';
  const duration = /Duration: (\d+):(\d+):([\d.]+)/u.exec(log);
  if (!duration) throw new Error(`casting soundtrack: cannot tell the length of ${path}`);
  const total = Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]);
  const starts = [...log.matchAll(/silence_start: ([\d.]+)/gu)].map((m) => Number(m[1]));
  const ends = [...log.matchAll(/silence_end: ([\d.]+)/gu)].map((m) => Number(m[1]));
  // Silence running to the end: a start without an end, or an end at the very end of the file.
  const last = starts.at(-1);
  if (last !== undefined && (ends.length < starts.length || Math.abs((ends.at(-1) ?? 0) - total) < 0.1)) return last;
  return total;
}

type Span = { readonly startSeconds: number; readonly endSeconds: number };
/** Where the soundtrack's music and applause go, from the timeline's segments (the sound rules of the director's
 *  design: the same relative to the song and the lines whatever the plan). */
export interface SoundPlacement {
  readonly backstage: Span;
  /** Where the backstage music starts to fade (over MUSIC_CROSSFADE): into the fanfare, or into the talk bed under the
   *  judges' chat when they chat before the door. */
  readonly musicFadeAt: number;
  /** The judges' chat before the door, with the talk bed under it; null without one. */
  readonly chatBed: Span | null;
  /** The talk after the door and before the song (the meeting and the question): the talk bed under it, its lines a
   *  little softer (MEETING_GAIN). */
  readonly talk: Span;
  /** The first line after the song: the applause dies away from here and the verdict music comes in. */
  readonly firstLineAfterSong: number;
  /** The verdict music under all the talk after the song (discussion, verdicts, closing), to the end. */
  readonly verdictBed: Span;
}

export function soundPlacement(timeline: Pick<ShowTimeline, 'segments' | 'lines' | 'doorMusic'>): SoundPlacement {
  const seg = (kind: string) => {
    const s = timeline.segments.find((x) => x.kind === kind);
    if (!s) throw new Error(`casting soundtrack: the timeline has no ${kind} segment`);
    return s;
  };
  const backstage = seg('backstage');
  seg('door');
  const meeting = seg('meeting');
  const judgesChat = timeline.segments.find((x) => x.kind === 'judgesChat') ?? null;
  const preSong = timeline.segments.filter((x) => x.kind === 'meeting' || x.kind === 'question');
  const performance = seg('performance');
  const afterSong = timeline.segments.filter((x) => x.startSeconds >= performance.endSeconds);
  if (!afterSong.some((x) => x.kind === 'verdicts')) throw new Error('casting soundtrack: the timeline has no verdicts after the performance');
  const firstAfter = timeline.lines.find((l) => l.startSeconds >= afterSong[0]!.startSeconds);
  if (!firstAfter) throw new Error('casting soundtrack: the talk after the song has no lines');
  return {
    backstage,
    musicFadeAt: judgesChat ? judgesChat.startSeconds - FANFARE_EARLY : timeline.doorMusic.startSeconds,
    chatBed: judgesChat,
    talk: { startSeconds: meeting.startSeconds, endSeconds: preSong.at(-1)!.endSeconds },
    firstLineAfterSong: firstAfter.startSeconds,
    verdictBed: { startSeconds: firstAfter.startSeconds, endSeconds: afterSong.at(-1)!.endSeconds },
  };
}

/** How a spoken line sits in the mix: the narrator's lines (backstage or in the closing) are narration, at the
 *  narration's level; the meeting's (and the question's) lines a little softer; the rest as they are. */
export function lineMixing(
  line: { readonly speaker: string; readonly startSeconds: number },
  place: { readonly backstage: { readonly endSeconds: number }; readonly talk: { readonly startSeconds: number; readonly endSeconds: number } },
): { narration: boolean; factor: number } {
  if (line.speaker === 'narrator') return { narration: true, factor: NARRATION_GAIN };
  const inMeeting = line.startSeconds >= place.talk.startSeconds && line.startSeconds < place.talk.endSeconds;
  return { narration: false, factor: inMeeting ? MEETING_GAIN : 1 };
}

const STEREO = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
const ms = (s: number) => Math.round(s * 1000);
type Perf = Pick<ShowTimeline, 'performance' | 'applauseStartSeconds' | 'finalApplauseStartSeconds' | 'durationSeconds'>;

function requireFiles(files: readonly (readonly [string, string])[]): void {
  for (const [what, p] of files) if (!existsSync(p)) throw new Error(`casting soundtrack: the ${what} file is missing: ${p}`);
}

/** The recut song, then its fade, from the performance's start in the video. */
function songChain(graph: string[], input: number, t: Pick<Perf, 'performance'>): void {
  const { songToSeconds, fadeSeconds, videoStartSeconds } = t.performance;
  graph.push(`[${input}:a]${STEREO},atrim=0:${(songToSeconds + fadeSeconds).toFixed(3)},afade=t=out:st=${songToSeconds.toFixed(3)}:d=${fadeSeconds},adelay=${ms(videoStartSeconds)}:all=1[song]`);
}

/** The applause rises as the song fades and dies away once the first line after the song comes in over it. */
function applauseChain(graph: string[], input: number, t: Pick<Perf, 'applauseStartSeconds'>, gain: number, firstLineAfterSong: number): void {
  const len = firstLineAfterSong - t.applauseStartSeconds + APPLAUSE_FADE;
  graph.push(`[${input}:a]${STEREO},atrim=0:${len.toFixed(3)},volume=${gain.toFixed(4)},afade=t=out:st=${(len - APPLAUSE_FADE).toFixed(3)}:d=${APPLAUSE_FADE},adelay=${ms(t.applauseStartSeconds)}:all=1[applause]`);
}

/** The verdict music under the talk after the song: in after the applause, out at the end (looped if the talk outlasts it).
 *  `fadeOut` false keeps it at its level to the span's end (the live player's hold piece, whose end is looped); `fadeIn`
 *  false has it at its level from the span's start (the late judges' piece, which takes over from the hold's music). */
function verdictBedChain(graph: string[], input: number, span: Span, gain: number, fades: { fadeIn: boolean; fadeOut: boolean }): void {
  const len = span.endSeconds - span.startSeconds;
  const into = fades.fadeIn ? `,afade=t=in:d=${BED_FADE}` : '';
  const out = fades.fadeOut ? `,afade=t=out:st=${Math.max(0, len - BED_FADE).toFixed(3)}:d=${BED_FADE}` : '';
  graph.push(`[${input}:a]${STEREO},atrim=start=${VERDICT_BED_FROM},asetpts=PTS-STARTPTS,aloop=loop=-1:size=2147483647,atrim=0:${len.toFixed(3)},volume=${gain.toFixed(4)}${into}${out},adelay=${ms(span.startSeconds)}:all=1[bed]`);
}

/** The applause at the very end: in quickly as the last line ends, dying away to the end of the video. */
function finalApplauseChain(graph: string[], input: number, t: Perf, gain: number): void {
  const len = t.durationSeconds - t.finalApplauseStartSeconds;
  graph.push(`[${input}:a]${STEREO},atrim=0:${len.toFixed(3)},volume=${gain.toFixed(4)},afade=t=in:d=0.3,afade=t=out:st=${Math.max(0, len - APPLAUSE_FADE).toFixed(3)}:d=${APPLAUSE_FADE},adelay=${ms(t.finalApplauseStartSeconds)}:all=1[finalapplause]`);
}

function runFfmpeg(ffmpegBin: string, inputs: readonly string[], graph: readonly string[], outPath: string): void {
  try {
    execFileSync(ffmpegBin, ['-loglevel', 'error', '-y', ...inputs, '-filter_complex', graph.join(';'), '-map', '[out]', '-ar', '48000', '-c:a', 'pcm_s16le', outPath], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    const e = err as { stderr?: Buffer; message: string };
    throw new Error(`casting soundtrack: ffmpeg failed: ${e.stderr?.toString().trim().split('\n').slice(-3).join(' ') || e.message}`);
  }
}

export function mixSoundtrack(timeline: ShowTimeline, files: SoundtrackFiles, outPath: string, ffmpegBin: string): void {
  requireFiles([['backstage music', files.poised], ['stage door music', files.entrance], ['song', files.song], ['applause', files.applause], ['final applause', files.finalApplause], ['verdict music', files.verdictBed], ['closing music', files.outro]]);
  const place = soundPlacement(timeline);
  const { backstage, talk } = place;
  const inputs: string[] = ['-i', files.poised, '-i', files.entrance, '-i', files.song, '-i', files.applause, '-i', files.verdictBed, '-i', files.talkBed, '-i', files.finalApplause, '-i', files.outro];
  const graph: string[] = [];
  const stereo = STEREO;
  const narration: string[] = [];
  const voices: string[] = [];
  timeline.lines.forEach((l, i) => {
    const file = files.lines.get(l.id);
    if (!file || !existsSync(file)) throw new Error(`casting soundtrack: the line ${l.id} has no spoken file`);
    inputs.push('-i', file);
    const label = `l${i}`;
    const gain = files.gains.get(l.id);
    if (gain === undefined) throw new Error(`casting soundtrack: the line ${l.id} has no gain`);
    const mixing = lineMixing(l, { backstage, talk });
    graph.push(`[${8 + i}:a]${stereo},volume=${(gain * mixing.factor).toFixed(4)},adelay=${ms(l.startSeconds)}:all=1[${label}]`);
    if (mixing.narration) narration.push(label);
    voices.push(label);
  });
  // The narration also drives the music's ducking.
  const voiceLabels = voices.map((v) => (narration.includes(v) ? `${v}a` : v));
  for (const n of narration) graph.push(`[${n}]asplit=2[${n}a][${n}b]`);
  // The backstage music plays at full level up to the fanfare and crosses into it (no dip before the stage door); when
  // the judges chat before the door, it crosses the same way into the talk bed under their chat.
  const fadeAt = place.musicFadeAt - backstage.startSeconds;
  graph.push(`[0:a]${stereo},atrim=0:${(fadeAt + MUSIC_CROSSFADE).toFixed(3)},volume=${MUSIC_GAIN},afade=t=out:st=${fadeAt.toFixed(3)}:d=${MUSIC_CROSSFADE}[poised]`);
  if (narration.length > 0) {
    graph.push(`${narration.map((n) => `[${n}b]`).join('')}amix=inputs=${narration.length}:normalize=0[duck]`);
    graph.push('[poised][duck]sidechaincompress=threshold=0.05:ratio=3:attack=30:release=600[music]');
  } else graph.push('[poised]anull[music]');
  graph.push(`[1:a]${stereo},atrim=0:${timeline.doorMusic.seconds.toFixed(3)},adelay=${ms(timeline.doorMusic.startSeconds)}:all=1[door]`);
  songChain(graph, 2, timeline);
  applauseChain(graph, 3, timeline, files.applauseGain, place.firstLineAfterSong);
  // The verdict music under all the talk after the song.
  verdictBedChain(graph, 4, place.verdictBed, files.bedGain, { fadeIn: true, fadeOut: true });
  // Music under the meeting: in with the talk, faded to zero by its end (then the song's second of silence); the same
  // music under the judges' chat before the door, when there is one.
  const talkBed = (span: { startSeconds: number; endSeconds: number }, input: string, label: string) => {
    const len = span.endSeconds - span.startSeconds;
    graph.push(`${input}${stereo},atrim=start=${TALK_BED_FROM},asetpts=PTS-STARTPTS,aloop=loop=-1:size=2147483647,atrim=0:${len.toFixed(3)},volume=${files.talkBedGain.toFixed(4)},afade=t=in:d=${Math.min(BED_FADE, len / 3).toFixed(3)},afade=t=out:st=${Math.max(0, len - BED_FADE).toFixed(3)}:d=${BED_FADE},adelay=${ms(span.startSeconds)}:all=1[${label}]`);
  };
  if (place.chatBed) {
    graph.push('[5:a]asplit=2[tb0][tb1]');
    talkBed(talk, '[tb0]', 'talkbed');
    talkBed(place.chatBed, '[tb1]', 'chatbed');
  } else talkBed(talk, '[5:a]', 'talkbed');
  finalApplauseChain(graph, 6, timeline, files.finalApplauseGain);
  // The closing music: from the end of the last line (the panorama of the hall), cut at the end of the video.
  const lastLine = timeline.lines.at(-1);
  if (!lastLine) throw new Error('casting soundtrack: the timeline has no lines');
  const outroLen = timeline.durationSeconds - lastLine.endSeconds;
  if (outroLen > 0) {
    graph.push(`[7:a]${stereo},atrim=0:${outroLen.toFixed(3)},volume=${files.outroGain.toFixed(4)},afade=t=out:st=${Math.max(0, outroLen - 0.4).toFixed(3)}:d=0.4,adelay=${ms(lastLine.endSeconds)}:all=1[outro]`);
  } else graph.push('[7:a]atrim=0:0[outro]');
  const all = ['music', 'door', 'song', 'applause', 'bed', 'talkbed', ...(place.chatBed ? ['chatbed'] : []), 'finalapplause', 'outro', ...voiceLabels];
  graph.push(`${all.map((a) => `[${a}]`).join('')}amix=inputs=${all.length}:normalize=0:duration=longest,alimiter=limit=0.95,apad,atrim=0:${timeline.durationSeconds.toFixed(3)}[out]`);
  runFfmpeg(ffmpegBin, inputs, graph, outPath);
}

export interface StageSoundtrackFiles {
  readonly lines: ReadonlyMap<string, string>;
  readonly gains: ReadonlyMap<string, number>;
  readonly song: string;
  readonly applause: string;
  readonly applauseGain: number;
  readonly finalApplause: string;
  readonly finalApplauseGain: number;
  readonly verdictBed: string;
  readonly bedGain: number;
}

/** The stage's performance chains (the recut song and its fade, the applause rising as it fades), on inputs 0 and 1.
 *  The applause dies away from `firstLineAt`. */
function stagePerformanceChains(graph: string[], timeline: Pick<StageTimeline, 'performance' | 'applauseStartSeconds'>, applauseGain: number, firstLineAt: number): string[] {
  songChain(graph, 0, timeline);
  applauseChain(graph, 1, timeline, applauseGain, firstLineAt);
  return ['song', 'applause'];
}

/** Sums `labels`, limits, and keeps the window [from, to) of the timeline from 0 s. */
function mixDown(graph: string[], labels: readonly string[], from: number, to: number): void {
  graph.push(`${labels.map((a) => `[${a}]`).join('')}amix=inputs=${labels.length}:normalize=0:duration=longest,alimiter=limit=0.95,apad,atrim=start=${from.toFixed(3)}:end=${to.toFixed(3)},asetpts=PTS-STARTPTS[out]`);
}

function segmentOf(timeline: Pick<StageTimeline, 'segments'>, kind: 'performance' | 'judges'): { startSeconds: number; endSeconds: number } {
  const s = timeline.segments.find((x) => x.kind === kind);
  if (!s) throw new Error(`casting soundtrack: the timeline has no ${kind} segment`);
  return s;
}

/** The whole stage mix (inputs and graph, before the mix-down), shared by the whole soundtrack and the judges' pieces.
 *  `late` leaves out the song and the applause and has the verdict music at its level from the first line (the late
 *  judges' piece: the live player's hold has already played the applause dying into the music). */
function stageMix(timeline: StageTimeline, files: StageSoundtrackFiles, late: boolean): { inputs: string[]; graph: string[]; labels: string[] } {
  requireFiles([['song', files.song], ['applause', files.applause], ['final applause', files.finalApplause], ['verdict music', files.verdictBed]]);
  const first = timeline.lines[0];
  if (!first) throw new Error('casting soundtrack: the timeline has no lines');
  const judges = segmentOf(timeline, 'judges');
  const inputs = ['-i', files.song, '-i', files.applause, '-i', files.verdictBed, '-i', files.finalApplause];
  const graph: string[] = [];
  const voices: string[] = [];
  timeline.lines.forEach((l, i) => {
    const file = files.lines.get(l.id);
    if (!file || !existsSync(file)) throw new Error(`casting soundtrack: the line ${l.id} has no spoken file`);
    inputs.push('-i', file);
    const gain = files.gains.get(l.id);
    if (gain === undefined) throw new Error(`casting soundtrack: the line ${l.id} has no gain`);
    graph.push(`[${4 + i}:a]${STEREO},volume=${gain.toFixed(4)},adelay=${ms(l.startSeconds)}:all=1[l${i}]`);
    voices.push(`l${i}`);
  });
  const performance = late ? [] : stagePerformanceChains(graph, timeline, files.applauseGain, first.startSeconds);
  verdictBedChain(graph, 2, { startSeconds: first.startSeconds, endSeconds: judges.endSeconds }, files.bedGain, { fadeIn: !late, fadeOut: true });
  finalApplauseChain(graph, 3, timeline, files.finalApplauseGain);
  // The verdict music ducks under the judges' voices (owner 2026-12-07: "the judges are hard to understand over the
  // backing track"), as the backstage music ducks under the narration.
  graph.push(`${voices.map((v) => `[${v}]`).join('')}amix=inputs=${voices.length}:normalize=0,asplit=2[voices][voicekey]`);
  graph.push(`[bed][voicekey]sidechaincompress=${JUDGES_DUCK}[bedducked]`);
  return { inputs, graph, labels: [...performance, 'bedducked', 'finalapplause', 'voices'] };
}

/** The stage's soundtrack: the recut song and its fade, the applause alone while the judges' windows fly in, the verdict
 *  music under the judges, every line at its time, and the final applause. No backstage music, door, talk bed or outro. */
export function mixStageSoundtrack(timeline: StageTimeline, files: StageSoundtrackFiles, outPath: string, ffmpegBin: string): void {
  const { inputs, graph, labels } = stageMix(timeline, files, false);
  mixDown(graph, labels, 0, timeline.durationSeconds);
  runFfmpeg(ffmpegBin, inputs, graph, outPath);
}

/** The stage's judges' piece: the whole stage mix from the judges segment's start to the end (the performance piece
 *  before it, end to end, makes the whole soundtrack). */
export function mixJudgesPiece(timeline: StageTimeline, files: StageSoundtrackFiles, outPath: string, ffmpegBin: string): void {
  const { inputs, graph, labels } = stageMix(timeline, files, false);
  mixDown(graph, labels, segmentOf(timeline, 'judges').startSeconds, timeline.durationSeconds);
  runFfmpeg(ffmpegBin, inputs, graph, outPath);
}

/** Where the late judges' piece (mixLateJudgesPiece) starts in the show: the panel's first line. */
export function lateJudgesFromSeconds(timeline: Pick<StageTimeline, 'lines'>): number {
  const first = timeline.lines[0];
  if (!first) throw new Error('casting soundtrack: the timeline has no lines');
  return first.startSeconds;
}

/** The stage's late judges' piece, for the live player when the judges' part came after the panel's first line would
 *  have started: the stage mix from the first line (lateJudgesFromSeconds) to the end, without the applause (the hold
 *  piece has played it dying away) and with the verdict music at its level from the start, so the hold's music crosses
 *  into this piece's music. */
export function mixLateJudgesPiece(timeline: StageTimeline, files: StageSoundtrackFiles, outPath: string, ffmpegBin: string): void {
  const { inputs, graph, labels } = stageMix(timeline, files, true);
  mixDown(graph, labels, lateJudgesFromSeconds(timeline), timeline.durationSeconds);
  runFfmpeg(ffmpegBin, inputs, graph, outPath);
}

/** The stage's performance piece, made before the judges' lines exist: the performance from 0 s and the applause from
 *  where it starts, to the performance segment's end. Nothing else in the stage mix sounds before then (the first line
 *  comes PANEL_ENTRY after it), so it is the whole mix's first part. */
export function mixPerformancePiece(timeline: PendingStageTimeline | StageTimeline, files: Pick<StageSoundtrackFiles, 'song' | 'applause' | 'applauseGain'>, outPath: string, ffmpegBin: string): void {
  requireFiles([['song', files.song], ['applause', files.applause]]);
  const performance = segmentOf(timeline, 'performance');
  const graph: string[] = [];
  const labels = stagePerformanceChains(graph, timeline, files.applauseGain, segmentOf(timeline, 'judges').startSeconds + PANEL_ENTRY);
  mixDown(graph, labels, 0, performance.endSeconds);
  runFfmpeg(ffmpegBin, ['-i', files.song, '-i', files.applause], graph, outPath);
}

/** Where the hold piece (mixHoldPiece) is the verdict music alone, in seconds from its start: the applause has died away
 *  (it dies from the panel's first line, PANEL_ENTRY after the performance, over APPLAUSE_FADE), the music has faded in
 *  (BED_FADE from there) and the song's fade is over. The live player loops the piece from here to its end. */
export function holdLoopFromSeconds(timeline: Pick<PendingStageTimeline, 'segments' | 'performance'>): number {
  const judges = segmentOf(timeline, 'judges');
  const { videoStartSeconds, songToSeconds, fadeSeconds } = timeline.performance;
  const quiet = Math.max(judges.startSeconds + PANEL_ENTRY + APPLAUSE_FADE, judges.startSeconds + PANEL_ENTRY + BED_FADE, videoStartSeconds + songToSeconds + fadeSeconds);
  if (quiet >= judges.endSeconds) throw new Error(`casting soundtrack: the pending judges segment ends at ${judges.endSeconds} s, before the hold's music is alone (${quiet} s)`);
  return quiet - judges.startSeconds;
}

/** The live player's hold piece for a judges-pending stage (played from the performance's end when the judges' part is
 *  late): the whole stage mix from the judges segment's start with no lines yet — the applause going on and dying away
 *  where the first line would come in, the verdict music fading in there — to the pending segment's end, the music not
 *  faded out, so the player can loop its end (holdLoopFromSeconds). */
export function mixHoldPiece(
  timeline: PendingStageTimeline,
  files: Pick<StageSoundtrackFiles, 'song' | 'applause' | 'applauseGain' | 'verdictBed' | 'bedGain'>,
  outPath: string,
  ffmpegBin: string,
): void {
  requireFiles([['song', files.song], ['applause', files.applause], ['verdict music', files.verdictBed]]);
  const judges = segmentOf(timeline, 'judges');
  const firstLineAt = judges.startSeconds + PANEL_ENTRY;
  const graph: string[] = [];
  const labels = stagePerformanceChains(graph, timeline, files.applauseGain, firstLineAt);
  verdictBedChain(graph, 2, { startSeconds: firstLineAt, endSeconds: judges.endSeconds }, files.bedGain, { fadeIn: true, fadeOut: false });
  mixDown(graph, [...labels, 'bed'], judges.startSeconds, judges.endSeconds);
  runFfmpeg(ffmpegBin, ['-i', files.song, '-i', files.applause, '-i', files.verdictBed], graph, outPath);
}

/** `pieces` (WAVs of one format) played one after another, sample for sample, as one WAV. */
export function joinPieces(ffmpegBin: string, pieces: readonly string[], outPath: string): void {
  requireFiles(pieces.map((p) => ['piece', p] as const));
  const graph = [`${pieces.map((_, i) => `[${i}:a]`).join('')}concat=n=${pieces.length}:v=0:a=1[out]`];
  runFfmpeg(ffmpegBin, pieces.flatMap((p) => ['-i', p]), graph, outPath);
}

/** A soundtrack (or a piece of it) compressed for the browser: an MP3, a tenth of the WAV. */
export function encodeMp3(ffmpegBin: string, wav: string, outPath: string): void {
  requireFiles([['soundtrack', wav]]);
  execFileSync(ffmpegBin, ['-loglevel', 'error', '-y', '-i', wav, '-codec:a', 'libmp3lame', '-b:a', '192k', outPath]);
}

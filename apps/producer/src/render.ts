// Renders an episode from its edit plan (edit.ts) and the session's one recording (recorder.ts): each clip is made on
// its own (video: the recording's frames in that stretch, sped up with its speed shown, and with the last frame held;
// audio: the page's sound, ducked or off, mixed with the narration lines), then the clips are joined: 1920×1080, 30 fps, H.264 + AAC.
// Also voices the narration through the brain (voiceNarration), downloading each line's file.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { producerHeaders, type BrainClient, type VoiceLine } from './brainClient.js';
import type { ProducerConfig } from './config.js';
import { clipSeconds, DUCK_DB, shownMs, type Clip, type EditPlan } from './edit.js';
import { framesToConcatList, type SegmentFiles } from './recorder.js';

export const WIDTH = 1920;
export const HEIGHT = 1080;
export const FPS = 30;
const RATE = 48_000;
/** The font of the speed label on sped-up clips. */
export const LABEL_FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

function ffmpeg(args: string[]): void {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8' });
  if (r.error) throw new Error(`ffmpeg could not run: ${r.error.message}`, { cause: r.error });
  if (r.status !== 0) throw new Error(`ffmpeg failed (${String(r.status)}): ffmpeg ${args.join(' ')}\n${r.stderr}`);
}

/** The most lines the brain voices in one request (apps/brain/src/producer/routes.ts VOICE_MAX_LINES). */
export const VOICE_BATCH = 20;

/**
 * Voices the say lines in Deejay One's voice through the brain and downloads each line's file into `dir` as
 * `<id>.<ext>` (through the brain's URL, so it works when the brain runs elsewhere). Returns each id's file and length.
 * Throws when a line comes back missing or a download answers other than 200.
 */
export async function voiceNarration(
  brain: BrainClient,
  cfg: ProducerConfig,
  cookie: string,
  lines: readonly VoiceLine[],
  dir: string,
): Promise<Map<string, { file: string; seconds: number }>> {
  for (const l of lines) if (!/^[\w-]+$/u.test(l.id)) throw new Error(`voiceNarration: the line id "${l.id}" is not made of letters, digits, _ and - only`);
  mkdirSync(dir, { recursive: true });
  // The brain speaks at most VOICE_BATCH lines a request (its VOICE_MAX_LINES): a longer episode goes in batches.
  const answered: { id: string; file: string; seconds: number; url: string }[] = [];
  for (let i = 0; i < lines.length; i += VOICE_BATCH) answered.push(...(await brain.voice(lines.slice(i, i + VOICE_BATCH))).lines);
  const voices = new Map<string, { file: string; seconds: number }>();
  for (const l of lines) {
    const v = answered.find((a) => a.id === l.id);
    if (!v) throw new Error(`voiceNarration: the brain did not voice the line ${l.id}`);
    const url = new URL(v.url, cfg.brainUrl);
    const res = await fetch(url, { headers: producerHeaders(cfg, cookie) });
    if (res.status !== 200) throw new Error(`voiceNarration: GET ${url.href} answered ${res.status}: ${await res.text()}`);
    const ext = /\.(\w+)$/u.exec(v.file)?.[1];
    if (!ext) throw new Error(`voiceNarration: the voiced file ${v.file} of line ${l.id} has no extension`);
    const file = join(dir, `${l.id}.${ext}`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    voices.set(l.id, { file, seconds: v.seconds });
  }
  return voices;
}

/** atempo filters for a speed (each step at most 2×). */
function atempo(speed: number): string[] {
  const steps: string[] = [];
  let s = speed;
  while (s > 2) {
    steps.push('atempo=2');
    s /= 2;
  }
  if (s !== 1) steps.push(`atempo=${s}`);
  return steps;
}

/**
 * Each clip's length in video frames. The rounding is carried from clip to clip (each clip ends at the frame nearest
 * its end in the whole video), so the total is within half a frame of the plan however many clips there are.
 */
export function clipFrameCounts(clips: readonly Clip[]): number[] {
  let endS = 0;
  let endFrame = 0;
  return clips.map((c) => {
    endS += clipSeconds(c);
    const next = Math.round(endS * FPS);
    const n = next - endFrame;
    endFrame = next;
    return n;
  });
}

/** The frames that show [fromMs, toMs): the frame on screen at fromMs (moved to start there), then every later one. */
function stretchFrames(seg: SegmentFiles, s: { fromMs: number; toMs: number }, index: number): { file: string; atMs: number }[] {
  let firstIdx = -1;
  seg.frames.forEach((f, k) => {
    if (f.atMs <= s.fromMs) firstIdx = k;
  });
  if (firstIdx < 0) throw new Error(`renderEpisode: clip ${index} starts a stretch at ${s.fromMs}, before the recording's first frame (${seg.frames[0]?.atMs})`);
  if (s.toMs > seg.endMs) throw new Error(`renderEpisode: clip ${index} ends a stretch at ${s.toMs}, after the recording's end (${seg.endMs})`);
  const later = seg.frames.slice(firstIdx + 1).filter((f) => f.atMs < s.toMs);
  return [{ file: seg.frames[firstIdx]!.file, atMs: s.fromMs }, ...later];
}

/**
 * The frames of a clip on one time line starting at its fromMs: its stretch, then each joined stretch moved to start
 * where the one before ended (the time between is left out); `endMs` is where the last one ends on that line.
 */
export function clipFrames(seg: SegmentFiles, clip: Clip, index: number): { frames: { file: string; atMs: number }[]; endMs: number } {
  const frames: { file: string; atMs: number }[] = [];
  let at = clip.fromMs;
  for (const s of [{ fromMs: clip.fromMs, toMs: clip.toMs }, ...(clip.joined ?? [])]) {
    for (const f of stretchFrames(seg, s, index)) frames.push({ file: f.file, atMs: at + (f.atMs - s.fromMs) });
    at += s.toMs - s.fromMs;
  }
  return { frames, endMs: at };
}

/**
 * The video filter of one clip: its frames at its speed, scaled and padded to 1920×1080, its last frame held for holdS,
 * and the speed label in the top left corner while it moves (a sped-up clip; not over the held frame).
 */
export function clipVideoFilter(clip: Clip): string {
  const movingS = shownMs(clip) / 1000 / clip.speed;
  return [
    `setpts=(PTS-STARTPTS)/${clip.speed}`,
    `fps=${FPS}`,
    `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease`,
    `pad=${WIDTH}:${HEIGHT}:(ow-iw)/2:(oh-ih)/2`,
    'setsar=1',
    // Held past the end by more than needed; -frames:v cuts it to the clip's length.
    `tpad=stop_mode=clone:stop_duration=${(clip.holdS + 1).toFixed(3)}`,
    // After the hold, so the held frame (a clone of the last one) is shown without it.
    ...(clip.label === undefined
      ? []
      : [`drawtext=fontfile=${LABEL_FONT}:text='${clip.label}':x=48:y=48:fontsize=56:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=16:enable='lt(t\\,${movingS.toFixed(3)})'`]),
  ].join(',');
}

/** A recording's audio chunks split into their WebM streams (one per tap, bridge.ts), in order, each starting at its
 *  first chunk. Throws for no audio, or a stream that comes back after a later one began. */
export function audioStreams(audio: SegmentFiles['audio']): { startMs: number; files: string[] }[] {
  if (audio.length === 0) throw new Error('audioStreams: the recording has no audio');
  const out: { stream: number; startMs: number; files: string[] }[] = [];
  for (const a of audio) {
    const last = out[out.length - 1];
    if (last?.stream === a.stream) {
      last.files.push(a.file);
      continue;
    }
    if (out.some((o) => o.stream === a.stream)) throw new Error(`audioStreams: audio stream ${a.stream} comes back at ${a.atMs} after stream ${last!.stream} began`);
    out.push({ stream: a.stream, startMs: a.atMs, files: [a.file] });
  }
  return out.map(({ startMs, files }) => ({ startMs, files }));
}

/** The length of a media file in seconds (ffprobe). */
export function mediaSeconds(file: string): number {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  if (r.error) throw new Error(`ffprobe could not run: ${r.error.message}`, { cause: r.error });
  if (r.status !== 0) throw new Error(`ffprobe failed (${String(r.status)}) for ${file}: ${r.stderr}`);
  const s = Number(r.stdout.trim());
  if (!Number.isFinite(s)) throw new Error(`ffprobe gave no length for ${file}: "${r.stdout.trim()}"`);
  return s;
}

/** A face may be this much shorter than the episode (its last frame is held); more throws. */
export const FACE_MAX_SHORT_S = 1;

/**
 * The filter that puts the face video (input 1) over the episode (input 0) in the plan's avatar box: 30 fps, scaled
 * 2 px inside a 2 px frame, the last frame held to the end of the episode.
 */
export function faceOverlayFilter(box: EditPlan['avatarBox'], totalS: number): string {
  const inner = box.w - 4;
  return [
    `[1:v]fps=${FPS},scale=${inner}:${inner}:flags=lanczos,tpad=stop_mode=clone:stop_duration=${(totalS + 1).toFixed(3)},pad=${box.w}:${box.h}:2:2:color=0x3a3d48[face]`,
    `[0:v][face]overlay=${box.x}:${box.y}:shortest=1,format=yuv420p[v]`,
  ].join(';');
}

/** Everything renderEpisode checks about the plan and its recordings before it encodes anything. Throws naming the clip. */
export function validatePlan(plan: EditPlan, recordings: ReadonlyMap<string, SegmentFiles>): void {
  if (plan.clips.length === 0) throw new Error('renderEpisode: the plan has no clips');
  plan.clips.forEach((clip, i) => {
    const rec = recordings.get(clip.dir);
    if (!rec) throw new Error(`renderEpisode: clip ${i} is cut from the recording ${clip.dir}, which was not given (given: ${[...recordings.keys()].join(', ') || 'none'})`);
    if (rec.audio.length === 0) throw new Error(`renderEpisode: the recording ${clip.dir} has no audio`);
    if (clip.speed !== 1 && clip.music !== 'off') throw new Error(`renderEpisode: clip ${i} is sped up (${clip.label ?? `${clip.speed}×`}) but keeps the page sound (${clip.music}): sped-up music is never played`);
    if (clip.joined !== undefined && clip.music !== 'off') throw new Error(`renderEpisode: clip ${i} joins several stretches but keeps the page sound (${clip.music})`);
    if (clip.speed !== 1 && clip.label === undefined) throw new Error(`renderEpisode: clip ${i} is sped up (${clip.speed}×) but has no speed label`);
    if (clip.label !== undefined && !existsSync(LABEL_FONT)) throw new Error(`renderEpisode: the font of the speed label, ${LABEL_FONT}, is missing (apt install fonts-dejavu-core)`);
  });
  const counts = clipFrameCounts(plan.clips);
  plan.clips.forEach((clip, i) => {
    if (counts[i]! < 1) throw new Error(`renderEpisode: clip ${i} is shorter than one frame (${clipSeconds(clip)} s)`);
    clipFrames(recordings.get(clip.dir)!, clip, i);
  });
}

/** A face may be this much longer than the episode; more means it was made from the wrong track. */
export const FACE_MAX_LONG_S = 2;

/** Throws unless the face video's length is within the episode's (short by at most 1 s, long by at most 2 s). */
export function checkFaceLength(face: string, totalS: number): void {
  if (!existsSync(face)) throw new Error(`the face video ${face} is missing`);
  const faceS = mediaSeconds(face);
  if (faceS < totalS - FACE_MAX_SHORT_S) throw new Error(`the face video ${face} is ${faceS.toFixed(1)} s, shorter than the episode (${totalS.toFixed(1)} s) by more than ${FACE_MAX_SHORT_S} s`);
  if (faceS > totalS + FACE_MAX_LONG_S) throw new Error(`the face video ${face} is ${faceS.toFixed(1)} s, longer than the episode (${totalS.toFixed(1)} s) by more than ${FACE_MAX_LONG_S} s: made from the wrong track?`);
}

/**
 * Renders the plan to `outFile` (MP4) and writes the plan as edit.json next to it. Work files go to `<outFile>.parts`
 * (removed once the episode is made).
 */
export function renderEpisode(plan: EditPlan, recordings: ReadonlyMap<string, SegmentFiles>, outFile: string, face?: string): void {
  validatePlan(plan, recordings);
  if (face !== undefined) checkFaceLength(face, plan.totalS);
  const work = `${outFile}.parts`;
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });

  // A recording's audio is one WebM stream per tap, cut in pieces (only a stream's first chunk has the header); a reload
  // of the page starts a new tap. Each stream is joined and decoded, and put at its own time on the recording's one
  // time line (from its first stream's start), once, when a clip first needs it.
  const pageAudio = new Map<string, { wav: string; startMs: number }>();
  const pageAudioOf = (dir: string, rec: SegmentFiles) => {
    const known = pageAudio.get(dir);
    if (known) return known;
    const n = pageAudio.size + 1;
    const streams = audioStreams(rec.audio);
    const startMs = streams[0]!.startMs;
    const inputs: string[] = [];
    streams.forEach((st, k) => {
      const webm = join(work, `page-${n}-${k + 1}.webm`);
      writeFileSync(webm, Buffer.concat(st.files.map((f) => readFileSync(f))));
      inputs.push('-i', webm);
    });
    const wav = join(work, `page-${n}.wav`);
    if (streams.length === 1) ffmpeg([...inputs, '-ar', String(RATE), '-ac', '2', '-c:a', 'pcm_s16le', wav]);
    else {
      const graph = `${streams.map((st, k) => `[${k}:a]aresample=${RATE},adelay=${Math.round(st.startMs - startMs)}:all=1[s${k}]`).join(';')};${streams.map((_, k) => `[s${k}]`).join('')}amix=inputs=${streams.length}:normalize=0:duration=longest[out]`;
      ffmpeg([...inputs, '-filter_complex', graph, '-map', '[out]', '-ar', String(RATE), '-ac', '2', '-c:a', 'pcm_s16le', wav]);
    }
    const made = { wav, startMs };
    pageAudio.set(dir, made);
    return made;
  };

  const videoParts: string[] = [];
  const audioParts: string[] = [];
  const counts = clipFrameCounts(plan.clips);
  plan.clips.forEach((clip, i) => {
    const segments = recordings.get(clip.dir)!;
    const frames = counts[i]!;
    if (frames < 1) throw new Error(`renderEpisode: clip ${i} is shorter than one frame (${clipSeconds(clip)} s)`);
    const seconds = frames / FPS;

    const list = join(work, `clip-${i}.ffconcat`);
    const shown = clipFrames(segments, clip, i);
    writeFileSync(list, framesToConcatList(shown.frames, shown.endMs));
    const video = join(work, `clip-${i}.mp4`);
    ffmpeg([
      '-f', 'concat', '-safe', '0', '-i', list,
      '-vf', clipVideoFilter(clip),
      '-frames:v', String(frames), '-r', String(FPS),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-an',
      video,
    ]);
    videoParts.push(video);

    // Audio: the page's sound for the stretch (at its speed and level, or none), with the narration lines at their times.
    const inputs: string[] = [];
    const chains: string[] = [];
    const mixed: string[] = [];
    if (clip.music !== 'off') {
      const { wav: pageWav, startMs: audioStartMs } = pageAudioOf(clip.dir, segments);
      const startS = (clip.fromMs - audioStartMs) / 1000;
      const lenS = (clip.toMs - clip.fromMs) / 1000;
      // Page audio before the tap started is silence: the stretch is delayed by that much.
      const lead = startS < 0 ? [`adelay=${Math.round(-startS * 1000)}:all=1`] : [];
      inputs.push('-i', pageWav);
      chains.push(
        `[0:a]${[
          `atrim=start=${Math.max(0, startS).toFixed(4)}:end=${(startS + lenS).toFixed(4)}`,
          'asetpts=PTS-STARTPTS',
          ...lead,
          ...atempo(clip.speed),
          `volume=${clip.music === 'ducked' ? `-${DUCK_DB}dB` : '0dB'}`,
        ].join(',')}[page]`,
      );
      mixed.push('[page]');
    }
    for (const n of clip.narration ?? []) {
      const k = inputs.length / 2;
      inputs.push('-i', n.file);
      chains.push(`[${k}:a]aresample=${RATE},aformat=channel_layouts=stereo,adelay=${Math.round(n.atS * 1000)}:all=1[n${k}]`);
      mixed.push(`[n${k}]`);
    }
    const audio = join(work, `clip-${i}.wav`);
    const end = `apad,atrim=end_sample=${Math.round(seconds * RATE)}`;
    if (mixed.length === 0) {
      ffmpeg(['-f', 'lavfi', '-i', `anullsrc=r=${RATE}:cl=stereo`, '-af', `atrim=end_sample=${Math.round(seconds * RATE)}`, '-c:a', 'pcm_s16le', audio]);
    } else {
      const graph = [...chains, `${mixed.join('')}amix=inputs=${mixed.length}:normalize=0:duration=longest,aresample=${RATE},aformat=channel_layouts=stereo,${end}[out]`].join(';');
      ffmpeg([...inputs, '-filter_complex', graph, '-map', '[out]', '-ar', String(RATE), '-ac', '2', '-c:a', 'pcm_s16le', audio]);
    }
    audioParts.push(audio);
  });

  const quote = (p: string) => `'${p.replaceAll("'", "'\\''")}'`;
  const concatList = (name: string, files: string[]) => {
    const f = join(work, name);
    writeFileSync(f, `ffconcat version 1.0\n${files.map((p) => `file ${quote(p)}`).join('\n')}\n`);
    return f;
  };
  const video = join(work, 'video.mp4');
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', concatList('video.ffconcat', videoParts), '-c', 'copy', video]);
  const audio = join(work, 'audio.wav');
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', concatList('audio.ffconcat', audioParts), '-c', 'copy', audio]);
  mkdirSync(dirname(outFile), { recursive: true });
  if (face === undefined) ffmpeg(['-i', video, '-i', audio, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', outFile]);
  else {
    ffmpeg(['-i', video, '-i', face, '-i', audio, '-filter_complex', faceOverlayFilter(plan.avatarBox, plan.totalS), '-map', '[v]', '-map', '2:a', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', outFile]);
  }
  writeFileSync(join(dirname(outFile), 'edit.json'), `${JSON.stringify(plan, null, 2)}\n`);
  rmSync(work, { recursive: true });
}

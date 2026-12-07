// The casting as an MP4 made on the viewer's own machine (owner 2026-12-06: "Export as MP4", rendered in the browser on
// the user's hardware). The player's own scene is stepped frame by frame, not in real time: each frame is drawn (the 3D
// canvas, then the flat overlay over it), copied into one frame of the video and handed to the browser's H.264 encoder
// (WebCodecs: the browser picks the GPU's encoder where there is one); the whole soundtrack goes to the browser's AAC encoder; mediabunny writes the
// MP4. The viewer chooses the file's name and folder first (the browser's save dialog, opened by the click: a download
// started minutes after the click is blocked by the browser); the finished video is written there and checked. A browser
// without the encoders or the save dialog gets a plain message saying so.
import { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, QUALITY_HIGH, canEncodeAudio, canEncodeVideo } from 'mediabunny';

/** Frames per second of the exported video. */
export const EXPORT_FPS = 30;

/** The export was stopped by the viewer (Cancel, or leaving the page). */
export class ExportCancelled extends Error {
  constructor() {
    super('The export was cancelled.');
  }
}

/** How many frames a video of `durationSeconds` has. */
export function exportFrameCount(durationSeconds: number, fps: number = EXPORT_FPS): number {
  if (!(durationSeconds > 0)) throw new Error(`The MP4 export: the casting's length must be positive, got ${durationSeconds} s.`);
  return Math.ceil(durationSeconds * fps);
}

/** The downloaded file's name: the song's title (without characters file systems refuse) and "casting". */
export function exportFileName(title: string): string {
  const clean = title.replace(/[\\/:*?"<>|\u0000-\u001f]/gu, '').replace(/\s+/gu, ' ').trim();
  if (clean === '') throw new Error(`The MP4 export: the song's title "${title}" leaves nothing to name the file with.`);
  return `${clean} - casting.mp4`;
}

/** The soundtrack must be as long as the timeline the pictures follow (within half a second: the MP3's padding). */
export function checkSoundtrackLength(soundSeconds: number, timelineSeconds: number): void {
  if (Math.abs(soundSeconds - timelineSeconds) > 0.5) {
    throw new Error(`The MP4 export: the soundtrack is ${soundSeconds.toFixed(2)} s long but the casting is ${timelineSeconds.toFixed(2)} s. Open the casting again.`);
  }
}

/** Why this browser cannot export the casting, or null when it can. */
export async function exportUnsupported(width: number, height: number, sound: { sampleRate: number; numberOfChannels: number }): Promise<string | null> {
  if (typeof window === 'undefined' || !('showSaveFilePicker' in window)) {
    return 'This browser cannot save a file where you choose. Use Chrome or Edge on a computer to export the MP4.';
  }
  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') {
    return 'This browser cannot make videos itself. Use Chrome or Edge on a computer to export the MP4.';
  }
  if (!(await canEncodeVideo('avc', { width, height, quality: QUALITY_HIGH }))) {
    return `This browser cannot encode H.264 video at ${width}×${height}, which an MP4 needs. Use Chrome or Edge on a computer to export it.`;
  }
  if (!(await canEncodeAudio('aac', { sampleRate: sound.sampleRate, numberOfChannels: sound.numberOfChannels, quality: QUALITY_HIGH }))) {
    return 'This browser cannot encode AAC sound, which an MP4 needs. Use Chrome or Edge on Windows or a Mac to export it.';
  }
  return null;
}

/** The scene's two canvases on the player's stage: the 3D one (WebGL) and the flat overlay drawn over it (2D). */
export function sceneCanvases(stage: HTMLElement): { gl: HTMLCanvasElement; overlay: HTMLCanvasElement } {
  const canvases = [...stage.querySelectorAll('canvas')];
  if (canvases.length !== 2) throw new Error(`The MP4 export: the stage has ${canvases.length} canvases; the casting draws two (the 3D scene and the overlay).`);
  // A WebGL canvas has no 2D context (getContext('2d') is null); the overlay's is the one it draws with.
  const flat = canvases.filter((c) => c.getContext('2d') !== null);
  if (flat.length !== 1) throw new Error(`The MP4 export: ${flat.length} of the stage's canvases are 2D; the casting has one (the overlay).`);
  const overlay = flat[0]!;
  return { gl: canvases.find((c) => c !== overlay)!, overlay };
}

/** One second of `sound` from `fromSeconds` (shorter at its end), as an AudioBuffer of its own. */
function soundSlice(sound: AudioBuffer, fromSeconds: number, seconds: number): AudioBuffer | null {
  const from = Math.round(fromSeconds * sound.sampleRate);
  const to = Math.min(sound.length, Math.round((fromSeconds + seconds) * sound.sampleRate));
  if (to <= from) return null;
  const slice = new AudioBuffer({ length: to - from, numberOfChannels: sound.numberOfChannels, sampleRate: sound.sampleRate });
  for (let c = 0; c < sound.numberOfChannels; c++) slice.copyToChannel(sound.getChannelData(c).subarray(from, to), c);
  return slice;
}

export type RenderMp4Args = {
  width: number;
  height: number;
  durationSeconds: number;
  /** The whole soundtrack, as long as the casting. */
  sound: AudioBuffer;
  canvases: { gl: HTMLCanvasElement; overlay: HTMLCanvasElement };
  /** Makes the scene show the moment `t` (seconds) and waits for anything it then loads. */
  prepare: (t: number) => Promise<void>;
  /** Draws the 3D scene at `t`; the frame is copied right after, before the browser can clear the WebGL canvas. */
  draw: (t: number) => void;
  /** Frames done so far, of all. */
  onProgress: (done: number, total: number) => void;
  signal: AbortSignal;
};

/** Renders the casting frame by frame into an MP4 (H.264 and AAC). Throws ExportCancelled when `signal` aborts. */
export async function renderMp4(args: RenderMp4Args): Promise<Blob> {
  const { width, height, durationSeconds, sound, canvases, signal } = args;
  if (width % 2 !== 0 || height % 2 !== 0) throw new Error(`The MP4 export: H.264 needs an even width and height, the casting is ${width}×${height}.`);
  const total = exportFrameCount(durationSeconds);
  const frame = new OffscreenCanvas(width, height);
  const ctx = frame.getContext('2d');
  if (!ctx) throw new Error('The MP4 export: no 2D context to compose the frames on.');
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const video = new CanvasSource(frame, { codec: 'avc', quality: QUALITY_HIGH });
  const audio = new AudioBufferSource({ codec: 'aac', quality: QUALITY_HIGH });
  output.addVideoTrack(video, { frameRate: EXPORT_FPS });
  output.addAudioTrack(audio);
  await output.start();
  try {
    let soundUpTo = 0;
    for (let n = 0; n < total; n++) {
      if (signal.aborted) throw new ExportCancelled();
      const t = n / EXPORT_FPS;
      // The sound a second at a time, ahead of the pictures, so the file's tracks stay interleaved.
      while (soundUpTo <= t) {
        const slice = soundSlice(sound, soundUpTo, 1);
        soundUpTo += 1;
        if (slice) await audio.add(slice);
      }
      await args.prepare(t);
      args.draw(t);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(canvases.gl, 0, 0, width, height);
      ctx.drawImage(canvases.overlay, 0, 0, width, height);
      await video.add(t, 1 / EXPORT_FPS);
      args.onProgress(n + 1, total);
    }
    // The rest of the sound (none, unless it runs past the last frame).
    const rest = soundSlice(sound, soundUpTo, sound.duration);
    if (rest) await audio.add(rest);
    if (signal.aborted) throw new ExportCancelled();
    await output.finalize();
  } catch (err) {
    await output.cancel();
    throw err;
  }
  const { buffer } = output.target;
  if (!buffer) throw new Error('The MP4 export: the finished video has no bytes.');
  return new Blob([buffer], { type: 'video/mp4' });
}

/** The parts of the File System Access API the export uses (Chrome and Edge; not in TypeScript's DOM types). */
export interface SaveFile {
  readonly name: string;
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>;
  getFile(): Promise<File>;
}
type SavePicker = (options: { suggestedName: string; startIn: 'downloads'; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<SaveFile>;

/** The browser's save dialog (opening in Downloads) for an MP4 named `suggestedName`: the file chosen, or null when the viewer closed the
 *  dialog. Call it from the click itself (the browser opens the dialog only then). */
export async function pickMp4File(suggestedName: string): Promise<SaveFile | null> {
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (!picker) throw new Error('This browser cannot save a file where you choose. Use Chrome or Edge on a computer to export the MP4.');
  try {
    return await picker.call(window, { suggestedName, startIn: 'downloads', types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }] });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null;
    throw err;
  }
}

/** Writes `blob` into `file` and checks the file then holds all of it. */
export async function writeMp4(file: SaveFile, blob: Blob): Promise<void> {
  const out = await file.createWritable();
  await out.write(blob);
  await out.close();
  const written = (await file.getFile()).size;
  if (written !== blob.size) throw new Error(`The MP4 export: "${file.name}" holds ${written} bytes after writing, not the video's ${blob.size}.`);
}

// The Studio's producer bridge: a small, opt-in object on `window` that lets the AI producer (apps/producer, a separate
// Node program driving the real Studio in a headless browser) read the Studio's state and record the player's audio
// (docs/superpowers/specs/2026-12-14-ai-producer-episodes-design.md). It is installed only when the page's session
// storage says `casperakiProducer` = '1'.
//
// This file is imported by apps/producer by relative path: no React and no browser-only imports here (type imports of
// the song-schema by subpath only). The React side is useProducerBridge.ts.

import type { MixOverrides, Song } from '@casperaki/song-schema/schemas';

import type { MixSnapshot } from '../editor/mixSnapshot';
import type { TrackLevels, TrackPart } from '../editor/songFacts';

/** What the song assistant is told of the open song (editor/useSongFacts.ts sends exactly this with every message). */
export interface SongFacts {
  readonly songId: string;
  readonly song: Song | undefined;
  readonly title: string | undefined;
  readonly pro: boolean;
  readonly mix: MixSnapshot | undefined;
  readonly levels: readonly TrackLevels[] | undefined;
  readonly parts: readonly TrackPart[] | undefined;
  readonly problems: { readonly mix: string | undefined; readonly levels: string | undefined };
  /** Absent when the song's mix has no overrides. */
  readonly mixOverrides?: MixOverrides;
}

export interface ProducerJob {
  readonly id: string;
  readonly label: string;
  readonly state: 'running' | 'done' | 'failed';
}

export interface ProducerSnapshot {
  readonly songId: string;
  readonly song: Song;
  readonly title: string;
  readonly pro: boolean;
  readonly mix?: MixSnapshot;
  readonly levels?: readonly TrackLevels[];
  readonly parts?: readonly TrackPart[];
  readonly problems: { readonly mix?: string; readonly levels?: string };
  readonly mixOverrides?: MixOverrides;
  readonly playing: boolean;
  /** The song played to its end (the live player's status is 'ended'): playback that stopped because the song ran out. */
  readonly ended: boolean;
  /** An edit is being applied or rendered: the player waits until false. */
  readonly settling: boolean;
  readonly jobs: readonly ProducerJob[];
  /** The tracks muted and soloed in the Studio's mixer (live player state, not part of the song). */
  readonly mixer: { readonly muted: readonly string[]; readonly soloed: readonly string[] };
  /** The song has edits not saved yet (the editor's Save button shows). */
  readonly unsaved: boolean;
}

/** A place in the open piano roll: beats from the section's start, and a note as the song stores it (MIDI). */
export interface RollPoint {
  readonly beat: number;
  readonly midi: number;
}

export interface ProducerBridge {
  snapshot(): ProducerSnapshot;
  /** Starts sending the player's output as 1-second WebM/Opus chunks to window.__producerAudioChunk(base64, startedAtMs,
   *  tapId). The tap belongs to the page, not to this bridge: it goes on when the editor is left and opened again (New
   *  song), and only a new document (a reload) ends it. */
  startAudioTap(): void;
  /** Whether the page's audio tap is running (a reload ends it: the producer's recorder starts it again). */
  audioTapRunning(): boolean;
  /** Where these places of the open piano roll are on the page (viewport pixels), the roll scrolled first so they all
   *  show. Throws when no piano roll is open or a place is not on it. */
  pianoRollPoints(points: readonly RollPoint[]): { x: number; y: number }[];
}

/** The open piano roll's aim (ClipDetail PianoRoll sets it while it is on the page). */
type RollAim = (points: readonly RollPoint[]) => { x: number; y: number }[];
let rollAim: RollAim | undefined;
/** The piano roll on the page puts its aim here (the latest roll to open is the one aimed at). */
export function setPianoRollAim(aim: RollAim): void {
  rollAim = aim;
}
/** A piano roll leaving the page takes its aim away: only its own (another roll may have opened since). */
export function clearPianoRollAim(aim: RollAim | undefined): void {
  if (aim !== undefined && rollAim === aim) rollAim = undefined;
}

declare global {
  interface Window {
    __casperakiProducer?: ProducerBridge;
    /** Provided by the producer's browser driver: receives each audio chunk (startedAtMs is epoch milliseconds). */
    __producerAudioChunk?: (base64: string, startedAtMs: number, tapId: string) => void;
  }
}

/** One Pro setting of a bus plugin in the snapshot's mix (the mixer's values, with the song's Pro changes): what
 *  set_bus_setting's click path and check read. Throws naming the bus, slot or setting the mix does not have. */
export function busSettingOf(mix: MixSnapshot, bus: string, slot: number, index: number): { readonly name: string; readonly value: number; readonly standard: number } {
  const b = mix.buses.find((x) => x.bus === bus);
  if (b === undefined) throw new Error(`The mix has no bus "${bus}" (buses: ${mix.buses.map((x) => x.bus).join(', ')})`);
  const plugin = b.plugins.find((p) => p.slot === slot);
  if (plugin === undefined) throw new Error(`The ${bus} bus has no plugin in slot ${slot} (slots: ${b.plugins.map((p) => p.slot).join(', ') || 'none'})`);
  const param = plugin.params.find((p) => p.index === index);
  if (param === undefined) throw new Error(`${plugin.name} on the ${bus} bus has no setting ${index}`);
  return { name: param.name, value: param.value, standard: param.standard };
}

/** Where the editor is in applying an edit (state the Studio already keeps for its own indicators). */
export interface ProducerEditState {
  readonly playing: boolean;
  /** The live player's status is 'ended' (the song reached its end). */
  readonly ended: boolean;
  /** A brain-written edit is under way (the editor's edit bar: useTrackEdits busy). */
  readonly editing: boolean;
  /** The autosave's status (state/saver.ts SaveStatus.state). */
  readonly saveState: 'saved' | 'pending' | 'saving' | 'failed';
  /** A finished task's result is going into the open song (the hourglass). */
  readonly applying: boolean;
  /** The live player is preparing (rendering) the song. */
  readonly loading: boolean;
  /** The editor has edits not saved yet (session editorDirty). */
  readonly unsaved: boolean;
  /** The tracks (lanes) muted and soloed in the live player. */
  readonly muted: readonly string[];
  readonly soloed: readonly string[];
}

/** An edit is being applied or rendered. A failed autosave is not in progress: its edits wait unsaved. */
export function isSettling(s: ProducerEditState): boolean {
  return s.editing || s.saveState === 'pending' || s.saveState === 'saving' || s.applying || s.loading;
}

/** A background task as the Tasks menu lists it (api/tasks.ts BackgroundTask, the parts the bridge reads). */
export interface TaskLike {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly state: string;
  /** The song's version the task is on; null for a task on no song. */
  readonly songId?: string | null;
}

/** The tasks on the open song only (`openId` and each task's song id as the saver knows them: `versionOf`). */
export function tasksOnSong<T extends TaskLike>(tasks: readonly T[], openId: string, versionOf: (id: string) => string): T[] {
  return tasks.filter((t) => t.songId !== undefined && t.songId !== null && versionOf(t.songId) === openId);
}

/**
 * The tasks as producer jobs. A task whose result is ready is still running as far as the song goes: it is done only
 * when its result is in the song. A state this does not know throws.
 */
export function jobsOf(tasks: readonly TaskLike[]): ProducerJob[] {
  return tasks.map((t) => {
    switch (t.state) {
      case 'running':
      case 'ready':
        return { id: t.id, label: `${t.kind}: ${t.title}`, state: 'running' as const };
      case 'done':
        return { id: t.id, label: `${t.kind}: ${t.title}`, state: 'done' as const };
      case 'failed':
        return { id: t.id, label: `${t.kind}: ${t.title}`, state: 'failed' as const };
      default:
        throw new Error(`Producer bridge: task ${t.id} (${t.kind}) is in the state "${t.state}", which has no producer job state`);
    }
  });
}

/** What the bridge reads of the Studio each time it is asked. */
export interface ProducerInputs {
  readonly facts: SongFacts;
  readonly state: ProducerEditState;
  /** The Tasks menu's list; undefined while it has not loaded. */
  readonly tasks: readonly TaskLike[] | undefined;
}

export function buildSnapshot(i: ProducerInputs): ProducerSnapshot {
  const { facts, state, tasks } = i;
  if (!facts.song || facts.title === undefined) throw new Error('Producer bridge: no song is open in the Studio');
  if (!tasks) throw new Error('Producer bridge: the Studio has not loaded its tasks yet');
  return {
    songId: facts.songId,
    song: facts.song,
    title: facts.title,
    pro: facts.pro,
    ...(facts.mix !== undefined ? { mix: facts.mix } : {}),
    ...(facts.levels !== undefined ? { levels: facts.levels } : {}),
    ...(facts.parts !== undefined ? { parts: facts.parts } : {}),
    problems: {
      ...(facts.problems.mix !== undefined ? { mix: facts.problems.mix } : {}),
      ...(facts.problems.levels !== undefined ? { levels: facts.problems.levels } : {}),
    },
    ...(facts.mixOverrides !== undefined ? { mixOverrides: facts.mixOverrides } : {}),
    playing: state.playing,
    ended: state.ended,
    settling: isSettling(state),
    jobs: jobsOf(tasks),
    mixer: { muted: [...state.muted], soloed: [...state.soloed] },
    unsaved: state.unsaved,
  };
}

export const PRODUCER_FLAG = 'casperakiProducer';
const CHUNK_MS = 1000;
const AUDIO_TYPE = 'audio/webm;codecs=opus';

/** Everything the bridge touches outside itself, so it can be tested without a browser. */
export interface ProducerEnv {
  readonly window: Window;
  readonly storage: Pick<Storage, 'getItem'>;
  /** The page's clock: epoch milliseconds (performance.timeOrigin + performance.now()). */
  now(): number;
  /** The live player's output as a stream (livePlayer.tapOutput). */
  tapOutput(): MediaStream;
  /** Lets go of what tapOutput made (livePlayer.closeTap), once the tap has stopped. */
  closeTap(): void;
  /** The latest Studio state. */
  read(): ProducerInputs;
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/**
 * Puts the bridge on `window.__casperakiProducer` when the session flag is set. Returns the function that takes it off
 * again, or undefined when the flag is not set (nothing installed).
 */
/**
 * The page's audio tap: one per document, outliving the editor (and so the bridge) it was started from. Leaving the
 * editor (← Songs, New song) unmounts the editor and takes its bridge off; the recording goes on.
 */
let tap: { recorder: MediaRecorder; closeTap: () => void; closed: boolean } | undefined;
/** The first failure of the audio tap: every bridge call throws it from then on, so the runner sees it. */
let tapFailure: Error | undefined;

function closePageTap(): void {
  if (!tap || tap.closed) return;
  if (tap.recorder.state !== 'inactive') tap.recorder.stop();
  tap.closed = true;
  tap.closeTap();
}

/** Stops the page's audio tap and forgets it (and its failure): the page is done recording. */
export function stopAudioTap(): void {
  closePageTap();
  tap = undefined;
  tapFailure = undefined;
}

const failTap = (err: unknown) => {
  tapFailure ??= err instanceof Error ? err : new Error(String(err));
  closePageTap();
};

const throwIfTapFailed = () => {
  if (tapFailure) throw new Error(`Producer bridge: the audio tap failed: ${tapFailure.message}`, { cause: tapFailure });
};

/**
 * Puts the bridge on `window.__casperakiProducer` when the session flag is set. Returns the function that takes it off
 * again, or undefined when the flag is not set (nothing installed).
 */
export function installProducerBridge(env: ProducerEnv): (() => void) | undefined {
  if (env.storage.getItem(PRODUCER_FLAG) !== '1') return undefined;
  const bridge: ProducerBridge = {
    pianoRollPoints: (points) => {
      if (!rollAim) throw new Error('Producer bridge: no piano roll is open');
      return rollAim(points);
    },
    snapshot: () => {
      throwIfTapFailed();
      return buildSnapshot(env.read());
    },
    audioTapRunning: () => {
      throwIfTapFailed();
      return tap !== undefined && !tap.closed;
    },
    startAudioTap() {
      throwIfTapFailed();
      if (tap) throw new Error('Producer bridge: the audio tap is already running');
      const send = env.window.__producerAudioChunk;
      if (typeof send !== 'function') throw new Error('Producer bridge: window.__producerAudioChunk is not set, so the audio has nowhere to go');
      if (!MediaRecorder.isTypeSupported(AUDIO_TYPE)) throw new Error(`Producer bridge: this browser cannot record ${AUDIO_TYPE}`);
      const rec = new MediaRecorder(env.tapOutput(), { mimeType: AUDIO_TYPE });
      // One recorder is one WebM stream (only its first chunk has the header): its chunks carry its id.
      const tapId = `tap-${Math.round(env.now())}-${Math.random().toString(36).slice(2, 8)}`;
      // Each chunk starts when the period it records started: when recording began, then when the chunk before it was cut.
      let periodStart = env.now();
      // Chunks go out in the order they were cut, whatever order the encoding finishes in; a failed send stops them all.
      let queue: Promise<void> = Promise.resolve();
      rec.ondataavailable = (e) => {
        const startedAtMs = periodStart;
        periodStart = env.now();
        queue = queue.then(async () => {
          if (tapFailure) return;
          send(await toBase64(e.data), startedAtMs, tapId);
        }).catch(failTap);
      };
      rec.onerror = (e) => failTap(new Error(`the audio recorder failed: ${String((e as Event & { error?: unknown }).error)}`));
      rec.start(CHUNK_MS);
      tap = { recorder: rec, closeTap: () => env.closeTap(), closed: false };
    },
  };
  env.window.__casperakiProducer = bridge;
  // Taken off with the editor; the page's audio tap goes on (stopAudioTap ends it).
  return () => {
    if (env.window.__casperakiProducer === bridge) delete env.window.__casperakiProducer;
  };
}

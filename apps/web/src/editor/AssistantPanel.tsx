import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChatThread, type ChatToolCall } from '@teamsuzie/ui';

import { songsApi, songsQueryKeys } from '../api/songs';
import { livePlayer, type MixConfigJson, type ResolvedMix } from '../audio/livePlayer';
import { resolveEngineEvents } from '../audio/resolveNotes';
import { changeBusParam, changeLane, changeLaneRoute, linkedLanes, resetProMix, useProMix } from '../audio/proMix';
import { useLiveTransport } from '../audio/useLiveTransport';
import { useSession } from '../state/session';
import { useStartJob } from './startJob';
import type { JobRequest } from '../api/tasks';
import { useSaveSong } from '../state/useSongActions';
import { isEmptyMixOverrides, withVocalTrackLanes, type Song } from '@casperaki/song-schema/schemas';
import { secondsPerBar, timeSignatureOf } from '@casperaki/song-schema/time-signature';
import { mixSnapshot } from './mixSnapshot';
import { buildSequencerModel } from './sequencerModel';
import { levelsBySection, partsOf, type TrackPart } from './songFacts';

const OPEN_STORAGE = 'casperaki.assistant.open';

/**
 * The theme tokens @teamsuzie/ui's ChatThread draws with (bubbles, borders,
 * tool rows), in this app's dark palette. Set on the panel only: the app's
 * own `--color-muted` is a text colour, the chat's is a surface.
 */
export const CHAT_THEME = {
  '--color-background': '#1e1f23',
  '--color-foreground': '#e6e7ea',
  '--color-primary': '#6fa8e8',
  '--color-border': '#34363d',
  '--color-muted': '#2a2c32',
  '--color-muted-foreground': '#9a9ca5',
  '--color-card': '#26282d',
} as CSSProperties;

/** Things only the page can do, asked for by the assistant's tools. */
type ClientAction =
  | { kind: 'play'; fromSection?: string }
  | { kind: 'stop' }
  | { kind: 'loop'; section: string }
  | { kind: 'mute' | 'unmute' | 'solo' | 'unsolo'; track: string }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'save' }
  | { kind: 'renameSong'; title: string }
  | { kind: 'export' }
  | { kind: 'openTab'; tab: 'timeline' | 'video' }
  | { kind: 'goTo'; section?: string; bar?: number }
  | { kind: 'revert' }
  | { kind: 'newSong'; genre: string; key: string; bpm: number }
  | { kind: 'mixTrack'; track: string; levelDb?: number; reverb?: number; delay?: number; chorus?: number; bus?: string | null }
  | { kind: 'busSetting'; bus: string; slot: number; param: number; value: number }
  | { kind: 'resetMix' }
  | { kind: 'startJob'; job: JobRequest; label: string };

interface ToolResult {
  summary?: string;
  song?: Song;
  action?: ClientAction;
}

function readOpen(): boolean {
  try {
    return window.localStorage.getItem(OPEN_STORAGE) === '1';
  } catch {
    return false;
  }
}
function writeOpen(on: boolean): void {
  try {
    window.localStorage.setItem(OPEN_STORAGE, on ? '1' : '0');
  } catch {
    // Not remembered in this browser; the panel still opens and closes now.
  }
}

/**
 * The song assistant, on the Song tab: a chat that explains the open song (how
 * it is written, how it is mixed and why) and edits it with the same moves as
 * the page (sounds, patterns, tracks, sections, transitions, drums); it also
 * drives playback, save and export. Every change it makes is one
 * undoable edit, applied here as the brain's tools return it.
 */
export function AssistantPanel() {
  const [open, setOpenState] = useState(readOpen);
  const setOpen = (on: boolean) => {
    setOpenState(on);
    writeOpen(on);
  };
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-9 shrink-0 flex-col items-center justify-center gap-2 border-l border-black/70 bg-[#202124] text-[12px] text-white/70 hover:bg-[#2a2b30] hover:text-white"
        title="Open the song assistant"
        aria-label="Open the song assistant"
      >
        <span aria-hidden="true">✦</span>
        <span className="[writing-mode:vertical-rl]">Assistant</span>
      </button>
    );
  }
  return <OpenPanel onClose={() => setOpen(false)} />;
}

function OpenPanel({ onClose }: { onClose(): void }) {
  const { songId } = useParams<{ songId: string }>();
  if (!songId) throw new Error('AssistantPanel: no song id in the route');
  const navigate = useNavigate();
  const { viewSong, applyEdit, setActiveTitle, setActiveSong } = useSession();
  const queryClient = useQueryClient();
  // The assistant always reads the mix; it can change it in Pro mode only.
  const pro = useProMix();
  const [resolved, setResolved] = useState<{ mix: ResolvedMix; standard: MixConfigJson['rackChains'] } | undefined>(undefined);
  const [parts, setParts] = useState<readonly TrackPart[] | undefined>(undefined);
  const [mixError, setMixError] = useState<string | undefined>(undefined);
  const transport = useLiveTransport();
  const save = useSaveSong();
  const rename = useMutation({
    mutationFn: (title: string) => songsApi.rename(songId, title),
    onSuccess: ({ project }) => setActiveTitle(project.title),
  });
  const render = useMutation({ mutationFn: () => songsApi.render(songId) });
  const [actionError, setActionError] = useState<string | undefined>(undefined);
  const startJob = useStartJob();
  /** Jobs a reply asked for, started after the render that shows the reply's edits (a job starts on the song as the
   *  saver knows it, which a just-applied edit reaches only when the editor has rendered it). */
  const [jobs, setJobs] = useState<readonly { job: JobRequest; label: string }[]>([]);
  useEffect(() => {
    if (jobs.length === 0) return;
    setJobs([]);
    void (async () => {
      for (const { job, label } of jobs) {
        try {
          await startJob(job);
        } catch (err) {
          setActionError(`${label} failed: ${err instanceof Error ? err.message : String(err)}`);
          return;
        }
      }
    })();
  }, [jobs, startJob]);
  const [chatKey, setChatKey] = useState(0); // "New chat" remounts the thread

  const model = useMemo(() => (viewSong ? buildSequencerModel(viewSong) : undefined), [viewSong]);
  // What the engine makes of the version on screen: its mix and the notes it plays (a moment after editing stops, as
  // the timeline's level measurement, with which it shares the lowered song).
  const { liveKey, fetchPayload, editorDirty } = transport;
  useEffect(() => {
    setResolved(undefined);
    setParts(undefined);
    setMixError(undefined);
    if (!liveKey || !model) return;
    let cancelled = false;
    const read = async () => {
      const [mix, payload] = await Promise.all([livePlayer.mixOf(liveKey, fetchPayload), livePlayer.payloadOf(liveKey, fetchPayload)]);
      const events = await resolveEngineEvents(payload);
      if (cancelled) return;
      setResolved({ mix, standard: payload.standardRackChains });
      setParts(partsOf(events, model.tracks.map((t) => t.name)));
    };
    const t = setTimeout(
      () => read().catch((err: unknown) => !cancelled && setMixError(`The assistant cannot read the mix: ${err instanceof Error ? err.message : String(err)}`)),
      editorDirty ? 1500 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // pro.version: the mix was reset or rerouted (the engine resolved it again).
  }, [pro.version, liveKey, fetchPayload, editorDirty, model]);
  const snapshot = useMemo(() => (resolved ? mixSnapshot(resolved.mix, pro.mix, resolved.standard) : undefined), [pro.mix, resolved]);
  // The track levels the timeline measured for this version.
  const onMeasured = useCallback((fn: () => void) => livePlayer.onMeasured(fn), []);
  const meters = useSyncExternalStore(onMeasured, () => livePlayer.measured(liveKey));
  const metersProblem = useSyncExternalStore(onMeasured, () => livePlayer.measureProblem(liveKey));
  const levels = useMemo(
    () =>
      meters && model && viewSong
        ? levelsBySection(meters, model.sections, viewSong.bpm, model.beatsPerBar, { measured: meters.mix.config.laneOverrides ?? {}, now: withVocalTrackLanes(pro.mix.lanes, viewSong) })
        : undefined,
    [meters, model, viewSong, pro.mix],
  );

  const sectionSpan = useCallback(
    (name: string) => {
      if (!model || !viewSong) throw new Error('No song is open.');
      const sec = model.sections.find((s) => s.name === name);
      if (!sec) throw new Error(`The song has no section "${name}".`);
      const secPerBar = secondsPerBar(model.timeSignature, viewSong.bpm);
      return { start: sec.startBar * secPerBar, end: (sec.startBar + sec.bars) * secPerBar };
    },
    [model, viewSong],
  );

  const perform = useCallback(
    async (a: ClientAction) => {
      // After an edit the panel reads the mix again in a moment; a change that comes with the edit needs it now.
      const mixNow = async () => {
        if (resolved) return resolved.mix;
        if (!liveKey) throw new Error('No song is open.');
        return livePlayer.mixOf(liveKey, fetchPayload);
      };
      switch (a.kind) {
        case 'play':
          if (a.fromSection) transport.seek(sectionSpan(a.fromSection).start);
          if (!transport.playing) transport.playPause();
          return;
        case 'stop':
          transport.stop(false);
          return;
        case 'loop': {
          const span = sectionSpan(a.section);
          if (!transport.liveKey) throw new Error('No song is open.');
          await livePlayer.play(transport.liveKey, transport.fetchPayload);
          livePlayer.setLoopRange(span);
          livePlayer.setLooping(true);
          livePlayer.seek(span.start);
          return;
        }
        case 'mute':
        case 'unmute':
          livePlayer.setMuted(a.track, a.kind === 'mute');
          return;
        case 'solo':
        case 'unsolo':
          livePlayer.setSolo(a.track, a.kind === 'solo');
          return;
        case 'undo':
        case 'redo':
          applyEdit({ kind: a.kind });
          return;
        case 'save':
          await save.mutateAsync();
          return;
        case 'renameSong':
          await rename.mutateAsync(a.title);
          return;
        case 'export':
          await render.mutateAsync();
          return;
        case 'openTab':
          navigate(`/editor/${songId}/${a.tab}`);
          return;
        case 'goTo': {
          if (!viewSong) throw new Error('No song is open.');
          transport.seek(a.section !== undefined ? sectionSpan(a.section).start : (a.bar! - 1) * secondsPerBar(timeSignatureOf(viewSong), viewSong.bpm));
          return;
        }
        case 'revert':
          applyEdit({ kind: 'revertToOriginal' });
          return;
        case 'newSong': {
          const data = await songsApi.generate({ genre: a.genre as Parameters<typeof songsApi.generate>[0]['genre'], key: a.key, bpm: a.bpm, seed: Math.floor(Math.random() * 1e9) });
          setActiveSong(data);
          void queryClient.invalidateQueries({ queryKey: songsQueryKeys.list });
          queryClient.setQueryData(songsQueryKeys.song(data.id), data);
          navigate(`/editor/${data.id}/timeline`);
          return;
        }
        case 'mixTrack': {
          if (!pro.pro) throw new Error('Pro mode is off: press Pro to change the mix.');
          const lanes = linkedLanes(await mixNow(), a.track);
          const patch = {
            ...(a.levelDb !== undefined ? { volumeDb: a.levelDb } : {}),
            ...(a.reverb !== undefined ? { reverb: a.reverb } : {}),
            ...(a.delay !== undefined ? { delay: a.delay } : {}),
            ...(a.chorus !== undefined ? { chorus: a.chorus } : {}),
          };
          if (Object.keys(patch).length) changeLane(transport.liveKey, lanes, patch);
          if (a.bus !== undefined) await changeLaneRoute(transport.liveKey, transport.fetchPayload, lanes, a.bus ?? undefined);
          return;
        }
        case 'busSetting': {
          if (!pro.pro) throw new Error('Pro mode is off: press Pro to change the mix.');
          const chain = (await mixNow()).config.rackChains.find((c) => c.bus === a.bus);
          const params = pro.mix.buses[a.bus]?.[String(a.slot)] ?? chain?.plugins[a.slot]?.params;
          if (!params) throw new Error(`The ${a.bus} bus has no plugin in slot ${a.slot}.`);
          changeBusParam(transport.liveKey, a.bus, a.slot, params, a.param, a.value);
          return;
        }
        case 'startJob':
          setJobs((q) => [...q, { job: a.job, label: a.label }]);
          return;
        case 'resetMix':
          if (!pro.pro) throw new Error('Pro mode is off: press Pro to change the mix.');
          await resetProMix(transport.liveKey, transport.fetchPayload);
          return;
      }
    },
    [transport, sectionSpan, applyEdit, save, rename, render, navigate, songId, viewSong, setActiveSong, queryClient, pro, resolved, liveKey, fetchPayload],
  );

  const onToolResult = useCallback(
    (call: ChatToolCall) => {
      if (call.status !== 'ok') return;
      const r = call.result as ToolResult | undefined;
      if (!r) return;
      // A changed song arrives whole; it lands as one undoable edit.
      if (r.song) applyEdit({ kind: 'replaceSong', song: r.song });
      if (r.action) {
        setActionError(undefined);
        perform(r.action).catch((err: unknown) => setActionError(err instanceof Error ? err.message : String(err)));
      }
    },
    [applyEdit, perform],
  );

  useEffect(() => setActionError(undefined), [chatKey]);

  return (
    <aside className="flex w-[380px] shrink-0 flex-col border-l border-black/70 bg-[#1e1f23] text-white" style={CHAT_THEME} aria-label="Song assistant">
      <div className="flex items-center gap-2 border-b border-black/60 px-3 py-2">
        <span className="text-[14px] font-semibold">Assistant</span>
        <span className="text-[12px] text-white/45">{snapshot ? (pro.pro ? 'explains and edits this song and its mix' : 'explains and edits this song') : 'reading the song…'}</span>
        <button type="button" onClick={() => setChatKey((k) => k + 1)} className="ml-auto h-7 rounded-full border border-white/20 px-3 text-[12px] text-white/70 hover:border-white/60 hover:text-white" title="Start a new conversation">
          New chat
        </button>
        <button type="button" onClick={onClose} className="h-7 w-7 rounded-full border border-white/20 text-[12px] text-white/70 hover:border-white/60 hover:text-white" aria-label="Close the assistant" title="Close the assistant">
          ✕
        </button>
      </div>
      {mixError ? (
        <p className="border-b border-black/60 bg-err/10 px-3 py-2 text-[12px] text-red-200" role="alert">
          {mixError}
        </p>
      ) : null}
      {actionError ? (
        <p className="border-b border-black/60 bg-err/10 px-3 py-2 text-[12px] text-red-200" role="alert">
          {actionError}
        </p>
      ) : null}
      <div className="min-h-0 flex-1">
        <ChatThread
          key={chatKey}
          endpoint="/api/assistant/chat"
          chatId={null}
          extraBody={{ songId, song: viewSong, title: viewSong?.title, pro: pro.pro, mix: snapshot, levels, parts, problems: { mix: mixError, levels: metersProblem }, ...(isEmptyMixOverrides(pro.mix) ? {} : { mixOverrides: pro.mix }) }}
          onToolResult={onToolResult}
          placeholder="Ask about this song, or say what to change"
          className="casperaki-chat h-full"
        />
      </div>
    </aside>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Textarea } from '@teamsuzie/ui';
import { EXAMPLE_SCRIPTS, type PageAction } from '@casperaki/song-script';
import { secondsPerBar } from '@casperaki/song-schema/time-signature';

import { livePlayer } from '../../audio/livePlayer';
import { useLiveTransport } from '../../audio/useLiveTransport';
import { useSession } from '../../state/session';
import { CHAT_THEME } from '../AssistantPanel';
import { buildSequencerModel } from '../sequencerModel';
import { MusicProgramPanel } from './MusicProgramPanel';
import { makeScriptWorker, runScriptInWorker } from './runScriptInWorker';
import { scriptOutcome, type ScriptOutcome } from './scriptOutcome';

const OPEN_STORAGE = 'casperaki.script.open';
const MODE_STORAGE = 'casperaki.script.mode';

/** What the panel's Lua does: change the open song (a script), or make a new song (a music program). */
type ScriptMode = 'script' | 'music';

function readMode(): ScriptMode {
  try {
    return window.localStorage.getItem(MODE_STORAGE) === 'music' ? 'music' : 'script';
  } catch {
    return 'script';
  }
}
function writeMode(mode: ScriptMode): void {
  try {
    window.localStorage.setItem(MODE_STORAGE, mode);
  } catch {
    // Not remembered in this browser; the mode still changes now.
  }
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
 * The Script panel, on the Song tab next to the assistant: a small Lua program (PICO-8's Lua, the same as the games
 * console) that reads and changes the open song (docs/lua-scripting-proposal.md). Run sends the song and the script
 * to a Web Worker; the changed song comes back whole and lands as one undoable edit. Its second mode, "Make a song",
 * runs a music program and makes a new song of it (MusicProgramPanel, docs/music-code-studio.md).
 */
export function ScriptPanel() {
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
        title="Open the Script panel"
        aria-label="Open the Script panel"
      >
        <span aria-hidden="true">{'{}'}</span>
        <span className="[writing-mode:vertical-rl]">Script</span>
      </button>
    );
  }
  return <OpenScriptPanel onClose={() => setOpen(false)} />;
}

function OpenScriptPanel({ onClose }: { onClose(): void }) {
  const [mode, setModeState] = useState<ScriptMode>(readMode);
  const setMode = (m: ScriptMode) => {
    setModeState(m);
    writeMode(m);
  };
  const tab = (m: ScriptMode, label: string, title: string) => (
    <button
      type="button"
      onClick={() => setMode(m)}
      aria-pressed={mode === m}
      title={title}
      className={`rounded-full px-2.5 py-0.5 text-[12px] ${mode === m ? 'bg-white/15 text-white' : 'text-white/55 hover:text-white'}`}
    >
      {label}
    </button>
  );
  return (
    <aside className="flex w-[420px] shrink-0 flex-col border-l border-black/70 bg-[#1e1f23] text-white" style={CHAT_THEME} aria-label="Script">
      <div className="flex items-center gap-2 border-b border-black/60 px-3 py-2">
        <span className="text-[14px] font-semibold">Script</span>
        <div className="flex gap-1" role="group" aria-label="What the Lua does">
          {tab('script', 'Change this song', 'A script that reads and changes the open song')}
          {tab('music', 'Make a song', 'A music program of loops that becomes a new song')}
        </div>
        <button type="button" onClick={onClose} className="ml-auto h-7 w-7 rounded-full border border-white/20 text-[12px] text-white/70 hover:border-white/60 hover:text-white" aria-label="Close the Script panel" title="Close the Script panel">
          ✕
        </button>
      </div>
      {mode === 'script' ? <SongScriptBody /> : <MusicProgramPanel />}
    </aside>
  );
}

function SongScriptBody() {
  const { viewSong, applyEdit } = useSession();
  const transport = useLiveTransport();
  const [code, setCode] = useState(EXAMPLE_SCRIPTS[0]!.code);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<ScriptOutcome | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  /** Page actions the last run asked for, carried out after the render that shows its song. */
  const [pending, setPending] = useState<readonly PageAction[]>([]);

  const model = useMemo(() => (viewSong ? buildSequencerModel(viewSong) : undefined), [viewSong]);

  const sectionStart = useCallback(
    (name: string) => {
      if (!model || !viewSong) throw new Error('No song is open.');
      const sec = model.sections.find((s) => s.name === name);
      if (!sec) throw new Error(`The song has no section "${name}".`);
      const secPerBar = secondsPerBar(model.timeSignature, viewSong.bpm);
      return { start: sec.startBar * secPerBar, end: (sec.startBar + sec.bars) * secPerBar };
    },
    [model, viewSong],
  );

  useEffect(() => {
    if (pending.length === 0) return;
    setPending([]);
    const key = transport.liveKey;
    if (!key) {
      setFailure('The script asked to play, but no song is open.');
      return;
    }
    void (async () => {
      for (const a of pending) {
        if (a.kind === 'stop') {
          transport.stop(false);
        } else if (a.kind === 'play') {
          await livePlayer.play(key, transport.fetchPayload);
          if (a.section !== undefined) livePlayer.seek(sectionStart(a.section).start);
        } else {
          const span = sectionStart(a.section);
          await livePlayer.play(key, transport.fetchPayload);
          livePlayer.setLoopRange(span);
          livePlayer.setLooping(true);
          livePlayer.seek(span.start);
        }
      }
    })().catch((err: unknown) => setFailure(`Playing after the script failed: ${err instanceof Error ? err.message : String(err)}`));
  }, [pending, transport, sectionStart]);

  const run = useCallback(async () => {
    if (!viewSong) throw new Error('No song is open.');
    setRunning(true);
    setFailure(undefined);
    setOutcome(undefined);
    try {
      // A new seed each run (random numbers differ); the output says which, so a result can be made again.
      const seed = Math.floor(Math.random() * 32768);
      const result = await runScriptInWorker({ song: viewSong, code, seed }, makeScriptWorker);
      const next = scriptOutcome(result);
      setOutcome(next);
      if (next.song) applyEdit({ kind: 'replaceSong', song: next.song });
      if (next.actions.length > 0) setPending(next.actions);
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }, [viewSong, code, applyEdit]);

  return (
    <>
      <div className="flex flex-wrap gap-1.5 border-b border-black/60 px-3 py-2">
        <span className="w-full text-[11px] text-white/45">Examples</span>
        {EXAMPLE_SCRIPTS.map((ex) => (
          <button
            key={ex.id}
            type="button"
            onClick={() => setCode(ex.code)}
            className="rounded-full border border-white/20 px-2.5 py-0.5 text-[11px] text-white/75 hover:border-white/60 hover:text-white"
            title="Put this example in the script box"
          >
            {ex.title}
          </button>
        ))}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
        <Textarea
          value={code}
          onChange={(e) => setCode(e.target.value)}
          spellCheck={false}
          aria-label="Lua script"
          className="min-h-0 flex-1 resize-none font-mono text-[12px] leading-[1.45]"
        />
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" onClick={() => void run()} disabled={running || !viewSong}>
            {running ? 'Running…' : 'Run'}
          </Button>
          <span className="text-[11px] text-white/45">One Ctrl+Z undoes the whole script.</span>
        </div>
        <div className="h-[34%] min-h-[96px] overflow-auto rounded-md border border-white/10 bg-black/30 p-2 font-mono text-[12px]" aria-label="Script output" role="log">
          {failure ? <p className="text-red-200" role="alert">{failure}</p> : null}
          {outcome ? (
            <>
              {outcome.lines.map((line, i) => (
                <div key={i} className="whitespace-pre-wrap text-white/85">
                  {line}
                </div>
              ))}
              {outcome.error ? (
                <p className="mt-1 whitespace-pre-wrap text-red-200" role="alert">
                  {outcome.error.text}
                </p>
              ) : null}
              <p className="mt-1 text-white/45">{outcome.summary}</p>
            </>
          ) : null}
          {!outcome && !failure ? <p className="text-white/35">What the script prints, and any error with its line, shows here.</p> : null}
        </div>
        <p className="text-[11px] leading-snug text-white/40">
          Scripts change notes, drum hits, mutes and sections. Making a part again (new pattern, new melody, new chords) writes it anew and replaces changes made here.
        </p>
      </div>
    </>
  );
}

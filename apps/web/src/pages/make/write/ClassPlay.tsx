import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { BrainError } from '../../../api/client';
import { classPlaysApi, mergeAfterConflict, playText, type Play, type PlayChange, type PlayList, type PlayScene } from '../../../api/classPlays';
import type { WriteTab } from '../programs';
import { download, exportChoices, exportPiece, fileNameFor, type FileFormat } from './files';
import { KIND_LABEL, parseScript } from './script';
import { ScriptPage } from './ScriptPage';
import './ClassPlay.css';

/**
 * make·words's class plays, on the Scripts tab: a class writes one play together (the brain keeps it:
 * api/classPlays.ts). Everyone in the class reads the whole play in order; each pupil writes the scenes their teacher
 * gave them (or an open scene they take) in the same script editor. One writer at a time is the rule of thumb: the page
 * shows who else is in a scene, saves carry the version they were made over, and when two saves cross the brain keeps
 * both and the page says so. Others' changes come in every few seconds. The teacher makes the play, gives out scenes,
 * comments, sees each scene's history, locks it and exports it.
 */

/** How often the open play is read again, and how often a writer's page says it is still in the scene. */
const POLL_MS = 10_000;
const HERE_MS = 5_000;
/** How long after the last key a scene is saved. */
const SAVE_AFTER_MS = 1_200;

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const names = (list: readonly { name: string }[]) => {
  const n = list.map((x) => x.name);
  return n.length <= 1 ? (n[0] ?? '') : `${n.slice(0, -1).join(', ')} and ${n.at(-1)}`;
};
const when = (t: number) => new Date(t).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// ---- the left panel: Our class play --------------------------------------------------------------------------------

export function ClassPlayList({ list, error, openId, onOpen, onNew }: { list: PlayList | null; error: string | null; openId: string | null; onOpen: (id: string) => void; onNew: (() => void) | null }) {
  return (
    <section className="play-list" aria-label="Our class play">
      <h3 className="make-read-title">{list?.me.kind === 'teacher' ? 'Class plays' : 'Our class play'}</h3>
      {error ? (
        <p className="make-quiet" role="alert">
          The class plays could not be loaded: {error}
        </p>
      ) : !list ? (
        <p className="make-quiet">Loading…</p>
      ) : (
        <>
          {onNew && (
            <button type="button" className="make-go make-new" onClick={onNew}>
              + New class play
            </button>
          )}
          {list.plays.length === 0 ? (
            <p className="make-quiet">{list.me.kind === 'teacher' ? 'No class play yet. Start one and give each pupil a scene.' : 'Your class has no play yet. Your teacher starts it.'}</p>
          ) : (
            <ul className="make-list">
              {list.plays.map((p) => (
                <li key={p.id}>
                  <button type="button" className="make-item" aria-pressed={p.id === openId} onClick={() => onOpen(p.id)}>
                    <span className="make-item-title">{p.title}</span>
                    <span className="make-item-sub">
                      {list.me.kind === 'teacher' ? `${p.className} · ` : ''}
                      {p.scenes} scene{p.scenes === 1 ? '' : 's'}
                      {p.mine ? ` · ${p.mine} yours` : ''}
                      {p.open ? ` · ${p.open} open` : ''}
                      {p.locked ? ' · locked' : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

// ---- a new play (the teacher's) ------------------------------------------------------------------------------------

interface DraftScene {
  title: string;
  writers: string[];
}

export function NewPlay({ list, classId: firstClass, onMade, onCancel }: { list: PlayList; classId: string | null; onMade: (play: Play) => void; onCancel: () => void }) {
  const open = list.classes.filter((c) => !c.archived);
  const [classId, setClassId] = useState(firstClass && open.some((c) => c.id === firstClass) ? firstClass : (open[0]?.id ?? ''));
  const [title, setTitle] = useState('');
  const [scenes, setScenes] = useState<DraftScene[]>([{ title: 'Scene 1', writers: [] }]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pupils = open.find((c) => c.id === classId)?.pupils ?? [];
  const pick = (id: string) => {
    setClassId(id);
    setScenes((all) => all.map((s) => ({ ...s, writers: [] })));
  };

  if (!open.length) {
    return (
      <div className="make-paper make-paper-empty">
        <h1 className="make-screen-title">A class play</h1>
        <p>You need a class that is not archived first: create one on your teacher’s dashboard.</p>
        <button type="button" className="make-go" onClick={onCancel}>
          Back
        </button>
      </div>
    );
  }

  const set = (i: number, change: Partial<DraftScene>) => setScenes((all) => all.map((s, j) => (j === i ? { ...s, ...change } : s)));
  const make = async () => {
    setBusy(true);
    setProblem(null);
    try {
      onMade(await classPlaysApi.create({ classId, title: title.trim(), scenes: scenes.map((s) => ({ title: s.title.trim(), writers: s.writers })) }));
    } catch (e) {
      setProblem(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="make-paper play-paper">
      <h1 className="play-title">A new class play</h1>
      <p className="play-lead">Give it a title and its scenes, in order, and each scene to one pupil or a group (or leave it open for a pupil to take). Everyone in the class can read the whole play; each pupil writes only their own scenes. You can change all of this later.</p>
      <label className="play-field">
        <span>Class</span>
        <select value={classId} onChange={(e) => pick(e.target.value)}>
          {open.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="play-field">
        <span>Title</span>
        <input value={title} maxLength={120} placeholder="The Lighthouse Keeper" onChange={(e) => setTitle(e.target.value)} />
      </label>
      <fieldset className="play-field">
        <legend>Scenes</legend>
        <ol className="play-draft-scenes">
          {scenes.map((s, i) => (
            <li key={i}>
              <input value={s.title} maxLength={120} aria-label={`Scene ${i + 1}'s title`} onChange={(e) => set(i, { title: e.target.value })} />
              <button type="button" className="play-small" aria-label={`Remove scene ${i + 1}`} disabled={scenes.length === 1} onClick={() => setScenes((all) => all.filter((_, j) => j !== i))}>
                ×
              </button>
              <details className="play-draft-writers">
                <summary>{s.writers.length ? `Written by ${names(pupils.filter((p) => s.writers.includes(p.login)))}` : 'Open (no writer yet)'}</summary>
                <ul className="play-pupils">
                  {pupils.map((p) => (
                    <li key={p.login}>
                      <label>
                        <input type="checkbox" checked={s.writers.includes(p.login)} onChange={(e) => set(i, { writers: e.target.checked ? [...s.writers, p.login] : s.writers.filter((x) => x !== p.login) })} /> {p.name}
                      </label>
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          ))}
        </ol>
        <button type="button" className="play-small" disabled={scenes.length >= 40} onClick={() => setScenes((all) => [...all, { title: `Scene ${all.length + 1}`, writers: [] }])}>
          + Another scene
        </button>
      </fieldset>
      {problem && (
        <p className="play-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="play-row">
        <button type="button" className="make-go" disabled={busy || !title.trim() || scenes.some((s) => !s.title.trim())} onClick={() => void make()}>
          Make the play
        </button>
        <button type="button" className="play-small" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// ---- the play ------------------------------------------------------------------------------------------------------

/** The open play: the whole play in order, or the scene the pupil is writing. `onWriting`: which scene is being written
 *  (for the helper beside it), or null. */
export function ClassPlayView({ playId, tab, onGone, onChanged, onWriting }: { playId: string; tab: WriteTab; onGone: () => void; onChanged: () => void; onWriting: (sceneId: string | null) => void }) {
  const [play, setPlay] = useState<Play | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [writing, setWriting] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setPlay(await classPlaysApi.get(playId, signal));
      setProblem(null);
    } catch (e) {
      if (signal?.aborted) return;
      setProblem(messageOf(e));
    }
  }, [playId]);

  useEffect(() => {
    const stop = new AbortController();
    void load(stop.signal);
    // Others' changes come in while the whole play is shown (a writer's own scene is kept fresh by its page).
    const t = setInterval(() => {
      if (!writingRef.current) void load(stop.signal);
    }, POLL_MS);
    return () => {
      stop.abort();
      clearInterval(t);
    };
  }, [load]);
  const writingRef = useRef(writing);
  writingRef.current = writing;

  const write = (sceneId: string | null) => {
    setWriting(sceneId);
    onWriting(sceneId);
    if (sceneId === null) void load();
  };

  /** Runs a change (the teacher's, or taking a scene) and shows the play it gives back. */
  const change = async (work: () => Promise<Play | void>) => {
    setProblem(null);
    try {
      const next = await work();
      if (next) setPlay(next);
      onChanged();
    } catch (e) {
      setProblem(messageOf(e));
    }
  };

  if (!play) {
    return (
      <div className="make-paper make-paper-empty">
        <p role={problem ? 'alert' : 'status'}>{problem ?? 'Opening the play…'}</p>
      </div>
    );
  }
  const teacher = play.role === 'teacher';
  const current = writing ? play.scenes.find((s) => s.id === writing) : undefined;
  if (current && current.canEdit) {
    const index = play.scenes.indexOf(current);
    return <SceneWriter key={current.id} play={play} scene={current} index={index} tab={tab} onBack={() => write(null)} />;
  }

  return (
    <div className="make-paper play-paper">
      <div className="play-head">
        <p className="play-class">
          {play.className}’s play{play.locked ? ' · locked by the teacher' : ''}
        </p>
        <h1 className="play-title">{play.title}</h1>
        {teacher && <TeacherBar play={play} onChange={change} onGone={onGone} />}
        {problem && (
          <p className="play-problem" role="alert">
            {problem}
          </p>
        )}
      </div>
      <ol className="play-scenes">
        {play.scenes.map((s, i) => (
          <li key={s.id} className={`play-scene${s.canEdit ? ' is-mine' : ''}`}>
            <div className="play-scene-head">
              <h2 className="play-scene-title">
                Scene {i + 1}: {s.title}
              </h2>
              <p className="play-scene-who">
                {s.writers.length ? `Written by ${names(s.writers)}` : 'Open: nobody is writing it yet'}
                {s.words ? ` · ${s.words} words` : ''}
                {s.updatedBy ? ` · last changed by ${s.updatedBy}, ${when(s.updatedAt)}` : ''}
              </p>
              {s.here.length > 0 && <p className="play-here">{names(s.here.map((name) => ({ name })))} {s.here.length === 1 ? 'is' : 'are'} writing it now.</p>}
              <div className="play-row">
                {s.canEdit && (
                  <button type="button" className="make-go" onClick={() => write(s.id)}>
                    Write this scene
                  </button>
                )}
                {s.canClaim && (
                  <button type="button" className="make-go" onClick={() => void change(() => classPlaysApi.claim(play.id, s.id))}>
                    I’ll write this one
                  </button>
                )}
              </div>
            </div>
            <ScriptView text={s.text} />
            {s.comments && <Comments play={play} scene={s} onChange={change} />}
            {teacher && <SceneTools play={play} scene={s} index={i} onChange={change} />}
          </li>
        ))}
      </ol>
      {teacher && <AddScene play={play} onChange={change} />}
    </div>
  );
}

/** A scene as it reads, set out as the script editor sets it out, but not to be changed. */
export function ScriptView({ text }: { text: string }) {
  if (!text.trim()) return <p className="play-empty">Nothing written yet.</p>;
  return (
    <div className="script-sheet play-sheet">
      {parseScript(text).map((e, i) => (
        <div key={i} className={`script-el script-${e.kind}`} aria-label={KIND_LABEL[e.kind]}>
          <div className="play-words">{e.kind === 'parenthetical' ? `(${e.text})` : e.text}</div>
        </div>
      ))}
    </div>
  );
}

// ---- writing a scene ------------------------------------------------------------------------------------------------

type SaveState = { kind: 'saved' } | { kind: 'saving' } | { kind: 'waiting' } | { kind: 'problem'; text: string };

/** The scene a pupil writes, in the script editor: saved a moment after each change, over the version it was opened at. */
function SceneWriter({ play, scene, index, tab, onBack }: { play: Play; scene: PlayScene; index: number; tab: WriteTab; onBack: () => void }) {
  const [shown, setShown] = useState({ text: scene.text, gen: 0 });
  const [state, setState] = useState<SaveState>({ kind: 'saved' });
  const [notice, setNotice] = useState<string | null>(null);
  const [here, setHere] = useState<string[]>(scene.here.slice());
  const [stopped, setStopped] = useState<string | null>(null);
  const base = useRef(scene.version);
  const latest = useRef(scene.text);
  const saved = useRef(scene.text);
  const busy = useRef(false);
  const lastKey = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const save = useCallback(async () => {
    if (busy.current || latest.current === saved.current) return;
    busy.current = true;
    const sent = latest.current;
    setState({ kind: 'saving' });
    try {
      const r = await classPlaysApi.save(play.id, scene.id, sent, base.current);
      base.current = r.version;
      saved.current = r.text;
      if (r.conflict) {
        latest.current = mergeAfterConflict(r.text, sent, latest.current);
        setShown((s) => ({ text: latest.current, gen: s.gen + 1 }));
        setNotice(`${r.conflict.with} changed this scene at the same time as you. Nothing is lost: both versions are kept, ${r.conflict.with}’s first and yours under the line that says so. Read them together and keep the best of each. Only one of you should write at a time.`);
      }
      setState({ kind: 'saved' });
    } catch (e) {
      if (e instanceof BrainError && (e.status === 423 || e.status === 403 || e.status === 404)) setStopped(e.message);
      setState({ kind: 'problem', text: messageOf(e) });
    } finally {
      busy.current = false;
    }
    if (latest.current !== saved.current) timer.current = setTimeout(() => void save(), SAVE_AFTER_MS);
  }, [play.id, scene.id]);

  // Saved when the page is left, too.
  useEffect(() => () => {
    clearTimeout(timer.current);
    if (latest.current !== saved.current && !busy.current) void classPlaysApi.save(play.id, scene.id, latest.current, base.current);
  }, [play.id, scene.id]);

  // Says the writer is here, hears who else is, and takes in another writer's saved changes while this one is idle.
  useEffect(() => {
    let live = true;
    let t: ReturnType<typeof setInterval> | undefined;
    const beat = async () => {
      try {
        const r = await classPlaysApi.here(play.id, scene.id);
        if (!live) return;
        setHere(r.here);
        const idle = Date.now() - lastKey.current > 3_000;
        if (r.version > base.current && idle && !busy.current && latest.current === saved.current) {
          base.current = r.version;
          latest.current = saved.current = r.text;
          setShown((s) => ({ text: r.text, gen: s.gen + 1 }));
          setNotice(`${r.updatedBy ?? 'Someone'} changed this scene: you now see their changes.`);
        }
      } catch (e) {
        if (!live) return;
        // Locked, or no longer theirs: writing stops here (back to the whole play to see it again).
        if (e instanceof BrainError && (e.status === 423 || e.status === 403 || e.status === 404)) {
          setStopped(e.message);
          clearInterval(t);
        }
      }
    };
    void beat();
    t = setInterval(() => void beat(), HERE_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [play.id, scene.id]);

  const onChange = (change: { title?: string; text?: string }) => {
    if (change.text === undefined) return;
    latest.current = change.text;
    lastKey.current = Date.now();
    setState({ kind: 'waiting' });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), SAVE_AFTER_MS);
  };

  const before = index > 0 ? play.scenes[index - 1] : null;
  const piece = { id: scene.id, kind: 'scripts' as const, title: `Scene ${index + 1}: ${scene.title}`, text: shown.text, updatedAt: new Date(scene.updatedAt).toISOString() };
  const status = state.kind === 'saved' ? 'Saved' : state.kind === 'saving' ? 'Saving…' : state.kind === 'waiting' ? 'Changed' : `Not saved: ${state.text}`;

  return (
    <div className="play-writer">
      <div className="play-writer-bar">
        <button type="button" className="play-small" onClick={onBack}>
          ← The whole play
        </button>
        <span className="play-writer-where">
          {play.title} · scene {index + 1} of {play.scenes.length}
        </span>
        <span className={`play-save play-save-${state.kind}`} role="status">
          {status}
        </span>
      </div>
      {here.length > 0 && (
        <p className="play-here play-banner" role="status">
          {names(here.map((name) => ({ name })))} {here.length === 1 ? 'has' : 'have'} this scene open too. Take turns: agree who writes now, so you don’t write over each other.
        </p>
      )}
      {notice && (
        <p className="play-notice play-banner" role="alert">
          {notice}{' '}
          <button type="button" className="play-small" onClick={() => setNotice(null)}>
            OK
          </button>
        </p>
      )}
      {stopped && (
        <p className="play-problem play-banner" role="alert">
          {stopped}
        </p>
      )}
      {scene.comments && scene.comments.length > 0 && (
        <details className="play-banner play-comments-box" open>
          <summary>Your teacher’s comments ({scene.comments.length})</summary>
          <ul>
            {scene.comments.map((c) => (
              <li key={c.id}>
                <b>{c.name}</b>: {c.text}
              </li>
            ))}
          </ul>
        </details>
      )}
      {before && (
        <details className="play-banner play-before">
          <summary>What happens just before: scene {index}, {before.title}</summary>
          <ScriptView text={before.text} />
        </details>
      )}
      {stopped ? <ScriptView text={latest.current} /> : <ScriptPage key={shown.gen} piece={piece} tab={tab} onChange={onChange} titleLocked />}
    </div>
  );
}

// ---- the teacher's tools -------------------------------------------------------------------------------------------

type Change = (work: () => Promise<Play | void>) => Promise<void>;

function TeacherBar({ play, onChange, onGone }: { play: Play; onChange: Change; onGone: () => void }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const save = async (format: FileFormat) => {
    setChoosing(false);
    download(await exportPiece({ kind: 'scripts', title: play.title, text: playText(play) }, format), fileNameFor(play.title, format));
  };
  return (
    <div className="play-tools">
      {renaming === null ? (
        <button type="button" className="play-small" onClick={() => setRenaming(play.title)}>
          Rename
        </button>
      ) : (
        <span className="play-row">
          <input value={renaming} maxLength={120} aria-label="The play's title" onChange={(e) => setRenaming(e.target.value)} />
          <button type="button" className="play-small" disabled={!renaming.trim()} onClick={() => void onChange(() => classPlaysApi.update(play.id, { title: renaming.trim() })).then(() => setRenaming(null))}>
            Save
          </button>
        </span>
      )}
      <button type="button" className="play-small" onClick={() => void onChange(() => classPlaysApi.update(play.id, { locked: !play.locked }))}>
        {play.locked ? 'Unlock: pupils can write again' : 'Lock: nobody can change it'}
      </button>
      <span className="play-export">
        <button type="button" className="play-small" aria-expanded={choosing} onClick={() => setChoosing((c) => !c)}>
          Export the whole play
        </button>
        {choosing && (
          <span className="play-row">
            {exportChoices('scripts').map((c) => (
              <button key={c.format} type="button" className="play-small" onClick={() => void onChange(() => save(c.format))}>
                {c.label}
              </button>
            ))}
          </span>
        )}
      </span>
      <button
        type="button"
        className="play-small play-danger"
        onClick={() => {
          if (!confirm(`Delete “${play.title}” with every scene your pupils wrote? This cannot be undone.`)) return;
          void onChange(async () => {
            await classPlaysApi.remove(play.id);
            onGone();
          });
        }}
      >
        Delete the play
      </button>
    </div>
  );
}

function SceneTools({ play, scene, index, onChange }: { play: Play; scene: PlayScene; index: number; onChange: Change }) {
  const [open, setOpen] = useState<'writers' | 'rename' | 'history' | null>(null);
  const [title, setTitle] = useState(scene.title);
  const [writers, setWriters] = useState<string[]>(scene.writers.map((w) => w.login));
  const [history, setHistory] = useState<PlayChange[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const toggle = (k: typeof open) => setOpen((o) => (o === k ? null : k));
  const showHistory = async () => {
    toggle('history');
    setProblem(null);
    try {
      setHistory((await classPlaysApi.history(play.id, scene.id)).changes);
    } catch (e) {
      setProblem(messageOf(e));
    }
  };
  let panel: ReactNode = null;
  if (open === 'writers') {
    panel = (
      <div className="play-panel">
        <p className="play-lead">Who writes this scene? None ticked: it is open, and the first pupil to take it writes it.</p>
        <ul className="play-pupils">
          {play.pupils.map((p) => (
            <li key={p.login}>
              <label>
                <input type="checkbox" checked={writers.includes(p.login)} onChange={(e) => setWriters((w) => (e.target.checked ? [...w, p.login] : w.filter((x) => x !== p.login)))} /> {p.name}
              </label>
            </li>
          ))}
        </ul>
        <button type="button" className="play-small" onClick={() => void onChange(() => classPlaysApi.updateScene(play.id, scene.id, { writers })).then(() => setOpen(null))}>
          Save the writers
        </button>
      </div>
    );
  } else if (open === 'rename') {
    panel = (
      <div className="play-panel play-row">
        <input value={title} maxLength={120} aria-label="The scene's title" onChange={(e) => setTitle(e.target.value)} />
        <button type="button" className="play-small" disabled={!title.trim()} onClick={() => void onChange(() => classPlaysApi.updateScene(play.id, scene.id, { title: title.trim() })).then(() => setOpen(null))}>
          Save
        </button>
      </div>
    );
  } else if (open === 'history') {
    panel = (
      <div className="play-panel">
        {problem ? <p className="play-problem">{problem}</p> : !history ? <p className="play-lead">Loading…</p> : <History changes={history} />}
      </div>
    );
  }
  return (
    <div className="play-scene-tools">
      <div className="play-row">
        <button type="button" className="play-small" aria-expanded={open === 'writers'} onClick={() => toggle('writers')}>
          Writers
        </button>
        <button type="button" className="play-small" aria-expanded={open === 'rename'} onClick={() => toggle('rename')}>
          Rename
        </button>
        <button type="button" className="play-small" aria-expanded={open === 'history'} onClick={() => void (open === 'history' ? toggle('history') : showHistory())}>
          History
        </button>
        <button type="button" className="play-small" disabled={index === 0} aria-label={`Move scene ${index + 1} up`} onClick={() => void onChange(() => classPlaysApi.updateScene(play.id, scene.id, { position: index - 1 }))}>
          ↑
        </button>
        <button type="button" className="play-small" disabled={index === play.scenes.length - 1} aria-label={`Move scene ${index + 1} down`} onClick={() => void onChange(() => classPlaysApi.updateScene(play.id, scene.id, { position: index + 1 }))}>
          ↓
        </button>
        <button
          type="button"
          className="play-small play-danger"
          onClick={() => {
            if (confirm(`Delete scene ${index + 1}, “${scene.title}”, with what is written in it?`)) void onChange(() => classPlaysApi.removeScene(play.id, scene.id));
          }}
        >
          Delete scene
        </button>
      </div>
      {panel}
    </div>
  );
}

const CHANGE_WORDS: Record<PlayChange['kind'], string> = {
  text: 'wrote',
  conflict: 'saved at the same time as someone else (both versions kept)',
  writers: 'changed who writes it',
  claimed: 'took the scene to write it',
  renamed: 'renamed it',
  added: 'added the scene',
};

function History({ changes }: { changes: PlayChange[] }) {
  const [shown, setShown] = useState<number | null>(null);
  if (!changes.length) return <p className="play-lead">No changes yet.</p>;
  return (
    <ol className="play-history">
      {changes.map((c) => (
        <li key={c.id}>
          <span>
            {when(c.at)} · <b>{c.name}</b> {CHANGE_WORDS[c.kind]}
            {c.words !== null ? ` (${c.words} words)` : ''}
            {c.kind === 'renamed' && c.note ? `: “${c.note}”` : ''}
          </span>
          {c.text !== null && (
            <button type="button" className="play-small" aria-expanded={shown === c.id} onClick={() => setShown((s) => (s === c.id ? null : c.id))}>
              {shown === c.id ? 'Hide' : 'Show this version'}
            </button>
          )}
          {shown === c.id && c.text !== null && <ScriptView text={c.text} />}
        </li>
      ))}
    </ol>
  );
}

function Comments({ play, scene, onChange }: { play: Play; scene: PlayScene; onChange: Change }) {
  const [text, setText] = useState('');
  const teacher = play.role === 'teacher';
  const list = scene.comments ?? [];
  if (!teacher && list.length === 0) return null;
  return (
    <div className="play-comments">
      <h3 className="play-comments-title">{teacher ? 'Comments (only this scene’s writers see them)' : 'Your teacher’s comments'}</h3>
      {list.length > 0 && (
        <ul>
          {list.map((c) => (
            <li key={c.id}>
              <b>{c.name}</b> ({when(c.at)}): {c.text}
              {teacher && (
                <button type="button" className="play-small" aria-label="Delete this comment" onClick={() => void onChange(() => classPlaysApi.removeComment(play.id, c.id))}>
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {teacher && (
        <div className="play-row">
          <input value={text} maxLength={1000} placeholder="A comment for the writers of this scene" aria-label={`A comment on scene “${scene.title}”`} onChange={(e) => setText(e.target.value)} />
          <button type="button" className="play-small" disabled={!text.trim()} onClick={() => void onChange(() => classPlaysApi.comment(play.id, scene.id, text.trim())).then(() => setText(''))}>
            Comment
          </button>
        </div>
      )}
    </div>
  );
}

function AddScene({ play, onChange }: { play: Play; onChange: Change }) {
  const [title, setTitle] = useState('');
  return (
    <div className="play-row play-add">
      <input value={title} maxLength={120} placeholder={`Scene ${play.scenes.length + 1}’s title`} aria-label="A new scene's title" onChange={(e) => setTitle(e.target.value)} />
      <button type="button" className="play-small" disabled={!title.trim()} onClick={() => void onChange(() => classPlaysApi.addScene(play.id, { title: title.trim(), writers: [] })).then(() => setTitle(''))}>
        + Add a scene
      </button>
    </div>
  );
}

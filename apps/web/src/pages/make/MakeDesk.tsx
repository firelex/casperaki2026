import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useAuth } from '../../auth/AuthContext';
import { Casperaki64Bar } from '../../layout/Casperaki64Bar';
import { songsApi, songsQueryKeys, type Project } from '../../api/songs';
import { classPlaysApi, isSchoolUser } from '../../api/classPlays';
import { Helper } from './Helper';
import type { MakeProgramId, WriteTab } from './programs';
import { PoemPage } from './write/PoemPage';
import { ProsePage } from './write/ProsePage';
import { ScriptPage } from './write/ScriptPage';
import { ClassPlayList, ClassPlayView, NewPlay } from './write/ClassPlay';
import { FileButtons } from './write/FileButtons';
import { bookPath, writeBook } from './write/learn';
import { words } from './write/words';
import { useShelf, type Piece } from './writings';

/**
 * MAKE's tabs, laid out like casperaki code and chess (owner, 2026-12-28): the program's bar; under it a panel on the
 * left (your songs, your stories...), the work in the middle, and the helper on the right (ASK FOR HELP), over the
 * suite's night-sky city.
 */
function Desk({ program, left, middle, right }: { program: MakeProgramId; left: ReactNode; middle: ReactNode; right: ReactNode }) {
  return (
    <div className="suite-page make-desk-page">
      <Casperaki64Bar program={program} />
      <main className="make-desk">
        <aside className="make-panel make-left">{left}</aside>
        <section className="make-middle">{middle}</section>
        <aside className="make-panel make-right">{right}</aside>
      </main>
    </div>
  );
}

// ---- make·music: Studio's tab -------------------------------------------------------------------------------------

const STUDIO_PICTURE = '/landing/studio-wide.webp';
const MUSIC_HELLO = 'Ask me anything about making a song: "how do I start?", "what is a chorus?", "why does my song sound empty?"';

/** make·music's Studio tab: your songs on the left, the song you picked (or a new one) in the middle, the helper. */
export function MusicDesk() {
  const { user } = useAuth();
  const songs = useQuery({ queryKey: songsQueryKeys.list, queryFn: ({ signal }) => songsApi.list(signal), enabled: Boolean(user) });
  const [picked, setPicked] = useState<string | null>(null);
  const projects = songs.data?.projects ?? [];
  const song = projects.find((p) => p.projectId === picked) ?? null;
  const work = useMemo(() => (song ? { title: song.title, text: '' } : null), [song]);

  const left = (
    <>
      <h2 className="make-panel-title">Your songs</h2>
      <div className="make-panel-body">
        <Link to="/studio?create=1" className="make-go make-new">
          + New song
        </Link>
        {!user ? (
          <p className="make-quiet">Sign in to see your songs.</p>
        ) : songs.isError ? (
          <p className="make-quiet" role="alert">
            Your songs could not be loaded: {songs.error instanceof Error ? songs.error.message : String(songs.error)}
          </p>
        ) : songs.isPending ? (
          <p className="make-quiet">Loading your songs…</p>
        ) : projects.length === 0 ? (
          <p className="make-quiet">No songs yet. Make your first one!</p>
        ) : (
          <ul className="make-list">
            {projects.map((p) => (
              <li key={p.projectId}>
                <button type="button" className="make-item" aria-pressed={p.projectId === picked} onClick={() => setPicked(p.projectId)}>
                  <span className="make-item-title">{p.title}</span>
                  <span className="make-item-sub">
                    {p.bpm} bpm · {p.key}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );

  const middle = <div className="make-screen">{song ? <SongOnScreen song={song} /> : <StudioOnScreen />}</div>;
  return <Desk program="music" left={left} middle={middle} right={<Helper part="studio" hello={MUSIC_HELLO} work={work} />} />;
}

function StudioOnScreen() {
  return (
    <div className="make-screen-hero" style={{ backgroundImage: `url(${STUDIO_PICTURE})` }}>
      <div className="make-screen-text">
        <h1 className="make-screen-title">Studio</h1>
        <p>Make a song: start with a beat, a melody or a lyric, add instruments and vocals, then mix it.</p>
        <Link to="/studio?create=1" className="make-go">
          Make a song
        </Link>
      </div>
    </div>
  );
}

function SongOnScreen({ song }: { song: Project }) {
  const art = song.artwork?.state === 'done' ? song.artwork.url : STUDIO_PICTURE;
  return (
    <div className="make-screen-hero" style={{ backgroundImage: `url(${art})` }}>
      <div className="make-screen-text">
        <h1 className="make-screen-title">{song.title}</h1>
        <p>
          {song.bpm} beats a minute, in {song.key}. {song.sections.length} parts: {song.sections.map((s) => s.name).join(', ')}.
        </p>
        <Link to={`/editor/${encodeURIComponent(song.projectId)}/timeline`} className="make-go">
          Open in Studio
        </Link>
      </div>
    </div>
  );
}

// ---- make·words: a kind of writing --------------------------------------------------------------------------------

/** Each make·words tab's start picture (the owner's, like the music schools' rooms): public/make/write-<tab>.webp. */
const writePicture = (tab: WriteTab['id']) => `/make/write-${tab}.webp`;

/** A make·words tab: your pieces of this kind on the left, the page in the middle, the helper. */
export function WriteDesk({ tab }: { tab: WriteTab }) {
  const { user } = useAuth();
  // A Casperaki 64 app account's writing is kept by the brain; the household's and visitors' in this browser.
  const { pieces, add, update, remove, ready, error, where } = useShelf(user?.id ?? 'guest', Boolean(user?.account));
  const mine = pieces.filter((p) => p.kind === tab.id);
  const [openId, setOpenId] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const open = mine.find((p) => p.id === openId) ?? null;
  const work = useMemo(() => (open ? { title: open.title, text: open.text.slice(-30_000) } : null), [open]);

  // Scripts, for a school's pupils and teachers: the class play (write/ClassPlay.tsx). ?play=<id> opens one, and
  // ?class=<id> (the teacher's dashboard's link) starts a new one for that class.
  const [params] = useSearchParams();
  const plays = tab.id === 'scripts' && isSchoolUser(user?.id);
  const playList = useQuery({ queryKey: ['class-plays'], queryFn: ({ signal }) => classPlaysApi.list(signal), enabled: plays });
  const queries = useQueryClient();
  const [playId, setPlayId] = useState<string | null>(() => (plays ? params.get('play') : null));
  const [newPlayFor, setNewPlayFor] = useState<{ classId: string | null } | null>(() => (plays && params.get('class') ? { classId: params.get('class') } : null));
  const [writingScene, setWritingScene] = useState<string | null>(null);
  const openPiece = (id: string | null) => {
    setPlayId(null);
    setNewPlayFor(null);
    setOpenId(id);
  };
  const openPlay = (id: string | null) => {
    setOpenId(null);
    setNewPlayFor(null);
    setWritingScene(null);
    setPlayId(id);
  };
  const playsChanged = () => void queries.invalidateQueries({ queryKey: ['class-plays'] });

  const left = (
    <>
      <h2 className="make-panel-title">Your {tab.name.toLowerCase()}</h2>
      <div className="make-panel-body">
        {plays && (
          <ClassPlayList
            list={playList.data ?? null}
            error={playList.isError ? (playList.error instanceof Error ? playList.error.message : String(playList.error)) : null}
            openId={playId}
            onOpen={openPlay}
            onNew={playList.data?.me.kind === 'teacher' ? () => (openPlay(null), setNewPlayFor({ classId: null })) : null}
          />
        )}
        <button type="button" className="make-go make-new" disabled={!ready} onClick={() => openPiece(add(tab.id).id)}>
          + New {tab.one}
        </button>
        {error && <p className="make-quiet" role="alert">{error}</p>}
        <FileButtons
          tab={tab}
          open={open}
          onImported={({ title, text }) => {
            const piece = add(tab.id);
            update(piece.id, { title, text });
            openPiece(piece.id);
          }}
        />
        {!ready ? (
          !error && <p className="make-quiet">Getting your {tab.name.toLowerCase()}…</p>
        ) : mine.length === 0 ? (
          <p className="make-quiet">Nothing here yet. Start your first {tab.one}!</p>
        ) : (
          <ul className="make-list">
            {mine.map((p) => (
              <li key={p.id} className="make-item-row">
                <button type="button" className="make-item" aria-pressed={p.id === openId} onClick={() => openPiece(p.id)}>
                  <span className="make-item-title">{p.title || `Untitled ${tab.one}`}</span>
                  <span className="make-item-sub">{words(p.text)} words</span>
                </button>
                {asking === p.id ? (
                  <span className="make-sure">
                    Delete?{' '}
                    <button type="button" onClick={() => (remove(p.id), setAsking(null), p.id === openId && setOpenId(null))}>
                      Yes
                    </button>{' '}
                    <button type="button" onClick={() => setAsking(null)}>
                      No
                    </button>
                  </span>
                ) : (
                  <button type="button" className="make-x" aria-label={`Delete ${p.title || `untitled ${tab.one}`}`} onClick={() => setAsking(p.id)}>
                    ×
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <ReadAboutIt tab={tab} />
        <p className="make-quiet make-small">{where === 'brain' ? 'Kept in your Casperaki 64 account.' : 'Kept on this computer, in this browser.'}</p>
      </div>
    </>
  );

  const middle = newPlayFor && playList.data ? (
    <NewPlay
      list={playList.data}
      classId={newPlayFor.classId}
      onCancel={() => setNewPlayFor(null)}
      onMade={(p) => {
        playsChanged();
        openPlay(p.id);
      }}
    />
  ) : playId ? (
    <ClassPlayView key={playId} playId={playId} tab={tab} onGone={() => (playsChanged(), openPlay(null))} onChanged={playsChanged} onWriting={setWritingScene} />
  ) : open ? (
    <Page key={open.id} piece={open} tab={tab} onChange={(change) => update(open.id, change)} />
  ) : (
    <div className="make-screen">
      <div className="make-screen-hero" style={{ backgroundImage: `url(${writePicture(tab.id)})` }}>
        <div className="make-screen-text">
          <h1 className="make-screen-title">{tab.name}</h1>
          <p>{tab.lead}</p>
          <button type="button" className="make-go" disabled={!ready} onClick={() => openPiece(add(tab.id).id)}>
            New {tab.one}
          </button>
        </div>
      </div>
    </div>
  );
  const helper = playId ? (
    <Helper key={`${playId}:${writingScene}`} part={tab.id} hello={PLAY_HELLO} work={null} route={{ url: classPlaysApi.helperUrl(playId), extra: { sceneId: writingScene } }} />
  ) : (
    <Helper part={tab.id} hello={tab.hello} work={work} />
  );
  return <Desk program="write" left={left} middle={middle} right={helper} />;
}

const PLAY_HELLO = 'I can see the whole class play. Ask me about it: "what happened before my scene?", "how is this character’s name spelt?", "does my scene fit the rest?" I won’t write your lines, but I’ll help you write them.';

/** The Learn shelf's books about this kind of writing, as small covers that open them. */
function ReadAboutIt({ tab }: { tab: WriteTab }) {
  return (
    <section className="make-read" aria-label="Read about it">
      <h3 className="make-read-title">Read about it</h3>
      <ul className="make-read-list">
        {tab.books.map((id) => {
          const b = writeBook(id);
          return (
            <li key={id}>
              <Link to={bookPath(id)} className="make-read-book" style={{ background: b.cover.board, color: b.cover.ink }}>
                <span className="make-read-name">{b.title}</span>
                <span className="make-read-sub">{b.subtitle}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The page of the open piece: each kind has its own, with its own helpers (write/). */
function Page({ piece, tab, onChange }: { piece: Piece; tab: WriteTab; onChange: (change: { title?: string; text?: string }) => void }) {
  if (tab.id === 'scripts') return <ScriptPage piece={piece} tab={tab} onChange={onChange} />;
  if (tab.id === 'poems') return <PoemPage piece={piece} tab={tab} onChange={onChange} />;
  return <ProsePage piece={piece} tab={tab} onChange={onChange} />;
}

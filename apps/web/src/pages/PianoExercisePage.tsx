import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@teamsuzie/ui';

import { playbackApi } from '../api/playback';
import { schoolsApi } from '../api/schools';
import { fnv1a } from '../audio/fnv1a';
import { livePlayer, patternPlayer } from '../audio/livePlayer';
import { useLivePosition, useLiveState } from '../audio/useLivePlayer';
import { HandModeToggle, Keyboard, useScoreFollow } from '../editor/sequencer/LearnView';
import { useMetronome } from '../editor/sequencer/metronome';
import { PianoHand } from '../editor/sequencer/PianoHand';
import { usePlayClock } from '../editor/sequencer/playClock';
import { PracticeControls } from '../editor/sequencer/PracticeControls';
import { usePracticeTempo } from '../editor/sequencer/practiceTempo';
import { Score } from '../editor/sequencer/Score';
import { AppHeader } from '../layout/AppHeader';
import type { Exercise, Volume } from '../schools/piano/exercise';
import { chooseScoreLayout, escapeCloses, fitScoreWidth, handsShown, INITIAL_VIEW, viewReducer } from '../schools/piano/fullScreen';
import { exerciseBeats, exerciseLoop, exerciseRequest, findExercise, schoolScoreNotes, staffOfHand } from '../schools/piano/playback';

/** The exercises' songs in the detail player (patternPlayer) carry this key prefix. */
const KEY_PREFIX = 'school:piano:';
const ownsKey = (key: string) => key.startsWith(KEY_PREFIX);

const NAV_LINK =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-[8px] border border-line px-3 text-[15px] text-white/85 hover:border-white/50';

/**
 * One exercise of the piano school (docs/superpowers/specs/2026-11-29-piano-school-design.md): its title and what it
 * teaches, the score on two staves (the right hand's notes on the treble staff, the left hand's on the bass staff, the
 * fingers above the notes, the words under them, the dynamics), and below it the keyboard with the two hands playing
 * it (3D, or the flat keys with the finger numbers), middle C in the centre. Play starts the concert grand at once; the
 * score, the keys and the hands follow; the child then plays along on their own piano (Casperaki does not listen).
 * Fits a tablet without page scroll: the score scrolls on its own, the hands get the rest.
 */
export function PianoExercisePage() {
  const params = useParams<{ volume: string; exercise: string }>();
  if (params.volume === undefined || params.exercise === undefined) throw new Error('PianoExercisePage: the route has no :volume or :exercise');
  const found = findExercise(params.volume, params.exercise);
  // Full screen and the hands' choice live here, above the exercise: Previous / Next in full screen stay in it (this
  // element stays the full-screen one) and keep the choice.
  const root = useRef<HTMLDivElement>(null);
  const [view, dispatch] = useReducer(viewReducer, INITIAL_VIEW);
  const [threeD, setThreeD] = useState(true);
  const [fullError, setFullError] = useState<string | undefined>(undefined);
  const leftFullAt = useRef<number | undefined>(undefined);
  /** In full screen as far as this page has been told (the browser may leave it before it says so). */
  const inFullRef = useRef(false);
  useEffect(() => {
    const onChange = () => {
      const inFull = document.fullscreenElement !== null && document.fullscreenElement === root.current;
      if (!inFull) leftFullAt.current = performance.now();
      inFullRef.current = inFull;
      dispatch({ type: inFull ? 'enterFull' : 'leaveFull' });
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  // Esc closes the lesson (owner 2026-11-29): back to the volume, which stops the exercise (its player stops when it
  // goes). In full screen the first Esc is the browser's own, leaving full screen; the next one closes.
  const navigate = useNavigate();
  const volumePath = `/schools/piano/${params.volume}`;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? { tagName: e.target.tagName, type: (e.target as HTMLInputElement).type, isContentEditable: e.target.isContentEditable } : null;
      const since = leftFullAt.current === undefined ? undefined : performance.now() - leftFullAt.current;
      // (An Esc between the browser leaving full screen and its telling the page is the Esc that left it.)
      const inFullScreen = document.fullscreenElement !== null || inFullRef.current;
      if (!escapeCloses({ key: e.key, inFullScreen, msSinceLeftFullScreen: since, target })) return;
      e.preventDefault();
      navigate(volumePath);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, volumePath]);
  const exerciseId = 'error' in found ? undefined : `${found.volume.number}/${found.exercise.number}`;
  useEffect(() => dispatch({ type: 'exerciseChanged' }), [exerciseId]);
  const toggleFull = () => {
    setFullError(undefined);
    const why = (err: unknown) => (err instanceof Error ? err.message : String(err));
    if (document.fullscreenElement) {
      document.exitFullscreen().catch((err: unknown) => setFullError(`Full screen could not be left: ${why(err)}`));
      return;
    }
    const el = root.current!;
    if (typeof el.requestFullscreen !== 'function') {
      setFullError('This browser does not offer full screen for a page.');
      return;
    }
    el.requestFullscreen().catch((err: unknown) => setFullError(`Full screen was refused: ${why(err)}`));
  };
  return (
    <div ref={root} className="flex h-screen w-screen flex-col overflow-hidden bg-bg text-white">
      {view.full ? null : <AppHeader />}
      {'error' in found ? (
        <main className="min-h-0 flex-1 overflow-y-auto bg-[#1b1c1f] px-4 py-8 sm:px-6">
          <div className="mx-auto flex max-w-[960px] flex-col gap-4">
            <Link to="/schools" className="inline-flex min-h-[44px] items-center text-[14px] text-white/55 hover:text-white">
              Schools · Piano
            </Link>
            <p className="text-[15px] text-err" role="alert">
              {found.error}
            </p>
          </div>
        </main>
      ) : (
        // A new exercise starts afresh: its own tempo, click and player.
        <ExercisePractice
          key={exerciseId}
          volume={found.volume}
          exercise={found.exercise}
          full={view.full}
          showHands={handsShown(view)}
          onToggleHands={() => dispatch({ type: 'toggleHands' })}
          onToggleFull={toggleFull}
          fullError={fullError}
          threeD={threeD}
          onThreeD={setThreeD}
        />
      )}
    </div>
  );
}

/** The exercise's number and title, what it teaches, and the credit of a public-domain melody it uses. */
export function ExerciseHeading({ exercise }: { exercise: Exercise }) {
  return (
    <div className="min-w-0">
      <h1 className="truncate text-[19px] font-semibold leading-tight">
        <span className="mr-2 font-mono text-accent">{exercise.number}</span>
        {exercise.title}
      </h1>
      <p className="text-[13px] leading-snug text-white/60">
        {exercise.teaches}
        {exercise.source ? <span className="ml-2 text-white/40">Melody: {exercise.source}</span> : null}
      </p>
    </div>
  );
}

function ExercisePractice({
  volume,
  exercise,
  full,
  showHands,
  onToggleHands,
  onToggleFull,
  fullError,
  threeD,
  onThreeD,
}: {
  volume: Volume;
  exercise: Exercise;
  full: boolean;
  showHands: boolean;
  onToggleHands(): void;
  onToggleFull(): void;
  fullError: string | undefined;
  threeD: boolean;
  onThreeD(threeD: boolean): void;
}) {
  const [practiceBpm, setPracticeBpm] = useState<number | undefined>(undefined);
  const [click, setClick] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const playBpm = practiceBpm ?? exercise.bpm;
  const meter = exercise.meter;

  // The song played: the exercise at the practice tempo; its key is per exercise and tempo, so a new tempo is rendered
  // again.
  const body = useMemo(() => exerciseRequest(exercise, playBpm), [exercise, playBpm]);
  const key = `${KEY_PREFIX}${fnv1a(JSON.stringify(body))}`;
  const [pianoName, setPianoName] = useState<string | undefined>(undefined);
  const fetchSong = useCallback(
    async (signal: AbortSignal) => {
      const out = await schoolsApi.pianoExercise(body, signal);
      setPianoName(out.pianoName);
      return playbackApi.forSong(out.song, signal);
    },
    [body],
  );

  const pattern = useLiveState(patternPlayer);
  const ours = pattern.key !== undefined && pattern.key.startsWith(KEY_PREFIX);
  const playing = ours && pattern.status === 'playing';
  const loading = ours && pattern.status === 'loading';
  // A new tempo while playing is swapped in at the same place in the music; until then the audio heard is the old
  // tempo's, and the clock, the click and the loop go by it.
  const audioBpm = usePracticeTempo({ player: patternPlayer, playKey: key, playFetch: fetchSong, bpm: playBpm, owns: ownsKey });
  const seconds = useLivePosition(playing, patternPlayer);
  // One clock for the score, the keys and the hands, in the exercise's beats (no count-in: the music starts at once).
  const beat = usePlayClock(playing ? (seconds * audioBpm) / 60 : undefined, audioBpm);

  // The click only while playing: no timer runs while stopped.
  useMetronome({ click: click && playing, meter, bpm: audioBpm, player: patternPlayer });

  const play = () => {
    // One thing plays at a time: a song pauses where it is.
    void livePlayer.pause();
    // From the start; the loop (the exercise alone, without the 4/4 song's silence after a 3/4 exercise) on when
    // Repeat is.
    patternPlayer.setLoopRange(exerciseLoop(exercise, playBpm));
    patternPlayer.setLooping(repeat);
    if (patternPlayer.isLoaded(key)) patternPlayer.seek(0);
    void patternPlayer.play(key, fetchSong);
  };
  const stop = () => {
    void patternPlayer.pause().then(() => patternPlayer.seek(0));
  };
  // Repeat (off by default; owner 2026-11-29: "no auto-repeat"): applies at once to the exercise playing.
  const changeRepeat = (on: boolean) => {
    setRepeat(on);
    if (ours && patternPlayer.getState().loopRange) patternPlayer.setLooping(on);
  };

  // Leaving the exercise: its player stops.
  useEffect(
    () => () => {
      const st = patternPlayer.getState();
      if (st.key !== undefined && st.key.startsWith(KEY_PREFIX)) {
        patternPlayer.stop();
        patternPlayer.setLoopRange(undefined);
      }
    },
    [],
  );

  const notes = useMemo(() => schoolScoreNotes(exercise), [exercise]);
  const scoreBox = useRef<HTMLDivElement>(null);
  useScoreFollow(scoreBox, beat);
  const twoHands = notes.some((n) => n.hand === 'left') && notes.some((n) => n.hand === 'right');
  const index = volume.exercises.indexOf(exercise);
  const prev = volume.exercises[index - 1];
  const next = volume.exercises[index + 1];
  const base = `/schools/piano/${volume.number}`;

  const playButton = (
    <Button
      type="button"
      onClick={playing ? stop : play}
      disabled={loading}
      className={`min-h-[44px] min-w-[112px] rounded-full px-5 text-[16px] font-semibold ${playing ? 'bg-sky-400/25 text-sky-100 hover:bg-sky-400/35' : 'bg-white text-black hover:bg-white/85'}`}
      title={playing ? 'Stop, back to the start' : 'Play the exercise'}
    >
      <span aria-hidden="true">{playing ? '■' : '▶'}</span>
      {loading ? 'Loading…' : playing ? 'Stop' : 'Play'}
    </Button>
  );
  const practice = (
    <PracticeControls
      songBpm={exercise.bpm}
      practiceBpm={practiceBpm}
      onPracticeBpm={setPracticeBpm}
      click={click}
      onClick={setClick}
      repeat={{ on: repeat, onChange: changeRepeat }}
      tempoName="exercise"
      size="touch"
    />
  );
  const exerciseLinks = (
    <nav className="flex shrink-0 gap-2" aria-label="Exercises">
      {prev ? (
        <Link to={`${base}/${prev.number}`} className={NAV_LINK} title={`Previous exercise: ${prev.number}. ${prev.title}`} aria-label="Previous exercise">
          ‹<span className="hidden lg:inline"> Previous</span>
        </Link>
      ) : null}
      {next ? (
        <Link to={`${base}/${next.number}`} className={NAV_LINK} title={`Next exercise: ${next.number}. ${next.title}`}>
          <span className="hidden md:inline">Next exercise</span>
          <span className="md:hidden">Next</span> ›
        </Link>
      ) : null}
    </nav>
  );
  const fullButton = (
    <button type="button" onClick={onToggleFull} className={NAV_LINK} title={full ? 'Leave full screen (Esc)' : 'The score on the whole screen'}>
      {full ? 'Exit full screen' : '⛶ Full screen'}
    </button>
  );
  const handMode = <HandModeToggle threeD={threeD} onChange={onThreeD} hands={twoHands ? 'hands' : 'hand'} size="touch" />;
  const alerts = (
    <>
      {fullError ? (
        <p className="shrink-0 px-4 py-2 text-[14px] text-err" role="alert">
          {fullError}
        </p>
      ) : null}
      {ours && pattern.status === 'error' ? (
        <p className="shrink-0 px-4 py-2 text-[14px] text-err" role="alert">
          The exercise could not be played: {pattern.error}
        </p>
      ) : null}
      {loading && pattern.step ? <p className="shrink-0 px-4 pt-1 text-[12px] text-white/45">{pattern.step}</p> : null}
    </>
  );
  const score = (layout?: { barsPerLine: number; staffWidth: number }) => (
    <Score
      notes={notes}
      beats={exerciseBeats(exercise)}
      songKey="C"
      bpm={exercise.bpm}
      beat={beat}
      meter={meter}
      grandStaff
      staffOf={staffOfHand}
      keepCase
      caption={full ? '' : 'The numbers above the notes are the fingers: 1 is the thumb, 5 the little finger.'}
      {...(layout ? { barsPerLine: layout.barsPerLine, staffWidth: layout.staffWidth } : {})}
    />
  );
  const hands = threeD ? (
    <div className={`min-h-0 px-2 pb-2 ${full ? 'h-[40%] shrink-0' : 'flex-1'}`}>
      <PianoHand notes={notes} beat={beat} bpm={audioBpm} middleC />
    </div>
  ) : (
    <div className={`flex min-h-0 items-center justify-center overflow-x-auto px-4 pb-4 pt-2 ${full ? 'h-[40%] shrink-0' : 'flex-1'}`}>
      <Keyboard notes={notes} beat={beat} bpm={audioBpm} scale={1.8} middleC />
    </div>
  );

  if (full) {
    // Full screen: a slim bar, then the whole score as large as the screen allows; the hands below it when asked for.
    return (
      <main className="flex min-h-0 flex-1 flex-col bg-[#1a1b1e]">
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-line/60 px-3 py-1">
          {playButton}
          <span className="min-w-0 max-w-[260px] truncate text-[15px] font-semibold" title={exercise.teaches}>
            <span className="mr-1.5 font-mono text-accent">{exercise.number}</span>
            {exercise.title}
          </span>
          {practice}
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {exerciseLinks}
            <button
              type="button"
              onClick={onToggleHands}
              aria-pressed={showHands}
              className={`${NAV_LINK} ${showHands ? 'bg-white/15 text-white' : ''}`}
              title={showHands ? 'Hide the keyboard and the hands' : 'Show the keyboard with the hands below the score'}
            >
              Hands
            </button>
            {showHands ? handMode : null}
            {fullButton}
          </span>
        </div>
        {alerts}
        <FittedScore bars={exercise.bars}>{(layout) => score(layout)}</FittedScore>
        {showHands ? hands : null}
      </main>
    );
  }

  return (
    <main className="flex min-h-0 flex-1 flex-col bg-[#1a1b1e]">
      <div className="flex shrink-0 items-center gap-3 border-b border-line/60 px-4 py-1.5">
        <Link to={base} className="inline-flex min-h-[44px] shrink-0 items-center text-[14px] text-white/55 hover:text-white" title={`Volume ${volume.number}: ${volume.title}`}>
          ‹ Volume {volume.number}
        </Link>
        <div className="min-w-0 flex-1">
          <ExerciseHeading exercise={exercise} />
        </div>
        {exerciseLinks}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-b border-line/60 px-4 py-1.5">
        {playButton}
        {practice}
        <span className="ml-auto flex items-center gap-3">
          {pianoName ? <span className="hidden text-[12px] text-white/40 lg:inline">Piano: {pianoName}</span> : null}
          {handMode}
          {fullButton}
        </span>
      </div>
      {alerts}

      <div ref={scoreBox} className="mx-auto max-h-[45%] w-full max-w-[1400px] shrink-0 overflow-auto">
        {score()}
      </div>
      {showHands ? hands : null}
    </main>
  );
}

/** The score as large as its box allows with all of it in view (full screen): the bars a line and the staff width
 *  chosen for the box's shape, then its width set so the drawing, which keeps its proportions, fits the box. */
function FittedScore({ bars, children }: { bars: number; children: (layout: { barsPerLine: number; staffWidth: number }) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | undefined>(undefined);
  useEffect(() => {
    const b = box.current!;
    const measure = () => {
      const r = b.getBoundingClientRect();
      // (not laid out yet: nothing to fit)
      if (r.width === 0 || r.height === 0) return;
      setSize((was) => (was && was.w === r.width && was.h === r.height ? was : { w: r.width, h: r.height }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    return () => ro.disconnect();
  }, []);
  const layout = size ? chooseScoreLayout({ bars, boxW: size.w, boxH: size.h }) : undefined;
  // After the score is drawn for this layout: its width so all of it fits.
  useEffect(() => {
    if (!size || !layout) return;
    const w = wrap.current!;
    const svg = w.querySelector('svg');
    if (!svg) throw new Error('FittedScore: the score drew no staff');
    const vb = svg.viewBox.baseVal;
    if (!vb || vb.width <= 0 || vb.height <= 0) throw new Error('FittedScore: the score has no size (viewBox)');
    const s = svg.getBoundingClientRect();
    const outer = w.getBoundingClientRect();
    w.style.width = `${fitScoreWidth({ boxW: size.w, boxH: size.h, extraW: outer.width - s.width, extraH: outer.height - s.height, aspect: vb.width / vb.height })}px`;
  }, [size, layout?.barsPerLine, layout?.staffWidth]);
  return (
    <div ref={box} className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
      <div ref={wrap} className="w-full">
        {layout ? children(layout) : null}
      </div>
    </div>
  );
}

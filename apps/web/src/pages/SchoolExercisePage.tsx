import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@teamsuzie/ui';

import { playbackApi } from '../api/playback';
import { fnv1a } from '../audio/fnv1a';
import { livePlayer, patternPlayer } from '../audio/livePlayer';
import { useLivePosition, useLiveState } from '../audio/useLivePlayer';
import { useScoreFollow } from '../editor/sequencer/LearnView';
import { useMetronome } from '../editor/sequencer/metronome';
import { usePlayClock } from '../editor/sequencer/playClock';
import { PracticeControls } from '../editor/sequencer/PracticeControls';
import { usePracticeTempo } from '../editor/sequencer/practiceTempo';
import { SchoolHeader } from '../layout/SchoolHeader';
import { ReadAboutIt } from '../learn/ReadAboutIt';
import { chooseScoreLayout, escapeCloses, fitScoreWidth, handsShown, INITIAL_PRACTICE, INITIAL_VIEW, practiceBpmFor, practiceReducer, viewReducer, type PracticeAction, type PracticeSettings } from '../schools/fullScreen';
import { exerciseLoop, exerciseTimeSignature, findExercise, type School, type SchoolExercise, type SchoolItem, type SchoolVolume, type ScoreLayout } from '../schools/school';

/** The exercises' songs in the detail player (patternPlayer) carry this key prefix. */
const KEY_PREFIX = 'school:';
const ownsKey = (key: string) => key.startsWith(KEY_PREFIX);

const NAV_LINK =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-[8px] border border-line px-3 text-[15px] text-white/85 hover:border-white/50';

/**
 * One exercise of a school (docs/superpowers/specs/2026-11-29-piano-school-design.md): its title and what it teaches, the
 * score, and below it the instrument being played. Play starts the music at once; the score and the instrument follow;
 * the child then plays along on their own. A school that listens (the piano school with a MIDI keyboard) follows the
 * child instead of the clock. Fits a tablet without page scroll: the score
 * scrolls on its own, the instrument gets the rest.
 */
export function SchoolExercisePage<E extends SchoolExercise>({ school }: { school: School<E> }) {
  const params = useParams<{ volume: string; exercise: string }>();
  if (params.volume === undefined || params.exercise === undefined) throw new Error('SchoolExercisePage: the route has no :volume or :exercise');
  const found = findExercise(school, params.volume, params.exercise);
  // Full screen and the hands' choice live here, above the exercise: Previous / Next in full screen stay in it (this
  // element stays the full-screen one) and keep the choice.
  const root = useRef<HTMLDivElement>(null);
  const [view, dispatch] = useReducer(viewReducer, INITIAL_VIEW);
  // Tempo, Click and Repeat, kept from exercise to exercise like the hands and 3D/2D.
  const [practice, setPractice] = useReducer(practiceReducer, INITIAL_PRACTICE);
  const [threeD, setThreeD] = useState(true);
  const [fullError, setFullError] = useState<string | undefined>(undefined);
  useEffect(() => {
    const onChange = () => {
      const inFull = document.fullscreenElement !== null && document.fullscreenElement === root.current;
      dispatch(inFull ? { type: 'enterFull', handsShown: school.instrumentInFullScreen === true } : { type: 'leaveFull' });
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  // Esc closes the lesson (owner 2026-11-29): back to the volume, which stops the exercise (its player stops when it
  // goes). In full screen the first Esc is the browser's own, leaving full screen; the next one closes.
  const navigate = useNavigate();
  const volumePath = `/schools/${school.id}/${params.volume}`;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? { tagName: e.target.tagName, type: (e.target as HTMLInputElement).type, isContentEditable: e.target.isContentEditable } : null;
      // (An Esc pressed while in full screen is the browser's own, which leaves full screen: decided at the keydown.)
      if (!escapeCloses({ key: e.key, repeat: e.repeat, inFullScreen: document.fullscreenElement !== null, target })) return;
      e.preventDefault();
      navigate(volumePath);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, volumePath]);
  const exerciseId = 'error' in found ? undefined : `${found.volume.number}/${found.exercise.number}`;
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
    <div ref={root} className="suite-page flex h-screen w-screen flex-col overflow-hidden text-white">
      {view.full ? null : <SchoolHeader />}
      {'error' in found ? (
        <main className="min-h-0 flex-1 overflow-y-auto px-4 py-8 sm:px-6">
          <div className="mx-auto flex max-w-[960px] flex-col gap-4">
            <Link to={`/schools/${school.id}`} className="inline-flex min-h-[44px] items-center text-[14px] text-white/55 hover:text-white">
              {school.title}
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
          school={school}
          volume={found.volume}
          exercise={found.exercise}
          full={view.full}
          showHands={handsShown(view)}
          onToggleHands={() => dispatch({ type: 'toggleHands' })}
          onToggleFull={toggleFull}
          fullError={fullError}
          threeD={threeD}
          onThreeD={setThreeD}
          practice={practice}
          onPractice={setPractice}
        />
      )}
    </div>
  );
}

/** What an item teaches and the credit of the melody it uses (the side column's heading has the title itself). */
function ExerciseHeadingNote({ exercise }: { exercise: SchoolItem & { readonly source?: string } }) {
  return (
    <p className="-mt-2 text-[13px] leading-snug text-white/60">
      {exercise.teaches}
      {exercise.source ? <span className="block text-white/40">Melody: {exercise.source}</span> : null}
    </p>
  );
}

/** An exercise's or lesson's number and title, what it teaches, and the credit of a public-domain melody it uses. */
export function ExerciseHeading({ exercise }: { exercise: SchoolItem & { readonly source?: string } }) {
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

function ExercisePractice<E extends SchoolExercise>({
  school,
  volume,
  exercise,
  full,
  showHands,
  onToggleHands,
  onToggleFull,
  fullError,
  threeD,
  onThreeD,
  practice,
  onPractice,
}: {
  school: School<E>;
  volume: SchoolVolume<E>;
  exercise: E;
  full: boolean;
  showHands: boolean;
  onToggleHands(): void;
  onToggleFull(): void;
  fullError: string | undefined;
  threeD: boolean;
  onThreeD(threeD: boolean): void;
  practice: PracticeSettings;
  onPractice(action: PracticeAction): void;
}) {
  const practiceBpm = practiceBpmFor(exercise.bpm, practice.tempoFactor);
  const { click, repeat } = practice;
  const playBpm = practiceBpm ?? exercise.bpm;

  // The song played: the exercise at the practice tempo; its key is per exercise and tempo, so a new tempo is rendered
  // again.
  const body = useMemo(() => school.request(exercise, playBpm), [school, exercise, playBpm]);
  const key = `${KEY_PREFIX}${school.id}:${fnv1a(JSON.stringify(body))}`;
  const [soundName, setSoundName] = useState<string | undefined>(undefined);
  const fetchSong = useCallback(
    async (signal: AbortSignal) => {
      const out = await school.song(body, signal);
      setSoundName(out.soundName);
      return playbackApi.forSong(out.song, signal);
    },
    [school, body],
  );

  const pattern = useLiveState(patternPlayer);
  const ours = pattern.key !== undefined && ownsKey(pattern.key);
  const playing = ours && pattern.status === 'playing';
  const loading = ours && pattern.status === 'loading';
  // A new tempo while playing is swapped in at the same place in the music; until then the audio heard is the old
  // tempo's, and the clock, the click and the loop go by it.
  const audioBpm = usePracticeTempo({ player: patternPlayer, playKey: key, playFetch: fetchSong, bpm: playBpm, owns: ownsKey });
  const seconds = useLivePosition(playing, patternPlayer);
  // One clock for the score, the keys and the hands, in the exercise's beats (no count-in: the music starts at once).
  const beat = usePlayClock(playing ? (seconds * audioBpm) / 60 : undefined, audioBpm);

  // What the item shows (a Learn page has no score; one without sounds has no Play), and a school that listens to the
  // child: while it follows, the score and the instrument go by the next note to play instead of the clock.
  const view = school.itemView?.(exercise) ?? { play: true, score: true };
  const index = volume.exercises.indexOf(exercise);
  const prev = volume.exercises[index - 1];
  const next = volume.exercises[index + 1];
  const base = `/schools/${school.id}/${volume.number}`;
  const listen = school.useListen?.(exercise, { playing, nextHref: next ? `${base}/${next.number}` : undefined });
  // Following the child: the next note to play; naming notes: the note just played (a tiny bit in, so it is lit);
  // else the player's clock.
  const shownBeat = listen?.following ? listen.beat : listen?.namedBeat !== undefined ? listen.namedBeat + 0.01 : beat;

  // The click only while playing: no timer runs while stopped.
  useMetronome({ click: click && playing, timeSignature: exerciseTimeSignature(exercise), bpm: audioBpm, player: patternPlayer });

  // The school's opening (the piano school's spoken line) before the first Play of this visit.
  const introDone = useRef(false);
  const [introError, setIntroError] = useState<string | undefined>(undefined);
  const play = () => {
    if (!introDone.current && school.beforeFirstPlay) {
      introDone.current = true;
      setIntroError(undefined);
      school.beforeFirstPlay(exercise).then(playMusic, (err: unknown) => setIntroError(`The opening could not be said: ${err instanceof Error ? err.message : String(err)}`));
      return;
    }
    playMusic();
  };
  const playMusic = () => {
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
    onPractice({ type: 'repeat', on });
    if (ours && patternPlayer.getState().loopRange) patternPlayer.setLooping(on);
  };

  // Leaving the exercise: its player stops.
  useEffect(
    () => () => {
      const st = patternPlayer.getState();
      if (st.key !== undefined && ownsKey(st.key)) {
        patternPlayer.stop();
        patternPlayer.setLoopRange(undefined);
      }
    },
    [],
  );

  const scoreBox = useRef<HTMLDivElement>(null);
  useScoreFollow(scoreBox, shownBeat);

  const playButton = !view.play ? null : (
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
  const practiceControls = !view.play ? null : (
    <PracticeControls
      songBpm={exercise.bpm}
      practiceBpm={practiceBpm}
      onPracticeBpm={(bpm) => onPractice({ type: 'tempo', bpm, writtenBpm: exercise.bpm })}
      click={click}
      onClick={(on) => onPractice({ type: 'click', on })}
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
  // Every item has full screen: the score (or a Learn page's explanation) with the instrument below it.
  const fullButton = (
    <button type="button" onClick={onToggleFull} className={NAV_LINK} title={full ? 'Leave full screen (Esc)' : 'The score on the whole screen'}>
      {full ? 'Exit full screen' : '⛶ Full screen'}
    </button>
  );
  const handMode = school.ViewToggle ? <school.ViewToggle exercise={exercise} threeD={threeD} onChange={onThreeD} /> : null;
  const alerts = (
    <>
      {fullError ? (
        <p className="shrink-0 px-4 py-2 text-[14px] text-err" role="alert">
          {fullError}
        </p>
      ) : null}
      {introError ? (
        <p className="shrink-0 px-4 py-2 text-[14px] text-err" role="alert">
          {introError}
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
  const instrumentItself = <school.Instrument exercise={exercise} beat={shownBeat} bpm={audioBpm} threeD={threeD} {...(listen ? { listen } : {})} />;
  const instrument = <div className={full ? 'h-[45%] min-h-0 shrink-0' : 'min-h-[220px] flex-1'}>{instrumentItself}</div>;


  const fullBody = view.score ? (
    <FittedScore bars={exercise.bars} lineUnits={school.lineUnits}>
      {(layout) => <school.Score exercise={exercise} beat={shownBeat} layout={layout} />}
    </FittedScore>
  ) : school.Lesson ? (
    // A Learn page reached in full screen (Next keeps full screen): its explanation in place of a score.
    <school.Lesson exercise={exercise} {...(listen ? { listen } : {})} />
  ) : null;

  if (school.sideColumn) {
    // The piano school (owner 2026-12-07), in and out of full screen: the controls, what Casperaki says and the lesson
    // in a column on the left, so the score and the keys/hands get the whole height on the right.
    return (
      <main className="flex min-h-0 flex-1 bg-panel">
        <aside className="flex w-[300px] shrink-0 flex-col gap-3 overflow-y-auto border-r border-line/60 p-3">
          {full ? null : (
            <Link to={base} className="inline-flex min-h-[36px] items-center text-[14px] text-white/55 hover:text-white" title={`Volume ${volume.number}: ${volume.title}`}>
              ‹ Volume {volume.number}: {volume.title}
            </Link>
          )}
          <span className="text-[16px] font-semibold leading-snug" title={exercise.teaches}>
            <span className="mr-1.5 font-mono text-accent">{exercise.number}</span>
            {exercise.title}
          </span>
          {full ? null : <ExerciseHeadingNote exercise={exercise} />}
          {full ? null : <ReadAboutIt school={school.id} volume={volume.number} lesson={exercise.number} />}
          {playButton}
          {practiceControls}
          {listen?.bar}
          {alerts}
          {school.Lesson ? <school.Lesson exercise={exercise} column {...(listen ? { listen } : {})} /> : null}
          <div className="mt-auto flex flex-wrap items-center gap-2">
            {exerciseLinks}
            {full ? (
            <button
              type="button"
              onClick={onToggleHands}
              aria-pressed={showHands}
              className={`${NAV_LINK} ${showHands ? 'bg-white/15 text-white' : ''}`}
              title={`${showHands ? 'Hide' : 'Show'} the instrument below the score`}
            >
              {school.instrumentName}
            </button>
            ) : null}
            {showHands || !full ? handMode : null}
            {fullButton}
          </div>
        </aside>
        <section className="flex min-w-0 flex-1 flex-col">
          {/* From the top, no gaps: the score at its own height (at most 40 % with the instrument), then the keys/hands
              filling everything below it. */}
          {view.score ? (
            <FittedScore bars={exercise.bars} lineUnits={school.lineUnits} share={showHands ? 0.4 : 1}>
              {(layout) => <school.Score exercise={exercise} beat={shownBeat} layout={layout} />}
            </FittedScore>
          ) : null}
          {showHands ? <div className="min-h-0 flex-1">{instrumentItself}</div> : null}
        </section>
      </main>
    );
  }

  if (full) {
    // Full screen: a slim bar, then the whole score as large as the screen allows; the hands below it when asked for.
    return (
      <main className="flex min-h-0 flex-1 flex-col bg-panel">
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-line/60 px-3 py-1">
          {playButton}
          <span className="min-w-0 max-w-[260px] truncate text-[15px] font-semibold" title={exercise.teaches}>
            <span className="mr-1.5 font-mono text-accent">{exercise.number}</span>
            {exercise.title}
          </span>
          {practiceControls}
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {exerciseLinks}
            <button
              type="button"
              onClick={onToggleHands}
              aria-pressed={showHands}
              className={`${NAV_LINK} ${showHands ? 'bg-white/15 text-white' : ''}`}
              title={`${showHands ? 'Hide' : 'Show'} the instrument below the score`}
            >
              {school.instrumentName}
            </button>
            {showHands ? handMode : null}
            {fullButton}
          </span>
        </div>
        {alerts}
        {listen?.bar}
        {fullBody}
        {showHands ? instrument : null}
      </main>
    );
  }

  return (
    <main className="flex min-h-0 flex-1 flex-col bg-panel">
      <div className="flex shrink-0 items-center gap-3 border-b border-line/60 px-4 py-1.5">
        <Link to={base} className="inline-flex min-h-[44px] shrink-0 items-center text-[14px] text-white/55 hover:text-white" title={`Volume ${volume.number}: ${volume.title}`}>
          ‹ Volume {volume.number}
        </Link>
        <div className="min-w-0 flex-1">
          <ExerciseHeading exercise={exercise} />
          <ReadAboutIt school={school.id} volume={volume.number} lesson={exercise.number} />
        </div>
        {exerciseLinks}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-b border-line/60 px-4 py-1.5">
        {playButton}
        {practiceControls}
        <span className="ml-auto flex items-center gap-3">
          {soundName ? <span className="hidden text-[12px] text-white/40 lg:inline">{soundName}</span> : null}
          {handMode}
          {fullButton}
        </span>
      </div>
      {alerts}
      {school.Lesson ? <school.Lesson exercise={exercise} {...(listen ? { listen } : {})} /> : null}
      {listen?.bar}

      {view.score ? (
        <div ref={scoreBox} className="mx-auto min-h-[120px] max-h-[45%] w-full max-w-[1400px] shrink overflow-auto">
          <school.Score exercise={exercise} beat={shownBeat} />
        </div>
      ) : null}
      {showHands ? instrument : null}
    </main>
  );
}

/** The score as large as its box allows with all of it in view (full screen): the bars a line and the staff width
 *  chosen for the box's shape, then its width set so the drawing, which keeps its proportions, fits the box. */
function FittedScore({
  bars,
  lineUnits,
  share,
  children,
}: {
  bars: number;
  lineUnits: number;
  /** Fit into this share of the parent's height and shrink to the score (the instrument takes the rest below it),
   *  instead of filling its own box. */
  share?: number;
  children: (layout: ScoreLayout) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | undefined>(undefined);
  useEffect(() => {
    const own = box.current!;
    // With a share, the parent is measured (the box's own height follows the score, so measuring it would loop).
    const b = share === undefined ? own : own.parentElement;
    if (!b) throw new Error('FittedScore: a score fitted to a share of its parent has no parent');
    const measure = () => {
      const r = b.getBoundingClientRect();
      // (not laid out yet: nothing to fit)
      if (r.width === 0 || r.height === 0) return;
      const h = share === undefined ? r.height : r.height * share;
      setSize((was) => (was && was.w === r.width && was.h === h ? was : { w: r.width, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    return () => ro.disconnect();
  }, [share]);
  const layout = size ? chooseScoreLayout({ bars, lineUnits, boxW: size.w, boxH: size.h }) : undefined;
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
    <div ref={box} data-score-box className={share === undefined ? 'flex min-h-0 flex-1 items-center justify-center overflow-hidden' : 'flex shrink-0 justify-center overflow-hidden'}>
      <div ref={wrap} className="w-full">
        {layout ? children(layout) : null}
      </div>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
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
import { Score } from '../editor/sequencer/Score';
import { AppHeader } from '../layout/AppHeader';
import type { Exercise, Volume } from '../schools/piano/exercise';
import { countInBeats, exerciseBeats, exerciseLoop, exerciseRequest, findExercise, schoolScoreNotes, staffOfHand } from '../schools/piano/playback';

/** The exercises' songs in the detail player (patternPlayer) carry this key prefix. */
const KEY_PREFIX = 'school:piano:';

const NAV_LINK =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-[8px] border border-line px-3 text-[15px] text-white/85 hover:border-white/50';

/**
 * One exercise of the piano school (docs/superpowers/specs/2026-11-29-piano-school-design.md): its title and what it
 * teaches, the score on two staves (the right hand's notes on the treble staff, the left hand's on the bass staff, the
 * fingers above the notes, the words under them, the dynamics), and below it the keyboard with the two hands playing
 * it (3D, or the flat keys with the finger numbers). Play counts in one bar, then the concert grand plays it while the
 * score, the keys and the hands follow; the child then plays along on their own piano (Casperaki does not listen).
 * Fits a tablet without page scroll: the score scrolls on its own, the hands get the rest.
 */
export function PianoExercisePage() {
  const params = useParams<{ volume: string; exercise: string }>();
  if (params.volume === undefined || params.exercise === undefined) throw new Error('PianoExercisePage: the route has no :volume or :exercise');
  const found = findExercise(params.volume, params.exercise);
  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-bg text-white">
      <AppHeader />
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
        <ExercisePractice key={`${found.volume.number}/${found.exercise.number}`} volume={found.volume} exercise={found.exercise} />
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

function ExercisePractice({ volume, exercise }: { volume: Volume; exercise: Exercise }) {
  const [practiceBpm, setPracticeBpm] = useState<number | undefined>(undefined);
  const [click, setClick] = useState(false);
  const [repeat, setRepeat] = useState(true);
  const [threeD, setThreeD] = useState(true);
  const playBpm = practiceBpm ?? exercise.bpm;
  const secPerBeat = 60 / playBpm;
  const meter = exercise.meter;

  // The song played: the exercise at the practice tempo, one count-in bar first; its key is per exercise and tempo, so
  // a new tempo is rendered again.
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
  const seconds = useLivePosition(playing, patternPlayer);
  // One clock for the score, the keys and the hands, in the song's beats (the count-in bar first).
  const songBeat = usePlayClock(playing ? seconds / secPerBeat : undefined, playBpm);
  const musicBeat = songBeat === undefined ? undefined : songBeat - countInBeats(exercise);
  /** The beat of the exercise (undefined before the music starts: still, while the count-in clicks). */
  const beat = musicBeat !== undefined && musicBeat >= 0 ? musicBeat : undefined;
  const countingIn = musicBeat !== undefined && musicBeat < 0 ? Math.floor(songBeat!) + 1 : undefined;

  useMetronome({ click: click && playing, countIn: true, meter, bpm: playBpm, player: patternPlayer });

  const play = () => {
    // One thing plays at a time: a song pauses where it is.
    void livePlayer.pause();
    // From the start, count-in included: the loop goes on only once the music has started (turned on before it, the
    // player would jump over the count-in to the loop's start).
    patternPlayer.setLooping(false);
    patternPlayer.setLoopRange(exerciseLoop(exercise, playBpm));
    if (patternPlayer.isLoaded(key)) patternPlayer.seek(0);
    void patternPlayer.play(key, fetchSong);
  };
  const stop = () => {
    void patternPlayer.pause().then(() => patternPlayer.seek(0));
  };

  // Repeat: the loop (the exercise alone, no count-in) is on once the music plays; off, Play plays it once.
  const inMusic = beat !== undefined;
  useEffect(() => {
    if (!playing) return;
    const want = repeat && inMusic;
    if (patternPlayer.getState().looping === want) return;
    if (want || !repeat) patternPlayer.setLooping(want);
  }, [playing, inMusic, repeat]);

  // A new practice tempo while playing: render it, and switch to it at the same place in the music (the Learn view's
  // way: the loop and the position stretched with the tempo).
  const playedBpm = useRef(playBpm);
  useEffect(() => {
    const factor = playedBpm.current / playBpm;
    playedBpm.current = playBpm;
    const st = patternPlayer.getState();
    if (st.key === undefined || !st.key.startsWith(KEY_PREFIX)) return;
    if (factor !== 1 && st.loopRange) patternPlayer.setLoopRange(exerciseLoop(exercise, playBpm));
    if (st.status !== 'playing' || st.key === key) return;
    const pos = patternPlayer.renderPosition() * factor;
    void patternPlayer.play(key, fetchSong, { seamless: true }).then(() => {
      if (factor !== 1) patternPlayer.seek(pos);
    });
  }, [key, fetchSong, playBpm, exercise]);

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

  return (
    <main className="flex min-h-0 flex-1 flex-col bg-[#1a1b1e]">
      <div className="flex shrink-0 items-center gap-3 border-b border-line/60 px-4 py-1.5">
        <Link to={base} className="inline-flex min-h-[44px] shrink-0 items-center text-[14px] text-white/55 hover:text-white" title={`Volume ${volume.number}: ${volume.title}`}>
          ‹ Volume {volume.number}
        </Link>
        <div className="min-w-0 flex-1">
          <ExerciseHeading exercise={exercise} />
        </div>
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
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-b border-line/60 px-4 py-1.5">
        <Button
          type="button"
          onClick={playing ? stop : play}
          disabled={loading}
          className={`min-h-[44px] min-w-[112px] rounded-full px-5 text-[16px] font-semibold ${playing ? 'bg-sky-400/25 text-sky-100 hover:bg-sky-400/35' : 'bg-white text-black hover:bg-white/85'}`}
          title={playing ? 'Stop, back to the start' : 'Count in one bar, then play the exercise'}
        >
          <span aria-hidden="true">{playing ? '■' : '▶'}</span>
          {loading ? 'Loading…' : playing ? 'Stop' : 'Play'}
        </Button>
        <span className="w-[92px] text-[15px] font-semibold text-accent" aria-live="polite">
          {countingIn !== undefined ? `Count-in ${countingIn}` : ''}
        </span>
        <PracticeControls
          songBpm={exercise.bpm}
          practiceBpm={practiceBpm}
          onPracticeBpm={setPracticeBpm}
          click={click}
          onClick={setClick}
          repeat={{ on: repeat, onChange: setRepeat }}
          tempoName="exercise"
          size="touch"
        />
        <span className="ml-auto flex items-center gap-3">
          {pianoName ? <span className="hidden text-[12px] text-white/40 lg:inline">Piano: {pianoName}</span> : null}
          <HandModeToggle threeD={threeD} onChange={setThreeD} hands={twoHands ? 'hands' : 'hand'} size="touch" />
        </span>
      </div>
      {ours && pattern.status === 'error' ? (
        <p className="shrink-0 px-4 py-2 text-[14px] text-err" role="alert">
          The exercise could not be played: {pattern.error}
        </p>
      ) : null}
      {loading && pattern.step ? <p className="shrink-0 px-4 pt-1 text-[12px] text-white/45">{pattern.step}</p> : null}

      <div ref={scoreBox} className="mx-auto max-h-[45%] w-full max-w-[1400px] shrink-0 overflow-auto">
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
          caption="The numbers above the notes are the fingers: 1 is the thumb, 5 the little finger."
        />
      </div>
      {threeD ? (
        <div className="min-h-0 flex-1 px-2 pb-2">
          <PianoHand notes={notes} beat={beat} bpm={playBpm} />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-x-auto px-4 pb-4 pt-2">
          <Keyboard notes={notes} beat={beat} bpm={playBpm} scale={1.8} />
        </div>
      )}
    </main>
  );
}

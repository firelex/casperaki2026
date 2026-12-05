import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { Song } from '@casperaki/song-schema';
import { Button } from '@teamsuzie/ui';

import { playbackApi } from '../api/playback';
import { schoolsApi } from '../api/schools';
import { patternPlayer } from '../audio/livePlayer';
import { useLiveState } from '../audio/useLivePlayer';
import { SchoolHeader } from '../layout/SchoolHeader';
import { partName } from '../schools/production/partName';
import { checkStep, type CheckResult } from '../schools/production/check';
import { FADER_STEP_DB, FADER_TRAVEL_DB, type Control, type MixSettings, type PracticeStep, type ProductionLesson } from '../schools/production/lesson';
import { TutorPanel } from '../schools/production/TutorPanel';
import { LessonAudio, lessonKey, lessonLanes, lessonSongProblems, sectionLoop } from '../schools/production/lessonAudio';
import { PRODUCTION } from '../schools/production/school';
import { faderPosition, usePracticeMix, withFaderAt, withMuted, withSolo } from '../schools/production/usePracticeMix';
import { findExercise, type SchoolVolume } from '../schools/school';
import { ExerciseHeading } from './SchoolExercisePage';

/** What Check says when every rule of the step holds. */
export const WELL_DONE = 'Well done!';

/** The listening-volume slider's range (dB below the mix as heard; never part of the mix). */
const LISTEN_MIN_DB = -30;

const NAV_LINK =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-[8px] border border-line px-3 text-[15px] text-white/85 hover:border-white/50';
const TOGGLE = 'min-h-[44px] min-w-[64px] rounded-[8px] border px-3 text-[14px] font-semibold transition-colors';

/** Which part plays: an example's A or B, or the practice. */
export type LessonPart = { readonly kind: 'example'; readonly index: number; readonly side: 'a' | 'b' } | { readonly kind: 'practice' };

/** What Check shows for the settings: "Well done!" or the first failing rule's message. */
export function checkLine(step: PracticeStep, settings: MixSettings): string {
  const r = checkStep(step, settings);
  return r.ok ? WELL_DONE : r.message;
}

const laneTitle = partName;

/**
 * A lesson of the music production school (docs/superpowers/specs/2026-12-05-production-school-design.md): what it
 * teaches, the theory, examples to hear (A and B of the same music) and the practice, where the pupil changes the mix
 * of a real song and checks it. An address that names no volume or lesson shows an error naming it.
 */
export function ProductionLessonPage() {
  const params = useParams<{ volume: string; lesson: string }>();
  if (params.volume === undefined || params.lesson === undefined) throw new Error('ProductionLessonPage: the route has no :volume or :lesson');
  const found = findExercise(PRODUCTION, params.volume, params.lesson);
  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-bg text-white">
      <SchoolHeader />
      {'error' in found ? (
        <main className="min-h-0 flex-1 overflow-y-auto bg-[#1b1c1f] px-4 py-8 sm:px-6">
          <div className="mx-auto flex max-w-[960px] flex-col gap-4">
            <Link to={`/schools/${PRODUCTION.id}`} className="inline-flex min-h-[44px] items-center text-[14px] text-white/55 hover:text-white">
              {PRODUCTION.title}
            </Link>
            <p className="text-[15px] text-err" role="alert">
              {found.error}
            </p>
          </div>
        </main>
      ) : (
        // A new lesson starts afresh: its own song, step and settings.
        <LessonLoader key={`${found.volume.number}/${found.exercise.number}`} volume={found.volume} lesson={found.exercise} />
      )}
    </div>
  );
}

/** Fetches the lesson's song, then shows the lesson. */
function LessonLoader({ volume, lesson }: { volume: SchoolVolume<ProductionLesson>; lesson: ProductionLesson }) {
  const [song, setSong] = useState<{ song: Song } | { error: string } | undefined>(undefined);
  useEffect(() => {
    const ac = new AbortController();
    schoolsApi.lessonSong(lesson.song, ac.signal).then(
      (s) => setSong({ song: s }),
      (err: unknown) => {
        if (ac.signal.aborted) return;
        setSong({ error: `The lesson's song "${lesson.song}" could not be loaded: ${err instanceof Error ? err.message : String(err)}` });
      },
    );
    return () => ac.abort();
  }, [lesson.song]);
  return (
    <LessonView volume={volume} lesson={lesson}>
      {song === undefined ? (
        <PreparingOverlay />
      ) : 'error' in song ? (
        <p className="text-[15px] text-err" role="alert">
          {song.error}
        </p>
      ) : (
        <LessonPractice lesson={lesson} song={song.song} />
      )}
    </LessonView>
  );
}

/** Over the whole page while the lesson's song is got ready: a spinner, and how many of its sounds have arrived. */
export function PreparingOverlay({ done, total }: { done?: number; total?: number }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0d0e11]/75 backdrop-blur-sm" role="status" aria-live="polite" data-preparing>
      <div className="flex flex-col items-center gap-4 rounded-[16px] border border-line bg-panel px-10 py-8 text-white shadow-2xl">
        <span className="h-10 w-10 animate-spin rounded-full border-[3px] border-white/25 border-t-white" aria-hidden="true" />
        <p className="text-[17px] font-semibold">Preparing the lesson…</p>
        <p className="min-h-[18px] text-[13px] text-white/55">{total ? `${done ?? 0} of ${total} sounds ready` : 'Getting the song'}</p>
      </div>
    </div>
  );
}

/** The lesson's frame: the bar with the way back and the next lessons, the heading and the theory; `children` below. */
export function LessonView({ volume, lesson, children }: { volume: SchoolVolume<ProductionLesson>; lesson: ProductionLesson; children: ReactNode }) {
  const index = volume.exercises.indexOf(lesson);
  const prev = volume.exercises[index - 1];
  const next = volume.exercises[index + 1];
  const base = `/schools/${PRODUCTION.id}/${volume.number}`;
  return (
    <main className="flex min-h-0 flex-1 flex-col bg-[#1a1b1e]">
      <div className="flex shrink-0 items-center gap-3 border-b border-line/60 px-4 py-1.5">
        <Link to={base} className="inline-flex min-h-[44px] shrink-0 items-center text-[14px] text-white/55 hover:text-white" title={`Volume ${volume.number}: ${volume.title}`}>
          ‹ Volume {volume.number}
        </Link>
        <div className="min-w-0 flex-1">
          <ExerciseHeading exercise={lesson} />
        </div>
        <nav className="flex shrink-0 gap-2" aria-label="Lessons">
          {prev ? (
            <Link to={`${base}/${prev.number}`} className={NAV_LINK} title={`Previous lesson: ${prev.number}. ${prev.title}`} aria-label="Previous lesson">
              ‹<span className="hidden lg:inline"> Previous</span>
            </Link>
          ) : null}
          {next ? (
            <Link to={`${base}/${next.number}`} className={NAV_LINK} title={`Next lesson: ${next.number}. ${next.title}`}>
              <span className="hidden md:inline">Next lesson</span>
              <span className="md:hidden">Next</span> ›
            </Link>
          ) : null}
        </nav>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <div className="mx-auto flex max-w-[1200px] flex-col gap-6">
          <section className="flex max-w-[760px] flex-col gap-3" aria-label="Theory">
            {lesson.theory.map((p, i) => (
              <p key={i} className="text-[15px] leading-relaxed text-white/85">
                {p}
              </p>
            ))}
          </section>
          {children}
        </div>
      </div>
    </main>
  );
}

/** The examples and the practice on the lesson's song, and the tutor's place beside them. */
export function LessonPractice({ lesson, song }: { lesson: ProductionLesson; song: Song }) {
  if (lesson.practice.length === 0) throw new Error(`Lesson ${lesson.number} ("${lesson.title}") has no practice step`);
  const problems = lessonSongProblems(lesson, song);
  const key = lessonKey(lesson.song);
  const [stepIndex, setStepIndex] = useState(0);
  const step = lesson.practice[stepIndex]!;
  const practice = usePracticeMix(key, step);
  // (Made once per lesson and song: it starts with the first step's start, and hears what the effect below names.)
  const audio = useMemo(
    () => new LessonAudio(key, lessonLanes(lesson), (signal) => playbackApi.forSong(song, signal), lesson.practice[0]!.start),
    [key, lesson, song],
  );
  useEffect(() => audio.open(), [audio]);
  // The song is got ready as the page opens (not on the first Play), behind an overlay, so the pupil never waits on a
  // Play that seems to do nothing.
  const [prep, setPrep] = useState<{ state: 'preparing'; done: number; total: number } | { state: 'ready' } | { state: 'failed'; error: string }>({ state: 'preparing', done: 0, total: 0 });
  useEffect(() => {
    let live = true;
    setPrep({ state: 'preparing', done: 0, total: 0 });
    audio.prepare((done, total) => live && setPrep({ state: 'preparing', done, total })).then(
      () => live && setPrep({ state: 'ready' }),
      (err: unknown) => live && setPrep({ state: 'failed', error: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      live = false;
    };
  }, [audio]);
  const laneProblem = useSyncExternalStore(
    (fn) => audio.subscribe(fn),
    () => audio.problem(),
    () => audio.problem(),
  );
  const [part, setPart] = useState<LessonPart | undefined>(undefined);
  const [checked, setChecked] = useState<{ settings: MixSettings; line: string } | undefined>(undefined);
  const [listen, setListen] = useState<{ step: PracticeStep; db: number }>({ step, db: 0 });
  const listenDb = listen.step === step ? listen.db : 0;

  const heard = part?.kind === 'example' ? lesson.examples[part.index]![part.side].mix : practice.settings;
  useEffect(() => audio.hear(heard), [audio, heard]);
  // The listening level belongs to the step that offers it; another step hears the mix as it is.
  useEffect(() => patternPlayer.setOutputGainDb(step.listeningVolume ? listenDb : 0), [step, listenDb]);

  const pattern = useLiveState(patternPlayer);
  const ours = pattern.key === key;
  const playing = ours && pattern.status === 'playing';
  const loading = ours && pattern.status === 'loading';
  const isPlaying = (p: LessonPart) => playing && part !== undefined && JSON.stringify(part) === JSON.stringify(p);

  const playPart = (p: LessonPart) => {
    if (isPlaying(p)) {
      audio.stop();
      return;
    }
    setPart(p);
    if (p.kind === 'example') {
      const e = lesson.examples[p.index]!;
      audio.play(sectionLoop(song, e.section), e[p.side].mix);
    } else audio.play(sectionLoop(song, step.section), practice.settings);
  };
  const chooseStep = (i: number) => {
    if (i === stepIndex) return;
    setStepIndex(i);
    setChecked(undefined);
    // Practising on: the new step's section and its own start are heard at once.
    if (playing && part?.kind === 'practice') audio.play(sectionLoop(song, lesson.practice[i]!.section), lesson.practice[i]!.start);
  };

  if (problems.length > 0) {
    return (
      <div className="flex flex-col gap-1" role="alert">
        {problems.map((p) => (
          <p key={p} className="text-[15px] text-err">
            {p}
          </p>
        ))}
      </div>
    );
  }

  const checkShown = checked && checked.settings === practice.settings ? checked.line : undefined;
  const checkResult: CheckResult = checkShown === undefined ? 'not checked yet' : checkShown === WELL_DONE ? 'the last check passed' : 'the last check did not pass yet';
  const lanesOf = (kind: Control['kind']) => step.controls.filter((c) => c.kind === kind).map((c) => c.lane);
  const faders = lanesOf('fader');
  const toggleLanes = [...new Set([...lanesOf('mute'), ...lanesOf('solo')])];

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      {prep.state === 'preparing' ? <PreparingOverlay done={prep.done} total={prep.total} /> : null}
      <div className="flex min-w-0 flex-col gap-6">
        {prep.state === 'failed' ? (
          <p className="text-[15px] text-err" role="alert">
            The lesson could not be prepared: {prep.error}
          </p>
        ) : null}
        {laneProblem ? (
          <p className="text-[15px] text-err" role="alert">
            {laneProblem}
          </p>
        ) : null}
        {ours && pattern.status === 'error' ? (
          <p className="text-[15px] text-err" role="alert">
            The lesson’s song could not be played: {pattern.error}
          </p>
        ) : null}
        {loading && pattern.step ? <p className="text-[12px] text-white/45">{pattern.step}</p> : null}

        {lesson.examples.length > 0 ? (
          <section className="flex flex-col gap-3" aria-label="Listen">
            <h2 className="text-[16px] font-semibold">Listen</h2>
            {lesson.examples.map((e, index) => (
              <div key={index} className="flex flex-col gap-2 rounded-[12px] border border-line bg-panel p-4">
                <p className="text-[14px] text-white/70">{e.label}</p>
                <div className="flex flex-wrap gap-2">
                  {(['a', 'b'] as const).map((side) => {
                    const p: LessonPart = { kind: 'example', index, side };
                    const on = isPlaying(p);
                    return (
                      <button
                        key={side}
                        type="button"
                        onClick={() => playPart(p)}
                        disabled={loading}
                        aria-pressed={on}
                        className={`${TOGGLE} ${on ? 'border-sky-300/60 bg-sky-400/25 text-sky-100' : 'border-line text-white/85 hover:border-white/50'}`}
                      >
                        <span aria-hidden="true">{on ? '■ ' : '▶ '}</span>
                        Play: {e[side].label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </section>
        ) : null}

        <section className="flex flex-col gap-4 rounded-[12px] border border-line bg-panel p-4" aria-label="Practice">
          <h2 className="text-[16px] font-semibold">Your turn</h2>
          {lesson.practice.length > 1 ? (
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Practice steps">
              {lesson.practice.map((s, i) => (
                <button
                  key={s.label}
                  type="button"
                  role="tab"
                  aria-selected={i === stepIndex}
                  onClick={() => chooseStep(i)}
                  className={`min-h-[44px] rounded-full border px-4 text-[14px] ${i === stepIndex ? 'border-accent bg-white/10 text-white' : 'border-line text-white/65 hover:text-white'}`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-4">
            <Button
              type="button"
              onClick={() => playPart({ kind: 'practice' })}
              disabled={loading}
              className={`min-h-[44px] min-w-[112px] rounded-full px-5 text-[16px] font-semibold ${isPlaying({ kind: 'practice' }) ? 'bg-sky-400/25 text-sky-100 hover:bg-sky-400/35' : 'bg-white text-black hover:bg-white/85'}`}
              title={isPlaying({ kind: 'practice' }) ? 'Stop' : 'Play the song with your mix'}
            >
              <span aria-hidden="true">{isPlaying({ kind: 'practice' }) ? '■' : '▶'}</span>
              {loading ? 'Loading…' : isPlaying({ kind: 'practice' }) ? 'Stop' : 'Play'}
            </Button>
            <p className="min-w-0 flex-1 text-[15px] leading-snug">{step.task}</p>
          </div>

          {faders.map((lane) => (
            <label key={lane} className="flex items-center gap-4">
              <span className="w-[96px] shrink-0 text-[14px] text-white/80">{laneTitle(lane)}</span>
              <input
                type="range"
                min={-FADER_TRAVEL_DB}
                max={FADER_TRAVEL_DB}
                step={FADER_STEP_DB}
                value={faderPosition(step, practice.settings, lane)}
                onChange={(ev) => practice.set(withFaderAt(step, practice.settings, lane, Number(ev.target.value)))}
                aria-label={`${laneTitle(lane)} level`}
                aria-valuetext={`${laneTitle(lane)} level`}
                title={`${laneTitle(lane)} level`}
                className="min-h-[44px] w-full max-w-[520px] accent-accent"
                data-fader={lane}
              />
            </label>
          ))}

          {toggleLanes.length > 0 ? (
            <div className="flex flex-col gap-2">
              {toggleLanes.map((lane) => (
                <div key={lane} className="flex items-center gap-2">
                  <span className="w-[96px] shrink-0 text-[14px] text-white/80">{laneTitle(lane)}</span>
                  {lanesOf('mute').includes(lane) ? (
                    <button
                      type="button"
                      aria-pressed={practice.settings.muted.includes(lane)}
                      onClick={() => practice.set(withMuted(practice.settings, lane, !practice.settings.muted.includes(lane)))}
                      className={`${TOGGLE} ${practice.settings.muted.includes(lane) ? 'border-amber-300/60 bg-amber-400/25 text-amber-100' : 'border-line text-white/80 hover:border-white/50'}`}
                      title={`Mute ${laneTitle(lane)}: silence it`}
                    >
                      Mute
                    </button>
                  ) : null}
                  {lanesOf('solo').includes(lane) ? (
                    <button
                      type="button"
                      aria-pressed={practice.settings.solo.includes(lane)}
                      onClick={() => practice.set(withSolo(practice.settings, lane, !practice.settings.solo.includes(lane)))}
                      className={`${TOGGLE} ${practice.settings.solo.includes(lane) ? 'border-sky-300/60 bg-sky-400/25 text-sky-100' : 'border-line text-white/80 hover:border-white/50'}`}
                      title={`Solo ${laneTitle(lane)}: hear it alone`}
                    >
                      Solo
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}

          {step.listeningVolume ? (
            <label className="flex items-center gap-4">
              <span className="w-[96px] shrink-0 text-[14px] text-white/80">Listening volume</span>
              <input
                type="range"
                min={LISTEN_MIN_DB}
                max={0}
                step={1}
                value={listenDb}
                onChange={(ev) => setListen({ step, db: Number(ev.target.value) })}
                aria-label="Listening volume"
                aria-valuetext="Listening volume"
                title="How loud you listen (not part of the mix)"
                className="min-h-[44px] w-full max-w-[520px] accent-white"
                data-listening-volume
              />
            </label>
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => practice.reset()} className={`${TOGGLE} border-line text-white/80 hover:border-white/50`} title="Back to how this step started">
              Reset
            </button>
            <button
              type="button"
              onClick={() => setChecked({ settings: practice.settings, line: checkLine(step, practice.settings) })}
              className={`${TOGGLE} border-accent bg-accent/20 text-white hover:bg-accent/30`}
            >
              Check
            </button>
            {checkShown ? (
              <p className={`text-[15px] ${checkShown === WELL_DONE ? 'font-semibold text-emerald-300' : 'text-white/85'}`} role="status">
                {checkShown}
              </p>
            ) : null}
          </div>
        </section>
      </div>
      {/* The tutor: beside the practice on a wide screen, below it otherwise. */}
      <aside className="min-w-0" aria-label="Tutor" data-tutor-slot>
        <TutorPanel lesson={lesson} step={step} settings={practice.settings} checkResult={checkResult} />
      </aside>
    </div>
  );
}

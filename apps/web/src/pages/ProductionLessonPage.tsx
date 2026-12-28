import { useEffect, useMemo, useState, useSyncExternalStore, type InputHTMLAttributes, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { Song } from '@casperaki/song-schema';
import { Button } from '@teamsuzie/ui';

import { playbackApi } from '../api/playback';
import { schoolsApi } from '../api/schools';
import { patternPlayer } from '../audio/livePlayer';
import { useLiveState } from '../audio/useLivePlayer';
import { SchoolHeader } from '../layout/SchoolHeader';
import { ReadAboutIt } from '../learn/ReadAboutIt';
import { checkStep, controlPartName, type CheckResult } from '../schools/production/check';
import { KNOBS, type KnobKind } from '../schools/production/knobs';
import { FADER_STEP_DB, FADER_TRAVEL_DB, type Control, type MixSettings, type PracticeStep, type ProductionLesson } from '../schools/production/lesson';
import { TutorPanel } from '../schools/production/TutorPanel';
import { LessonAudio, lessonKey, lessonKnobs, lessonLanes, lessonSongProblems, sectionLoop } from '../schools/production/lessonAudio';
import { PRODUCTION } from '../schools/production/school';
import { faderPosition, knobPosition, knobTravel, usePracticeMix, withFaderAt, withKnobAt, withMuted, withSolo } from '../schools/production/usePracticeMix';
import { findExercise, type SchoolVolume } from '../schools/school';

/** What Check says when every rule of the step holds. */
export const WELL_DONE = 'Well done!';

/** The listening-volume slider's range (dB below the mix as heard; never part of the mix). */
const LISTEN_MIN_DB = -30;

const NAV_LINK =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-[8px] border border-line px-3 text-[15px] text-white/85 hover:border-white/50';
/** A channel strip's Mute or Solo button. */
const STRIP_BUTTON = 'min-h-[44px] w-full rounded-[6px] border text-[13px] font-semibold transition-colors';

/** Which part plays: an example's A or B, or the practice. */
export type LessonPart = { readonly kind: 'example'; readonly index: number; readonly side: 'a' | 'b' } | { readonly kind: 'practice' };

/** What Check shows for the settings: "Well done!" or the first failing rule's message. */
export function checkLine(step: PracticeStep, settings: MixSettings): string {
  const r = checkStep(step, settings);
  return r.ok ? WELL_DONE : r.message;
}

/** A strip's name: the part's readable name, or "Whole song" for the master knobs. */
const laneTitle = controlPartName;

/**
 * A lesson of the music production school (docs/superpowers/specs/2026-12-05-production-school-design.md): what it
 * teaches, the theory, examples to hear (A and B of the same music) and the practice, where the pupil changes the mix
 * of a real song and checks it. An address that names no volume or lesson shows an error naming it. The layout is
 * docs/superpowers/specs/2026-12-05-production-lesson-layout-design.md: three numbered parts (Learn, Listen, Your
 * turn) with a progress line above them and the tutor beside them.
 */
export function ProductionLessonPage() {
  const params = useParams<{ volume: string; lesson: string }>();
  if (params.volume === undefined || params.lesson === undefined) throw new Error('ProductionLessonPage: the route has no :volume or :lesson');
  const found = findExercise(PRODUCTION, params.volume, params.lesson);
  return (
    <div className="suite-page flex h-screen w-screen flex-col overflow-hidden text-white">
      <SchoolHeader />
      {'error' in found ? (
        <main className="min-h-0 flex-1 overflow-y-auto px-4 py-8 sm:px-6">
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

/** Fetches the lesson's song, then shows the lesson. Until then (or if it fails) the Learn part shows on its own. */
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
      {song !== undefined && !('error' in song) ? (
        <LessonPractice lesson={lesson} song={song.song} />
      ) : (
        <div className="flex max-w-[820px] flex-col gap-10">
          {song === undefined ? <PreparingOverlay /> : null}
          <LearnPart lesson={lesson} done={false} />
          {song !== undefined ? (
            <p className="text-[15px] text-err" role="alert">
              {song.error}
            </p>
          ) : null}
        </div>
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

/** The lesson's frame: the bar with the way back, the lesson's number and title and the next lessons; `children` below. */
export function LessonView({ volume, lesson, children }: { volume: SchoolVolume<ProductionLesson>; lesson: ProductionLesson; children: ReactNode }) {
  const index = volume.exercises.indexOf(lesson);
  const prev = volume.exercises[index - 1];
  const next = volume.exercises[index + 1];
  const base = `/schools/${PRODUCTION.id}/${volume.number}`;
  return (
    <main className="flex min-h-0 flex-1 flex-col bg-panel">
      <div className="flex shrink-0 items-center gap-3 border-b border-line/60 bg-[#1a1b1e] px-4 py-1.5">
        <Link to={base} className="inline-flex min-h-[44px] shrink-0 items-center text-[14px] text-white/55 hover:text-white" title={`Volume ${volume.number}: ${volume.title}`}>
          ‹ Volume {volume.number}
        </Link>
        <h1 className="min-w-0 flex-1 truncate text-[17px] font-semibold leading-tight sm:text-[19px]">
          <span className="mr-2 font-mono text-accent">{lesson.number}</span>
          {lesson.title}
        </h1>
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
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-12 sm:px-6">
        <div className="mx-auto max-w-[1200px]">
          <ReadAboutIt school={PRODUCTION.id} volume={volume.number} lesson={lesson.number} className="pt-3" />
          {children}
        </div>
      </div>
    </main>
  );
}

/** A part's number in a ring; a tick in a filled red disc once the part is done. */
function PartMark({ n, done }: { n: number; done: boolean }) {
  return (
    <span
      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 font-mono text-[16px] font-bold ${done ? 'border-accent bg-accent text-white' : 'border-white/35 text-white/85'}`}
      aria-hidden="true"
    >
      {done ? '✓' : n}
    </span>
  );
}

/** A part's heading: its number, its name and, when there is one, a short line on what to do. */
function PartHeading({ n, done, title, hint }: { n: number; done: boolean; title: string; hint?: string }) {
  return (
    <div className="flex items-center gap-3">
      <PartMark n={n} done={done} />
      <div className="min-w-0">
        <h2 className="text-[20px] font-semibold leading-tight">{title}</h2>
        {hint ? <p className="text-[14px] leading-snug text-white/55">{hint}</p> : null}
      </div>
    </div>
  );
}

/** Part 1: the lesson's key idea set large, then the theory. */
function LearnPart({ lesson, done }: { lesson: ProductionLesson; done: boolean }) {
  return (
    <section id="lesson-learn" className="flex scroll-mt-16 flex-col gap-5" aria-label="Theory">
      <PartHeading n={1} done={done} title="Learn" />
      <p className="max-w-[34ch] text-[26px] font-semibold leading-[1.2] tracking-[-0.01em] text-white sm:text-[32px]">{lesson.teaches}</p>
      <div className="flex max-w-[64ch] flex-col gap-3 border-l-2 border-accent/70 pl-5">
        {lesson.theory.map((p, i) => (
          <p key={i} className="text-[16px] leading-[1.65] text-white/80">
            {p}
          </p>
        ))}
      </div>
    </section>
  );
}

/** The small line at the top: which parts are done, and Done once the test is passed. */
function LessonProgress({ marks }: { marks: readonly { label: string; done: boolean }[] }) {
  const current = marks.findIndex((m) => !m.done);
  return (
    <ol className="flex items-center gap-2 py-3" aria-label="Your progress">
      {marks.map((m, i) => (
        <li key={m.label} className={`flex items-center gap-2 ${i > 0 ? 'min-w-0 flex-1' : ''}`}>
          {i > 0 ? <span className={`h-[2px] min-w-3 flex-1 rounded-full ${m.done || i <= current ? 'bg-accent/70' : 'bg-white/15'}`} aria-hidden="true" /> : null}
          <span
            className={`h-3 w-3 shrink-0 rounded-full border-2 ${m.done ? 'border-accent bg-accent' : i === current ? 'border-accent' : 'border-white/30'}`}
            aria-hidden="true"
          />
          <span className={`shrink-0 text-[13px] ${m.done ? 'text-white' : i === current ? 'font-semibold text-white' : 'text-white/45'}`}>
            {m.label}
            <span className="sr-only">{m.done ? ': done' : ': not done yet'}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** A small moving level meter beside what is playing. */
function PlayingBars() {
  return (
    <span className="lesson-playing inline-flex h-4 items-end gap-[2px]" aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  );
}

/** An upright fader: a slot with a scale (no numbers) and a fader cap; with `startMark`, a mark at the middle shows
 *  where the step started it. */
function UprightFader({ startMark, className, ...input }: InputHTMLAttributes<HTMLInputElement> & { startMark: boolean }) {
  return (
    <div className={`desk-scale relative mx-auto flex h-[200px] w-[56px] justify-center ${startMark ? 'desk-scale-start' : ''}`}>
      <input type="range" aria-orientation="vertical" className={`desk-fader ${className ?? ''}`} {...input} />
    </div>
  );
}

/** A knob on a channel strip: a slider centred where the step started it (a mark there), with no numbers. */
function StripKnob({ lane, knob, sharedWith, value, onChange }: { lane: string; knob: KnobKind; sharedWith: readonly string[] | undefined; value: number; onChange: (position: number) => void }) {
  const def = KNOBS[knob];
  const travel = knobTravel(knob);
  const name = `${laneTitle(lane)} ${def.label.toLowerCase()}`;
  const shared = sharedWith && sharedWith.length ? `It also changes ${sharedWith.map(laneTitle).join(', ')}: they share these controls.` : '';
  return (
    <label className="flex flex-col gap-1 rounded-[6px] bg-black/30 px-1.5 py-1.5" title={`${def.title}.${shared ? ` ${shared}` : ''}`}>
      <span className="text-center text-[12px] font-semibold leading-tight text-white/80">{def.label}</span>
      <span className="relative flex min-h-[28px] items-center">
        <span className="pointer-events-none absolute left-1/2 top-0 h-full w-[2px] -translate-x-1/2 rounded-full bg-white/25" aria-hidden="true" />
        <input
          type="range"
          min={-travel}
          max={travel}
          step={1}
          value={value}
          onChange={(ev) => onChange(Number(ev.target.value))}
          className="relative w-full accent-sky-300"
          aria-label={name}
          aria-valuetext={name}
          data-knob={`${lane}/${knob}`}
        />
      </span>
      {shared ? <span className="text-[11px] leading-tight text-white/45">Also: {sharedWith!.map(laneTitle).join(', ')}</span> : null}
    </label>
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
    () => new LessonAudio(key, lessonLanes(lesson), (signal) => playbackApi.forSong(song, signal), lesson.practice[0]!.start, lessonKnobs(lesson)),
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
  // The progress line: what has been played (the theory counts as read once anything is), and which steps passed.
  const [played, setPlayed] = useState<{ any: boolean; examples: readonly number[] }>({ any: false, examples: [] });
  const [passed, setPassed] = useState<readonly number[]>([]);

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
    setPlayed((was) => ({ any: true, examples: p.kind === 'example' && !was.examples.includes(p.index) ? [...was.examples, p.index] : was.examples }));
    if (p.kind === 'example') {
      const e = lesson.examples[p.index]!;
      audio.play(sectionLoop(song, e.section, e.through), e[p.side].mix);
    } else audio.play(sectionLoop(song, step.section, step.through), practice.settings);
  };
  const chooseStep = (i: number) => {
    if (i === stepIndex) return;
    setStepIndex(i);
    setChecked(undefined);
    // Practising on: the new step's section and its own start are heard at once.
    if (playing && part?.kind === 'practice') audio.play(sectionLoop(song, lesson.practice[i]!.section, lesson.practice[i]!.through), lesson.practice[i]!.start);
  };
  const check = () => {
    const line = checkLine(step, practice.settings);
    setChecked({ settings: practice.settings, line });
    if (line === WELL_DONE && !passed.includes(stepIndex)) setPassed([...passed, stepIndex]);
  };

  if (problems.length > 0) {
    return (
      <div className="flex flex-col gap-1 py-6" role="alert">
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
  const mutes = lanesOf('mute');
  const solos = lanesOf('solo');
  // One channel strip per part the step lets the pupil touch, in the order its controls name them.
  const strips = [...new Set(step.controls.map((c) => c.lane))];
  const hasExamples = lesson.examples.length > 0;
  const learnDone = played.any;
  const listenDone = lesson.examples.every((_, i) => played.examples.includes(i));
  const turnDone = lesson.practice.every((_, i) => passed.includes(i));
  const marks = [
    { label: 'Learn', done: learnDone },
    ...(hasExamples ? [{ label: 'Listen', done: listenDone }] : []),
    { label: 'Your turn', done: turnDone },
    { label: 'Done', done: learnDone && listenDone && turnDone },
  ];
  const practicePlaying = isPlaying({ kind: 'practice' });

  return (
    <div className="grid grid-cols-1 gap-x-8 lg:grid-cols-[minmax(0,1fr)_340px]">
      {prep.state === 'preparing' ? <PreparingOverlay done={prep.done} total={prep.total} /> : null}
      <div className="flex min-w-0 flex-col gap-12">
        <div className="sticky top-0 z-10 -mx-4 border-b border-line/50 bg-panel/95 px-4 backdrop-blur sm:-mx-6 sm:px-6">
          <LessonProgress marks={marks} />
        </div>
        {prep.state === 'failed' || laneProblem || (ours && pattern.status === 'error') ? (
          <div className="-mt-6 flex flex-col gap-1">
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
          </div>
        ) : null}

        <LearnPart lesson={lesson} done={learnDone} />

        {hasExamples ? (
          <section id="lesson-listen" className="flex scroll-mt-16 flex-col gap-4" aria-label="Listen">
            <PartHeading n={2} done={listenDone} title="Listen" hint="Play A, then B. What changes?" />
            <div className="flex flex-col gap-3">
              {lesson.examples.map((e, index) => (
                <div key={index} className="flex flex-col gap-3 rounded-[12px] border border-line bg-panel p-4">
                  <p className="text-[15px] text-white/85">{e.label}</p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                          className={`flex min-h-[52px] items-center gap-3 rounded-[10px] border px-3 text-left text-[15px] font-semibold transition-colors disabled:opacity-50 ${
                            on ? 'border-sky-300/70 bg-sky-400/20 text-sky-50 shadow-[0_0_0_1px_rgba(125,211,252,0.35)]' : 'border-line bg-[#14161d] text-white/85 hover:border-white/45'
                          }`}
                        >
                          <span
                            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] font-mono text-[15px] font-bold ${on ? 'bg-sky-300 text-[#0b1a24]' : 'bg-white/10 text-white'}`}
                            aria-hidden="true"
                          >
                            {side.toUpperCase()}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="sr-only">Play: </span>
                            {e[side].label}
                          </span>
                          {on ? <PlayingBars /> : <span className="text-[13px] text-white/45" aria-hidden="true">▶</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section id="lesson-your-turn" className="flex scroll-mt-16 flex-col gap-4" aria-label="Practice">
          <PartHeading n={hasExamples ? 3 : 2} done={turnDone} title="Your turn" hint="Mix the song yourself, then press Check." />
          <div className="overflow-hidden rounded-[14px] border border-line-2 bg-[#111219]">
            {lesson.practice.length > 1 ? (
              <div className="flex gap-1 border-b border-line bg-[#0c0d12] px-2 pt-2" role="tablist" aria-label="Practice steps">
                {lesson.practice.map((s, i) => (
                  <button
                    key={s.label}
                    type="button"
                    role="tab"
                    aria-selected={i === stepIndex}
                    onClick={() => chooseStep(i)}
                    className={`-mb-px min-h-[44px] rounded-t-[8px] border px-4 text-[14px] font-semibold ${
                      i === stepIndex ? 'border-line border-b-[#111219] bg-[#111219] text-white' : 'border-transparent text-white/55 hover:text-white'
                    }`}
                  >
                    {s.label}
                    {passed.includes(i) ? (
                      <span className="ml-2 text-emerald-300" aria-hidden="true">
                        ✓
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null}

            <div className="flex flex-col gap-5 p-4 sm:p-5">
              <div className="flex flex-wrap items-center gap-4">
                <Button
                  type="button"
                  onClick={() => playPart({ kind: 'practice' })}
                  disabled={loading}
                  className={`min-h-[48px] min-w-[120px] rounded-full px-5 text-[16px] font-semibold ${practicePlaying ? 'bg-sky-400/25 text-sky-100 hover:bg-sky-400/35' : 'bg-white text-black hover:bg-white/85'}`}
                  title={practicePlaying ? 'Stop' : 'Play the song with your mix'}
                >
                  <span aria-hidden="true">{practicePlaying ? '■' : '▶'}</span>
                  {loading ? 'Loading…' : practicePlaying ? 'Stop' : 'Play'}
                </Button>
                <p className="min-w-[220px] flex-1 text-[16px] leading-snug text-white/90">{step.task}</p>
              </div>
              {loading && pattern.step ? <p className="text-[12px] text-white/45">{pattern.step}</p> : null}

              {/* The desk: one channel strip per part, and the listening volume apart from the mix. */}
              <div className="-mx-4 overflow-x-auto px-4 sm:-mx-5 sm:px-5">
                <div className="flex w-max gap-2 rounded-[12px] border border-black/60 bg-[#0a0b10] p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
                  {strips.map((lane) => {
                    const muted = practice.settings.muted.includes(lane);
                    const solo = practice.settings.solo.includes(lane);
                    const knobs = step.controls.flatMap((c) => (c.kind === 'knob' && c.lane === lane ? [c.knob] : []));
                    return (
                      <div
                        key={lane}
                        className={`flex ${knobs.length ? 'w-[132px]' : 'w-[92px]'} flex-col items-stretch gap-2 rounded-[8px] border border-line bg-gradient-to-b from-[#20232c] to-[#181a21] p-2`}
                        data-strip={lane}
                      >
                        {faders.includes(lane) ? (
                          <UprightFader
                            startMark
                            min={-FADER_TRAVEL_DB}
                            max={FADER_TRAVEL_DB}
                            step={FADER_STEP_DB}
                            value={faderPosition(step, practice.settings, lane)}
                            onChange={(ev) => practice.set(withFaderAt(step, practice.settings, lane, Number(ev.target.value)))}
                            aria-label={`${laneTitle(lane)} level`}
                            aria-valuetext={`${laneTitle(lane)} level`}
                            title={`${laneTitle(lane)} level`}
                            data-fader={lane}
                          />
                        ) : knobs.length === 0 ? (
                          <div className="mx-auto h-[200px] w-[14px] rounded-full border border-dashed border-white/10" aria-hidden="true" />
                        ) : null}
                        {knobs.map((knob) => (
                          <StripKnob
                            key={knob}
                            lane={lane}
                            knob={knob}
                            sharedWith={audio.sharedWith(lane, knob)}
                            value={knobPosition(step, practice.settings, lane, knob)}
                            onChange={(position) => practice.set(withKnobAt(step, practice.settings, lane, knob, position))}
                          />
                        ))}
                        {mutes.includes(lane) ? (
                          <button
                            type="button"
                            aria-pressed={muted}
                            onClick={() => practice.set(withMuted(practice.settings, lane, !muted))}
                            className={`${STRIP_BUTTON} ${muted ? 'border-amber-300/70 bg-amber-400/30 text-amber-50' : 'border-line-2 bg-[#14161d] text-white/75 hover:border-white/50'}`}
                            title={`Mute ${laneTitle(lane)}: silence it`}
                          >
                            Mute
                          </button>
                        ) : null}
                        {solos.includes(lane) ? (
                          <button
                            type="button"
                            aria-pressed={solo}
                            onClick={() => practice.set(withSolo(practice.settings, lane, !solo))}
                            className={`${STRIP_BUTTON} ${solo ? 'border-sky-300/70 bg-sky-400/30 text-sky-50' : 'border-line-2 bg-[#14161d] text-white/75 hover:border-white/50'}`}
                            title={`Solo ${laneTitle(lane)}: hear it alone`}
                          >
                            Solo
                          </button>
                        ) : null}
                        <p className="mt-auto flex min-h-[40px] items-center justify-center rounded-[4px] bg-black/50 px-1 text-center text-[13px] font-semibold leading-tight text-white/90">
                          {laneTitle(lane)}
                        </p>
                      </div>
                    );
                  })}
                  {step.listeningVolume ? (
                    <div className="ml-2 flex w-[92px] flex-col items-stretch gap-2 rounded-[8px] border border-dashed border-line-2 p-2">
                      <UprightFader
                        startMark={false}
                        min={LISTEN_MIN_DB}
                        max={0}
                        step={1}
                        value={listenDb}
                        onChange={(ev) => setListen({ step, db: Number(ev.target.value) })}
                        aria-label="Listening volume"
                        aria-valuetext="Listening volume"
                        title="How loud you listen (not part of the mix)"
                        className="desk-fader-monitor"
                        data-listening-volume
                      />
                      <p className="mt-auto flex min-h-[40px] items-center justify-center text-center text-[12px] leading-tight text-white/60">Listening volume</p>
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={check}
                  className="min-h-[52px] min-w-[160px] rounded-full bg-accent px-7 text-[17px] font-bold text-white shadow-[0_6px_20px_-6px_rgba(255,0,0,0.6)] transition-colors hover:bg-[#e00000] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  Check
                </button>
                <button
                  type="button"
                  onClick={() => practice.reset()}
                  className="min-h-[44px] min-w-[72px] rounded-full border border-line-2 px-4 text-[14px] font-semibold text-white/75 hover:border-white/50 hover:text-white"
                  title="Back to how this step started"
                >
                  Reset
                </button>
              </div>

              {checkShown ? (
                <div
                  key={checkShown}
                  className={`lesson-banner flex items-start gap-3 rounded-[12px] border px-4 py-3 ${
                    checkShown === WELL_DONE ? 'border-emerald-400/50 bg-emerald-400/15' : 'border-amber-300/50 bg-amber-300/10'
                  }`}
                >
                  <span
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[17px] font-bold ${checkShown === WELL_DONE ? 'bg-emerald-400 text-[#06210f]' : 'bg-amber-300 text-[#2a1d00]'}`}
                    aria-hidden="true"
                  >
                    {checkShown === WELL_DONE ? '✓' : '!'}
                  </span>
                  <p className={`min-w-0 flex-1 self-center text-[16px] leading-snug ${checkShown === WELL_DONE ? 'font-bold text-emerald-100' : 'text-amber-50'}`} role="status">
                    {checkShown}
                  </p>
                </div>
              ) : null}
            </div>
          </div>
        </section>
      </div>
      {/* The tutor: beside the lesson on a wide screen, below it otherwise. */}
      <aside className="mt-12 min-w-0 lg:sticky lg:top-4 lg:mt-4 lg:self-start" aria-label="Tutor" data-tutor-slot>
        <TutorPanel lesson={lesson} step={step} settings={practice.settings} checkResult={checkResult} />
      </aside>
    </div>
  );
}

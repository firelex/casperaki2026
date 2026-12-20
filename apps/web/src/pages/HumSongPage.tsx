import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { GENRE_TEMPO_RANGES, type Genre } from '@casperaki/song-schema/schemas';

import { HumError, humApi, type BeatNote, type HumAnalysis } from '../api/hum';
import { Score } from '../editor/sequencer/Score';
import { HumChordRow } from '../hum/HumChordRow';
import { HumPianoRoll } from '../hum/HumPianoRoll';
import { scoreChordsOf } from '../hum/halfBars';
import { playPhrase, previewNote } from '../hum/playPhrase';
import {
  addNote,
  deleteNote,
  keptBars,
  moveNote,
  resizeNote,
  setChord,
  setChords,
  setMelody,
  startEdit,
  undo,
  type VersionEdit,
} from '../hum/melodyEdit';
import { click, encodeWav, RECORDER_WORKLET } from '../audio/recorder';
import { AppHeader } from '../layout/AppHeader';
import { GENRE_LABELS } from '../types/genres';
import { SongProgressDialog, type ProgressStep } from '../editor/SongProgressDialog';
import { melodyTypeLabel } from '../editor/sequencer/MelodyDialog';
import { songsApi } from '../api/songs';
import { tracksApi } from '../api/tracks';
import { halfBarChords, HUM_BEATS_IN_BAR, HUM_BARS, HUM_METRE, keyShift, songNotesOf, transposed } from '../hum/songTarget';
import type { HumAlternative } from '../api/hum';

/**
 * Hum a song: record a melody (with a click, or freely), see it as notes with three chord choices and, when the hum
 * is shorter than 8 bars, a completion; edit the notes and chords (piano roll, with a read-only score); listen; then
 * make a song with it as the chorus. Edits are kept per version while the page is open.
 *
 * Click mode records through an AudioWorklet in the same AudioContext as the click, so the time of beat 1 in the
 * recording is known to the sample (plus the output latency the browser reports). The hidden ?upload=1 adds an
 * upload, for testing without a microphone.
 *
 * With ?song=<id>&type=<kind> (Write melody → Hum, owner 2026-12-19) it hums the melody of that kind of section in the
 * song: the click at the song's tempo, the hum moved into the song's key and completed over the song's own chords for
 * that kind (no chord choices), and "Use this melody" puts the 8 bars into every section of the kind and goes back to
 * the song.
 */

type Mode = 'click' | 'free';
const MAX_SECONDS = 40;

// ------------------------------------------------------------------ recording

interface Take {
  readonly ctx: AudioContext;
  readonly stream: MediaStream;
  readonly node: AudioWorkletNode;
  readonly chunks: Float32Array[];
  /** AudioContext time of the first recorded sample. */
  firstSampleAt: number | undefined;
  /** AudioContext time of the count-in's first click (click mode). */
  readonly countInAt: number | undefined;
  readonly spb: number;
  timer: number | undefined;
}

// ------------------------------------------------------------------ page

export function HumSongPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const allowUpload = params.get('upload') === '1';
  /** The song section kind hummed for (Write melody → Hum): its song, chords and key. */
  const targetSongId = params.get('song');
  const targetType = params.get('type');
  const [target, setTarget] = useState<{ songId: string; type: string; bpm: number; key: string; chords: string[] } | undefined>(undefined);
  const [targetError, setTargetError] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!targetSongId) return;
    if (!targetType) {
      setTargetError('The page was opened for a song without the kind of section to hum.');
      return;
    }
    let gone = false;
    void songsApi.get(targetSongId).then(
      ({ song }) => {
        if (gone) return;
        if (!song.key) throw new Error('the song has no key');
        setTarget({ songId: targetSongId, type: targetType, bpm: song.bpm, key: song.key, chords: halfBarChords(song, targetType) });
        setTempo(song.bpm);
      },
      (err: unknown) => setTargetError(`The song could not be opened: ${err instanceof Error ? err.message : String(err)}`),
    ).catch((err: unknown) => setTargetError(err instanceof Error ? err.message : String(err)));
    return () => {
      gone = true;
    };
  }, [targetSongId, targetType]);
  const [mode, setMode] = useState<Mode>('click');
  const [tempo, setTempo] = useState(100);
  const [phase, setPhase] = useState<'idle' | 'countIn' | 'recording' | 'analysing' | 'done'>('idle');
  const [beatShown, setBeatShown] = useState<{ bar: number; beat: number } | undefined>(undefined);
  const [error, setError] = useState<{ step: string; message: string } | undefined>(undefined);
  const [analysis, setAnalysis] = useState<HumAnalysis | undefined>(undefined);
  const [choice, setChoice] = useState(0);
  // The New song dialog's Hum way in brings its genre (?genre=); kept when the hum's tempo suits it.
  const [genre, setGenre] = useState<Genre | undefined>(() => {
    const g = params.get('genre');
    return g !== null && g in GENRE_LABELS ? (g as Genre) : undefined;
  });
  /** The progress window's steps while Casperaki works on the hum (undefined: closed). */
  const [progress, setProgress] = useState<ProgressStep[] | undefined>(undefined);
  const stepTo = (label: string, state: ProgressStep['state'], text?: string) =>
    setProgress((steps) => {
      const all = steps ?? [];
      const i = all.findIndex((s) => s.label === label);
      const step: ProgressStep = { label, state, ...(state === 'running' ? { startedAt: Date.now() } : i >= 0 && all[i]!.startedAt !== undefined ? { startedAt: all[i]!.startedAt } : {}), ...(text ? { text } : {}) };
      return i >= 0 ? all.map((s, j) => (j === i ? step : s)) : [...all, step];
    });
  const failText = (err: unknown) => (err instanceof Error ? err.message : String(err));
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [playing, setPlaying] = useState(false);
  const [playBeat, setPlayBeat] = useState<number | undefined>(undefined);
  /** The user's edits, per version (undefined: as Casperaki made it). */
  const [edits, setEdits] = useState<(VersionEdit | undefined)[]>([]);
  const take = useRef<Take | undefined>(undefined);
  /** Length of a new note: the last length the user set, one beat to start with. */
  const lastLength = useRef(1);
  const stopPlay = useRef<(() => void) | undefined>(undefined);

  useEffect(() => () => {
    stopPlay.current?.();
    const t = take.current;
    if (t) {
      t.stream.getTracks().forEach((x) => x.stop());
      void t.ctx.close();
    }
  }, []);

  const fail = (err: unknown, step: string) => {
    setError(err instanceof HumError ? { step: err.step, message: err.message } : { step, message: err instanceof Error ? err.message : String(err) });
  };

  const analyse = async (audio: Blob, opts: Parameters<typeof humApi.analyse>[1]) => {
    setPhase('analysing');
    setError(undefined);
    setAnalysis(undefined);
    const listening = 'Transcribing your hum and finding chords';
    setProgress(undefined);
    stepTo(listening, 'running');
    let a: HumAnalysis;
    try {
      a = await humApi.analyse(audio, opts);
    } catch (err) {
      fail(err, 'transcribing');
      stepTo(listening, 'failed', failText(err));
      setPhase('idle');
      return;
    }
    stepTo(listening, 'done');
    if (target) {
      // For the song: the hum in the song's key, each version completed over the song's chords for the kind.
      const shift = keyShift(a.songKey, target.key);
      const hummed = transposed(a.melody.filter((n) => n.beat < a.hummedBars * HUM_BEATS_IN_BAR), shift);
      const keepBars = Array.from({ length: Math.min(a.hummedBars, HUM_BARS) }, (_, i) => i);
      const alternatives: HumAlternative[] = [];
      setAnalysis({ ...a, songKey: target.key, alternatives: a.alternatives.map((x) => ({ ...x, chords: target.chords, melody: hummed, completed: a.hummedBars >= HUM_BARS })) });
      setEdits([]);
      setChoice(0);
      setPhase('done');
      for (let i = 0; i < a.alternatives.length; i++) {
        if (a.hummedBars >= HUM_BARS) {
          alternatives.push({ ...a.alternatives[i]!, chords: target.chords, melody: hummed, completed: true });
          continue;
        }
        const finishing = `Completing the melody: version ${i + 1} of ${a.alternatives.length}`;
        setBusy(`Finishing the melody: version ${i + 1} of ${a.alternatives.length}…`);
        stepTo(finishing, 'running');
        try {
          const done = await humApi.complete(a.id, i, { melody: hummed, chords: target.chords, keepBars });
          alternatives.push(done.alternatives[i]!);
          stepTo(finishing, 'done');
        } catch (err) {
          fail(err, 'completing');
          stepTo(finishing, 'failed', failText(err));
          setBusy(undefined);
          return;
        }
      }
      setAnalysis({ ...a, songKey: target.key, alternatives });
      setBusy(undefined);
      setProgress(undefined);
      return;
    }
    setAnalysis(a);
    setEdits([]);
    setChoice(0);
    setPhase('done');
    // Shorter than 8 bars: finish the melody, one version at a time (several seconds each), visibly.
    let failed = false;
    for (let i = 0; i < a.alternatives.length; i++) {
      if (a.alternatives[i]!.completed) continue;
      setBusy(`Finishing the melody: version ${i + 1} of ${a.alternatives.length}…`);
      const finishing = `Completing the melody: version ${i + 1} of ${a.alternatives.length}`;
      stepTo(finishing, 'running');
      try {
        a = await humApi.complete(a.id, i);
        setAnalysis(a);
        stepTo(finishing, 'done');
      } catch (err) {
        fail(err, 'completing');
        stepTo(finishing, 'failed', failText(err));
        failed = true;
        break;
      }
    }
    setBusy(undefined);
    // Done: the window goes, for choosing and editing a version; a failure stays up until closed.
    if (!failed) setProgress(undefined);
  };

  const startRecording = async () => {
    setError(undefined);
    setAnalysis(undefined);
    stopPlay.current?.();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const ctx = new AudioContext();
    const url = URL.createObjectURL(new Blob([RECORDER_WORKLET], { type: 'text/javascript' }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const source = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, 'hum-recorder');
    const sink = ctx.createGain();
    sink.gain.value = 0;
    source.connect(node).connect(sink).connect(ctx.destination);
    const spb = 60 / tempo;
    const countInAt = mode === 'click' ? ctx.currentTime + 0.4 : undefined;
    const t: Take = { ctx, stream, node, chunks: [], firstSampleAt: undefined, countInAt, spb, timer: undefined };
    node.port.onmessage = (e: MessageEvent<{ t: number; d: Float32Array }>) => {
      if (t.firstSampleAt === undefined) t.firstSampleAt = e.data.t;
      t.chunks.push(e.data.d);
    };
    take.current = t;
    if (countInAt !== undefined) {
      // Schedule clicks a little ahead, for as long as the take runs.
      let next = 0;
      t.timer = window.setInterval(() => {
        while (countInAt + next * spb < ctx.currentTime + 0.25) {
          click(ctx, countInAt + next * spb, next % HUM_BEATS_IN_BAR === 0);
          next++;
        }
        const k = Math.floor((ctx.currentTime - countInAt) / spb);
        if (k >= 0) setBeatShown({ bar: Math.floor(k / HUM_BEATS_IN_BAR), beat: (k % HUM_BEATS_IN_BAR) + 1 });
        setPhase(k < HUM_BEATS_IN_BAR ? 'countIn' : 'recording');
        if (ctx.currentTime - countInAt > MAX_SECONDS) stopRecording();
      }, 25);
      setPhase('countIn');
    } else {
      const startedAt = ctx.currentTime;
      t.timer = window.setInterval(() => {
        if (ctx.currentTime - startedAt > MAX_SECONDS) stopRecording();
      }, 200);
      setPhase('recording');
    }
  };

  const stopRecording = () => {
    const t = take.current;
    if (!t) return;
    take.current = undefined;
    window.clearInterval(t.timer);
    t.node.port.postMessage('stop');
    t.stream.getTracks().forEach((x) => x.stop());
    setBeatShown(undefined);
    if (t.firstSampleAt === undefined || t.chunks.length === 0) {
      void t.ctx.close();
      setPhase('idle');
      setError({ step: 'recording', message: 'Nothing was recorded. Check that the browser may use the microphone.' });
      return;
    }
    const audio = encodeWav(t.chunks, t.ctx.sampleRate);
    // When beat 1 (the first click after the count-in) is heard, in the recording's time.
    const latency = t.ctx.outputLatency || t.ctx.baseLatency || 0;
    const firstBeatSec = t.countInAt !== undefined ? t.countInAt + HUM_BEATS_IN_BAR * t.spb + latency - t.firstSampleAt : undefined;
    void t.ctx.close();
    if (mode === 'click') {
      if (firstBeatSec === undefined) throw new Error('click mode without a count-in time');
      void analyse(audio, { mode: 'click', bpm: tempo, firstBeatSec });
    } else void analyse(audio, { mode: 'free' });
  };

  const alt = analysis?.alternatives[choice];
  const edited = edits[choice];
  const cur = useMemo(() => edited ?? (alt ? startEdit(alt.melody, alt.chords) : undefined), [edited, alt]);
  const change = (next: VersionEdit) => {
    if (next === cur) return;
    setEdits((all) => {
      const copy = [...all];
      copy[choice] = next;
      return copy;
    });
  };
  const scoreNotes = useMemo(() => (cur ? cur.melody.map((n) => ({ pitch: n.midi, start: n.beat, length: n.duration })) : []), [cur]);
  const scoreChords = useMemo(() => scoreChordsOf(cur?.chords ?? []), [cur]);
  const keep = cur && analysis ? keptBars(cur, analysis.hummedBars) : [];

  // Ctrl+Z (Cmd+Z) undoes the last edit of this version.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t && ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return;
      if (busy || !edited || edited.history.length === 0) return;
      e.preventDefault();
      change(undo(edited));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const styles = useMemo(() => {
    const bpm = analysis?.bpm;
    return (Object.keys(GENRE_LABELS) as Genre[]).map((g) => {
      const r = GENRE_TEMPO_RANGES[g];
      return { genre: g, label: GENRE_LABELS[g], ok: bpm !== undefined && bpm >= r.min && bpm <= r.max, range: `${r.min}–${r.max}` };
    });
  }, [analysis?.bpm]);
  useEffect(() => {
    if (!genre || !styles.find((s) => s.genre === genre)?.ok) setGenre(styles.find((s) => s.ok)?.genre);
  }, [styles, genre]);

  const togglePlay = () => {
    if (playing) {
      stopPlay.current?.();
      return;
    }
    if (!cur || !analysis) return;
    setPlaying(true);
    try {
      stopPlay.current = playPhrase(
        cur.melody,
        cur.chords,
        analysis.bpm,
        () => {
          setPlaying(false);
          setPlayBeat(undefined);
          stopPlay.current = undefined;
        },
        setPlayBeat,
      );
    } catch (err) {
      setPlaying(false);
      fail(err, 'playing');
    }
  };

  const reComplete = async () => {
    if (!analysis || !cur) return;
    stopPlay.current?.();
    setBusy(`Finishing the melody of version ${choice + 1} a different way…`);
    setError(undefined);
    try {
      if (target) {
        // For the song: always over the song's chords, the hummed and changed bars kept.
        const i = choice;
        const done = await humApi.complete(analysis.id, i, { melody: cur.melody, chords: target.chords, keepBars: keep });
        if (edited) {
          setEdits((all) => {
            const copy = [...all];
            copy[i] = setMelody(cur, done.alternatives[i]!.melody);
            return copy;
          });
        } else setAnalysis({ ...analysis, alternatives: analysis.alternatives.map((x, j) => (j === i ? done.alternatives[i]! : x)) });
      } else if (!edited) setAnalysis(await humApi.complete(analysis.id, choice));
      else {
        // Edited: only the bars that are neither hummed nor edited are rewritten, over the chords as they are now.
        const i = choice;
        const done = await humApi.complete(analysis.id, i, { melody: cur.melody, chords: cur.chords, keepBars: keep });
        setEdits((all) => {
          const copy = [...all];
          copy[i] = setMelody(cur, done.alternatives[i]!.melody);
          return copy;
        });
      }
    } catch (err) {
      fail(err, 'completing');
    } finally {
      setBusy(undefined);
    }
  };

  const makeSong = async () => {
    if (!analysis || !genre) return;
    stopPlay.current?.();
    setBusy('Making the song…');
    setError(undefined);
    const building = 'Building the song around your melody';
    setProgress(undefined);
    stepTo(building, 'running');
    try {
      const { songId } = await humApi.song(analysis.id, choice, genre, edited ? { melody: edited.melody, chords: edited.chords } : undefined);
      navigate(`/editor/${songId}/timeline`);
    } catch (err) {
      fail(err, 'building the song');
      stepTo(building, 'failed', failText(err));
      setBusy(undefined);
    }
  };

  /** For the song: the version's 8 bars into every section of the kind, saved, and back to the song. */
  const useMelody = async () => {
    if (!target || !cur) return;
    stopPlay.current?.();
    setBusy('Writing it into the song…');
    setError(undefined);
    const writing = 'Writing it into the song';
    setProgress(undefined);
    stepTo(writing, 'running');
    try {
      const { song } = await songsApi.get(target.songId);
      const edited = await tracksApi.edit(song, { kind: 'applyHummedMelody', type: target.type, bars: HUM_BARS, notes: songNotesOf(cur.melody) });
      const saved = await songsApi.save(target.songId, edited.song);
      navigate(`/editor/${saved.id}/timeline`);
    } catch (err) {
      fail(err, 'writing it into the song');
      stepTo(writing, 'failed', failText(err));
      setBusy(undefined);
    }
  };

  const refit = async () => {
    if (!analysis || !cur) return;
    setBusy('Fitting chords to your melody…');
    setError(undefined);
    try {
      change(setChords(cur, await humApi.refit(analysis.id, cur.melody)));
    } catch (err) {
      fail(err, 'chords');
    } finally {
      setBusy(undefined);
    }
  };

  const recording = phase === 'countIn' || phase === 'recording';

  return (
    <div className="min-h-screen w-full bg-bg text-fg">
      <AppHeader />
      <main className="mx-auto w-full max-w-[1000px] px-4 pb-24 pt-10 sm:px-8 sm:pt-14">
        <h1 className="app-heading text-[30px] leading-tight text-white sm:text-[36px]">{targetType ? `Hum the ${melodyTypeLabel(targetType).toLowerCase()}` : 'Hum a song'}</h1>
        <p className="mt-2 max-w-[70ch] text-[15px] leading-relaxed text-white/60">
          {targetType
            ? `Hum or sing a melody of up to 8 bars, with the click at the song's tempo. Casperaki turns it into notes in the song's key, finishes it over the song's chords if it is shorter than 8 bars, and every ${melodyTypeLabel(targetType).toLowerCase().replace(/e?s$/u, '')} of the song takes it.`
            : 'Hum or sing a melody of up to 8 bars. Casperaki turns it into notes, finds chords for it, finishes the melody if it is shorter than 8 bars, and builds a song with it as the chorus.'}
        </p>
        {targetError ? (
          <p className="mt-4 rounded-[8px] bg-red-500/10 px-3 py-2 text-[14px] text-red-200" role="alert">
            {targetError}
          </p>
        ) : null}

        <section className="mt-8 rounded-[14px] border border-line bg-white/[0.03] p-5" aria-label="Recording">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex rounded-full border border-line p-0.5" role="radiogroup" aria-label="Recording mode">
              {(targetSongId ? (['click'] as const) : (['click', 'free'] as const)).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={mode === m}
                  disabled={recording}
                  onClick={() => setMode(m)}
                  className={`h-8 rounded-full px-4 text-[14px] ${mode === m ? 'bg-white text-black' : 'text-white/70 hover:text-white'}`}
                >
                  {m === 'click' ? 'With a click' : 'Free'}
                </button>
              ))}
            </div>
            {mode === 'click' ? (
              <label className="flex items-center gap-2 text-[14px] text-white/70">
                Tempo
                <input
                  type="number"
                  min={60}
                  max={150}
                  value={tempo}
                  disabled={recording || Boolean(targetSongId)}
                  onChange={(e) => setTempo(Math.max(60, Math.min(150, Math.round(Number(e.target.value) || 100))))}
                  className="h-9 w-20 rounded-[8px] border border-line bg-transparent px-2 text-white"
                />
                bpm
              </label>
            ) : null}
            {recording ? (
              <button type="button" onClick={stopRecording} className="h-10 rounded-full bg-red-500 px-5 text-[14px] font-semibold text-white">
                ● Stop
              </button>
            ) : (
              <button
                type="button"
                disabled={phase === 'analysing' || (Boolean(targetSongId) && !target)}
                onClick={() => void startRecording().catch((e: unknown) => (fail(e, 'recording'), setPhase('idle')))}
                className="h-10 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000] disabled:opacity-40"
              >
                {analysis ? 'Retry' : 'Record'}
              </button>
            )}
            {allowUpload ? (
              <label className="h-10 cursor-pointer rounded-full border border-line px-5 text-[14px] leading-10 text-white/80 hover:border-white/40">
                Upload a file instead
                <input
                  type="file"
                  accept="audio/*"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void analyse(f, mode === 'click' ? { mode: 'click', bpm: tempo, firstBeatSec: 0 } : { mode: 'free' });
                  }}
                />
              </label>
            ) : null}
          </div>
          {mode === 'click' ? (
            <p className="mt-3 text-[13px] text-white/50">
              You will hear one bar of clicks, then hum along with the click from beat 1. Use headphones, so the click is not recorded.
            </p>
          ) : (
            <p className="mt-3 text-[13px] text-white/50">Hum freely; the tempo and the bars are found afterwards. If they come out wrong, retry or use the click.</p>
          )}
          {recording ? (
            <div className="mt-6 flex items-center gap-6" aria-live="polite">
              {mode === 'click' ? (
                <div className="flex gap-3">
                  {[1, 2, 3, 4].map((b) => (
                    <span
                      key={b}
                      className={`flex h-16 w-16 items-center justify-center rounded-full text-[28px] font-bold transition-colors ${
                        beatShown?.beat === b ? (b === 1 ? 'bg-accent text-white' : 'bg-white text-black') : 'bg-white/10 text-white/40'
                      }`}
                    >
                      {b}
                    </span>
                  ))}
                </div>
              ) : null}
              <span className="text-[15px] text-white/70">
                {phase === 'countIn' ? 'Count-in… start on the next 1' : mode === 'click' && beatShown ? `Recording: bar ${beatShown.bar}` : 'Recording…'}
              </span>
            </div>
          ) : null}
          {phase === 'analysing' ? <p className="mt-6 text-[15px] text-white/70" role="status">Listening to your hum and finding chords…</p> : null}
          {error ? (
            <p className="mt-4 rounded-[8px] bg-red-500/10 px-3 py-2 text-[14px] text-red-200" role="alert">
              <span className="font-semibold">Failed while {error.step}:</span> {error.message}
            </p>
          ) : null}
        </section>

        {analysis && alt && cur ? (
          <section className="mt-6 rounded-[14px] border border-line bg-white/[0.03] p-5" aria-label="Your melody">
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-[14px] text-white/70">
              <span>
                <span className="text-white">{analysis.bpm}</span> bpm
              </span>
              <span>
                Key <span className="text-white">{analysis.songKey}</span>
              </span>
              <span>
                Hummed {analysis.hummedBars} of 8 bars · {analysis.hum.notesKept} notes
                {analysis.hum.pickupDropped ? ` (a ${analysis.hum.pickupDropped}-note lead-in left out)` : ''}
              </span>
            </div>
            <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Chord choices">
              {analysis.alternatives.map((a, i) => (
                <button
                  key={i}
                  type="button"
                  role="tab"
                  aria-selected={choice === i}
                  onClick={() => (stopPlay.current?.(), setChoice(i))}
                  className={`h-8 rounded-full px-3 text-[13px] ${choice === i ? 'bg-white/15 text-white' : 'text-white/55 hover:text-white'}`}
                  title={a.label}
                >
                  {`Version ${i + 1}`}
                </button>
              ))}
            </div>
            <div className="mt-4">
              {target ? null : <HumChordRow
                chords={cur.chords}
                onPick={(slot, chord) => change(setChord(cur, slot, chord))}
                loadOptions={(slot) => humApi.chordOptions(analysis.id, cur.melody, slot)}
                disabled={Boolean(busy)}
              />}
              <HumPianoRoll
                key={`${analysis.id}-${choice}`}
                melody={cur.melody}
                hummedBars={analysis.hummedBars}
                editedBars={cur.editedBars}
                playBeat={playBeat}
                onAdd={(beat, midi) => {
                  const next = addNote(cur, beat, midi, lastLength.current);
                  if (next !== cur) previewNote(midi);
                  change(next);
                }}
                onDelete={(i) => change(deleteNote(cur, i))}
                onMove={(i, beat, midi) => change(moveNote(cur, i, beat, midi))}
                onResize={(i, length) => {
                  const next = resizeNote(cur, i, length);
                  if (next !== cur) {
                    previewNote(cur.melody[i]!.midi);
                    lastLength.current = next.melody.find((n) => n.beat === cur.melody[i]!.beat)!.duration;
                  }
                  change(next);
                }}
                onPitch={previewNote}
                disabled={Boolean(busy)}
              />
              <p className="mt-2 text-[12px] text-white/45">
                Click to add a note · right click to delete · drag to move · hold, then drag to change the length · Ctrl+Z to undo. Red: hummed · blue:
                completed · amber: changed by you. Click a chord to change it.
              </p>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" onClick={togglePlay} className="h-10 rounded-full bg-white px-5 text-[14px] font-semibold text-black">
                {playing ? '■ Stop' : '▶ Play'}
              </button>
              {analysis.hummedBars < 8 ? (
                <button
                  type="button"
                  onClick={() => void reComplete()}
                  disabled={Boolean(busy) || !alt.completed || keep.length >= 8 || cur.melody.length === 0}
                  title={keep.length >= 8 ? 'Every bar is hummed or changed by you; there is nothing left to complete.' : 'Rewrite the bars you did not hum or change'}
                  className="h-10 rounded-full border border-line px-5 text-[14px] text-white/80 hover:border-white/40 disabled:opacity-40"
                >
                  Complete a different way
                </button>
              ) : null}
              {target ? null : <button
                type="button"
                onClick={() => void refit()}
                disabled={Boolean(busy) || cur.melody.length === 0}
                className="h-10 rounded-full border border-line px-5 text-[14px] text-white/80 hover:border-white/40 disabled:opacity-40"
              >
                Re-fit chords
              </button>}
              <button
                type="button"
                onClick={() => edited && change(undo(edited))}
                disabled={Boolean(busy) || !edited || edited.history.length === 0}
                className="h-10 rounded-full border border-line px-4 text-[14px] text-white/80 hover:border-white/40 disabled:opacity-40"
              >
                Undo
              </button>
              <button
                type="button"
                onClick={() =>
                  setEdits((all) => {
                    const copy = [...all];
                    copy[choice] = undefined;
                    return copy;
                  })
                }
                disabled={Boolean(busy) || !edited}
                className="h-10 rounded-full border border-line px-4 text-[14px] text-white/80 hover:border-white/40 disabled:opacity-40"
              >
                Back to the original
              </button>
              {busy ? (
                <span className="text-[14px] text-white/70" role="status">
                  {busy}
                </span>
              ) : null}
            </div>
            {target ? (
              <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-line/60 pt-5">
                <button
                  type="button"
                  onClick={() => void useMelody()}
                  disabled={Boolean(busy) || !alt.completed || cur.melody.length === 0}
                  className="h-10 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000] disabled:opacity-40"
                >
                  Use this melody
                </button>
                <button type="button" onClick={() => navigate(`/editor/${target.songId}/timeline`)} className="h-10 rounded-full border border-line px-5 text-[14px] text-white/80 hover:border-white/40">
                  Back to the song
                </button>
              </div>
            ) : (
            <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-line/60 pt-5">
              <label className="flex items-center gap-2 text-[14px] text-white/70">
                Style
                <select value={genre ?? ''} onChange={(e) => setGenre(e.target.value as Genre)} className="h-10 rounded-[8px] border border-line bg-bg px-2 text-white">
                  {styles.map((s) => (
                    <option key={s.genre} value={s.genre} disabled={!s.ok}>
                      {s.ok ? s.label : `${s.label} (needs ${s.range} bpm)`}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={() => void makeSong()}
                disabled={!genre || Boolean(busy) || !alt.completed || cur.melody.length === 0}
                className="h-10 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000] disabled:opacity-40"
              >
                Make the song
              </button>
              {cur.melody.length === 0 ? <span className="text-[13px] text-white/50">The melody has no notes: add some, or go back to the original.</span> : null}
              {!styles.some((s) => s.ok) ? <span className="text-[13px] text-white/50">No style takes {analysis.bpm} bpm: retry with the click at another tempo.</span> : null}
            </div>
            )}
            <div className="mt-6 border-t border-line/60 pt-3">
              <h2 className="px-4 text-[14px] font-semibold text-white/80">Score</h2>
              <Score
                notes={scoreNotes}
                beats={8 * HUM_BEATS_IN_BAR}
                songKey={analysis.songKey}
                bpm={analysis.bpm}
                timeSignature={HUM_METRE}
                beat={playBeat}
                chords={scoreChords}
                caption="Your melody and chords, rounded to 16ths. It follows every change in the piano roll."
              />
            </div>
          </section>
        ) : null}
      </main>
      {progress ? <SongProgressDialog journey="Hum" steps={progress} onHide={() => setProgress(undefined)} /> : null}
    </div>
  );
}

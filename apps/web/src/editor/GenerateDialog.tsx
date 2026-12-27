import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { aiSongOffered, genreTempoRange, humSongOffered, type SongGenre } from '@casperaki/song-schema/genres';
import { MELODY_STYLE_INFO } from '@casperaki/song-schema/melody-styles';
import { FOUR_FOUR, parseTimeSignature, type TimeSignature } from '@casperaki/song-schema/time-signature';

import { BrainError } from '../api/client';
import { songsApi, songsQueryKeys, type GeneratedSong } from '../api/songs';
import { tasksApi, type BackgroundTask } from '../api/tasks';
import { useTasks } from '../state/tasks';
import { SongProgressDialog, type ProgressStep } from './SongProgressDialog';
import { CREATIVITY, creativitiesFor, type Creativity } from './creativity';
import { useSession } from '../state/session';
import { GENRE_BLURBS, GENRE_LABELS } from '../types/genres';
import { MAIN_GENRES, SPECIAL_GENRES } from '../types/song';
import { hasMelodyStyles, melodyAfterGenre, melodyChoices, melodyStyleParams, standardMelody, type MelodyChoice } from './melodyStyle';
import { humMetreNote, metreChoices, metreOptionLabel, metreRequest, type NewSongWay } from './newSongMetre';

/**
 * "New song" dialog: pick a genre, optionally a title, tempo and key, and
 * Casperaki writes a first draft (POST /api/songs/generate). The seed —
 * which makes a draft reproducible — sits under "More options".
 *
 * Creativity (owner 2026-12-18, 2026-12-19: creativity.ts) picks the way in: Casperaki with its melody shown or the
 * backing track only (the genre's generator writes the song; with the backing only, the Vocal track starts empty), AI (lyrics first, then the AI writes the form, chords and melody to them, and the genre's generator makes the
 * backing: POST /api/songs/ai, a background task) or Hum (the Hum a song page, with the genre chosen). A progress window
 * follows each one.
 */
export { creativitiesFor, type Creativity } from './creativity';
export interface GenerateDialogProps {
  open: boolean;
  /** Genre preselected when the dialog opens (e.g. from the empty state). */
  initialGenre?: SongGenre;
  onClose(): void;
  onCreated(songId: string): void;
}

const TONICS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;
export const KEY_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  ...TONICS.map((t) => ({ value: t, label: `${t} major` })),
  ...TONICS.map((t) => ({ value: `${t}m`, label: `${t} minor` })),
];

/** An empty song's tempo: any from 40 to 240 bpm (a backing track's). */
const EMPTY_TEMPO_RANGE = { min: 40, max: 240 } as const;


const randomSeed = () => `seed-${Math.random().toString(36).slice(2, 8)}`;

export function GenerateDialog({ open, initialGenre, onClose, onCreated }: GenerateDialogProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { setActiveSong } = useSession();
  const [creativity, setCreativity] = useState<Creativity>('casperakiMelody');
  /** The AI song task being followed in the progress window (until hidden). */
  const [aiTaskId, setAiTaskId] = useState<string | undefined>(undefined);
  /** The progress window is open (Hide closes it; the work goes on). */
  const [progressOpen, setProgressOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [genre, setGenre] = useState<SongGenre>(initialGenre ?? 'brightPop');
  const [key, setKey] = useState('C');
  const [melody, setMelody] = useState<MelodyChoice>(standardMelody(initialGenre ?? 'brightPop'));
  const [bpm, setBpm] = useState(genreTempoRange(initialGenre ?? 'brightPop').defaultBpm);
  const [seed, setSeed] = useState(randomSeed);
  /** An empty song: no generated tracks (upload and record your own), any tempo from 40 to 240. */
  const [empty, setEmpty] = useState(false);
  const tempoRange = empty ? EMPTY_TEMPO_RANGE : genreTempoRange(genre);
  /** The metre the user picked (undefined: none picked, so the genre draws it, or an empty song is in common time). */
  const [metre, setMetre] = useState<TimeSignature | undefined>(undefined);
  // Each genre's metres, from the brain (GET /api/genres); until they come, no metre is offered (and none is sent).
  const genreList = useQuery({ queryKey: songsQueryKeys.genres, queryFn: ({ signal }) => songsApi.genres(signal), staleTime: Infinity });
  const way: NewSongWay = creativity === 'hum' ? 'hum' : creativity === 'ai' ? 'ai' : empty ? 'empty' : 'generate';
  const metres = genreList.data ? metreChoices(genreList.data.genres, genre, way) : undefined;
  const humNote = genreList.data && way === 'hum' ? humMetreNote(genreList.data.genres, genre) : undefined;
  /** The picked metre, sent only while it is one the dialog offers now. */
  const metreSent = metre !== undefined && metres?.includes(metre) ? metre : undefined;

  // Each opening starts fresh, on the requested genre.
  useEffect(() => {
    if (!open) return;
    const g = initialGenre ?? 'brightPop';
    setTitle('');
    setGenre(g);
    setBpm(genreTempoRange(g).defaultBpm);
    setKey('C');
    setSeed(randomSeed());
    setEmpty(false);
    setMetre(undefined);
    setMelody(standardMelody(g));
    setCreativity('casperakiMelody');
    setAiTaskId(undefined);
    setProgressOpen(false);
  }, [open, initialGenre]);

  const opened = (data: GeneratedSong) => {
    setActiveSong(data);
    void queryClient.invalidateQueries({ queryKey: songsQueryKeys.list });
    queryClient.setQueryData(songsQueryKeys.song(data.id), data);
    onCreated(data.id);
  };

  // AI: the song is written in a background task; the window follows its steps and opens the song when it is made.
  const aiStart = useMutation<{ task: BackgroundTask }, Error>({
    mutationFn: () =>
      tasksApi.startAiSong({ genre, key, bpm, seed: /^-?\d+$/u.test(seed) ? Number(seed) : seed, ...(title.trim() ? { title: title.trim() } : {}), ...metreRequest(metreSent) }),
    onSuccess: ({ task }) => setAiTaskId(task.id),
  });
  const { data: tasks } = useTasks();
  const aiTask = aiTaskId ? tasks?.find((t) => t.id === aiTaskId) : undefined;
  const madeSongId = aiTask?.state === 'done' ? aiTask.madeSongId : undefined;
  useEffect(() => {
    if (!madeSongId || !progressOpen) return;
    let gone = false;
    void songsApi.get(madeSongId).then((song) => {
      if (!gone) opened(song);
    });
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per made song
  }, [madeSongId, progressOpen]);

  const mutation = useMutation<GeneratedSong, Error>({
    mutationFn: () =>
      empty
        ? songsApi.createEmpty({ genre, key, bpm, ...(title.trim() ? { title: title.trim() } : {}), ...metreRequest(metreSent) })
        : songsApi.generate({
        genre,
        key,
        bpm,
        seed: /^-?\d+$/u.test(seed) ? Number(seed) : seed,
        ...(title.trim() ? { title: title.trim() } : {}),
        ...melodyStyleParams(genre, melody),
        ...(creativity === 'casperakiMelody' ? { melody: true } : {}),
        ...metreRequest(metreSent),
      }),
    onSuccess: (data) => {
      opened(data);
      // Untitled songs are named by the server's language model a moment
      // after they are created: re-read the project so the title shows up.
      if (!title.trim()) {
        for (const ms of [1500, 5000]) {
          window.setTimeout(() => {
            void queryClient.invalidateQueries({ queryKey: songsQueryKeys.list });
            void queryClient.invalidateQueries({ queryKey: songsQueryKeys.song(data.id) });
          }, ms);
        }
      }
    },
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const submit = () => {
    if (creativity === 'hum') {
      onClose();
      navigate(`/hum?genre=${encodeURIComponent(genre)}`);
      return;
    }
    setProgressOpen(true);
    if (creativity === 'ai') aiStart.mutate();
    else mutation.mutate();
  };

  // The progress window's steps: the AI task's own; Casperaki's one request (it writes the whole song at once, in about
  // a second, so its form, chords, melody and backing cannot be told apart).
  const progress: { steps: ProgressStep[]; error?: string } | undefined = !progressOpen
    ? undefined
    : creativity === 'ai'
      ? {
          steps: aiTask?.steps?.length
            ? aiTask.steps.map((s) => ({ label: s.label, state: s.state, ...(s.startedAt ? { startedAt: s.startedAt } : {}), ...(s.text ? { text: s.text } : {}) }))
            : [{ label: 'Starting', state: aiStart.isError ? 'failed' : 'running', startedAt: Date.now() }],
          ...(aiStart.isError ? { error: errorText(aiStart.error) } : aiTask?.state === 'failed' && !aiTask.steps?.some((s) => s.state === 'failed') ? { error: aiTask.message ?? 'no reason given' } : {}),
        }
      : {
          steps: [{ label: empty ? 'Making the empty song' : creativity === 'casperakiMelody' ? 'Writing the form, chords, melody and backing' : 'Writing the form, chords and backing', state: mutation.isError ? 'failed' : mutation.isSuccess ? 'done' : 'running', startedAt: mutation.submittedAt || Date.now() }],
          ...(mutation.isError ? { error: errorText(mutation.error) } : {}),
        };

  const pickGenre = (g: SongGenre) => {
    setGenre(g);
    // Another genre has its own metres: the pick starts again.
    setMetre(undefined);
    // The AI and Hum creativities are not offered for a children's song (aiSongOffered, humSongOffered): it goes back to
    // Casperaki.
    if ((creativity === 'ai' && !aiSongOffered(g)) || (creativity === 'hum' && !humSongOffered(g))) setCreativity('casperakiMelody');
    setMelody(melodyAfterGenre(genre, g, melody));
    if (!empty) setBpm(genreTempoRange(g).defaultBpm);
  };
  const pickEmpty = (on: boolean) => {
    setEmpty(on);
    const range = on ? EMPTY_TEMPO_RANGE : genreTempoRange(genre);
    setBpm((b) => Math.min(range.max, Math.max(range.min, b)));
  };

  // One tile of the genre or melody picker.
  const optionTile = (name: string, value: string, selected: boolean, label: string, blurb: string, pick: () => void) => (
    <label
      key={value}
      className={`flex cursor-pointer flex-col gap-1 rounded-[10px] border px-3 py-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-white/70 ${
        selected ? 'border-accent bg-accent/10' : 'border-line bg-panel-2/60 hover:border-line-2'
      }`}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={selected}
        onChange={pick}
        className="sr-only"
      />
      <span className="text-[15px] font-semibold text-white">{label}</span>
      <span className="text-[12px] leading-snug text-white/55">{blurb}</span>
    </label>
  );
  const tile = (g: SongGenre) => optionTile('genre', g, g === genre, GENRE_LABELS[g], GENRE_BLURBS[g], () => pickGenre(g));
  const melodyTile = (m: MelodyChoice) => optionTile('melody', m, m === melody, MELODY_STYLE_INFO[m].label, MELODY_STYLE_INFO[m].listenFor, () => setMelody(m));

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-song-title"
        className="relative z-10 max-h-[92vh] w-full overflow-y-auto rounded-t-[16px] border border-line bg-panel p-6 shadow-2xl sm:w-[min(640px,94vw)] sm:rounded-[16px] sm:p-8"
      >
        <header className="mb-6 flex items-center justify-between">
          <h2 id="new-song-title" className="app-heading text-[26px] text-white">
            New song
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="h-9 w-9 rounded-full text-[18px] text-white/70 hover:bg-white/10 hover:text-white"
            aria-label="Close"
          >
            ✕
          </button>
        </header>

        <form
          className="flex flex-col gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label className="flex flex-col gap-2">
            <span className="text-[14px] font-semibold text-white">Creativity</span>
            <select
              value={creativity}
              onChange={(e) => {
                const c = e.target.value as Creativity;
                setCreativity(c);
                if (c !== 'casperaki') pickEmpty(false);
              }}
              className="h-11 rounded-[8px] border border-line bg-bg px-3 text-[15px] text-white outline-none focus:border-white/50"
            >
              {creativitiesFor(genre).map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            <span className="text-[13px] text-white/55">{CREATIVITY.find((c) => c.value === creativity)!.blurb}</span>
          </label>

          <fieldset>
            <legend className="mb-3 text-[14px] font-semibold text-white">Genre</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {MAIN_GENRES.map(tile)}
            </div>
            {/* The special styles in a section of their own, below the main genres (owner 2026-11-28, 2026-12-07). */}
            <h3 className="mb-3 mt-5 text-[14px] font-semibold text-white">Casperaki styles</h3>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {SPECIAL_GENRES.map(tile)}
            </div>
          </fieldset>

          {(creativity === 'casperaki' || creativity === 'casperakiMelody') && !empty && hasMelodyStyles(genre) && (
            <fieldset>
              <legend className="mb-3 text-[14px] font-semibold text-white">Melody</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{melodyChoices(genre).map(melodyTile)}</div>
            </fieldset>
          )}

          {humNote ? <p className="text-[13px] text-white/55">{humNote}</p> : null}

          {creativity !== 'hum' && (
          <>
          <label className="flex flex-col gap-2">
            <span className="text-[14px] font-semibold text-white">
              Title <span className="font-normal text-white/50">(optional)</span>
            </span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Leave empty and Casperaki names it"
              maxLength={120}
              className="h-11 rounded-[8px] border border-line bg-bg px-3 text-[15px] text-white outline-none placeholder:text-white/35 focus:border-white/50"
            />
          </label>

          {creativity === 'casperaki' && (
          <label className="flex items-start gap-3">
            <input type="checkbox" checked={empty} onChange={(e) => pickEmpty(e.target.checked)} className="mt-1" />
            <span className="flex flex-col">
              <span className="text-[14px] font-semibold text-white">Start empty</span>
              <span className="text-[13px] text-white/55">No generated tracks: upload a backing track, record over it, mix and export. The style sets the mix and mastering.</span>
            </span>
          </label>
          )}

          <div className="grid gap-6 sm:grid-cols-2">
            <label className="flex flex-col gap-2">
              <span className="flex items-baseline justify-between text-[14px] font-semibold text-white">
                Tempo
                {empty ? (
                  <span className="flex items-baseline gap-1 font-normal text-white/70">
                    <input
                      type="number"
                      min={EMPTY_TEMPO_RANGE.min}
                      max={EMPTY_TEMPO_RANGE.max}
                      step={1}
                      value={bpm}
                      aria-label="Tempo in BPM"
                      onChange={(e) => setBpm(Number(e.target.value))}
                      className="h-7 w-16 rounded-[6px] border border-line bg-bg px-2 text-right text-[14px] text-white"
                    />
                    BPM
                  </span>
                ) : (
                  <span className="font-normal text-white/70">{bpm} BPM</span>
                )}
              </span>
              <input
                type="range"
                min={tempoRange.min}
                max={tempoRange.max}
                step={1}
                value={bpm}
                onChange={(e) => setBpm(Number(e.target.value))}
                className="h-11 accent-[#ff0000]"
              />
              <span className="flex justify-between text-[12px] text-white/45">
                <span>{tempoRange.min}</span>
                <span>{tempoRange.max}</span>
              </span>
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-[14px] font-semibold text-white">Key</span>
              <select
                value={key}
                onChange={(e) => setKey(e.target.value)}
                className="h-11 rounded-[8px] border border-line bg-bg px-3 text-[15px] text-white outline-none focus:border-white/50"
              >
                {KEY_OPTIONS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <MetrePicker choices={metres} way={way} picked={metreSent} onPick={setMetre} />
          {genreList.isError ? (
            <p className="text-[14px] text-err" role="alert">
              The genres&apos; time signatures could not be read: {errorText(genreList.error)}
            </p>
          ) : null}

          <details className="group rounded-[10px] border border-line/70 px-4 py-3">
            <summary className="cursor-pointer list-none text-[14px] text-white/75 marker:hidden">
              More options
            </summary>
            <div className="mt-3 flex flex-col gap-2">
              <span className="text-[13px] text-white/60">
                The seed decides the draft. The same genre, tempo, key and seed always give the same song.
              </span>
              <div className="flex gap-2">
                <input
                  value={seed}
                  onChange={(e) => setSeed(e.target.value)}
                  spellCheck={false}
                  aria-label="Seed"
                  className="h-10 flex-1 rounded-[8px] border border-line bg-bg px-3 font-mono text-[14px] text-white outline-none focus:border-white/50"
                />
                <button
                  type="button"
                  onClick={() => setSeed(randomSeed())}
                  className="h-10 rounded-[8px] border border-line px-3 text-[14px] text-white/85 hover:border-white/50"
                >
                  Surprise me
                </button>
              </div>
            </div>
          </details>
          </>
          )}

          {mutation.isError && !progressOpen ? <ErrorLine error={mutation.error} /> : null}

          <div className="flex items-center justify-end gap-3 border-t border-line pt-5">
            <button type="button" onClick={onClose} className="h-11 rounded-full px-5 text-[15px] text-white/75 hover:text-white">
              Cancel
            </button>
            <button
              type="submit"
              disabled={mutation.isPending || aiStart.isPending || (aiTask !== undefined && aiTask.state === 'running')}
              className="h-11 rounded-full bg-accent px-6 text-[15px] font-semibold text-white transition-colors hover:bg-[#e00000] disabled:opacity-60"
            >
              {creativity === 'hum' ? 'Hum a song' : mutation.isPending || aiStart.isPending ? 'Creating…' : 'Create song'}
            </button>
          </div>
        </form>
      </div>
      {progress ? (
        <SongProgressDialog
          journey={CREATIVITY.find((c) => c.value === creativity)!.label}
          steps={progress.steps}
          {...(progress.error !== undefined ? { error: progress.error } : {})}
          onHide={() => {
            setProgressOpen(false);
            // An AI song goes on in the background (the Tasks menu); the dialog closes.
            if (creativity === 'ai' && aiTask?.state === 'running') onClose();
          }}
        />
      ) : null}
    </div>
  );
}

/** The metre picker: the genre's metres (Casperaki draws one unless the user picks it), or for an empty song all three
 *  (common time unless another is picked). Nothing when the dialog offers no metre (a common-time genre, a hum). */
export function MetrePicker({
  choices,
  way,
  picked,
  onPick,
}: {
  choices: readonly TimeSignature[] | undefined;
  way: NewSongWay;
  picked: TimeSignature | undefined;
  onPick(metre: TimeSignature | undefined): void;
}) {
  if (!choices) return null;
  const drawn = way === 'generate' || way === 'ai';
  if (!drawn && way !== 'empty') throw new Error(`MetrePicker: a ${way} song has no metre to pick`);
  const value = picked ?? (drawn ? '' : FOUR_FOUR);
  return (
    <label className="flex flex-col gap-2">
      <span className="text-[14px] font-semibold text-white">Time signature</span>
      <select
        value={value}
        onChange={(e) => onPick(e.target.value === '' ? undefined : parseTimeSignature(e.target.value))}
        className="h-11 rounded-[8px] border border-line bg-bg px-3 text-[15px] text-white outline-none focus:border-white/50"
      >
        {drawn ? <option value="">Casperaki chooses</option> : null}
        {choices.map((ts) => (
          <option key={ts} value={ts}>
            {metreOptionLabel(ts)}
          </option>
        ))}
      </select>
    </label>
  );
}

function errorText(error: Error): string {
  return error instanceof BrainError
    ? (error.body?.issues?.map((i) => `${i.path}: ${i.message}`).join('; ') ?? error.body?.message ?? error.message)
    : error.message;
}

function ErrorLine({ error }: { error: Error }) {
  const detail =
    error instanceof BrainError
      ? (error.body?.issues?.map((i) => `${i.path}: ${i.message}`).join('; ') ?? error.body?.message ?? error.message)
      : error.message;
  return (
    <p className="text-[14px] text-err" role="alert">
      The song could not be created: {detail}
    </p>
  );
}

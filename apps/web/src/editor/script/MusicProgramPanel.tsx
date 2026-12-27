import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Textarea } from '@teamsuzie/ui';
import { MAX_SONG_BARS, MUSIC_EXAMPLES } from '@casperaki/song-script';

import { BrainError } from '../../api/client';
import { musicCodeApi, musicCodeQueryKeys } from '../../api/musicCode';
import { songsApi, songsQueryKeys } from '../../api/songs';
import { livePlayer } from '../../audio/livePlayer';
import { useLiveTransport } from '../../audio/useLiveTransport';
import { useSession } from '../../state/session';
import { KEY_OPTIONS } from '../GenerateDialog';
import { madeOutcome, programOutcome, refusedOutcome, type MusicOutcome } from './musicOutcome';
import { makeMusicWorker, runMusicInWorker } from './runScriptInWorker';

const field = 'h-8 rounded-md border border-white/20 bg-black/30 px-2 text-[12px] text-white outline-none focus:border-white/50';

/**
 * "Make a song" in the Script panel (docs/music-code-studio.md): a music program in the language of the games
 * console's music library, for the studio's instruments. Make song runs it in a Web Worker to the end of its
 * arrangement (or the bars chosen here), the brain turns its notes into a new song, and the song opens and plays.
 */
export function MusicProgramPanel() {
  const { viewSong, activeSong, editorDirty, setActiveSong } = useSession();
  const transport = useLiveTransport();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [code, setCode] = useState(MUSIC_EXAMPLES[0]!.code);
  const genres = useQuery({ queryKey: songsQueryKeys.genres, queryFn: ({ signal }) => songsApi.genres(signal), staleTime: Infinity });
  const sounds = useQuery({ queryKey: musicCodeQueryKeys.sounds, queryFn: ({ signal }) => musicCodeApi.sounds(signal), staleTime: Infinity });
  // The style and key start as the open song's (a choice the child sees and can change).
  const [style, setStyle] = useState<string | undefined>(viewSong?.genre);
  const [key, setKey] = useState(viewSong?.key ?? 'C');
  const [bars, setBars] = useState(16);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<MusicOutcome | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  /** The new song's project: it plays once it is the song on screen (as Play would play it). */
  const [toPlay, setToPlay] = useState<string | undefined>(undefined);

  const styles = genres.data?.genres;
  const styleKnown = style !== undefined && styles?.some((g) => g.genre === style) === true;

  useEffect(() => {
    if (toPlay === undefined || activeSong?.project.projectId !== toPlay || editorDirty || !transport.liveKey) return;
    setToPlay(undefined);
    livePlayer.play(transport.liveKey, transport.fetchPayload).catch((err: unknown) => setFailure(`Playing the new song failed: ${err instanceof Error ? err.message : String(err)}`));
  }, [toPlay, activeSong, editorDirty, transport]);

  const make = useCallback(async () => {
    if (!sounds.data) throw new Error("The studio's sounds have not arrived yet.");
    if (!styleKnown || style === undefined) throw new Error('Choose a style for the song.');
    setRunning(true);
    setFailure(undefined);
    setOutcome(undefined);
    try {
      // A new seed each run, unless the program sets its own with seed(n); the output says which.
      const seed = 1 + Math.floor(Math.random() * 32767);
      const result = await runMusicInWorker({ code, seed, sounds: sounds.data, barsWithoutArrangement: bars }, makeMusicWorker);
      const ran = programOutcome(result);
      setOutcome(ran);
      if (!result.ok) return;
      let made;
      try {
        made = await musicCodeApi.makeSong({ piece: result.piece, style, key, code });
      } catch (err) {
        if (err instanceof BrainError && err.status === 400 && err.body?.message) {
          setOutcome(refusedOutcome(ran.lines, err.body.message));
          return;
        }
        throw err;
      }
      // The song as the brain keeps it (as opening it from Songs gives it), so the editor and the player agree on it.
      const opened = await songsApi.getAt(made.project.projectId);
      setActiveSong(opened);
      queryClient.setQueryData(songsQueryKeys.song(opened.id), opened);
      void queryClient.invalidateQueries({ queryKey: songsQueryKeys.list });
      setOutcome(madeOutcome(ran.lines, made.report, made.project.title));
      setToPlay(made.project.projectId);
      navigate(`/editor/${made.project.projectId}/timeline`);
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }, [sounds.data, styleKnown, style, key, bars, code, setActiveSong, queryClient, navigate]);

  return (
    <>
      <div className="flex flex-wrap gap-1.5 border-b border-black/60 px-3 py-2">
        <span className="w-full text-[11px] text-white/45">Examples</span>
        {MUSIC_EXAMPLES.map((ex) => (
          <button
            key={ex.id}
            type="button"
            onClick={() => setCode(ex.code)}
            className="rounded-full border border-white/20 px-2.5 py-0.5 text-[11px] text-white/75 hover:border-white/60 hover:text-white"
            title="Put this example in the program box"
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
          aria-label="Music program"
          className="min-h-0 flex-1 resize-none font-mono text-[12px] leading-[1.45]"
        />
        <div className="flex flex-wrap items-end gap-2 text-[11px] text-white/55">
          <label className="flex flex-col gap-0.5">
            Style
            <select className={field} value={styleKnown ? style : ''} onChange={(e) => setStyle(e.target.value)} aria-label="Style of the song">
              {!styleKnown ? <option value="">Choose…</option> : null}
              {(styles ?? []).map((g) => (
                <option key={g.genre} value={g.genre}>
                  {g.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-0.5">
            Key
            <select className={field} value={key} onChange={(e) => setKey(e.target.value)} aria-label="Key of the song">
              {KEY_OPTIONS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-0.5" title="How long the song is when the program has no arrange { ... } (an arrangement sets its own length)">
            Bars (without arrange)
            <input
              type="number"
              min={1}
              max={MAX_SONG_BARS}
              className={`${field} w-20`}
              value={bars}
              onChange={(e) => setBars(Number(e.target.value))}
              aria-label="Bars, when the program has no arrangement"
            />
          </label>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" onClick={() => void make().catch((err: unknown) => setFailure(err instanceof Error ? err.message : String(err)))} disabled={running || !sounds.data || !styleKnown}>
            {running ? 'Making…' : 'Make song'}
          </Button>
          <span className="text-[11px] text-white/45">Makes a new song from the program and plays it.</span>
        </div>
        <div className="h-[34%] min-h-[96px] overflow-auto rounded-md border border-white/10 bg-black/30 p-2 font-mono text-[12px]" aria-label="Program output" role="log">
          {failure ? <p className="text-red-200" role="alert">{failure}</p> : null}
          {sounds.error ? <p className="text-red-200" role="alert">The studio's sounds could not be loaded: {sounds.error.message}</p> : null}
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
              {outcome.report ? (
                <>
                  <p className="mt-2 text-[11px] uppercase tracking-wide text-white/45">The song keeps</p>
                  <ul aria-label="What the song keeps">
                    {outcome.report.kept.map((l, i) => (
                      <li key={i} className="whitespace-pre-wrap text-white/80">
                        • {l}
                      </li>
                    ))}
                  </ul>
                  {outcome.report.lost.length > 0 ? (
                    <>
                      <p className="mt-2 text-[11px] uppercase tracking-wide text-amber-200/80">The song could not keep</p>
                      <ul aria-label="What the song could not keep">
                        {outcome.report.lost.map((l, i) => (
                          <li key={i} className="whitespace-pre-wrap text-amber-100/90">
                            • {l}
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
          {!outcome && !failure ? <p className="text-white/35">What the program prints, any error with its line, and what the song keeps show here.</p> : null}
        </div>
        <p className="text-[11px] leading-snug text-white/40">
          A program of loops, as in the games console's music library, played on the studio's instruments. music.sounds() prints the sounds you can use.
        </p>
      </div>
    </>
  );
}

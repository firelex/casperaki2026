import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';
import type { Song } from '@casperaki/song-schema/schemas';
import { userAudioTracks } from '@casperaki/song-schema/user-audio';

import { songsApi, songsQueryKeys } from '../../api/songs';

// Bring in from another song… (Plan 2 Task 5, 2026-12-14): the vocals (words, sung melody, sung takes and their
// effects) and/or uploaded tracks of another of your saved songs, brought in exactly as they are there (the brain's
// bringIn op). The brain refuses, naming the sections, vocals sung to another melody or that would not fit this song.

const CONTENT = 'flex max-h-[calc(100dvh-2rem)] w-[min(560px,calc(100vw-2rem))] max-w-none flex-col gap-0 rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none';

/** What a saved song has to bring in, while it is read, or why it could not be read. */
export type BringInSource = { readonly sung: boolean; readonly uploads: readonly string[] } | 'loading' | { readonly error: string };

/** A saved song's material: whether it has sung takes, and its uploaded tracks by name (in song order). */
export function sourceMaterial(song: Pick<Song, 'aiArtifacts'>): { sung: boolean; uploads: string[] } {
  return { sung: song.aiArtifacts.some((a) => a.kind === 'soulx-vocal'), uploads: userAudioTracks(song).map((a) => a.attachedTo.instrument) };
}

/** The dialog's content (its own component so the tests can read its markup). */
export function BringInBody({
  projects,
  chosen,
  source,
  vocals,
  ticked,
  onChoose,
  onVocals,
  onTick,
  onBring,
  onClose,
}: {
  /** The other saved songs, newest first. */
  projects: readonly { readonly projectId: string; readonly title: string }[];
  chosen: string | undefined;
  /** The chosen song's material (undefined: none chosen). */
  source: BringInSource | undefined;
  vocals: boolean;
  ticked: readonly string[];
  onChoose(projectId: string | undefined): void;
  onVocals(on: boolean): void;
  onTick(name: string, on: boolean): void;
  onBring(): void;
  onClose(): void;
}) {
  const ready = source !== undefined && source !== 'loading' && !('error' in source) ? source : undefined;
  const chosenAny = (ready?.sung === true && vocals) || ticked.length > 0;
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5 text-[14px]">
        <label className="flex items-center gap-3 text-[13px] text-white/60">
          From
          <select
            data-producer="bring-in-song"
            className="min-w-0 flex-1 rounded-[6px] border border-line bg-panel px-2 py-1 text-[14px] text-white"
            value={chosen ?? ''}
            onChange={(e) => onChoose(e.target.value === '' ? undefined : e.target.value)}
          >
            <option value="">Choose a song</option>
            {projects.map((p) => (
              <option key={p.projectId} value={p.projectId}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
        {source === 'loading' ? <p className="text-[13px] text-white/55">Reading the song…</p> : null}
        {source !== undefined && source !== 'loading' && 'error' in source ? <p className="text-[13px] text-err">{source.error}</p> : null}
        {ready ? (
          ready.sung || ready.uploads.length > 0 ? (
            <fieldset className="flex flex-col gap-2">
              <span className="text-[13px] text-white/60">Bring in, as it is there</span>
              {ready.sung ? (
                <label data-producer="bring-in-vocals" className="flex items-center gap-2">
                  <input type="checkbox" checked={vocals} onChange={(e) => onVocals(e.target.checked)} />
                  <span>Vocals</span>
                  <span className="text-[12px] text-white/45">the words, the sung takes and their effects; they replace this song&rsquo;s sung takes and vocal effects in every section, also where that song is not sung</span>
                </label>
              ) : null}
              {ready.uploads.map((name) => (
                <label key={name} data-producer="bring-in-upload" data-producer-key={name} className="flex items-center gap-2">
                  <input type="checkbox" checked={ticked.includes(name)} onChange={(e) => onTick(name, e.target.checked)} />
                  <span>{name}</span>
                  <span className="text-[12px] text-white/45">uploaded track</span>
                </label>
              ))}
            </fieldset>
          ) : (
            <p className="text-[13px] text-white/55">That song has no sung vocals and no uploaded tracks to bring in.</p>
          )
        ) : null}
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-line/60 px-5 py-4">
        <button type="button" onClick={onClose} className="h-10 rounded-full px-4 text-[14px] text-white/70 hover:text-white">
          Cancel
        </button>
        <button
          type="button"
          disabled={!chosenAny}
          data-producer="bring-in-confirm"
          onClick={onBring}
          className="h-10 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000] disabled:opacity-40"
        >
          Bring in
        </button>
      </div>
    </>
  );
}

/** Bring in from another song…: pick the song, tick what to bring in, Bring in. */
export function BringInDialog({ currentProjectId, onBring, onClose }: { currentProjectId: string | undefined; onBring(choice: { fromProjectId: string; title: string; vocals: boolean; userAudio: string[] }): void; onClose(): void }) {
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const [vocals, setVocals] = useState(false);
  const [ticked, setTicked] = useState<string[]>([]);
  const list = useQuery({ queryKey: songsQueryKeys.list, queryFn: ({ signal }) => songsApi.list(signal) });
  const read = useQuery({ queryKey: songsQueryKeys.at(chosen ?? ''), queryFn: ({ signal }) => songsApi.getAt(chosen!, signal), enabled: chosen !== undefined });
  const projects = (list.data?.projects ?? []).filter((p) => p.projectId !== currentProjectId);
  const source: BringInSource | undefined =
    chosen === undefined ? undefined : read.error ? { error: `That song could not be read: ${read.error.message}` } : read.data ? sourceMaterial(read.data.song) : 'loading';
  const uploads = source !== undefined && source !== 'loading' && !('error' in source) ? source.uploads : [];
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className={CONTENT}>
        <div className="shrink-0 border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">Bring in from another song…</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">
            Use the vocals you sang or the tracks you uploaded in another of your songs.
          </DialogDescription>
        </div>
        {list.error ? <p className="px-5 pt-4 text-[13px] text-err">Your songs could not be listed: {list.error.message}</p> : null}
        <BringInBody
          projects={projects}
          chosen={chosen}
          source={source}
          vocals={vocals}
          ticked={ticked}
          onChoose={(id) => {
            setChosen(id);
            setVocals(false);
            setTicked([]);
          }}
          onVocals={setVocals}
          // in song order, whatever order they were ticked in
          onTick={(name, on) => setTicked(uploads.filter((n) => (n === name ? on : ticked.includes(n))))}
          onBring={() => {
            const project = projects.find((p) => p.projectId === chosen);
            if (project === undefined) throw new Error(`Bring in: the chosen song ${String(chosen)} is not among your songs`);
            onBring({ fromProjectId: project.projectId, title: project.title, vocals, userAudio: ticked });
          }}
          onClose={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';
import { USER_AUDIO_GROUPS, type UserAudioGroup } from '@casperaki/song-schema/user-audio';

import type { TrackRecording } from '../recordTrack';
import { busName } from './Mixer';
import { DEFAULT_RECORD_OPTIONS, defaultUserTrackName, userTrackNameProblem } from './userTrack';

const CONTENT = 'w-[min(480px,calc(100vw-2rem))] max-w-none gap-0 rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none';
const FIELD = 'h-10 rounded-[8px] border border-line bg-transparent px-3 text-white';

export interface UserTrackChoice {
  readonly name: string;
  readonly group: UserAudioGroup;
  /** The section it starts at. */
  readonly section: string;
}

/**
 * Upload track… / Record track… (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): the group the
 * track plays through, the section it starts at and its name; an upload's file, or a recording made here along with
 * the song (count-in and click optional). `onAdd` gets the audio; the dialog shows its error if it throws.
 */
export function UserTrackDialog({
  kind,
  sections,
  defaultGroup,
  taken,
  onRecord,
  onPreview,
  onAdd,
  onClose,
}: {
  kind: 'upload' | 'record';
  /** Section names, in song order. */
  sections: readonly string[];
  /** The clicked track's group, when it has one an upload can use. */
  defaultGroup: UserAudioGroup | undefined;
  /** Every track name the song uses. */
  taken: readonly string[];
  onRecord(o: { section: string; countIn: boolean; click: boolean }): Promise<TrackRecording>;
  /** Plays the take (or the file) with the song from the section's start; the function it gives stops it. */
  onPreview(o: { take: Blob; section: string; onEnded(): void }): Promise<() => void>;
  onAdd(audio: Blob, choice: UserTrackChoice): Promise<void>;
  onClose(): void;
}) {
  if (sections.length === 0) throw new Error('UserTrackDialog: the song has no sections');
  const [group, setGroup] = useState<UserAudioGroup | undefined>(defaultGroup);
  const [section, setSection] = useState(sections[0]!);
  const [file, setFile] = useState<File | undefined>(undefined);
  const [name, setName] = useState<string | undefined>(undefined);
  const [countIn, setCountIn] = useState<boolean>(DEFAULT_RECORD_OPTIONS.countIn);
  const [clickOn, setClickOn] = useState<boolean>(DEFAULT_RECORD_OPTIONS.click);
  const [recording, setRecording] = useState<TrackRecording | undefined>(undefined);
  const [take, setTake] = useState<Blob | undefined>(undefined);
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  /** Stops the preview while it plays. */
  const [previewing, setPreviewing] = useState<(() => void) | undefined>(undefined);

  // The name follows the group and the file until the user types one.
  const shownName = name ?? (group && (kind === 'record' || file) ? defaultUserTrackName(kind, group, file?.name, taken) : '');
  const nameProblem = shownName ? userTrackNameProblem(shownName, taken) : undefined;
  const audio = kind === 'upload' ? file : take;
  const ready = Boolean(group && audio && shownName && !nameProblem && !recording && !busy);

  const run = async (label: string, fn: () => Promise<void>) => {
    setError(undefined);
    setBusy(label);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(undefined);
    }
  };

  const stopPreview = () => {
    previewing?.();
    setPreviewing(undefined);
  };
  const close = () => {
    stopPreview();
    recording?.cancel();
    onClose();
  };
  const previewButton = audio ? (
    previewing ? (
      <button type="button" onClick={stopPreview} className="h-10 rounded-full bg-white px-5 text-[14px] font-semibold text-black">
        Stop
      </button>
    ) : (
      <button
        type="button"
        disabled={Boolean(recording || busy)}
        onClick={() =>
          void run('Playing', async () => {
            const stop = await onPreview({ take: audio, section, onEnded: () => setPreviewing(undefined) });
            setPreviewing(() => stop);
          })
        }
        className="h-10 rounded-full border border-white/40 px-5 text-[14px] font-semibold text-white hover:border-white disabled:opacity-40"
      >
        ▶ Play with the song
      </button>
    )
  ) : null;

  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : close())}>
      <DialogContent className={CONTENT}>
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">{kind === 'upload' ? 'Upload track' : 'Record track'}</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">
            {kind === 'upload'
              ? 'Your audio plays from the start of the section you choose, through the group you choose. Drag it left or right on the timeline to line it up.'
              : 'The song plays from the start of the section you choose while you record. Use headphones, so the song is not recorded too.'}
            {group === 'vocals' ? ' A vocal gets its notes written out.' : ''}
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-5 px-5 py-5 text-[14px]">
          <label className="flex flex-col gap-2">
            <span className="text-[13px] text-white/60">Group</span>
            <select value={group ?? ''} onChange={(e) => setGroup(e.target.value as UserAudioGroup)} className={FIELD}>
              {group === undefined ? (
                <option value="" disabled>
                  Choose the group it plays through
                </option>
              ) : null}
              {USER_AUDIO_GROUPS.map((g) => (
                <option key={g} value={g}>
                  {busName(g)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-2">
            <span className="text-[13px] text-white/60">Starts at</span>
            <select value={section} onChange={(e) => setSection(e.target.value)} className={FIELD} disabled={Boolean(recording)}>
              {sections.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          {kind === 'upload' ? (
            <label className="flex flex-col gap-2">
              <span className="text-[13px] text-white/60">Audio file (at most 100 MB and 10 minutes)</span>
              <input type="file" accept="audio/*" onChange={(e) => setFile(e.target.files?.[0])} className="text-[13px] text-white/80" />
              {previewButton ? <div>{previewButton}</div> : null}
            </label>
          ) : (
            <div className="flex flex-col gap-3">
              <label className="flex items-center gap-3">
                <input type="checkbox" checked={countIn} disabled={Boolean(recording)} onChange={(e) => setCountIn(e.target.checked)} />
                <span>Count-in (one bar)</span>
              </label>
              <label className="flex items-center gap-3">
                <input type="checkbox" checked={clickOn} disabled={Boolean(recording)} onChange={(e) => setClickOn(e.target.checked)} />
                <span>Click</span>
              </label>
              <div className="flex items-center gap-3">
                {recording ? (
                  <button
                    type="button"
                    onClick={() =>
                      void run('Stopping', async () => {
                        const r = recording;
                        setRecording(undefined);
                        setTake(await r.stop());
                      })
                    }
                    className="h-10 rounded-full bg-white px-5 text-[14px] font-semibold text-black"
                  >
                    Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={Boolean(busy || previewing)}
                    onClick={() =>
                      void run('Starting', async () => {
                        setTake(undefined);
                        setRecording(await onRecord({ section, countIn, click: clickOn }));
                      })
                    }
                    className="h-10 rounded-full border border-accent px-5 text-[14px] font-semibold text-white hover:bg-accent/20 disabled:opacity-40"
                  >
                    {take ? 'Record again' : 'Record'}
                  </button>
                )}
                {take ? previewButton : null}
                <span className="text-[12px] text-white/50" role="status">
                  {recording ? 'Recording…' : take ? 'Recorded: add it, or record again.' : ''}
                </span>
              </div>
            </div>
          )}
          <label className="flex flex-col gap-2">
            <span className="text-[13px] text-white/60">Name</span>
            <input value={shownName} onChange={(e) => setName(e.target.value)} className={FIELD} placeholder="Track name" />
            {nameProblem ? <span className="text-[12px] text-err">{nameProblem}</span> : null}
          </label>
          {error ? (
            <p className="text-[13px] text-err" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="flex justify-end gap-2 border-t border-line/60 px-5 py-4">
          <button type="button" onClick={close} className="h-10 rounded-full px-4 text-[14px] text-white/70 hover:text-white">
            Cancel
          </button>
          <button
            type="button"
            disabled={!ready}
            onClick={() => {
              stopPreview();
              void run('Adding', () => onAdd(audio!, { name: shownName.trim(), group: group!, section }));
            }}
            className="h-10 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000] disabled:opacity-40"
          >
            {busy === 'Adding' ? 'Adding…' : 'Add track'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

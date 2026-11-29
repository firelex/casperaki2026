import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';

const CONTENT = 'w-[min(460px,calc(100vw-2rem))] max-w-none gap-0 rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none';

export interface CleanUpSteps {
  readonly separate: boolean;
  readonly dereverb: boolean;
  readonly chain: boolean;
}

/** The steps ticked at first: a vocal loses its room and gets the vocal chain; anything else only loses its room. */
export function defaultCleanUpSteps(vocal: boolean): CleanUpSteps {
  return { separate: false, dereverb: true, chain: vocal };
}

/** Clean up… on an uploaded or recorded track (owner 2026-11-29: "offer the pipeline - dereverberation, etc."): the
 *  steps a new singer's recording goes through, run in the background; the cleaned audio replaces the track's. */
export function CleanUpDialog({ track, vocal, onStart, onClose }: { track: string; vocal: boolean; onStart(steps: CleanUpSteps): void; onClose(): void }) {
  const [steps, setSteps] = useState<CleanUpSteps>(() => defaultCleanUpSteps(vocal));
  const tick = (k: keyof CleanUpSteps, on: boolean) => setSteps((s) => ({ ...s, [k]: on }));
  const row = (k: keyof CleanUpSteps, label: string, hint: string) => (
    <label className="flex items-start gap-3">
      <input type="checkbox" checked={steps[k]} onChange={(e) => tick(k, e.target.checked)} className="mt-1" />
      <span className="flex flex-col">
        <span>{label}</span>
        <span className="text-[12px] text-white/50">{hint}</span>
      </span>
    </label>
  );
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className={CONTENT}>
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">Clean up {track}</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">
            Runs in the background (the Tasks menu shows it); the cleaned audio then replaces the track&apos;s, in the same place. Ctrl+Z brings the old one back.
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-4 px-5 py-5 text-[14px]">
          {row('separate', 'Take the voice out of the music behind it', 'For a recording with the song or other music bleeding into the microphone.')}
          {row('dereverb', "Take out the room's reverb", 'The room the voice was recorded in (as for a new singer).')}
          {row('chain', 'The vocal chain', 'The levelling, EQ, compression and brightness every sung take gets.')}
        </div>
        <div className="flex justify-end gap-2 border-t border-line/60 px-5 py-4">
          <button type="button" onClick={onClose} className="h-10 rounded-full px-4 text-[14px] text-white/70 hover:text-white">
            Cancel
          </button>
          <button
            type="button"
            disabled={!steps.separate && !steps.dereverb && !steps.chain}
            onClick={() => onStart(steps)}
            className="h-10 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000] disabled:opacity-40"
          >
            Clean up
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

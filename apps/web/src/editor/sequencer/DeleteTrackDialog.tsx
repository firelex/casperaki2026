import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';

const CONTENT = 'w-[min(420px,calc(100vw-2rem))] max-w-none gap-0 rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none';

/** Delete (the key, or the track menu's Delete…; owner 2026-11-29: "should delete the track but first ask whether just
 *  the item or the whole track"): the clip in one section, or the whole track. Both can be undone (Ctrl+Z). */
export function DeleteTrackDialog({
  track,
  section,
  onClip,
  onTrack,
  onClose,
}: {
  track: string;
  /** The selected section, when the track has a clip there that can go on its own. */
  section: string | undefined;
  onClip(): void;
  onTrack(): void;
  onClose(): void;
}) {
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className={CONTENT}>
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">Delete</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">
            {section ? `Delete only ${track}'s clip in ${section}, or the whole track?` : `Delete the track ${track}?`} Ctrl+Z brings it back.
          </DialogDescription>
        </div>
        <div className="flex flex-wrap justify-end gap-2 px-5 py-4">
          <button type="button" onClick={onClose} className="h-10 rounded-full px-4 text-[14px] text-white/70 hover:text-white">
            Cancel
          </button>
          {section ? (
            <button type="button" onClick={onClip} className="h-10 rounded-full border border-white/40 px-5 text-[14px] font-semibold text-white hover:border-white">
              Just the clip in {section}
            </button>
          ) : null}
          <button type="button" data-producer="delete-whole-track" onClick={onTrack} className="h-10 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000]">
            The whole track
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

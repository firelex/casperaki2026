import type { ReactNode } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';

import { allOfKindLabel, sectionLabel, type ScopeChoice } from '../sectionScope';

const CONTENT = 'w-[min(460px,calc(100vw-2rem))] max-w-none gap-0 rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none';

/**
 * Where a per-section edit goes (owner 2026-12-13): this section only, or every section of its kind; Delete also offers
 * the whole track. `children` (a list to choose from: a drum pattern, a fill size) comes before the buttons; `ready`
 * false greys them until a choice is made.
 */
export function ScopeDialog({
  title,
  description,
  scope,
  onPick,
  onTrack,
  danger = false,
  ready = true,
  children,
  onClose,
}: {
  title: string;
  description: string;
  scope: ScopeChoice;
  onPick(sections: readonly string[]): void;
  /** Delete: the whole track. */
  onTrack?: () => void;
  danger?: boolean;
  ready?: boolean;
  children?: ReactNode;
  onClose(): void;
}) {
  const main = danger ? 'bg-accent hover:bg-[#e00000]' : 'bg-white/15 hover:bg-white/25';
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className={CONTENT}>
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">{title}</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">{description}</DialogDescription>
        </div>
        {children ? <div className="border-b border-line/60 px-5 py-3">{children}</div> : null}
        <div className="flex flex-wrap justify-end gap-2 px-5 py-4">
          <button type="button" onClick={onClose} className="h-10 rounded-full px-4 text-[14px] text-white/70 hover:text-white">
            Cancel
          </button>
          <button type="button" disabled={!ready} onClick={() => onPick([scope.here])} className={`h-10 rounded-full px-5 text-[14px] font-semibold text-white disabled:opacity-40 ${main}`}>
            {scope.all ? `${sectionLabel(scope.here)} only` : sectionLabel(scope.here)}
          </button>
          {scope.all ? (
            <button type="button" disabled={!ready} onClick={() => onPick(scope.all!)} className={`h-10 rounded-full px-5 text-[14px] font-semibold text-white disabled:opacity-40 ${main}`}>
              {allOfKindLabel(scope.here, scope.all.length)}
            </button>
          ) : null}
          {onTrack ? (
            <button type="button" onClick={onTrack} className="h-10 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000]">
              The whole track
            </button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

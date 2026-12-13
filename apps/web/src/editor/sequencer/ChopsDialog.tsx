import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';

import type { ChopSyllables } from '../../api/tracks';

const CONTENT = 'w-[min(460px,calc(100vw-2rem))] max-w-none gap-0 rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none';

const CHOICES: readonly { id: ChopSyllables; label: string; text: string }[] = [
  { id: 'line', label: 'Held words in order', text: 'The long syllables of one line, as sung: the words can just be guessed.' },
  { id: 'pair', label: 'Two held words', text: 'Two long words of the section, taking turns (as in the drops).' },
];

/**
 * Turn into vocal chops / Add vocal chops (owner 2026-12-13): which syllables the chops sing, then make them.
 */
export function ChopsDialog({ section, withSinging, onMake, onClose }: { section: string; withSinging: boolean; onMake(syllables: ChopSyllables): void; onClose(): void }) {
  const [pick, setPick] = useState<ChopSyllables>('line');
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className={CONTENT}>
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">{withSinging ? `Add vocal chops to ${section}` : `Turn ${section} into vocal chops`}</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">
            {withSinging ? 'The chops play under its singing.' : 'The chops replace its singing.'} Cut from its own take. Which syllables should they sing?
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-2 border-b border-line/60 px-5 py-3" role="radiogroup">
          {CHOICES.map((c) => (
            <label key={c.id} className="flex cursor-pointer items-start gap-3 rounded-[8px] px-2 py-2 hover:bg-white/5">
              <input type="radio" name="chop-syllables" className="mt-1" checked={pick === c.id} onChange={() => setPick(c.id)} />
              <span>
                <span className="block text-[14px] font-semibold text-white">{c.label}</span>
                <span className="block text-[12px] text-white/55">{c.text}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="flex justify-end gap-2 px-5 py-4">
          <button type="button" onClick={onClose} className="h-10 rounded-full px-4 text-[14px] text-white/70 hover:text-white">
            Cancel
          </button>
          <button type="button" onClick={() => onMake(pick)} className="h-10 rounded-full bg-white/15 px-5 text-[14px] font-semibold text-white hover:bg-white/25">
            Make chops
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

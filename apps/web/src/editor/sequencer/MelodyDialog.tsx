import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';

const CONTENT = 'w-[min(420px,calc(100vw-2rem))] max-w-none gap-0 rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none';

/** The section types of these sections ("verse2" → "verse"), each once, in song order. */
export function melodyTypesOf(sectionNames: readonly string[]): string[] {
  const out: string[] = [];
  for (const n of sectionNames) {
    const t = /^([A-Za-z]+?)\d*$/u.exec(n)?.[1] ?? n;
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

/** "verse" → "Verses", "preChorus" → "Pre-choruses". */
export function melodyTypeLabel(type: string): string {
  const words = type.replace(/([a-z])([A-Z])/gu, '$1-$2').toLowerCase();
  const plural = /(s|sh|ch|x)$/u.test(words) ? `${words}es` : `${words}s`;
  return `${plural[0]!.toUpperCase()}${plural.slice(1)}`;
}

/** Write melody on a song with a melody: which kinds of section get a new one (every section of a kind shares its
 *  melody; their words go too). All ticked at first, as Sing's sections are (owner 2026-11-28: "it should bring up the
 *  same segment picker as the other functions. It now overwrote my whole melody!"). */
export function MelodyDialog({ types, onStart, onClose }: { types: readonly string[]; onStart(types: string[]): void; onClose(): void }) {
  const [ticked, setTicked] = useState<string[]>(() => [...types]);
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className={CONTENT}>
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">Write melody</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">
            A new melody for the sections you choose. Every section of a kind shares its melody, and their words go; the
            others keep theirs.
          </DialogDescription>
        </div>
        <fieldset className="flex flex-wrap gap-x-5 gap-y-2 px-5 py-5 text-[14px]">
          {types.map((t) => (
            <label key={t} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={ticked.includes(t)}
                onChange={(e) => setTicked(types.filter((x) => (x === t ? e.target.checked : ticked.includes(x))))}
              />
              <span>{melodyTypeLabel(t)}</span>
            </label>
          ))}
        </fieldset>
        <div className="flex justify-end gap-2 border-t border-line/60 px-5 py-4">
          <button type="button" onClick={onClose} className="h-10 rounded-full px-4 text-[14px] text-white/70 hover:text-white">
            Cancel
          </button>
          <button
            type="button"
            disabled={ticked.length === 0}
            onClick={() => onStart(ticked)}
            className="h-10 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000] disabled:opacity-40"
          >
            Write melody
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

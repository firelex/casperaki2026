import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';

// Copy part to… (Plan 2 Task 3, 2026-12-14): a clip's part copied into other sections (the brain's copyPart op). Each
// ticked section gets the first bars of the source as it plays them: the bars chosen, or as many as fit (the shorter
// of the two sections); a longer section keeps the rest of what it played.

const CONTENT = 'flex max-h-[calc(100dvh-2rem)] w-[min(560px,calc(100vw-2rem))] max-w-none flex-col gap-0 rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none';

export interface CopyPartSection {
  readonly name: string;
  readonly bars: number;
}

const plural = (n: number) => `${n} bar${n === 1 ? '' : 's'}`;

/** What each ticked section gets (as the brain's copyPart does it), or why Copy cannot be pressed. */
export function copyPartPreview(sections: readonly CopyPartSection[], from: string, ticked: readonly string[], bars: number | undefined): { lines: string[]; problem?: string } {
  const source = sections.find((s) => s.name === from);
  if (source === undefined) throw new Error(`Copy part to…: the song has no section ${from}`);
  if (ticked.length === 0) return { lines: [], problem: 'Tick the sections to copy into.' };
  const lines: string[] = [];
  for (const name of ticked) {
    const target = sections.find((s) => s.name === name);
    if (target === undefined) throw new Error(`Copy part to…: the song has no section ${name}`);
    if (bars !== undefined && bars > target.bars) return { lines: [], problem: `${name} has ${plural(target.bars)}: it cannot take ${bars}.` };
    const n = bars ?? Math.min(source.bars, target.bars);
    const rest = target.bars - n;
    const restText = rest > 0 ? `; its other ${plural(rest)} stay as they were` : '';
    lines.push(n < source.bars ? `${name} gets the first ${n} of the ${plural(source.bars)} of ${from}${restText}.` : `${name} gets the ${plural(n)} of ${from}${rest > 0 ? ` in its first ${plural(n)}` : ''}${restText}.`);
  }
  return { lines };
}

/** The dialog's content (its own component so the tests can read its markup). */
export function CopyPartBody({
  track,
  sections,
  from,
  ticked,
  bars,
  onTick,
  onBars,
  onCopy,
  onClose,
}: {
  track: string;
  /** Every section of the song, in song order. */
  sections: readonly CopyPartSection[];
  from: string;
  ticked: readonly string[];
  bars: number | undefined;
  onTick(name: string, on: boolean): void;
  onBars(bars: number | undefined): void;
  onCopy(): void;
  onClose(): void;
}) {
  const source = sections.find((s) => s.name === from);
  if (source === undefined) throw new Error(`Copy part to…: the song has no section ${from}`);
  const preview = copyPartPreview(sections, from, ticked, bars);
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5 text-[14px]">
        <fieldset className="flex flex-col gap-2">
          <span className="text-[13px] text-white/60">Copy {track} from {from} into</span>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {sections
              .filter((s) => s.name !== from)
              .map((s) => (
                <label key={s.name} data-producer="copy-part-section" data-producer-key={s.name} className="flex items-center gap-2">
                  <input type="checkbox" checked={ticked.includes(s.name)} onChange={(e) => onTick(s.name, e.target.checked)} />
                  <span>{s.name}</span>
                </label>
              ))}
          </div>
        </fieldset>
        <label className="flex items-center gap-3 text-[13px] text-white/60">
          Bars to copy
          <select
            data-producer="copy-part-bars"
            className="rounded-[6px] border border-line bg-panel px-2 py-1 text-[14px] text-white"
            value={bars === undefined ? '' : String(bars)}
            onChange={(e) => onBars(e.target.value === '' ? undefined : Number(e.target.value))}
          >
            <option value="">As many as fit</option>
            {Array.from({ length: source.bars }, (_, i) => (
              <option key={i + 1} value={String(i + 1)}>
                {i === 0 ? 'The first bar' : `The first ${i + 1} bars`}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-col gap-1 text-[13px]">
          {preview.lines.map((l) => (
            <p key={l} className="text-white/70">
              {l}
            </p>
          ))}
          {preview.problem ? <p className="text-white/50">{preview.problem}</p> : null}
        </div>
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-line/60 px-5 py-4">
        <button type="button" onClick={onClose} className="h-10 rounded-full px-4 text-[14px] text-white/70 hover:text-white">
          Cancel
        </button>
        <button
          type="button"
          disabled={preview.problem !== undefined}
          data-producer="copy-part-confirm"
          onClick={onCopy}
          className="h-10 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000] disabled:opacity-40"
        >
          Copy
        </button>
      </div>
    </>
  );
}

/** Copy part to…: tick the sections, choose how many bars, Copy. */
export function CopyPartDialog({
  track,
  sections,
  from,
  onCopy,
  onClose,
}: {
  track: string;
  sections: readonly CopyPartSection[];
  from: string;
  onCopy(to: string[], bars: number | undefined): void;
  onClose(): void;
}) {
  const [ticked, setTicked] = useState<string[]>([]);
  const [bars, setBars] = useState<number | undefined>(undefined);
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className={CONTENT}>
        <div className="shrink-0 border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">Copy part to…</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">
            The sections ticked play {track} as {from} plays it.
          </DialogDescription>
        </div>
        <CopyPartBody
          track={track}
          sections={sections}
          from={from}
          ticked={ticked}
          bars={bars}
          // in song order, whatever order they were ticked in
          onTick={(name, on) => setTicked(sections.map((s) => s.name).filter((n) => (n === name ? on : ticked.includes(n))))}
          onBars={setBars}
          onCopy={() => onCopy(ticked, bars)}
          onClose={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

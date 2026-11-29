import { useRef } from 'react';

import { SILENT_CLIP_COLOR } from './layout';
import { fxBlockLevels, fxBlockRect, sendBarFraction, sendLabel, sendTitle, type VocalFxBlock, type VocalSendSection } from './vocalFxTimeline';

// Pro mode, on the Vocal track (Task V of docs/superpowers/specs/2026-11-29-vocal-fx-addon-design.md): the vocal
// effects as small labelled blocks over the time they sound, and a strip under the track with each sung section's
// reverb and delay sends. What is drawn where comes from vocalFxTimeline.ts.

/** The send strip's height under the Vocal track (px). */
export const SEND_STRIP_H = 16;

/** Movement (px) between press and release past which a press on a block was a drag (a range selection under it),
 *  not a click (as rangeDrag's threshold). */
const CLICK_SLOP = 4;

/** The effects over the Vocal lane, along its bottom (overlapping ones stacked), inside the lane. A click on one shows
 *  it in Vocal FX; a press goes on to the lane under it, so dragging there still selects a range. */
export function VocalFxBlocks({
  blocks,
  px,
  secondsPerBar,
  rowH,
  laneW,
  color,
  onOpen,
}: {
  blocks: readonly VocalFxBlock[];
  px: number;
  secondsPerBar: number;
  rowH: number;
  /** The lane's width (px). */
  laneW: number;
  /** The Vocal track's colour (a CSS colour or token). */
  color: string;
  onOpen(id: string): void;
}) {
  const levels = fxBlockLevels(blocks);
  const n = levels.length ? Math.max(...levels) + 1 : 1;
  const down = useRef<{ x: number; y: number } | undefined>(undefined);
  return (
    <>
      {blocks.map((b, i) => {
        const r = fxBlockRect(b, levels[i]!, n, { px, secondsPerBar, rowH, laneW });
        // An approved block: a stronger border and a check before its label.
        const edge = b.approved ? '2px' : '1px';
        const look =
          b.look === 'solid'
            ? { className: 'text-fg', style: { background: color, border: `${edge} solid ${color}` } }
            : b.look === 'outline'
              ? { className: 'bg-black/45 text-fg/85', style: { border: `${edge} solid ${color}` } }
              : { className: 'text-fg/55', style: { background: `color-mix(in srgb, ${SILENT_CLIP_COLOR} 25%, transparent)`, border: `${edge} dashed ${SILENT_CLIP_COLOR}` } };
        return (
          <button
            key={b.id}
            type="button"
            className={`absolute z-[5] cursor-pointer overflow-hidden whitespace-nowrap rounded-[3px] px-[3px] text-left text-[9px] font-semibold leading-none hover:brightness-125 focus-visible:outline focus-visible:outline-1 focus-visible:outline-fg ${look.className}`}
            style={{ ...r, ...look.style }}
            title={b.title}
            aria-label={b.title}
            onPointerDown={(e) => {
              down.current = { x: e.clientX, y: e.clientY };
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              const d = down.current;
              down.current = undefined;
              // A drag that started on the block selected a range: not a click.
              if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_SLOP) return;
              onOpen(b.id);
            }}
          >
            {r.width >= 22 && r.height >= 9 ? (b.approved ? `✓ ${b.label}` : b.label) : b.approved && r.height >= 9 ? '✓' : null}
          </button>
        );
      })}
    </>
  );
}

/** Under the Vocal track: a bar per sung section, taller where the reverb send is higher (the lifted chorus steps
 *  up), with the reverb and delay sends in dB as its label (when it fits) and on hover. */
export function VocalSendStrip({ sections, px, secondsPerBar, width, color }: { sections: readonly VocalSendSection[]; px: number; secondsPerBar: number; width: number; color: string }) {
  return (
    <div className="relative shrink-0 border-b border-line/25 bg-black/25" style={{ width, height: SEND_STRIP_H }} aria-label="Vocal reverb and delay sends per section">
      {sections.map((s) => {
        const left = (s.startSec / secondsPerBar) * px;
        const w = ((s.endSec - s.startSec) / secondsPerBar) * px;
        const f = sendBarFraction(s, sections);
        const label = sendLabel(s);
        const title = sendTitle(s);
        return (
          <div key={s.segment} className="absolute top-0 bottom-0" style={{ left: left + 1, width: Math.max(1, w - 2) }} title={title} aria-label={title}>
            <div className="absolute inset-x-0 bottom-0 rounded-t-[2px]" style={{ height: Math.max(1, Math.round(f * (SEND_STRIP_H - 2))), background: color, opacity: s.lifted ? 0.75 : 0.4 }} />
            {w >= label.length * 5 + 8 ? (
              <span className="pointer-events-none absolute inset-0 flex items-center px-1 font-mono text-[9px] leading-none text-fg/90">{label}</span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

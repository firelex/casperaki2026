import { fxBlockLevels, sendBarFraction, sendLabel, sendTitle, type VocalFxBlock, type VocalSendSection } from './vocalFxTimeline';

// Pro mode, on the Vocal track (Task V of docs/superpowers/specs/2026-11-29-vocal-fx-addon-design.md): the vocal
// effects as small labelled blocks over the time they sound, and a strip under the track with each sung section's
// reverb and delay sends. What is drawn where comes from vocalFxTimeline.ts.

/** The send strip's height under the Vocal track (px). */
export const SEND_STRIP_H = 16;

/** Greyed like a clip that does not play (TrackCanvas). */
const SILENT = '#8a8d96';
const PAD = 3;
const MAX_BLOCK_H = 14;
const MIN_BLOCK_H = 6;

/** The effects over the Vocal lane, along its bottom (overlapping ones stacked); click one to see it in Vocal FX. */
export function VocalFxBlocks({
  blocks,
  px,
  secondsPerBar,
  rowH,
  color,
  onOpen,
}: {
  blocks: readonly VocalFxBlock[];
  px: number;
  secondsPerBar: number;
  rowH: number;
  /** The Vocal track's colour (a CSS colour or token). */
  color: string;
  onOpen(id: string): void;
}) {
  const levels = fxBlockLevels(blocks);
  const n = levels.length ? Math.max(...levels) + 1 : 1;
  const h = Math.max(MIN_BLOCK_H, Math.min(MAX_BLOCK_H, Math.floor((rowH - 2 * PAD - 13) / n) - 1));
  return (
    <>
      {blocks.map((b, i) => {
        const left = (b.startSec / secondsPerBar) * px;
        const w = Math.max(3, ((b.endSec - b.startSec) / secondsPerBar) * px);
        const top = rowH - PAD - (levels[i]! + 1) * (h + 1);
        const look =
          b.look === 'solid'
            ? { background: color, border: `1px solid ${color}`, color: '#ffffff' }
            : b.look === 'outline'
              ? { background: 'rgba(0,0,0,0.45)', border: `1px solid ${color}`, color: 'rgba(255,255,255,0.85)' }
              : { background: 'rgba(138,141,150,0.25)', border: `1px dashed ${SILENT}`, color: 'rgba(255,255,255,0.55)' };
        return (
          <button
            key={b.id}
            type="button"
            className="absolute z-[5] cursor-pointer overflow-hidden whitespace-nowrap rounded-[3px] px-[3px] text-left text-[9px] font-semibold leading-none hover:brightness-125 focus-visible:outline focus-visible:outline-1 focus-visible:outline-white"
            style={{ left, width: w, top, height: h, ...look }}
            title={b.title}
            aria-label={b.title}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onOpen(b.id);
            }}
          >
            {w >= 22 && h >= 9 ? b.label : null}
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
              <span className="pointer-events-none absolute inset-0 flex items-center px-1 font-mono text-[9px] leading-none text-white/90">{label}</span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

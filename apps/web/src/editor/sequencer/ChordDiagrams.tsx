import { useEffect, useRef } from 'react';

import type { ChordShape } from './guitarChords';

/** Scrolls `box` sideways so the element at `x` (px from its left) sits in the middle (owner 2026-11-29: the tab
 *  "should auto-scroll ... otherwise it's hard to follow"). */
export function useFollow(x: number | undefined) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || x === undefined) return;
    const want = Math.max(0, x - el.clientWidth / 2);
    if (Math.abs(el.scrollLeft - want) > 4) el.scrollTo({ left: want, behavior: 'smooth' });
  }, [x]);
  return box;
}

const W = 84;
const H = 112;
const FRETS = 4;

/** One chord diagram: the strings (lowest on the left), four frets from the shape's lowest (the nut when it starts at
 *  the first fret), a dot with the fretting finger on each fretted string, o for open and x for a string not played. */
function Diagram({ shape, on }: { shape: ChordShape; on: boolean }) {
  const strings = shape.frets.length;
  const fretted = shape.frets.filter((f): f is number => f !== undefined && f > 0);
  const base = fretted.length === 0 || Math.max(...fretted) <= FRETS ? 1 : Math.min(...fretted);
  const left = 16;
  const top = 34;
  const gx = (W - left - 10) / (strings - 1);
  const gy = (H - top - 8) / FRETS;
  const colour = on ? '#ff0000' : '#15161a';
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="shrink-0" role="img" aria-label={`${shape.name ?? 'Chord'} diagram`}>
      <text x={W / 2} y={14} textAnchor="middle" fontSize={14} fontWeight={700} fill={colour} fontFamily="Archivo, system-ui, sans-serif">
        {shape.name ?? '?'}
      </text>
      {base > 1 ? (
        <text x={2} y={top + gy / 2 + 4} fontSize={10} fill="#15161a" fontFamily="Archivo, system-ui, sans-serif">
          {base}fr
        </text>
      ) : (
        <rect x={left - 1} y={top - 3} width={gx * (strings - 1) + 2} height={3} fill="#15161a" />
      )}
      {Array.from({ length: FRETS + 1 }, (_, i) => (
        <line key={`f${i}`} x1={left} x2={left + gx * (strings - 1)} y1={top + i * gy} y2={top + i * gy} stroke="#9a9ca4" />
      ))}
      {Array.from({ length: strings }, (_, s) => (
        <line key={`s${s}`} x1={left + s * gx} x2={left + s * gx} y1={top} y2={top + FRETS * gy} stroke="#5b5d64" />
      ))}
      {shape.frets.map((f, s) =>
        f === undefined ? (
          <text key={`m${s}`} x={left + s * gx} y={top - 7} textAnchor="middle" fontSize={10} fill="#5b5d64">
            x
          </text>
        ) : f === 0 ? (
          <circle key={`o${s}`} cx={left + s * gx} cy={top - 10} r={3.5} fill="none" stroke={colour} strokeWidth={1.3} />
        ) : (
          <g key={`d${s}`}>
            <circle cx={left + s * gx} cy={top + (f - base + 0.5) * gy} r={6.5} fill={colour} />
            <text x={left + s * gx} y={top + (f - base + 0.5) * gy + 3.5} textAnchor="middle" fontSize={9} fontWeight={700} fill="#fff">
              {shape.fingers[s] ?? ''}
            </text>
          </g>
        ),
      )}
    </svg>
  );
}

/** The guitar part's chord diagrams, one per chord change, in order; the one being played in red. */
export function ChordDiagrams({ shapes, beat }: { shapes: readonly ChordShape[]; beat: number | undefined }) {
  const current = beat === undefined ? -1 : shapes.findIndex((s) => beat >= s.start && beat < s.end);
  const box = useFollow(current >= 0 ? 12 + current * (W + 8) + W / 2 : undefined);
  return (
    <div ref={box} className="mx-4 mb-1 flex gap-2 overflow-x-auto rounded-[6px] bg-[#fbfbfa] px-3 py-2">
      {shapes.map((s, i) => (
        <Diagram key={i} shape={s} on={beat !== undefined && beat >= s.start && beat < s.end} />
      ))}
    </div>
  );
}

/** The chords as tablature (owner 2026-11-29: "maybe we show the tab with the chords"): one column per chord change,
 *  its name over it, a line per string (the highest at the top), the frets of the strings played; evenly spaced so
 *  nothing overlaps; the chord being played in red. */
export function ChordTab({ shapes, beat }: { shapes: readonly ChordShape[]; beat: number | undefined }) {
  const strings = shapes[0]?.frets.length ?? 6;
  const col = 44;
  const left = 52;
  const top = 26;
  const gap = 13;
  const W = left + col * shapes.length + 12;
  const H = top + gap * (strings - 1) + 12;
  const y = (s: number) => top + (strings - 1 - s) * gap;
  const current = beat === undefined ? -1 : shapes.findIndex((s) => beat >= s.start && beat < s.end);
  const box = useFollow(current >= 0 ? left + col * current + col / 2 : undefined);
  return (
    <div ref={box} className="mx-4 mb-1 overflow-x-auto rounded-[6px] bg-[#fbfbfa]">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label="Chord tablature">
        <text x={10} y={top + (gap * (strings - 1)) / 2 + 5} fontSize={14} fontWeight={700} fill="#15161a" fontFamily="Archivo, system-ui, sans-serif">
          TAB
        </text>
        {Array.from({ length: strings }, (_, s) => (
          <line key={s} x1={left - 8} x2={W - 6} y1={y(s)} y2={y(s)} stroke="#9a9ca4" />
        ))}
        {shapes.map((sh, i) => {
          const on = beat !== undefined && beat >= sh.start && beat < sh.end;
          const x = left + col * i + col / 2;
          const colour = on ? '#ff0000' : '#15161a';
          return (
            <g key={i}>
              <text x={x} y={12} textAnchor="middle" fontSize={11} fontWeight={700} fill={colour} fontFamily="Archivo, system-ui, sans-serif">
                {sh.name ?? ''}
              </text>
              {sh.frets.map((f, s) =>
                f === undefined ? null : (
                  <g key={s}>
                    <rect x={x - 7} y={y(s) - 6} width={14} height={12} fill="#fbfbfa" />
                    <text x={x} y={y(s) + 4} textAnchor="middle" fontSize={11} fontWeight={on ? 700 : 500} fill={colour} fontFamily="Archivo, system-ui, sans-serif">
                      {f}
                    </text>
                  </g>
                ),
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

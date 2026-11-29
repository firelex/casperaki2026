import type { FretPos } from './fretboard';

/** A note on the fretboard: when it sounds and where it is played. */
export interface FrettedNote {
  readonly start: number;
  readonly length: number;
  readonly pos: FretPos | undefined;
}

/**
 * Tablature (Learn for guitar and bass): a line per string, the highest at the top, each note's fret on its string at
 * its time (beats spread evenly across the passage), the notes sounding now and the playhead in red.
 */
export function TabStrip({ notes, strings, beats, beat }: { notes: readonly FrettedNote[]; strings: number; beats: number; beat: number | undefined }) {
  const W = 1000;
  const gap = 14;
  const top = 12;
  const left = 62;
  const H = top * 2 + gap * (strings - 1);
  const x = (b: number) => left + (b / beats) * (W - left - 14);
  const y = (s: number) => top + (strings - 1 - s) * gap;
  const on = (n: FrettedNote) => beat !== undefined && beat >= n.start && beat < n.start + n.length;
  return (
    <div className="px-4 pb-1">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full rounded-[6px] bg-[#fbfbfa]" role="img" aria-label="Tablature">
        <text x={10} y={H / 2 + 5} fontSize={15} fontWeight={700} fill="#15161a" fontFamily="Archivo, system-ui, sans-serif">
          TAB
        </text>
        {Array.from({ length: strings }, (_, s) => (
          <line key={s} x1={left - 6} x2={W - 10} y1={y(s)} y2={y(s)} stroke="#9a9ca4" strokeWidth={1} />
        ))}
        {Array.from({ length: Math.floor(beats / 4) + 1 }, (_, b) => (
          <line key={`bar${b}`} x1={x(b * 4)} x2={x(b * 4)} y1={y(strings - 1)} y2={y(0)} stroke="#15161a" strokeWidth={1} />
        ))}
        {notes.map((n, i) =>
          n.pos ? (
            <g key={i}>
              <rect x={x(n.start) - 7} y={y(n.pos.string) - 7} width={14} height={14} fill="#fbfbfa" />
              <text x={x(n.start)} y={y(n.pos.string) + 4.5} textAnchor="middle" fontSize={12} fontWeight={on(n) ? 700 : 500} fill={on(n) ? '#ff0000' : '#15161a'} fontFamily="Archivo, system-ui, sans-serif">
                {n.pos.fret}
              </text>
            </g>
          ) : null,
        )}
        {beat !== undefined ? <line x1={x(beat)} x2={x(beat)} y1={2} y2={H - 2} stroke="#e0322b" strokeWidth={2} /> : null}
      </svg>
    </div>
  );
}

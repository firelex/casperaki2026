import { useEffect, useRef, useState } from 'react';

import { keyboardRange, keysOf, soundingAt } from './keyboard';
import type { ScoreNote } from './notation';
import { Score } from './Score';

const WHITE_W = 22;
const WHITE_H = 110;
const BLACK_H = 68;

/** A piano keyboard over the notes' range; the keys sounding at the playhead lit in the track's colour. */
export function Keyboard({ notes, beat, color, scale = 1 }: { notes: readonly ScoreNote[]; beat: number | undefined; color: string; scale?: number }) {
  const keys = keysOf(keyboardRange(notes.map((n) => n.pitch)));
  const on = soundingAt(notes, beat);
  const whites = keys.filter((k) => !k.black);
  const w = WHITE_W * scale;
  const width = whites.length * w;
  const h = WHITE_H * scale;
  return (
    <svg width={width} height={h + 2} viewBox={`0 0 ${width} ${h + 2}`} className="block" role="img" aria-label="Keyboard">
      {whites.map((k) => (
        <g key={k.midi}>
          <rect x={k.x * w + 0.5} y={0.5} width={w - 1} height={h} rx={3 * scale} fill={on.has(k.midi) ? color : '#f4f4f2'} stroke="#2a2b30" />
          {k.label ? (
            <text x={k.x * w + w / 2} y={h - 6 * scale} textAnchor="middle" fontSize={9 * scale} fill={on.has(k.midi) ? '#fff' : '#7a7c84'}>
              {k.label}
            </text>
          ) : null}
        </g>
      ))}
      {keys
        .filter((k) => k.black)
        .map((k) => (
          <rect key={k.midi} x={k.x * w} y={0.5} width={w * 0.6} height={BLACK_H * scale} rx={2 * scale} fill={on.has(k.midi) ? color : '#1b1c20'} stroke="#000" />
        ))}
    </svg>
  );
}

/**
 * Learn (owner 2026-11-29: "show the score above the piano so the user can actually learn how to play things"): the
 * passage's score with a keyboard under it, both following the playhead; full screen on request (the score and the keys
 * larger).
 */
export function LearnView({
  notes,
  beats,
  songKey,
  bpm,
  beat,
  color,
}: {
  notes: readonly ScoreNote[];
  beats: number;
  songKey: string;
  bpm: number;
  /** The player's position in beats from the passage start (undefined when stopped). */
  beat: number | undefined;
  color: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === ref.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void ref.current?.requestFullscreen();
  };
  return (
    <div ref={ref} className={`flex flex-col bg-[#1a1b1e] ${full ? 'h-screen w-screen justify-between overflow-auto p-6' : ''}`}>
      <div className="flex justify-end px-3 pt-2">
        <button type="button" onClick={toggle} className="h-7 rounded-[6px] border border-line px-2 text-[12px] text-white/85 hover:border-white/50" title={full ? 'Leave full screen (Esc)' : 'Full screen'}>
          {full ? 'Exit full screen' : '⛶ Full screen'}
        </button>
      </div>
      <div className={full ? 'mx-auto w-full max-w-[1400px] [&_svg]:max-w-none' : ''}>
        <Score notes={notes} beats={beats} songKey={songKey} bpm={bpm} beat={beat} caption="Play along: the score above, the keys below light up as each note sounds." />
      </div>
      <div className="flex justify-center overflow-x-auto px-4 pb-5 pt-3">
        <Keyboard notes={notes} beat={beat} color={color} scale={full ? 1.8 : 1} />
      </div>
    </div>
  );
}

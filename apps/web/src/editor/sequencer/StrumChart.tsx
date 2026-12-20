import { beatsPerBar, type TimeSignature } from '@casperaki/song-schema/time-signature';

import { pulseTicks } from '../metre';
import { useFollow } from './ChordDiagrams';
import type { FretPos } from './fretboard';
import { chordShapes, strumsOf } from './guitarChords';

/**
 * The guitar's strum chart (owner 2026-11-29: the rhythm slashes should be accurate and "scroll in sync with the
 * tab"): one strip on one time scale, the bar numbers, the chord names where the chord changes, a slash for each strum
 * with a line as long as it rings, and the chords as tablature under them (each chord's frets where it starts, a line
 * per string, the highest at the top). The strum and the chord being played are red; the strip glides with the
 * playhead.
 */
export function StrumChart({
  notes,
  positions,
  chordsByBar,
  strings,
  beats,
  beat,
  timeSignature,
}: {
  /** The passage's metre: a bar line every bar, a light line on every pulse (each beat; the dotted quarters in 6/8). */
  timeSignature: TimeSignature;
  notes: readonly { start: number; length: number }[];
  positions: readonly (FretPos | undefined)[];
  chordsByBar: readonly (readonly string[])[];
  strings: number;
  beats: number;
  beat: number | undefined;
}) {
  const perBeat = 64;
  const left = 54;
  const x = (b: number) => left + b * perBeat;
  const W = x(beats) + 16;
  const rulerY = 13;
  const nameY = 34;
  const slashY = 56;
  const tabTop = 80;
  const gap = 13;
  const y = (s: number) => tabTop + (strings - 1 - s) * gap;
  const H = y(0) + 12;
  const strums = strumsOf(notes);
  const shapes = chordShapes(notes, positions, chordsByBar, timeSignature, strings);
  const barBeats = beatsPerBar(timeSignature);
  const bars = Math.ceil(beats / barBeats);
  const ticks = [...pulseTicks(timeSignature, bars), { beat: bars * barBeats, barLine: true }];
  const box = useFollow(beat === undefined ? undefined : x(beat));
  const nowStrum = beat === undefined ? -1 : strums.findIndex((s) => beat >= s.start && beat < s.start + Math.max(s.length, 0.25));
  const nowShape = beat === undefined ? -1 : shapes.findIndex((s) => beat >= s.start && beat < s.end);
  const font = 'Archivo, system-ui, sans-serif';
  return (
    <div ref={box} className="mx-4 mb-1 overflow-x-auto rounded-[6px] bg-[#fbfbfa]">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block" role="img" aria-label="Strum chart">
        {/* Bars and beats. */}
        {ticks.map(({ beat: b, barLine }, k) => (
          <g key={`b${k}`}>
            <line x1={x(b)} x2={x(b)} y1={barLine ? rulerY + 4 : rulerY + 10} y2={y(0)} stroke={barLine ? '#15161a' : '#e3e3e6'} strokeWidth={1} />
            {barLine && b < beats ? (
              <text x={x(b) + 3} y={rulerY} fontSize={10} fill="#7a7c84" fontFamily={font}>
                {Math.round(b / barBeats) + 1}
              </text>
            ) : null}
          </g>
        ))}
        {/* Chord names where the chord changes. */}
        {shapes.map((s, i) =>
          s.name && (i === 0 || shapes[i - 1]!.name !== s.name) ? (
            <text key={`n${i}`} x={x(s.start)} y={nameY} fontSize={14} fontWeight={700} fill={i === nowShape ? '#ff0000' : '#15161a'} fontFamily={font}>
              {s.name}
            </text>
          ) : null,
        )}
        {/* A slash per strum, a line as long as it rings. */}
        {strums.map((s, i) => {
          const c = i === nowStrum ? '#ff0000' : '#15161a';
          return (
            <g key={`s${i}`}>
              <line x1={x(s.start) + 4} x2={Math.max(x(s.start) + 4, x(s.start + s.length) - 3)} y1={slashY} y2={slashY} stroke={c} strokeOpacity={0.35} strokeWidth={3} strokeLinecap="round" />
              <line x1={x(s.start) - 4} x2={x(s.start) + 5} y1={slashY + 8} y2={slashY - 8} stroke={c} strokeWidth={3.2} strokeLinecap="round" />
            </g>
          );
        })}
        {/* The tablature: a line per string, each chord's frets where it starts. */}
        <text x={10} y={tabTop + (gap * (strings - 1)) / 2 + 5} fontSize={13} fontWeight={700} fill="#15161a" fontFamily={font}>
          TAB
        </text>
        {Array.from({ length: strings }, (_, s) => (
          <line key={`l${s}`} x1={left - 6} x2={W - 6} y1={y(s)} y2={y(s)} stroke="#9a9ca4" />
        ))}
        {shapes.map((sh, i) =>
          sh.frets.map((f, s) =>
            f === undefined ? null : (
              <g key={`t${i}-${s}`}>
                <rect x={x(sh.start) - 1} y={y(s) - 6} width={String(f).length * 8 + 4} height={12} fill="#fbfbfa" />
                <text x={x(sh.start) + 1} y={y(s) + 4} fontSize={11} fontWeight={i === nowShape ? 700 : 500} fill={i === nowShape ? '#ff0000' : '#15161a'} fontFamily={font}>
                  {f}
                </text>
              </g>
            ),
          ),
        )}
        {beat !== undefined ? <line x1={x(beat)} x2={x(beat)} y1={2} y2={H - 2} stroke="#e0322b" strokeWidth={2} /> : null}
      </svg>
    </div>
  );
}

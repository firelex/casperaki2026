import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';

import type { TimeSignature } from '@casperaki/song-schema/time-signature';

import { fingerRightHand } from './fingering';

import { keysOf, middleCKeyboardRange, soundingAt, wideKeyboardRange } from './keyboard';
import type { ScoreNote } from './notation';
import { PianoHand } from './PianoHand';
import type { Hand } from './pianoHandMotion';
import { Score } from './Score';

const WHITE_W = 22;
const WHITE_H = 110;
const BLACK_H = 68;

/** The Casperaki red the pressed keys light up in (owner 2026-11-29: "instead of yellow choose Casperaki colors"). */
const PRESSED = '#ff0000';
/** How long a key goes dark before the same note is played again (seconds). */
const RELEASE_SEC = 0.08;

/** A piano keyboard over the notes' range; the keys sounding at the playhead lit in Casperaki red, with the finger
 *  pressing them, of whichever hand plays the note (the piano school's notes say which hand; the others are the right
 *  hand's). */
export function Keyboard({
  notes,
  beat,
  bpm,
  scale = 1,
  middleC = false,
  lit,
  onPress,
  keyLabels,
  fill = false,
}: {
  notes: readonly (ScoreNote & { readonly hand?: Hand })[];
  /** Keys lit by the caller instead of the notes sounding at the playhead (the piano school listening to a keyboard:
   *  the keys held down, the key the tutor shows), each in its own colour. The notes still set the range. */
  lit?: readonly { readonly pitch: number; readonly color: string; readonly finger?: number }[];
  beat: number | undefined;
  bpm: number;
  scale?: number;
  /** Middle C in the centre, a symmetric range around it (the piano school); else the wide range around the notes. */
  middleC?: boolean;
  /** Keys that play when tapped or clicked (the piano school without a MIDI keyboard): pressed and released. */
  onPress?: (pitch: number, on: boolean) => void;
  /** A small letter on keys (the computer key that plays each). */
  keyLabels?: ReadonlyMap<number, string>;
  /** Fill the box it is in (as wide or as tall as it allows, at the top) instead of a fixed size. */
  fill?: boolean;
}) {
  const pitches = notes.map((n) => n.pitch);
  const keys = keysOf(middleC ? middleCKeyboardRange(pitches) : wideKeyboardRange(pitches));
  const on = lit ? new Set(lit.map((l) => l.pitch)) : soundingAt(notes, beat, (RELEASE_SEC * bpm) / 60);
  const litColor = new Map(lit?.map((l) => [l.pitch, l.color]));
  // The finger on each sounding key: of the note struck last on it (both hands may hold the same key, e.g. middle C);
  // struck at the same moment with different fingers cannot be shown as one number.
  const struck = new Map<number, { start: number; finger: number }>();
  for (const n of notes) {
    if (n.finger === undefined || beat === undefined || beat < n.start || beat >= n.start + n.length) continue;
    const had = struck.get(n.pitch);
    if (had && had.start === n.start && had.finger !== n.finger) {
      throw new Error(`Keyboard: both hands strike ${n.pitch} at beat ${n.start} with different fingers (${had.finger} and ${n.finger})`);
    }
    if (!had || n.start > had.start) struck.set(n.pitch, { start: n.start, finger: n.finger });
  }
  const fingerOf = lit
    ? new Map(lit.filter((l) => l.finger !== undefined).map((l) => [l.pitch, l.finger!]))
    : new Map([...struck].map(([pitch, s]) => [pitch, s.finger]));
  const colorOf = (midi: number) => litColor.get(midi) ?? PRESSED;
  const whites = keys.filter((k) => !k.black);
  // Tapping a key: pressed on pointer down, released on pointer up or when the pointer leaves it.
  const press = (midi: number) =>
    onPress
      ? {
          onPointerDown: (e: { preventDefault(): void }) => {
            e.preventDefault();
            onPress(midi, true);
          },
          onPointerUp: () => onPress(midi, false),
          onPointerLeave: (e: { buttons: number }) => {
            if (e.buttons !== 0) onPress(midi, false);
          },
          style: { cursor: 'pointer', touchAction: 'none' } as const,
        }
      : {};
  const w = WHITE_W * scale;
  const width = whites.length * w;
  const h = WHITE_H * scale;
  return (
    <svg
      width={fill ? '100%' : width}
      height={fill ? '100%' : h + 2}
      viewBox={`0 0 ${width} ${h + 2}`}
      preserveAspectRatio="xMidYMin meet"
      className="block select-none [&_text]:pointer-events-none"
      role="img"
      aria-label="Keyboard"
    >
      {whites.map((k) => (
        <g key={k.midi}>
          <rect x={k.x * w + 0.5} y={0.5} width={w - 1} height={h} rx={3 * scale} fill={on.has(k.midi) ? colorOf(k.midi) : '#f4f4f2'} stroke="#2a2b30" {...press(k.midi)} />
          {keyLabels?.has(k.midi) ? (
            <text x={k.x * w + w / 2} y={h - 34 * scale} textAnchor="middle" fontSize={Math.max(11, 10 * scale)} fontWeight={700} fill="#55575f" pointerEvents="none">
              {keyLabels.get(k.midi)}
            </text>
          ) : null}
          {on.has(k.midi) && fingerOf.has(k.midi) ? (
            <text x={k.x * w + w / 2} y={h - 22 * scale} textAnchor="middle" fontSize={12 * scale} fontWeight={700} fill="#fff">
              {fingerOf.get(k.midi)}
            </text>
          ) : null}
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
          <g key={k.midi}>
            <rect x={k.x * w} y={0.5} width={w * 0.6} height={BLACK_H * scale} rx={2 * scale} fill={on.has(k.midi) ? colorOf(k.midi) : '#1b1c20'} stroke="#000" {...press(k.midi)} />
            {keyLabels?.has(k.midi) ? (
              <text x={k.x * w + w * 0.3} y={BLACK_H * scale - 24 * scale} textAnchor="middle" fontSize={Math.max(10, 9 * scale)} fontWeight={700} fill="#d4d6dc" pointerEvents="none">
                {keyLabels.get(k.midi)}
              </text>
            ) : null}
            {on.has(k.midi) && fingerOf.has(k.midi) ? (
              <text x={k.x * w + w * 0.3} y={BLACK_H * scale - 8 * scale} textAnchor="middle" fontSize={11 * scale} fontWeight={700} fill="#fff">
                {fingerOf.get(k.midi)}
              </text>
            ) : null}
          </g>
        ))}
    </svg>
  );
}

/** A scrolling box around a `Score` follows the playing: the notes sounding now stay in view. */
export function useScoreFollow(scoreBox: RefObject<HTMLDivElement | null>, beat: number | undefined): void {
  useEffect(() => {
    if (beat === undefined) return;
    const box = scoreBox.current;
    const now = box?.querySelector('.cs-note-on');
    if (!box || !now) return;
    const b = box.getBoundingClientRect();
    const r = now.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - b.height / 3;
  }, [scoreBox, beat]);
}

/** 3D: the hands playing on a 3D keyboard; 2D: the flat keys with the finger numbers, no hands (owner 2026-11-29: "a 2D
 *  vs. 3D toggle"). Shared by Learn and the piano school; `touch`: at least 44 px tall. */
export function HandModeToggle({ threeD, onChange, hands, size }: { threeD: boolean; onChange(threeD: boolean): void; hands: 'hand' | 'hands'; size: 'compact' | 'touch' }) {
  const touch = size === 'touch';
  return (
    <span className={`flex overflow-hidden border border-line ${touch ? 'rounded-[8px] text-[15px]' : 'rounded-[6px] text-[12px]'}`} role="group" aria-label="Keyboard view">
      {(['3D', '2D'] as const).map((label) => (
        <button
          key={label}
          type="button"
          onClick={() => onChange(label === '3D')}
          aria-pressed={(label === '3D') === threeD}
          title={label === '3D' ? `The ${hands} playing on a 3D keyboard` : `Flat keys with the finger numbers, no ${hands}`}
          className={`${touch ? 'min-h-[44px] min-w-[52px] px-3' : 'h-7 px-2'} ${(label === '3D') === threeD ? 'bg-white/15 text-white' : 'text-white/60 hover:text-white'}`}
        >
          {label}
        </button>
      ))}
    </span>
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
  timeSignature,
}: {
  timeSignature: TimeSignature;
  notes: readonly ScoreNote[];
  beats: number;
  songKey: string;
  bpm: number;
  /** The player's position in beats from the passage start (undefined when stopped). */
  beat: number | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const scoreBox = useRef<HTMLDivElement>(null);
  // The right hand's fingers, written above the notes and on the pressed keys.
  const fingered = useMemo(() => {
    const f = fingerRightHand(notes);
    return notes.map((n, i) => (f[i] !== undefined ? { ...n, finger: f[i] } : n));
  }, [notes]);
  // The score follows the playing: the notes sounding now stay in view (the keyboard stays put below).
  useScoreFollow(scoreBox, beat);
  const [full, setFull] = useState(false);
  /** 3D: the hand playing on a 3D keyboard (owner 2026-11-29: "a human hand with fingers playing the melody"); 2D: the
   *  flat keys with the finger numbers, no hand (owner 2026-11-29: "a 2D vs. 3D toggle"). */
  const [hand, setHand] = useState(true);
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
    // Fills the detail window (opened to the whole browser window): the score on top (at most 40 %), the hand below.
    <div ref={ref} className={`flex h-full min-h-0 flex-1 flex-col bg-[#1a1b1e] ${full ? 'h-screen w-screen p-4' : ''}`}>
      <div className="flex justify-end gap-2 px-3 pt-2">
        <HandModeToggle threeD={hand} onChange={setHand} hands="hand" size="compact" />
        <button type="button" onClick={toggle} className="h-7 rounded-[6px] border border-line px-2 text-[12px] text-white/85 hover:border-white/50" title={full ? 'Leave full screen (Esc)' : 'Full screen'}>
          {full ? 'Exit full screen' : '⛶ Full screen'}
        </button>
      </div>
      <div ref={scoreBox} className="mx-auto max-h-[40%] w-full max-w-[1400px] shrink-0 overflow-auto">
        <Score
          notes={fingered}
          beats={beats}
          songKey={songKey}
          bpm={bpm}
          beat={beat}
          timeSignature={timeSignature}
          caption="Play along: the numbers above the notes are the right hand's fingers (1 thumb, 5 little finger); the keys below light up as each note sounds."
        />
      </div>
      {hand ? (
        <div className="min-h-0 flex-1 px-2 pb-3">
          <PianoHand notes={fingered} beat={beat} bpm={bpm} />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-x-auto px-4 pb-5 pt-3">
          <Keyboard notes={fingered} beat={beat} bpm={bpm} scale={1.8} />
        </div>
      )}
    </div>
  );
}

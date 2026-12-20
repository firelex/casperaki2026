import { useEffect, useMemo, useRef, useState } from 'react';

import type { TimeSignature } from '@casperaki/song-schema/time-signature';

import { BASS_TUNING, fretNotes, GUITAR_TUNING } from './fretboard';
import { FretboardScene } from './fretboardScene';
import type { ScoreNote } from './notation';
import { Score } from './Score';
import { TabStrip, type FrettedNote } from './TabStrip';
import { ChordDiagrams } from './ChordDiagrams';
import { chordShapes } from './guitarChords';
import { StrumChart } from './StrumChart';

/** The 3D neck with the notes sounding now pressed (fretboardScene.ts). Fills its container. */
export function Fretboard3D({ notes, kind, beat, bpm }: { notes: readonly FrettedNote[]; kind: 'guitar' | 'bass'; beat: number | undefined; bpm: number }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<FretboardScene | undefined>(undefined);
  useEffect(() => {
    const s = new FretboardScene(canvas.current!);
    scene.current = s;
    const fit = () => {
      const r = box.current!.getBoundingClientRect();
      s.resize(Math.max(1, Math.round(r.width)), Math.max(1, Math.round(r.height)));
    };
    const ro = new ResizeObserver(fit);
    ro.observe(box.current!);
    fit();
    s.start();
    return () => {
      ro.disconnect();
      s.dispose();
      scene.current = undefined;
    };
  }, []);
  const partText = JSON.stringify([notes, kind]);
  useEffect(() => {
    scene.current?.setPart(notes, kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by content, not identity
  }, [partText]);
  useEffect(() => {
    scene.current?.setBeat(beat, bpm, beat !== undefined);
  }, [beat, bpm]);
  return (
    <div ref={box} className="relative h-full w-full">
      <canvas ref={canvas} className="block h-full w-full" aria-label={`The ${kind}'s neck with the notes being played`} />
    </div>
  );
}

/**
 * Learn for guitar and bass (owner 2026-11-29: "add the same education view to the guitar part? And perhaps the
 * bass?"): the part's score (written an octave above the sound, as guitar and bass music is), its tablature, and the
 * neck with the notes sounding now pressed and the fretting fingers. Fills the detail window; full screen on request.
 */
export function FretboardLearnView({
  notes,
  beats,
  songKey,
  bpm,
  beat,
  kind,
  chordsByBar,
  timeSignature,
}: {
  timeSignature: TimeSignature;
  notes: readonly ScoreNote[];
  beats: number;
  songKey: string;
  bpm: number;
  beat: number | undefined;
  kind: 'guitar' | 'bass';
  /** The section's chords (one list per bar): the guitar's score is chord names over its strums. */
  chordsByBar: readonly (readonly string[])[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === ref.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const tuning = kind === 'bass' ? BASS_TUNING : GUITAR_TUNING;
  const fretted = useMemo<FrettedNote[]>(() => {
    const pos = fretNotes(notes, tuning);
    return notes.map((n, i) => ({ start: n.start, length: n.length, pos: pos[i] }));
  }, [notes, tuning]);
  // Written an octave above the sound; no lyrics.
  const written = useMemo(() => notes.map((n) => ({ pitch: n.pitch + 12, start: n.start, length: n.length })), [notes]);
  const unplayable = fretted.filter((n) => !n.pos).length;
  return (
    <div ref={ref} className={`flex h-full min-h-0 flex-1 flex-col bg-[#1a1b1e] ${full ? 'h-screen w-screen p-4' : ''}`}>
      <div className="flex items-center justify-end gap-3 px-3 pt-2 text-[12px] text-white/55">
        {unplayable > 0 ? <span>{unplayable} note{unplayable === 1 ? '' : 's'} out of the {kind}&apos;s reach (no position)</span> : null}
        <button
          type="button"
          onClick={() => (document.fullscreenElement ? void document.exitFullscreen() : void ref.current?.requestFullscreen())}
          className="h-7 rounded-[6px] border border-line px-2 text-[12px] text-white/85 hover:border-white/50"
          title={full ? 'Leave full screen (Esc)' : 'Full screen'}
        >
          {full ? 'Exit full screen' : '⛶ Full screen'}
        </button>
      </div>
      <div className="mx-auto max-h-[45%] w-full max-w-[1400px] shrink-0 overflow-auto">
        {kind === 'guitar' ? (
          <>
            <GuitarChordChart notes={notes} chordsByBar={chordsByBar} beats={beats} beat={beat} timeSignature={timeSignature} />
            <p className="mx-4 mb-1 text-[11px] text-white/45">
              Above: the chord names, a slash for each strum (the line after it as long as it rings) and the chords as tablature (a line per string, the highest at the top). Below: each chord&apos;s shape (the strings, lowest on the left; the fretting finger on each dot, o an open string, x one not played) and the neck.
            </p>
          </>
        ) : (
          <>
            <Score
              notes={written}
              beats={beats}
              songKey={songKey}
              bpm={bpm}
              beat={beat}
              timeSignature={timeSignature}
              caption={`Written an octave above the sound, as ${kind} music is. Below: the tablature (a line per string, the highest at the top; the numbers are frets) and the neck, the notes playing now pressed with the fretting finger (1 index to 4 little finger, 0 an open string).`}
            />
            <TabStrip notes={fretted} strings={tuning.length} beats={beats} beat={beat} timeSignature={timeSignature} />
          </>
        )}
      </div>
      <div className="min-h-0 flex-1 px-2 pb-3">
        <Fretboard3D notes={fretted} kind={kind} beat={beat} bpm={bpm} />
      </div>
    </div>
  );
}

/** The guitar's chart: the strum chart and the chord diagrams (Learn, and the guitar's Score view: owner 2026-11-29,
 *  the engraved slashes were "meaningless" next to it). */
export function GuitarChordChart({ notes, chordsByBar, beats, beat, timeSignature }: { notes: readonly ScoreNote[]; chordsByBar: readonly (readonly string[])[]; beats: number; beat: number | undefined; timeSignature: TimeSignature }) {
  const positions = useMemo(() => fretNotes(notes, GUITAR_TUNING), [notes]);
  const shapes = useMemo(() => chordShapes(notes, positions, chordsByBar, timeSignature, GUITAR_TUNING.length), [notes, positions, chordsByBar, timeSignature]);
  return (
    <>
      <StrumChart notes={notes} positions={positions} chordsByBar={chordsByBar} strings={GUITAR_TUNING.length} beats={beats} beat={beat} timeSignature={timeSignature} />
      <ChordDiagrams shapes={shapes} beat={beat} />
    </>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';

import { beatsPerBar, type TimeSignature } from '@casperaki/song-schema/time-signature';

import { DrumKit3D } from './DrumKit3D';
import { drumHitsOfBar, drumsToAbc, stickDrums } from './drumNotation';
import { Score } from './Score';

/**
 * Learn for drums (owner 2026-11-29: "a similar 3D visualization and score for drums"): the bar the preview loops as
 * kit notation with the sticking (R and L over the hits) and, below, the kit with the sticks playing it. Fills the
 * detail window; full screen on request.
 */
export function DrumLearnView({ pattern, bpm, beat, timeSignature }: { pattern: ReadonlyMap<number, ReadonlySet<number>>; bpm: number; beat: number | undefined; timeSignature: TimeSignature }) {
  const ref = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === ref.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const hits = useMemo(() => drumHitsOfBar(pattern), [pattern]);
  const sticking = useMemo(() => stickDrums(hits), [hits]);
  const abc = useMemo(() => drumsToAbc(hits, sticking, { bpm, timeSignature }), [hits, sticking, bpm, timeSignature]);
  // The preview loops the one bar: the position within it.
  const barBeats = beatsPerBar(timeSignature);
  const inBar = beat === undefined ? undefined : ((beat % barBeats) + barBeats) % barBeats;
  return (
    <div ref={ref} className={`flex h-full min-h-0 flex-1 flex-col bg-[#1a1b1e] ${full ? 'h-screen w-screen p-4' : ''}`}>
      <div className="flex justify-end px-3 pt-2">
        <button
          type="button"
          onClick={() => (document.fullscreenElement ? void document.exitFullscreen() : void ref.current?.requestFullscreen())}
          className="h-7 rounded-[6px] border border-line px-2 text-[12px] text-white/85 hover:border-white/50"
          title={full ? 'Leave full screen (Esc)' : 'Full screen'}
        >
          {full ? 'Exit full screen' : '⛶ Full screen'}
        </button>
      </div>
      <div className="mx-auto max-h-[40%] w-full max-w-[1100px] shrink-0 overflow-auto">
        <Score
          abc={abc}
          notes={[]}
          beats={barBeats}
          songKey="C"
          bpm={bpm}
          timeSignature={timeSignature}
          beat={inBar}
          caption="Play along: R and L over the hits are the hands (the kick is the right foot); x noteheads are cymbals and the hi-hat, the kick sits in the bottom space, the snare in the middle."
        />
      </div>
      <div className="min-h-0 flex-1 px-2 pb-3">
        {hits.length > 0 ? <DrumKit3D hits={hits} sticking={sticking} beat={inBar} bpm={bpm} /> : <p className="px-5 py-10 text-[14px] text-white/55">This bar has no hits.</p>}
      </div>
    </div>
  );
}

/** Drums' score alone: the bar as kit notation with the sticking, following the player. */
export function DrumScore({ pattern, bpm, beat, timeSignature }: { pattern: ReadonlyMap<number, ReadonlySet<number>>; bpm: number; beat: number | undefined; timeSignature: TimeSignature }) {
  const hits = useMemo(() => drumHitsOfBar(pattern), [pattern]);
  const abc = useMemo(() => drumsToAbc(hits, stickDrums(hits), { bpm, timeSignature }), [hits, bpm, timeSignature]);
  const barBeats = beatsPerBar(timeSignature);
  const inBar = beat === undefined ? undefined : ((beat % barBeats) + barBeats) % barBeats;
  return (
    <Score
      abc={abc}
      notes={[]}
      beats={barBeats}
      songKey="C"
      bpm={bpm}
      timeSignature={timeSignature}
      beat={inBar}
      caption="The bar the drums repeat, as kit notation: R and L over the hits are the hands (the kick is the right foot); x noteheads are cymbals and the hi-hat."
    />
  );
}

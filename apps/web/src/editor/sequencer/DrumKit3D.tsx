import { useEffect, useRef } from 'react';

import { DrumKitScene } from './drumKitScene';
import type { DrumHit, Sticking } from './drumNotation';

/** Learn for drums: the 3D kit with the sticks playing the bar (drumKitScene.ts). Fills its container. */
export function DrumKit3D({ hits, sticking, beat, bpm, loopBeats = 4 }: { hits: readonly DrumHit[]; sticking: readonly Sticking[]; beat: number | undefined; bpm: number; loopBeats?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<DrumKitScene | undefined>(undefined);

  useEffect(() => {
    const s = new DrumKitScene(canvas.current!);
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

  // The bar is set again only when it really changes.
  const barText = JSON.stringify([hits, sticking, loopBeats]);
  useEffect(() => {
    scene.current?.setBar(hits, sticking, loopBeats);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by content, not identity
  }, [barText]);

  useEffect(() => {
    scene.current?.setBeat(beat, bpm, beat !== undefined);
  }, [beat, bpm]);

  return (
    <div ref={box} className="relative h-full w-full">
      <canvas ref={canvas} className="block h-full w-full" aria-label="A drum kit playing the bar, two sticks and the kick pedal" />
    </div>
  );
}

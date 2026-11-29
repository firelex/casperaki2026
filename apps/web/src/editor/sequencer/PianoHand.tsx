import { useEffect, useRef, useState } from 'react';

import { wideKeyboardRange } from './keyboard';
import type { FingeredNote } from './pianoHandMotion';
import { PianoHandScene } from './pianoHandScene';

/** The hand model (public/hands, MIT: public/hands/LICENSE.md). */
const HAND_URL = '/hands/right.glb';

/** The learn view's 3D keyboard with the right hand playing the part (pianoHandScene.ts). */
/** Fills its container. */
export function PianoHand({ notes, beat, bpm }: { notes: readonly FingeredNote[]; beat: number | undefined; bpm: number }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<PianoHandScene | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const s = new PianoHandScene(canvas.current!);
    scene.current = s;
    const fit = () => {
      const r = box.current!.getBoundingClientRect();
      s.resize(Math.max(1, Math.round(r.width)), Math.max(1, Math.round(r.height)));
    };
    const ro = new ResizeObserver(fit);
    ro.observe(box.current!);
    fit();
    let alive = true;
    s.load({ handUrl: HAND_URL })
      .then(() => {
        if (!alive) return;
        setReady(true);
        s.start();
      })
      .catch((err: unknown) => alive && setError(`The hand could not be loaded: ${err instanceof Error ? err.message : String(err)}`));
    return () => {
      alive = false;
      ro.disconnect();
      s.dispose();
      scene.current = undefined;
    };
  }, []);

  // The keyboard is built again only when the notes really change (the same notes handed in again leave it alone).
  const notesText = JSON.stringify(notes);
  useEffect(() => {
    if (!ready || notes.length === 0) return;
    scene.current!.setNotes(notes, wideKeyboardRange(notes.map((n) => n.pitch)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by content, not identity
  }, [ready, notesText]);

  useEffect(() => {
    scene.current?.setBeat(beat, bpm, beat !== undefined);
  }, [beat, bpm]);

  return (
    <div ref={box} className="relative h-full w-full">
      <canvas ref={canvas} className="block h-full w-full" aria-label="A right hand playing the part on a keyboard" />
      {error ? (
        <p className="absolute inset-0 flex items-center justify-center text-[13px] text-err" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

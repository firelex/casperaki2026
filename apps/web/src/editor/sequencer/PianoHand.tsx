import { useEffect, useRef, useState } from 'react';

import { middleCKeyboardRange, wideKeyboardRange } from './keyboard';
import type { FingeredNote } from './pianoHandMotion';
import { PianoHandScene } from './pianoHandScene';

/** The hand models (public/hands, MIT: public/hands/LICENSE.md). */
const RIGHT_URL = '/hands/right.glb';
const LEFT_URL = '/hands/left.glb';

/** The learn view's 3D keyboard with the right hand playing the part (pianoHandScene.ts); the left hand joins when some
 *  note is the left hand's (the piano school). Fills its container. */
export function PianoHand({
  notes,
  beat,
  bpm,
  middleC = false,
}: {
  notes: readonly FingeredNote[];
  beat: number | undefined;
  bpm: number;
  /** Middle C in the centre, a symmetric range around it (the piano school); else the wide range around the notes. */
  middleC?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const scene = useRef<PianoHandScene | undefined>(undefined);
  // The scene whose hands have loaded: when the hands change (one hand to two), a new scene is made and the notes wait
  // for it (in that same render `ready` is still the old scene's).
  const loaded = useRef<PianoHandScene | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const twoHands = notes.some((n) => n.hand === 'left');

  useEffect(() => {
    setReady(false);
    setError(undefined);
    // A canvas per scene: the old scene gives its GPU context back (forceContextLoss), which a reused canvas could not
    // get again.
    const canvas = document.createElement('canvas');
    canvas.className = 'block h-full w-full';
    canvas.setAttribute('aria-label', twoHands ? 'Two hands playing the part on a keyboard' : 'A right hand playing the part on a keyboard');
    box.current!.prepend(canvas);
    const s = new PianoHandScene(canvas);
    scene.current = s;
    const fit = () => {
      const r = box.current!.getBoundingClientRect();
      s.resize(Math.max(1, Math.round(r.width)), Math.max(1, Math.round(r.height)));
    };
    const ro = new ResizeObserver(fit);
    ro.observe(box.current!);
    fit();
    let alive = true;
    s.load({ handUrls: twoHands ? { right: RIGHT_URL, left: LEFT_URL } : { right: RIGHT_URL } })
      .then(() => {
        if (!alive) return;
        loaded.current = s;
        setReady(true);
        s.start();
      })
      .catch((err: unknown) => alive && setError(`The ${twoHands ? 'hands' : 'hand'} could not be loaded: ${err instanceof Error ? err.message : String(err)}`));
    return () => {
      alive = false;
      ro.disconnect();
      s.dispose();
      canvas.remove();
      scene.current = undefined;
    };
  }, [twoHands]);

  // The keyboard is built again only when the notes really change (the same notes handed in again leave it alone).
  const notesText = JSON.stringify(notes);
  useEffect(() => {
    const s = scene.current;
    if (!ready || notes.length === 0 || !s || loaded.current !== s) return;
    const pitches = notes.map((n) => n.pitch);
    s.setNotes(notes, middleC ? middleCKeyboardRange(pitches) : wideKeyboardRange(pitches));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by content, not identity
  }, [ready, notesText, middleC]);

  useEffect(() => {
    scene.current?.setBeat(beat, bpm, beat !== undefined);
  }, [beat, bpm]);

  return (
    <div ref={box} className="relative h-full w-full">
      {error ? (
        <p className="absolute inset-0 flex items-center justify-center text-[13px] text-err" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

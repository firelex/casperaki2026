// A children's song in 3/4 or 6/8 whose melody bank has nothing to offer (task 20, fix round 1): every one of the
// chooser's CHILDREN_DRAWS draws finds no melody, and New melody and Write melody end in the typed refusal (409
// no_other_melody), not a failure. The real shapes are emptied (metre-melody.ts metreShapes gives none while `bank.empty`
// is set), so chooseMelody itself runs all its draws.
import { describe, expect, it, vi } from 'vitest';

import { freshGenerateParams, newMelody, orchestrate, sungSections, TrackEditError, writeMelody } from '../src/index.js';

const bank = vi.hoisted(() => ({ empty: false, calls: 0 }));
vi.mock('../src/vocals/catchy/metre-melody.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/vocals/catchy/metre-melody.js')>();
  return {
    ...real,
    metreShapes: (...args: Parameters<typeof real.metreShapes>) => {
      if (!bank.empty) return real.metreShapes(...args);
      bank.calls++;
      return [];
    },
  };
});

function refusal(fn: () => unknown): TrackEditError {
  bank.empty = true;
  bank.calls = 0;
  try {
    fn();
  } catch (err) {
    return err as TrackEditError;
  } finally {
    bank.empty = false;
  }
  throw new Error('the edit found a melody in an empty bank');
}

describe("a children's 3/4 or 6/8 song with an empty melody bank", () => {
  for (const ts of ['3/4', '6/8'] as const) {
    it(`${ts}: New melody and Write melody run all 50 draws and are refused (409 no_other_melody)`, () => {
      const song = orchestrate(freshGenerateParams({ genre: 'children', key: 'C', bpm: 100, seed: `refusal-${ts}`, timeSignature: ts }));
      const type = sungSections(song)[0]!.type;
      const started = performance.now();
      const err = refusal(() => newMelody(song, type));
      const ms = performance.now() - started;
      expect(err).toBeInstanceOf(TrackEditError);
      expect(err.status).toBe(409);
      expect(err.code).toBe('no_other_melody');
      expect(err.message).toBe(`No other ${type} melody fits this song.`);
      // every draw asked for shapes (one call a draw)
      expect(bank.calls).toBe(50);
      console.log(`${ts}: 50 empty draws of New melody took ${Math.round(ms)} ms`);
      const written = refusal(() => writeMelody(writeMelody(song)));
      expect(written).toBeInstanceOf(TrackEditError);
      expect(written.status).toBe(409);
      expect(written.code).toBe('no_other_melody');
    });
  }
});

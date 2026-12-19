// A 3/4 song through the C++ engine (task 12 of docs/superpowers/plans/2026-12-19-three-four-six-eight): the piano
// school's 3/4 exercise (pianoExerciseSong, meter 3) is a real three-four song, so the engine lays its notes on bars of
// 3 beats. Runs the engine's native resolver, apps/web/wasm/engine/build/casperaki_resolve (build it with
// `cmake --build apps/web/wasm/engine/build --target casperaki_resolve`).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { pianoExerciseSong } from '@casperaki/arrangement';

import { toEngineFixture } from '../src/index.js';

const RESOLVE_BIN = fileURLToPath(new URL('../../../apps/web/wasm/engine/build/casperaki_resolve', import.meta.url));

type Resolved = {
  lengthSec: number;
  tracks: Array<{ name: string; clips: Array<{ startSec: number; endSec: number; notes?: Array<{ n: number; startBeat: number; lenBeats: number; vel: number }> }> }>;
};

function resolve(song: Parameters<typeof toEngineFixture>[0]): Resolved {
  if (!existsSync(RESOLVE_BIN)) throw new Error(`missing ${RESOLVE_BIN}; build it: cmake --build apps/web/wasm/engine/build --target casperaki_resolve`);
  const fixture = toEngineFixture(song, { brainHash: 'abcd1234'.repeat(8), generatorParams: { genre: 'ballad', key: 'C', bpm: 90, seed: 'piano-school' } });
  const dir = mkdtempSync(join(tmpdir(), 'metre-engine-'));
  try {
    const fx = join(dir, 'fixture');
    mkdirSync(fx);
    writeFileSync(join(fx, 'song.json'), JSON.stringify(fixture.songJson));
    for (const inst of fixture.instruments) writeFileSync(join(fx, inst.filename), JSON.stringify(inst.json));
    return JSON.parse(execFileSync(RESOLVE_BIN, [fx], { encoding: 'utf8', maxBuffer: 1e9 })) as Resolved;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('the piano school\'s 3/4 exercise in the engine', () => {
  it('plays on bars of 3 beats: a note in bar 2 starts at beat 3, one in bar 3 at beat 7 (6 + 1)', () => {
    const { song } = pianoExerciseSong({
      bpm: 90,
      meter: 3,
      notes: [
        { pitch: 60, start: 0, length: 3 },
        { pitch: 62, start: 3, length: 3 },
        { pitch: 64, start: 7, length: 1 },
      ],
    });
    const ev = resolve(song);
    const secPerBeat = 60 / 90;
    expect(ev.lengthSec).toBeCloseTo(3 * 3 * secPerBeat, 9);
    const notes = ev.tracks.flatMap((t) => t.clips.flatMap((c) => c.notes ?? [])).sort((a, b) => a.startBeat - b.startBeat);
    expect(notes.map((n) => n.n)).toEqual([60, 62, 64]);
    // each note may start up to 10 ms early or late (the engine's humanized timing): 0.015 beats at 90 bpm
    for (const [i, want] of [0, 3, 7].entries()) expect(Math.abs(notes[i]!.startBeat - want), `note ${i}`).toBeLessThan(0.02);
    expect(notes.map((n) => n.lenBeats)).toEqual([3, 3, 1]);
    for (const t of ev.tracks) for (const c of t.clips) expect(c.endSec - c.startSec).toBeCloseTo(9 * secPerBeat, 9);
  });
});

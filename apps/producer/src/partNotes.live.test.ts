// Live (TEST_SET=live, against the test brain, scripts/test-brain.sh): the piano roll shows a part's notes from the
// TypeScript resolver (song-schema partNotesOf); the engine plays its own resolver's notes (the WASM engine-resolve
// module the Studio loads). Over every part of "Nobody knows" that the roll shows as notes, both must give the same
// notes: the same times and lengths, and the same pitches up to the one octave shift the track plays at (final review
// minor 5). Needs PRODUCER_BRAIN_URL and the web app's public/wasm/engine-resolve.{js,wasm}.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

import { describe, expect, it } from 'vitest';
import { parseSong, type Song } from '@casperaki/song-schema';
import { editablePart } from '@casperaki/song-schema/part-notes';

import { patternSong } from '../../web/src/editor/sequencer/preview';
import { demoCookie } from './brainClient.js';
import { required } from './config.js';
import { GATEWAY_HEADER } from './studio.js';

/** "Nobody knows", the demo account's finished song (its project id). */
const NOBODY_KNOWS = 'bedec9e1c9f98954';
const WASM = new URL('../../web/public/wasm/', import.meta.url).pathname;
/** How far the engine's humanized timing may move a note's start or end, in beats (it moves them up to about 0.02). */
const HUMANIZE = 0.04;

interface ResolveModule {
  StringList: new () => { push_back(s: string): void; delete(): void };
  resolveSong(song: string, insts: { push_back(s: string): void }): string;
}

async function loadResolver(): Promise<ResolveModule> {
  const g = globalThis as { require?: unknown; createResolveEngine?: (o: object) => Promise<ResolveModule> };
  // An emscripten classic script: in Node it reads its files with require.
  g.require = createRequire(import.meta.url);
  vm.runInThisContext(readFileSync(`${WASM}engine-resolve.js`, 'utf8'));
  if (g.createResolveEngine === undefined) throw new Error('engine-resolve.js defined no createResolveEngine');
  return g.createResolveEngine({ wasmBinary: readFileSync(`${WASM}engine-resolve.wasm`), locateFile: (p: string) => `${WASM}${p}` });
}

/** The engine's notes (beats from the song start, MIDI pitch) for a lowered song, as resolveNotes.ts reads them. */
function engineNotes(m: ResolveModule, payload: { song: string; insts: string[] }): { start: number; length: number; pitch: number }[] {
  const insts = new m.StringList();
  try {
    for (const t of payload.insts) insts.push_back(t);
    const out = JSON.parse(m.resolveSong(payload.song, insts)) as { tracks: { clips: { type: string; startSec: number; notes?: { n: number; startBeat: number; lenBeats: number }[] }[] }[] };
    const tempo = (JSON.parse(payload.song) as { tempo: number }).tempo;
    return out.tracks.flatMap((t) =>
      t.clips.flatMap((c) => (c.type === 'midi' && c.notes ? c.notes.map((n) => ({ start: (c.startSec * tempo) / 60 + n.startBeat, length: n.lenBeats, pitch: n.n })) : [])),
    );
  } finally {
    insts.delete();
  }
}

describe('the piano roll and the engine', () => {
  it('give the same notes for every part of "Nobody knows" the roll shows as notes', async () => {
    const brainUrl = required(process.env, 'PRODUCER_BRAIN_URL');
    const cookie = await demoCookie(brainUrl);
    const call = async (method: 'GET' | 'POST', path: string, body?: unknown) => {
      const res = await fetch(new URL(path, brainUrl), {
        method,
        headers: { cookie, ...GATEWAY_HEADER, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (res.status !== 200) throw new Error(`${method} ${path} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
      return res.json() as Promise<any>;
    };
    const list = (await call('GET', '/api/songs')) as { projects: { id: string; projectId: string }[] };
    const project = list.projects.find((p) => p.projectId === NOBODY_KNOWS);
    if (project === undefined) throw new Error(`The demo account has no project ${NOBODY_KNOWS}`);
    const song: Song = parseSong(((await call('GET', `/api/songs/${project.id}`)) as { song: unknown }).song);
    const m = await loadResolver();

    let compared = 0;
    const problems: string[] = [];
    for (const def of song.instrumentDefinitions) {
      for (const seg of song.songStructure) {
        if (song.arrangement[seg.name]?.instruments?.[def.name] !== true) continue;
        const view = editablePart(song, def.name, seg.name);
        if (view === undefined || 'readOnly' in view) continue;
        const payload = (await call('POST', '/api/playback', { song: patternSong(song, seg.name, def.name) })) as { song: string; insts: string[] };
        const engine = engineNotes(m, payload);
        const roll = view.notes;
        const where = `${def.name} in ${seg.name}`;
        compared++;
        if (engine.length !== roll.length) {
          problems.push(`${where}: the engine plays ${engine.length} notes, the roll shows ${roll.length}`);
          continue;
        }
        // The engine humanizes each note's time a little (and its length with it): a roll note is matched to the engine
        // note at its time within HUMANIZE, at its pitch up to the track's one octave shift.
        const unmatched = (shift: number) => {
          const left = [...engine];
          return roll.filter((r) => {
            const i = left.findIndex((e) => e.pitch === r.midi + shift && Math.abs(e.start - r.start) <= HUMANIZE && Math.abs(e.start + e.length - (r.start + r.duration)) <= HUMANIZE);
            if (i < 0) return true;
            left.splice(i, 1);
            return false;
          });
        };
        const best = [-36, -24, -12, 0, 12, 24, 36].map((shift) => ({ shift, missing: unmatched(shift) })).sort((x, y) => x.missing.length - y.missing.length)[0]!;
        for (const r of best.missing.slice(0, 5)) {
          problems.push(`${where}: the roll's note ${r.midi} at beat ${r.start} for ${r.duration} is not played by the engine (octave shift ${best.shift})`);
        }
        if (best.missing.length > 5) problems.push(`${where}: and ${best.missing.length - 5} more notes`);
      }
    }
    expect(compared).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  }, 900_000);
});

// The Tracktion edit (the producer's DAW export, casperaki.zip) of a 3/4 and a 6/8 song
// (docs/superpowers/plans/2026-12-19-three-four-six-eight.md, Task 13).
//
// Lowers the metre fixtures as the brain does (emit-brain-roundtrip), runs the Tracktion harness
// (native/build/.../casperaki_spike, built from apps/native-engine) and reads the edit it saves:
//   - the time signature at bar 1 is the song's (3/4, 6/8);
//   - each section lasts its bars x 3 quarter notes, the same seconds as the browser render;
//   - Tracktion counts 6/8 in eighth notes (its beat is the time signature's denominator), so a 6/8 bar is 6
//     Tracktion beats: the Keys play a chord a pulse at Tracktion beats 0, 3, 6, ... (song beats 0, 1.5, 3, ...);
//   - the drum step clips are 24 steps a bar, each a 32nd note.
//
// The harness writes its edit into the JUCE temp folder (~/.config/CasperakiSpike/Temporary/casperaki); do not run
// this beside another casperaki_spike run.

import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const REPO = resolve(ROOT, '../..');
const BIN = resolve(ROOT, 'native/build/casperaki_spike_artefacts/Debug/casperaki_spike');
const FIXTURES = resolve(REPO, 'packages/song-schema/test/fixtures/metre');
const EDIT = join(homedir(), '.config/CasperakiSpike/Temporary/casperaki/edit.trkedit');
const PORT = 8197;

if (!existsSync(BIN)) {
  throw new Error(
    `metre-edit.spec needs the Tracktion harness ${BIN}; build it with ` +
      '`cmake --build apps/engine-spike/native/build --target casperaki_spike -j16`',
  );
}

interface Exported {
  edit: string;
}

let stub: ChildProcess;
const work = mkdtempSync(join(tmpdir(), 'metre-edit-'));
const exported: Record<string, Exported> = {};

// Lower a fixture as the brain does into <work>/<name>; `edit` may change the lowered song.json.
function lower(fixture: string, name: string, edit?: (song: any) => void) {
  const out = join(work, name);
  const env = { ...process.env, BRAIN_SONG_FILE: join(FIXTURES, `${fixture}.json`), OUT_DIR: out, BRAIN_OUT_DIR: out };
  delete env.CASPERAKI_SAMPLE_LIBRARY_ROOT; // the edit's timing does not depend on the samples
  execFileSync(process.execPath, [resolve(ROOT, 'scripts/emit-brain-roundtrip.mjs')], { cwd: resolve(REPO, 'apps/brain'), env, stdio: 'pipe' });
  execFileSync(process.execPath, [resolve(ROOT, 'scripts/prestage-samples.mjs')], { cwd: REPO, env, stdio: 'pipe' });
  if (edit) {
    const song = JSON.parse(readFileSync(join(out, 'song.json'), 'utf8'));
    edit(song);
    writeFileSync(join(out, 'song.json'), JSON.stringify(song));
  }
  return { out, env };
}

function runHarness(out: string, env: NodeJS.ProcessEnv) {
  rmSync(EDIT, { force: true });
  return spawnSync(BIN, [out, `http://127.0.0.1:${PORT}`, join(out, 'out.wav')], {
    cwd: ROOT,
    env: { ...env, SPIKE_RENDER_TIMEOUT_SECS: '300', CASPERAKI_VST3_DIR: '' },
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
}

function exportEdit(fixture: string): Exported {
  const { out, env } = lower(fixture, fixture);
  const run = runHarness(out, env);
  if (run.status !== 0) throw new Error(`casperaki_spike exited ${run.status} on ${fixture}:\n${run.stderr.slice(-4000)}`);
  if (/Error processing segment/.test(run.stdout)) {
    throw new Error(`casperaki_spike skipped a segment on ${fixture}:\n${run.stdout.match(/.*Error processing segment.*/g)!.join('\n')}`);
  }
  return { edit: readFileSync(EDIT, 'utf8') };
}

function attrs(tag: string): Record<string, string> {
  return Object.fromEntries([...tag.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
}

function arrangerClips(edit: string) {
  return [...edit.matchAll(/<ARRANGERCLIP [^>]*>/g)].map((m) => {
    const a = attrs(m[0]);
    return { name: a.name, start: Number(a.start), length: Number(a.length) };
  });
}

// Note starts (Tracktion beats) and velocities of a track's first MIDI clip.
function firstClipNotes(edit: string, track: string) {
  const at = edit.indexOf(`<TRACK id="`);
  const trackAt = edit.indexOf(`name="${track}">`, at);
  if (trackAt < 0) throw new Error(`the edit has no track ${track}`);
  const clip = edit.slice(edit.indexOf('<MIDICLIP', trackAt), edit.indexOf('</MIDICLIP>', trackAt));
  return [...clip.matchAll(/<NOTE [^>]*>/g)].map((m) => {
    const a = attrs(m[0]);
    return { b: Number(a.b), v: Number(a.v) };
  });
}

function drumPatterns(edit: string) {
  return [...edit.matchAll(/<PATTERN numNotes="(\d+)" noteLength="([^"]+)"/g)].map((m) => ({
    numNotes: Number(m[1]),
    noteLength: Number(m[2]),
  }));
}

beforeAll(() => {
  stub = spawn(process.execPath, [resolve(ROOT, 'scripts/sample-stub-server.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
  spawnSync('sleep', ['1']);
  exported.jig = exportEdit('jig-6-8');
  exported.waltz = exportEdit('waltz-3-4');
}, 600_000);

afterAll(() => {
  stub?.kill();
  rmSync(work, { recursive: true, force: true });
});

describe('the Tracktion edit of a 6/8 song (the jig, 120 bpm, two 4-bar sections)', () => {
  it('sets 6/8 at bar 1 and keeps the tempo in quarter notes', () => {
    expect(exported.jig.edit).toMatch(/<TIMESIG numerator="6" denominator="8" startBeat="0.0"\/>/);
    expect(exported.jig.edit).toMatch(/<TEMPO startBeat="0.0" bpm="120.0" curve="0.0"\/>/);
  });

  it('makes every section 4 bars of 3 quarter notes: 6 s each, 12 s in all, as the browser render', () => {
    expect(arrangerClips(exported.jig.edit)).toEqual([
      { name: 'verse1', start: 0, length: 6 },
      { name: 'chorus1', start: 6, length: 6 },
    ]);
  });

  it('plays a Keys chord a dotted quarter (3 Tracktion eighth beats), the bar line loud, the second pulse less', () => {
    const notes = firstClipNotes(exported.jig.edit, 'Keys');
    const starts = [...new Set(notes.map((n) => n.b))];
    expect(starts).toEqual([0, 3, 6, 9, 12, 15, 18, 21]);
    for (const n of notes) expect(n.v).toBe(n.b % 6 === 0 ? 114 : 88);
  });

  it('writes drum step clips of 24 steps a bar, each a 32nd note (a quarter of an eighth beat)', () => {
    const patterns = drumPatterns(exported.jig.edit);
    expect(patterns.length).toBeGreaterThan(0);
    for (const p of patterns) expect(p).toEqual({ numNotes: 96, noteLength: 0.25 });
  });
});

describe('the Tracktion edit of a 3/4 song (the waltz, 96 bpm, two 4-bar sections)', () => {
  it('sets 3/4 at bar 1', () => {
    expect(exported.waltz.edit).toMatch(/<TIMESIG numerator="3" denominator="4" startBeat="0.0"\/>/);
    expect(exported.waltz.edit).toMatch(/<TEMPO startBeat="0.0" bpm="96.0" curve="0.0"\/>/);
  });

  it('makes every section 4 bars of 3 beats: 7.5 s each, 15 s in all, as the browser render', () => {
    expect(arrangerClips(exported.waltz.edit)).toEqual([
      { name: 'verse1', start: 0, length: 7.5 },
      { name: 'chorus1', start: 7.5, length: 7.5 },
    ]);
  });

  it('plays the Keys bar after bar every 3 beats, the bar line loud and beats 2 and 3 soft', () => {
    const notes = firstClipNotes(exported.waltz.edit, 'Keys');
    expect(notes.filter((n) => n.v === 114).map((n) => n.b)).toEqual([0, 3, 6, 9]);
    for (const n of notes) expect(n.v).toBe(n.b % 3 === 0 ? 114 : 63);
  });

  it('writes drum step clips of 24 steps a bar, each a 32nd note', () => {
    const patterns = drumPatterns(exported.waltz.edit);
    expect(patterns.length).toBeGreaterThan(0);
    for (const p of patterns) expect(p).toEqual({ numNotes: 96, noteLength: 0.125 });
  });
});

describe('a 6/8 song the Tracktion engine cannot play', () => {
  it('is refused before any segment is built when a bar has other than 2 chords', () => {
    const { out, env } = lower('jig-6-8', 'jig-three-chords', (song) => {
      song.structure[0].bars[1].chords = ['G', 'C', 'D'];
    });
    const run = runHarness(out, env);
    expect(run.status).toBe(3);
    expect(run.stderr).toContain('a 6/8 bar needs 2 chords, verse1 bar 2 has 3');
  }, 120_000);
});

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
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const REPO = resolve(ROOT, '../..');
const BIN = resolve(ROOT, 'native/build/casperaki_spike_artefacts/Debug/casperaki_spike');
const FIXTURES = resolve(REPO, 'packages/song-schema/test/fixtures/metre');
// This spec's own data: a strumming guitar and a snare roll instrument, taken from a lowered 4/4 song.
const VARIANT = resolve(HERE, 'fixtures/metre-variant');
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

// Lower a fixture as the brain does into <work>/<name>; `edit` may change the lowered song.json, `extraInstruments`
// adds instrument files (inst-<n>.json name -> source file).
function lower(fixture: string, name: string, edit?: (song: any) => void, extraInstruments: Record<string, string> = {}) {
  const out = join(work, name);
  const env = { ...process.env, BRAIN_SONG_FILE: join(FIXTURES, `${fixture}.json`), OUT_DIR: out, BRAIN_OUT_DIR: out };
  delete env.CASPERAKI_SAMPLE_LIBRARY_ROOT; // the edit's timing does not depend on the samples
  execFileSync(process.execPath, [resolve(ROOT, 'scripts/emit-brain-roundtrip.mjs')], { cwd: resolve(REPO, 'apps/brain'), env, stdio: 'pipe' });
  if (edit) {
    const song = JSON.parse(readFileSync(join(out, 'song.json'), 'utf8'));
    edit(song);
    writeFileSync(join(out, 'song.json'), JSON.stringify(song));
  }
  for (const [file, source] of Object.entries(extraInstruments)) copyFileSync(source, join(out, file));
  execFileSync(process.execPath, [resolve(ROOT, 'scripts/prestage-samples.mjs')], { cwd: REPO, env, stdio: 'pipe' });
  return { out, env };
}

// Wait until the stub sample server answers on PORT.
async function waitForPort(timeoutMs: number) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const ok = await new Promise<boolean>((done) => {
      const socket = connect(PORT, '127.0.0.1');
      socket.once('connect', () => { socket.destroy(); done(true); });
      socket.once('error', () => { socket.destroy(); done(false); });
    });
    if (ok) return;
    if (Date.now() > until) throw new Error(`the stub sample server did not answer on port ${PORT} within ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 100));
  }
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

function exportEdit(fixture: string, name = fixture, edit?: (song: any) => void, extraInstruments?: Record<string, string>): Exported {
  const { out, env } = lower(fixture, name, edit, extraInstruments);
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

// The jig with more of the engine in play: every drum lane of verse1 on the fine grid (144 steps a bar) with a
// legacy-grid kick fill at its end, a strumming guitar (chord strums on each pulse and a fret-noise fx), and a one-bar
// snare roll in chorus1's last bar. Chords the guitar's strum samples lack become G.
const STRUM_CHORDS = new Set(['Am', 'C', 'D', 'Dm', 'E', 'F', 'G']);
function jigVariant(song: any) {
  for (const segment of song.structure) {
    for (const bar of segment.bars) bar.chords = bar.chords.map((c: string) => (STRUM_CHORDS.has(c) ? c : 'G'));
  }
  const verse = song.arrangement.verse1;
  const drums = verse.overrides.Drums;
  drums.pattern = Object.fromEntries(
    Object.entries(drums.pattern as Record<string, string>).map(([lane, steps]) => [lane, [...steps].map((c) => c + '0'.repeat(5)).join('')]),
  );
  drums.stepsPerBar = 144;
  verse.fills = { Drums: { patterns: { patternEndOfSegment: { bassDrum1: 'x00x00x00x00x0x0x0x0xxxx' } } } };
  const strum = (event: string, duration?: number) => ({ type: 'virtualGuitarist', event, chord: 'G', ...(duration ? { duration } : {}) });
  for (const name of ['verse1', 'chorus1']) {
    const seg = song.arrangement[name];
    seg.instruments.Guitar = true;
    seg.overrides.Guitar = {
      type: 'brainRoundtrip',
      bars: [{ notes: { '0.0': [strum('chordShortStrumDown', 0.5)], '1.5': [strum('chordShortStrumDown', 0.5)], '2.0': [strum('fx1')] } }],
    };
  }
  const chorus = song.arrangement.chorus1;
  chorus.instruments.edmSnareDrumRoll__chorus1 = true;
  chorus.transitions = {
    ...chorus.transitions,
    edmSnareDrumRoll__chorus1: {
      id: 40013,
      sequenceStartPosition: 72, // bar 4 of 4: 3 bars x 24 units (8 a song beat)
      sequenceStartPositionOffsetInSeconds: 0,
      config: { details: { pattern: { snareDrum1: 'x00x00x00x00x0x0x0x0xxxx' }, lengthInBars: 1, stepsPerBar: 24 } },
    },
  };
}

beforeAll(async () => {
  stub = spawn(process.execPath, [resolve(ROOT, 'scripts/sample-stub-server.mjs'), '--port', String(PORT)], { stdio: 'ignore' });
  await waitForPort(10_000);
  exported.jig = exportEdit('jig-6-8');
  exported.waltz = exportEdit('waltz-3-4');
  exported.variant = exportEdit('jig-6-8', 'jig-variant', jigVariant, {
    'inst-90.json': join(VARIANT, 'guitar-inst.json'),
    'inst-91.json': join(VARIANT, 'roll-inst.json'),
  });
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

// The PATTERN sizes and the hit positions (step indices) of a track's step clip for one section.
function stepClip(edit: string, track: string, section: string) {
  const trackAt = edit.indexOf(`name="${track}">`);
  if (trackAt < 0) throw new Error(`the edit has no track ${track}`);
  const clipAt = edit.indexOf(`<STEPCLIP name="${section}"`, trackAt);
  const clip = edit.slice(clipAt, edit.indexOf('</STEPCLIP>', clipAt));
  const a = attrs(clip.match(/<STEPCLIP [^>]*>/s)![0]);
  const p = attrs(clip.match(/<PATTERN [^>]*>/)![0]);
  const names = [...clip.matchAll(/<CHANNEL channel="[^"]*" note="[^"]*" velocity="[^"]*"(?: name="([^"]*)")?/g)].map((m) => m[1]);
  const patterns = [...clip.matchAll(/<PATTERN [^>]*>([\s\S]*?)(<\/PATTERN>|$)/g)][0]?.[1] ?? '';
  const lanes = [...patterns.matchAll(/<CHANNEL(?: pattern="([01]*)")?\/>/g)].map((m) => m[1] ?? '');
  const hits: Record<string, number[]> = {};
  // A channel's pattern is saved as a binary number, highest step first: step k is the k-th character from the end.
  names.forEach((n, i) => {
    const bits = lanes[i] ?? '';
    hits[n] = [...bits].flatMap((c, k) => (c === '1' ? [bits.length - 1 - k] : [])).sort((x, y) => x - y);
  });
  return { start: Number(a.start), length: Number(a.length), numNotes: Number(p.numNotes), noteLength: Number(p.noteLength), hits };
}

describe('the Tracktion edit of a 6/8 song with a fine drum grid, a fill, a strumming guitar and a snare roll', () => {
  it('puts verse1 drums on 144 steps a bar (each a 48th of a quarter: 1/24 of an eighth beat) and chorus1 on 24', () => {
    const verse = stepClip(exported.variant.edit, 'Drums-kicks', 'verse1');
    expect(verse.numNotes).toBe(4 * 144);
    expect(verse.noteLength).toBeCloseTo(1 / 24, 12);
    expect(verse.hits.bassDrum1.slice(0, 2)).toEqual([0, 144]);
    const chorus = stepClip(exported.variant.edit, 'Drums-kicks', 'chorus1');
    expect([chorus.numNotes, chorus.noteLength]).toEqual([96, 0.25]);
  });

  it('writes the legacy-grid fill on every 6th fine step of the last bar', () => {
    // (the kick: the stub samples load no snare sounds, so the snare step clip has no channels)
    const kicks = stepClip(exported.variant.edit, 'Drums-kicks', 'verse1');
    const fill = 'x00x00x00x00x0x0x0x0xxxx';
    const expected = [...fill].flatMap((c, i) => (c === 'x' ? [3 * 144 + 6 * i] : []));
    expect(kicks.hits.bassDrum1.filter((k) => k >= 3 * 144)).toEqual(expected);
  });

  it('strums a chord on each dotted-quarter pulse (every 3 Tracktion eighth beats) and the fx at song beat 2', () => {
    const notes = firstClipNotes(exported.variant.edit, 'Guitar(strums)');
    const starts = notes.map((n) => n.b);
    const pulses = [0, 3, 6, 9, 12, 15, 18, 21];
    const fx = [4, 10, 16, 22];
    expect([...new Set(starts)].sort((x, y) => x - y)).toEqual([...pulses, ...fx].sort((x, y) => x - y));
  });

  it('places the one-bar snare roll in the last 6/8 bar of chorus1: 10.5 s to 12 s, 24 steps of a 32nd note', () => {
    const roll = stepClip(exported.variant.edit, 'edmSnareDrumRoll__chorus1', 'chorus1');
    expect([roll.start, roll.length, roll.numNotes, roll.noteLength]).toEqual([10.5, 1.5, 24, 0.25]);
  });
});

describe('a metre error inside a section', () => {
  it('fails the export (a 3/4 drum override of 32 steps a bar) instead of skipping the drums', () => {
    const { out, env } = lower('waltz-3-4', 'waltz-32-steps', (song) => {
      const drums = song.arrangement.verse1.overrides.Drums;
      drums.stepsPerBar = 32;
      drums.pattern = Object.fromEntries(Object.keys(drums.pattern).map((lane) => [lane, 'x' + '0'.repeat(4 * 32 - 1)]));
    });
    const run = runHarness(out, env);
    expect(run.status).toBe(3);
    expect(run.stderr).toContain('a 3/4 drum pattern has 32 steps a bar; it takes 24 or 144');
  }, 120_000);
});

describe('a pickup in a 3/4 song', () => {
  it('exports (rc 0): a guitar strum half a beat before the first bar line reads the first chord', () => {
    const { out, env } = lower(
      'waltz-3-4',
      'waltz-pickup',
      (song) => {
        for (const segment of song.structure) {
          for (const bar of segment.bars) bar.chords = bar.chords.map((c: string) => (STRUM_CHORDS.has(c) ? c : 'G'));
        }
        const strum = (event: string, duration: number) => ({ type: 'virtualGuitarist', event, chord: 'C', duration });
        const verse = song.arrangement.verse1;
        verse.instruments.Guitar = true;
        verse.overrides.Guitar = {
          type: 'brainRoundtrip',
          bars: [{ notes: { '-0.5': [strum('chordShortStrumUp', 0.5)], '0.0': [strum('chordShortStrumDown', 0.5)] } }],
        };
      },
      { 'inst-90.json': join(VARIANT, 'guitar-inst.json') },
    );
    const run = runHarness(out, env);
    expect(run.stderr).not.toContain('FATAL');
    expect(run.status).toBe(0);
    expect(run.stdout).not.toMatch(/Error processing segment/);
    const edit = readFileSync(EDIT, 'utf8');
    const trackAt = edit.indexOf('name="Guitar(strums)">');
    const clip = attrs(edit.slice(edit.indexOf('<MIDICLIP name="verse1"', trackAt)).match(/<MIDICLIP [^>]*>/s)![0]);
    // half a beat at 96 bpm (0.3125 s) plus the strum's own lead-in: the clip reaches back before 0
    expect(Number(clip.start)).toBeLessThan(-0.3);
  }, 120_000);
});

// Songs from music programs (docs/music-code-studio.md): the program runs as in the page's Web Worker (here in Node),
// and POST /api/music-code/songs turns its notes into a song saved as a project.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { isMusicProgramSong, parseSong, type Song } from '@casperaki/song-schema';
import { MUSIC_EXAMPLES, MUSIC_LIMITS, runMusicProgram, type MusicPiece, type StudioSounds } from '@casperaki/song-script';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { studioLibrary } from '../src/musicCode/studioSounds.js';
import { openSongsStore, type SongsStore } from '../src/store.js';

interface Harness { url: string; stop: () => Promise<void> }

async function boot(): Promise<Harness> {
  const store: SongsStore = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, stop: () => new Promise<void>((r) => server.close(() => { store.close(); r(); })) };
}

const post = async (url: string, body: unknown) => {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

interface Made { id: string; song: Song; report: { kept: string[]; lost: string[] }; project: { title: string } }

let h: Harness;
let sounds: StudioSounds;
beforeAll(async () => {
  h = await boot();
  sounds = (await (await fetch(`${h.url}/api/music-code/sounds`)).json()) as StudioSounds;
});
afterAll(async () => {
  await h.stop();
});

async function pieceOf(code: string, bars = 4, seed = 9): Promise<MusicPiece> {
  const r = await runMusicProgram({ code, seed, sounds, barsWithoutArrangement: bars, limits: MUSIC_LIMITS });
  if (!r.ok) throw new Error(`line ${r.error.line}: ${r.error.message}`);
  return r.piece;
}

async function make(code: string, o: { bars?: number; style?: string; key?: string } = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const piece = await pieceOf(code, o.bars ?? 4);
  return post(`${h.url}/api/music-code/songs`, { piece, style: o.style ?? 'edm', key: o.key ?? 'Am', code });
}

async function made(code: string, o: { bars?: number; style?: string; key?: string } = {}): Promise<Made> {
  const r = await make(code, o);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as unknown as Made;
}

/** A track's notes in a section as [bar, beat key, note, duration?, velocity?]. */
function notesIn(song: Song, section: string, track: string): [number, string, unknown, unknown, unknown][] {
  const bars = song.arrangement[section]?.overrides[track]?.bars ?? [];
  return bars.flatMap((bar, i) =>
    Object.entries((bar as { notes?: Record<string, { note: unknown; duration?: unknown; velocity?: unknown }[]> }).notes ?? {}).flatMap(([k, evs]) =>
      evs.map((e) => [i + 1, k, e.note, e.duration, e.velocity] as [number, string, unknown, unknown, unknown]),
    ),
  );
}

describe('the studio\'s sounds for programs', () => {
  it('lists library sounds, kits and a library sound for every common name', () => {
    expect(sounds.instruments.length).toBeGreaterThan(300);
    expect(sounds.kits).toEqual(expect.arrayContaining(['Dance', 'Techno', 'Ballad', 'Rock']));
    for (const c of ['bass', 'lead', 'pad', 'keys', 'pluck', 'strings', 'brass', 'organ']) expect(sounds.instruments).toContain(sounds.common[c]);
    for (const n of sounds.instruments) expect(n).not.toContain(',');
  });
});

describe('POST /api/music-code/songs', () => {
  it('makes every example program a song that passes the song schema, saved as a project', async () => {
    for (const ex of MUSIC_EXAMPLES) {
      const m = await made(ex.code);
      expect(() => parseSong(m.song), ex.id).not.toThrow();
      expect(isMusicProgramSong(m.song), ex.id).toBe(true);
      expect(m.song.instrumentDefinitions.length, ex.id).toBeGreaterThan(1);
      const params = (m.song.generator!.params as { params: { musicProgram: { code: string } } }).params.musicProgram;
      expect(params.code).toBe(ex.code);
    }
    const list = (await (await fetch(`${h.url}/api/songs`)).json()) as { projects: unknown[] };
    expect(list.projects.length).toBeGreaterThanOrEqual(MUSIC_EXAMPLES.length);
  });

  it('makes Disco Deck with its sections, tempo, kit and tracks, the notes in their bars', async () => {
    const code = MUSIC_EXAMPLES.find((e) => e.id === 'disco-deck')!.code;
    const m = await made(code, { style: 'brightPop' });
    const s = m.song;
    expect(s.bpm).toBe(124);
    expect(s.genre).toBe('brightPop');
    expect(s.key).toBe('Am');
    // the engine plays a track's notes only over chords: the key's own chord on every beat
    for (const sec of s.songStructure) for (const bar of sec.bars) expect(bar.chords).toEqual(['Am', 'Am', 'Am', 'Am']);
    expect(s.songStructure.map((x) => [x.name, x.type, x.bars.length])).toEqual([['intro', 'intro', 4], ['verse', 'verse', 4], ['chorus', 'chorus', 8], ['drop', 'part', 8], ['outro', 'outro', 4]]);
    expect(s.instrumentDefinitions.map((d) => d.name)).toEqual(['Drums', 'Bass', 'Pad', 'PluckedSynths']);
    const kit = studioLibrary().kits.get('Dance')!;
    expect(s.instrumentDefinitions[0]!.details?.drumSounds).toEqual(kit.sounds);
    // the intro is the beat alone
    expect(s.arrangement.intro!.instruments).toEqual({ Drums: true, Bass: false, Pad: false, PluckedSynths: false });
    expect(notesIn(s, 'intro', 'Drums').slice(0, 2)).toEqual([[1, '0.0', 36, undefined, undefined], [1, '2.0', 36, undefined, undefined]]);
    // the bass in the verse: a2 (45) held two eighths, at velocity 100
    expect(notesIn(s, 'verse', 'Bass')[0]).toEqual([1, '0.0', 45, 1, 100]);
    // the chords a whole bar long, softer (volume 0.7)
    expect(notesIn(s, 'chorus', 'Pad').slice(0, 3)).toEqual([[1, '0.0', 57, 4, 70], [1, '0.0', 60, 4, 70], [1, '0.0', 64, 4, 70]]);
    // the outro fades out: velocities fall
    const outro = notesIn(s, 'outro', 'Bass').map((n) => n[4] as number);
    expect(outro[outro.length - 1]).toBeLessThan(outro[0]!);
    expect(m.report.kept).toEqual(expect.arrayContaining([
      'tempo 124',
      'sections from the arrangement: intro (4), verse (4), chorus (8), drop (8), outro (4)',
      `loop 'bass' is the track Bass: bass, which in the studio is ${sounds.common.bass}`,
      "the drums ('beat') are the track Drums, on the kit studio.kit.Dance",
    ]));
    expect(m.report.lost.some((l) => l.includes("how loud the drums are (volume, accents, fades) in 'beat'"))).toBe(false);
  });

  it('gives the same song for the same seed', async () => {
    const code = 'seed(3)\nloop("h", function() for i = 1, 8 do if chance(0.5) then hit("hat") end wait(0.5) end end)';
    const a = await made(code);
    const b = await made(code);
    expect(b.id).toBe(a.id);
    const c = await made(code.replace('seed(3)', 'seed(4)'));
    expect(c.id).not.toBe(a.id);
  });

  it('takes the length from the Bars box without an arrangement, in sections of 8 bars', async () => {
    const m = await made('loop("d", "kick . snare .")', { bars: 20 });
    expect(m.song.songStructure.map((x) => [x.name, x.bars.length])).toEqual([['part1', 8], ['part2', 8], ['part3', 4]]);
  });

  it('names tracks by family, numbering a second one, and plays plain notes on keys, pads, synths, strings and brass', async () => {
    const m = await made([
      'loop("a", "c4 e4", { sound = "keys" })',
      'loop("b", "c3 g3", { sound = "organ" })',
      'loop("c", "c4,e4,g4", { sound = "pad" })',
      'loop("d", "c5 d5", { sound = "lead" })',
      'loop("e", "c4", { sound = "strings" })',
      'loop("f", "c4", { sound = "brass" })',
    ].join('\n'), { bars: 1 });
    expect(m.song.instrumentDefinitions.map((d) => d.name)).toEqual(['Keys', 'Keys 2', 'Pad', 'Synths', 'PopStrings', 'PopBrass']);
    expect(notesIn(m.song, 'part1', 'Keys')).toEqual([[1, '0.0', 60, 2, 100], [1, '2.0', 64, 2, 100]]);
  });

  it('lists what the song cannot keep', async () => {
    const m = await made([
      'loop("pad", "c4", { sound = "pad", attack = 1, release = 2, pan = -0.5, reverb = 0.4, cutoff = 800 })',
      'loop("d", "kick X(3,8)", { sound = "kick" })',
      'loop("s", "snare*5")',
      'function _draw() end',
    ].join('\n'), { bars: 2 });
    expect(m.report.lost).toEqual(expect.arrayContaining([
      "attack and release in loop 'pad': a song plays every note with its instrument's own start and fade",
      "pan and reverb in loop 'pad': a song made from a program starts with its style's mix (Pro mode changes the mix by hand)",
      "cutoff in loop 'pad': a song has no filter of its own on a track",
      "how loud the drums are (volume, accents, fades) in 'd': song drums are on or off, every hit as loud as the style plays it",
      'the pictures (_draw and _update): a song keeps only the music',
    ]));
    // quintuplet snares fall between the drum grid's steps
    expect(m.report.lost.some((l) => /drum hits between the steps of the song's drum grid/u.test(l))).toBe(true);
  });

  it('refuses two drum kits, and a metre songs do not have, with a sentence', async () => {
    const kits = await make('loop("k", "kick", { sound = "studio.kit.Techno" })\nloop("s", "snare", { sound = "studio.kit.Rock" })');
    expect(kits.status).toBe(400);
    expect(kits.body.message).toBe("a song plays one drum kit, but the loops ask for studio.kit.Techno ('k') and studio.kit.Rock ('s'): give every drum loop the same kit");
    const five = await make('beats_per_bar(5)\nloop("k", "kick")');
    expect(five.status).toBe(400);
    expect(five.body.message).toContain('a Casperaki song has 4 or 3 beats a bar');
    const three = await made('beats_per_bar(3)\nloop("k", "kick snare snare")', { key: 'C' });
    expect(three.song.timeSignature).toBe('3/4');
    expect(three.song.songStructure[0]!.bars[0]!.chords).toEqual(['C', 'C', 'C']);
  });

  it('refuses edits that would make the program\'s parts again from patterns', async () => {
    const m = await made('loop("b", "c2 e2", { sound = "bass" })', { bars: 1 });
    const res = await post(`${h.url}/api/tracks/edit`, { song: m.song, op: { kind: 'newPattern', track: 'Bass' } });
    expect(res.status).toBe(409);
    expect(res.body.message).toContain('This song was made by a music program');
  });

  it('checks the piece it is sent', async () => {
    const piece = await pieceOf('loop("b", "c2", { sound = "bass" })');
    const bad = await post(`${h.url}/api/music-code/songs`, { piece: { ...piece, notes: [{ ...piece.notes[0], pitch: 200 }] }, style: 'edm', key: 'C', code: 'x' });
    expect(bad.status).toBe(400);
    const unknown = await post(`${h.url}/api/music-code/songs`, { piece: { ...piece, notes: [{ ...piece.notes[0], sound: 'No Such Sound' }] }, style: 'edm', key: 'C', code: 'x' });
    expect(unknown.status).toBe(400);
    expect(unknown.body.message).toContain("the studio has no sound called 'No Such Sound'");
  });
});

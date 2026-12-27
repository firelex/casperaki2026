// Music programs for songs (src/music): the music library (music.lua, the games console's own) on the studio, run to
// the end of the song with the host collecting every note.
import { describe, expect, it } from 'vitest';

import { MUSIC_EXAMPLES, MUSIC_LIMITS, runMusicProgram, SCRIPT_LIMITS, type MusicRunResult, type StudioSounds } from '../src/index.js';

const SOUNDS: StudioSounds = {
  instruments: ['Round Walrus', 'Soft Cloud', 'Bright Pluck', 'Shiny Grand Piano', 'Big Lead', 'Warm Strings', 'Gold Brass', 'Church Organ', 'Deep Walrus Bass'],
  kits: ['Dance', 'Techno', 'Ballad'],
  common: { bass: 'Round Walrus', pad: 'Soft Cloud', pluck: 'Bright Pluck', keys: 'Shiny Grand Piano', lead: 'Big Lead', strings: 'Warm Strings', brass: 'Gold Brass', organ: 'Church Organ' },
};

async function run(code: string, o: { bars?: number; seed?: number; sounds?: StudioSounds } = {}): Promise<MusicRunResult> {
  return runMusicProgram({ code, seed: o.seed ?? 5, sounds: o.sounds ?? SOUNDS, barsWithoutArrangement: o.bars ?? 4, limits: MUSIC_LIMITS });
}

async function piece(code: string, o: { bars?: number; seed?: number } = {}) {
  const r = await run(code, o);
  if (!r.ok) throw new Error(`line ${r.error.line}: ${r.error.message}`);
  return r;
}

async function failure(code: string) {
  const r = await run(code);
  if (r.ok) throw new Error('expected the program to stop with an error');
  return r.error;
}

describe('music programs on the studio', () => {
  it('runs every example to the end of its song', async () => {
    for (const ex of MUSIC_EXAMPLES) {
      const r = await run(ex.code);
      expect(r.ok, `${ex.id}: ${r.ok ? '' : JSON.stringify(r.error)}`).toBe(true);
      if (!r.ok) continue;
      expect(r.piece.notes.length, ex.id).toBeGreaterThan(50);
      for (const n of r.piece.notes) expect(n.bar, ex.id).toBeLessThanOrEqual(r.piece.bars);
    }
  });

  it('plays Disco Deck from its arrangement: the sections, the tempo, the kit and the loops in their bars', async () => {
    const { piece: p } = await piece(MUSIC_EXAMPLES.find((e) => e.id === 'disco-deck')!.code);
    expect(p.bpm).toBe(124);
    expect(p.bars).toBe(28);
    expect(p.arrangement).toEqual({
      repeat: false,
      sections: [{ name: 'intro', bars: 4 }, { name: 'verse', bars: 4 }, { name: 'chorus', bars: 8 }, { name: 'drop', bars: 8 }, { name: 'outro', bars: 4 }],
    });
    expect(p.loops).toEqual(['beat', 'bass', 'chords', 'tune']);
    // the intro is the beat alone: four bars of two kicks
    const intro = p.notes.filter((n) => n.bar <= 4);
    expect(new Set(intro.map((n) => n.loop))).toEqual(new Set(['beat']));
    expect(intro.map((n) => [n.bar, n.tick, n.sound, n.kit])).toEqual([1, 2, 3, 4].flatMap((b) => [[b, 0, 'kick', 'Dance'], [b, 1920, 'kick', 'Dance']]));
    // the bass comes in with the verse (bar 5): a2 held for two steps, on the studio's bass
    const bass = p.notes.filter((n) => n.loop === 'bass');
    expect(bass[0]).toMatchObject({ bar: 5, tick: 0, length: 960, pitch: 45, sound: 'Round Walrus', asked: 'bass', kind: 'note' });
    // the tune only in the drop and the outro, its scale steps on a4 minor
    const tune = p.notes.filter((n) => n.loop === 'tune');
    expect(Math.min(...tune.map((n) => n.bar))).toBe(17);
    expect(tune[0]).toMatchObject({ pitch: 69, sound: 'Bright Pluck' });
    // the outro fades out: its last bass note is quieter than its first
    const outroBass = bass.filter((n) => n.bar >= 25);
    expect(outroBass[outroBass.length - 1]!.volume).toBeLessThan(outroBass[0]!.volume);
    // a fill in the 8th bar of the beat (cycle 7): toms
    expect(p.notes.some((n) => n.bar === 8 && n.sound === 'tom1')).toBe(true);
  });

  it('gives the same piece for the same seed, and another for another seed', async () => {
    const code = 'loop("hats", function() for i = 1, 8 do if chance(0.5) then hit("hat") end wait(0.5) end end)';
    const a = await piece(code, { seed: 11 });
    const b = await piece(code, { seed: 11 });
    const c = await piece(code, { seed: 12 });
    expect(b.piece.notes).toEqual(a.piece.notes);
    expect(c.piece.notes).not.toEqual(a.piece.notes);
    expect(a.output.at(-1)).toContain('seed(11)');
  });

  it('is as long as the bars asked for without an arrangement, and as its arrangement with one', async () => {
    const plain = await piece('loop("d", "kick . snare .")', { bars: 6 });
    expect(plain.piece.bars).toBe(6);
    expect(plain.piece.arrangement).toBeNull();
    expect(Math.max(...plain.piece.notes.map((n) => n.bar))).toBe(6);
    const arranged = await piece('loop("d", "kick . snare .")\narrange { { "a", 2, { "d" } }, { "b", 3, { "d" } }, ["repeat"] = true }', { bars: 6 });
    expect(arranged.piece.bars).toBe(5);
    expect(arranged.piece.arrangement).toEqual({ repeat: true, sections: [{ name: 'a', bars: 2 }, { name: 'b', bars: 3 }] });
  });

  it('chooses the studio when the program does not say, and refuses the chip with a sentence', async () => {
    const r = await piece('tempo(100)\nloop("b", "c2 e2", { sound = "bass" })');
    expect(r.piece.bpm).toBe(100);
    expect(r.piece.tempoUnset).toBe(false);
    expect((await piece('loop("d", "kick")')).piece.tempoUnset).toBe(true);
    const chip = await failure('music.use("chip")\nloop("d", "kick")');
    expect(chip.line).toBe(1);
    expect(chip.message).toContain('the chip is the games console\'s own sound chip');
    expect(chip.message).toContain('music.use("studio")');
  });

  it('names studio sounds, kits and drums, or stops at the line with what there is', async () => {
    const r = await piece('loop("p", "c4", { sound = "studio.Deep Walrus Bass" })\nloop("d", "kick snare", { sound = "studio.kit.Techno" })', { bars: 1 });
    expect(r.piece.notes.find((n) => n.loop === 'p')).toMatchObject({ sound: 'Deep Walrus Bass', asked: 'studio.Deep Walrus Bass' });
    expect(r.piece.notes.filter((n) => n.loop === 'd').map((n) => n.kit)).toEqual(['Techno', 'Techno']);
    const near = await failure('tempo(90)\nloop("p", "c4", { sound = "studio.Walrus" })');
    expect(near.line).toBe(2);
    expect(near.message).toContain("'studio.Walrus' is not a sound the studio has");
    expect(near.message).toContain('studio.Round Walrus, studio.Deep Walrus Bass');
    const none = await failure('loop("p", "c4", { sound = "studio.Zzz" })');
    expect(none.message).toContain('its own sounds are bass, lead, pad, keys, pluck, strings, brass, organ');
    const kit = await failure('loop("d", "kick", { sound = "studio.kit.Jazz" })');
    expect(kit.message).toContain('its kits are studio.kit.Dance, studio.kit.Techno, studio.kit.Ballad');
    expect((await failure('loop("d", "chip.square")')).message).toContain('not a drum name, a note name');
    expect((await failure('loop("p", "c4", { sound = "chip.square" })')).message).toContain("'chip.square' is a chip sound, and the music is playing on the studio");
    expect((await failure('loop("d", "x . x .", { sound = "studio.kit.Dance" })')).message).toContain('is a whole drum kit');
    expect((await failure('loop("d", "c4", { sound = "studio.kit.Dance" })')).message).toContain('has the drum kit');
  });

  it('honours the studio settings and refuses the chip\'s', async () => {
    const r = await piece('loop("p", "c4 e4", { sound = "pad", pan = -0.5, reverb = 0.3, echo = 0.2, chorus = 0.1, cutoff = sweep(200, 8000, 4), attack = 1, release = 2 })');
    const used = r.piece.settings[r.piece.notes[0]!.settings]!;
    expect(used).toMatchObject({ pan: -0.5, attack: 1, release: 2, cutoff: 200 });
    expect(used.reverb).toBeCloseTo(0.3, 3);
    expect((await failure('loop("p", "c4", { sound = "pad", wave_fx = "vibrato" })')).message).toContain('wave_fx is one of the chip\'s note effects');
    expect((await failure('loop("p", "c4", { sound = "pad", channel = 1 })')).message).toContain('the studio has no channels to choose');
    expect((await failure('loop("p", "c4", { sound = "pad", pan = 2 })')).message).toContain('pan must be a number from -1 to 1');
    expect((await failure('music.channels(2)\nloop("d", "kick")')).message).toContain('the studio has no channels to choose');
    const noiz = await failure('loop("d", "snare", { noiz = true })');
    expect(noiz.message).toContain('noiz is one of the chip\'s filters: it cannot be used with music.use("studio")');
    // an accent is 1.4 times as loud, the most a note can be
    const accent = await piece('loop("p", "C4 c4", { sound = "keys" })', { bars: 1 });
    expect(accent.piece.notes.map((n) => n.volume)).toEqual([1.4, 1].map((v) => expect.closeTo(v, 3)));
  });

  it('notes go from C-1 to G9 on the studio (the MIDI range)', async () => {
    const r = await piece('loop("p", "c-1 g9", { sound = "keys" })', { bars: 1 });
    expect(r.piece.notes.map((n) => n.pitch)).toEqual([0, 127]);
    expect((await failure('loop("p", { 128 }, { sound = "keys" })')).message).toContain("the studio's highest note is g9");
  });

  it('refuses what a song cannot hold at the line: a second tempo, a glide, the position while playing', async () => {
    const glide = await failure('tempo(120, 4)\nloop("d", "kick")');
    expect(glide.message).toContain('a Casperaki song has one tempo');
    const change = await failure('loop("d", function() if cycle() == 1 then tempo(140) end hit("kick") wait(4) end)');
    expect(change.message).toContain('the tempo cannot change while the music plays (tempo(140) in a loop)');
    const where = await failure('loop("d", function()\n  print(bar())\n  hit("kick") wait(4)\nend)');
    expect(where.line).toBe(2);
    expect(where.message).toContain('a program that makes a song plays nothing');
  });

  it('stops a program without loops, an endless one, and keeps what PICO-8 does not have out of reach', async () => {
    expect((await failure('x = 1')).message).toContain('the program made no loops');
    // tempo alone does not make a music program (the library says so, then the song maker)
    const tempoOnly = await run('tempo(100)');
    expect(tempoOnly.ok ? null : tempoOnly.error.message).toContain('the program made no loops');
    expect(tempoOnly.output.some((l) => l.includes('there are no loops, so tempo() does nothing'))).toBe(true);
    const slow = await runMusicProgram({ code: 'while true do end', seed: 1, sounds: SOUNDS, barsWithoutArrangement: 4, limits: { ...SCRIPT_LIMITS, timeLimitMs: 200 } });
    expect(slow.ok ? null : slow.error.kind).toBe('timeout');
    const r = await piece('print(tostr(debug) .. " " .. tostr(string) .. " " .. tostr(coroutine))\nloop("d", "kick")');
    expect(r.output[0]).toBe('[nil] [nil] [nil]');
    expect((await failure('music(0)')).message).toContain('Casperaki has none');
  });

  it('prints with print, and gives syntax errors their line', async () => {
    const r = await piece('print("hello")\nprinth("log")\nmusic.sounds("kits")\nloop("d", "kick")');
    expect(r.output.slice(0, 6)).toEqual(['hello', 'log', 'kits:', '  studio.kit.Dance', '  studio.kit.Techno', '  studio.kit.Ballad']);
    const syntax = await failure('loop("d", "kick"\n)\nend');
    expect(syntax.kind).toBe('syntax');
    expect(syntax.line).toBe(3);
  });

  it('reports a loop that failed after its first cycle (its notes are missing from the song)', async () => {
    const r = await piece('loop("d", function() if cycle() == 2 then error("oops") end hit("kick") wait(4) end)', { bars: 4 });
    expect(r.piece.reports.some((l) => l.includes("loop 'd'") && l.includes('oops') && l.includes('silent until its next cycle'))).toBe(true);
    expect(r.piece.notes.map((n) => n.bar)).toEqual([1, 2, 4]);
  });

  it('says when the program draws pictures', async () => {
    expect((await piece('loop("d", "kick")\nfunction _draw() cls() end')).piece.drawsPictures).toBe(true);
    expect((await piece('loop("d", "kick")')).piece.drawsPictures).toBe(false);
  });
});

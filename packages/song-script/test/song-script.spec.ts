import { describe, expect, it } from 'vitest';

import { parseSong } from '@casperaki/song-schema/parse';
import type { Song } from '@casperaki/song-schema';

import { EXAMPLE_SCRIPTS, runScript, SCRIPT_LIMITS, type LuaLimits, type RunResult } from '../src/index.js';
import { toFixBits } from '../src/lua.js';
import { referenceSong } from './fixture.js';

type Events = Record<string, Array<{ type: string; note?: unknown; duration?: number; velocity?: number }>>;

async function run(code: string, options: { song?: Song; seed?: number; limits?: LuaLimits } = {}): Promise<RunResult> {
  return runScript({ song: options.song ?? referenceSong(), code, seed: options.seed ?? 7, limits: options.limits ?? SCRIPT_LIMITS });
}

/** A run that must succeed and change the song. */
async function changed(code: string, options: { song?: Song; seed?: number } = {}) {
  const r = await run(code, options);
  if (!r.ok) throw new Error(`the script failed: ${r.error.kind} at line ${r.error.line}: ${r.error.message}`);
  if (r.song === null) throw new Error('the script changed nothing');
  return { song: r.song, output: r.output, actions: r.actions };
}

/** A run that must fail. */
async function failed(code: string, options: { song?: Song; limits?: LuaLimits } = {}) {
  const r = await run(code, options);
  if (r.ok) throw new Error('the script did not fail');
  return r;
}

function example(id: string): string {
  const e = EXAMPLE_SCRIPTS.find((x) => x.id === id);
  if (!e) throw new Error(`no example ${id}`);
  return e.code;
}

function bars(song: Song, section: string, track: string): Array<{ notes?: Events }> {
  return ((song.arrangement[section]!.overrides[track] as { bars?: Array<{ notes?: Events }> }).bars ?? []);
}

/** Every plain note of a track in a section as [bar index, beat key, pitch, duration, velocity]. */
function notesOf(song: Song, section: string, track: string) {
  const out: Array<[number, number, unknown, number | undefined, number | undefined]> = [];
  bars(song, section, track).forEach((bar, i) => {
    for (const [key, events] of Object.entries(bar.notes ?? {})) {
      for (const ev of events) out.push([i, Number.parseFloat(key), ev.note, ev.duration, ev.velocity]);
    }
  });
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1] || Number(a[2]) - Number(b[2]));
}

describe('the four example scripts, on the reference song', () => {
  it('1: moves the chorus bass up two semitones, and nothing else, then asks to play the chorus', async () => {
    const before = referenceSong();
    const { song, actions } = await changed(example('bass-up'));
    const was = notesOf(before, 'chorus1', 'Bass');
    expect(was.length).toBeGreaterThan(0);
    expect(notesOf(song, 'chorus1', 'Bass')).toEqual(was.map(([b, k, p, d, v]) => [b, k, (p as number) + 2, d, v]));
    expect(notesOf(song, 'chorus2', 'Bass')).toEqual(notesOf(before, 'chorus2', 'Bass'));
    expect({ ...song, arrangement: { ...song.arrangement, chorus1: undefined } }).toEqual({ ...before, arrangement: { ...before.arrangement, chorus1: undefined } });
    expect(actions).toEqual([{ kind: 'play', section: 'chorus1' }]);
    expect(() => parseSong(song)).not.toThrow();
  });

  it('2: writes a rock beat into every bar of verse1 and asks to loop it', async () => {
    const { song, actions } = await changed(example('rock-beat'));
    const verseBars = bars(song, 'verse1', 'Drums');
    expect(verseBars).toHaveLength(8);
    for (const bar of verseBars) {
      const hits = Object.entries(bar.notes ?? {})
        .flatMap(([key, events]) => events.map((ev) => `${Number.parseFloat(key)}:${String(ev.note)}`))
        .sort();
      const want = ['0:36', '2:36', '1:38', '3:38', ...[0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((b) => `${b}:42`)].sort();
      expect(hits).toEqual(want);
    }
    expect(actions).toEqual([{ kind: 'loop', section: 'verse1' }]);
    expect(() => parseSong(song)).not.toThrow();
  });

  it('3: gives every bass note a velocity around 88, around 104 on beat 1, the same again with the same seed', async () => {
    const { song, output } = await changed(example('human-bass'), { seed: 11 });
    let count = 0;
    for (const section of song.songStructure) {
      for (const [, key, , , velocity] of notesOf(song, section.name, 'Bass')) {
        const base = key === 0 ? 104 : 88;
        expect(velocity).toBeGreaterThanOrEqual(base - 10);
        expect(velocity).toBeLessThanOrEqual(base + 10);
        count += 1;
      }
    }
    expect(count).toBeGreaterThan(100);
    expect(output).toEqual(['Random numbers in this run came from seed 11. Put seed(11) at the top of the script to get the same result again.']);
    const again = await changed(example('human-bass'), { seed: 11 });
    expect(again.song).toEqual(song);
    const other = await changed(example('human-bass'), { seed: 12 });
    expect(other.song).not.toEqual(song);
    // seed() in the script makes the run repeatable whatever the page's seed, and then no seed line is printed.
    const seeded = await changed(`seed(11)\n${example('human-bass')}`, { seed: 999 });
    expect(seeded.output).toEqual([]);
  });

  it('4a: replaces the verse bass with the chord roots an octave down, one note a beat', async () => {
    const before = referenceSong();
    const { song } = await changed(example('bass-follows-chords'));
    const roots: Record<string, number> = { 'F#m7': 42, Amaj9: 45, E: 40 };
    const want = before.songStructure.find((s) => s.name === 'verse1')!.bars.flatMap((bar, i) =>
      [0, 1, 2, 3].map((beat) => [i, beat, roots[bar.chords[0]!], 1, undefined]),
    );
    expect(notesOf(song, 'verse1', 'Bass')).toEqual(want);
    expect(() => parseSong(song)).not.toThrow();
  });
});

describe('reading the song', () => {
  it('reads the song, sections, chords and tracks', async () => {
    const r = await run(`
print(song.key .. " " .. song.tempo .. " " .. song.beats_per_bar)
print(#song.sections() .. " sections, the first " .. song.sections()[1].name)
local v = song.section("verse1")
print(v.name .. " has " .. v.bars .. " bars")
print(v.chords()[1][1] .. " " .. v.chords()[1][3] .. " " .. #v.chords())
print(song.track("Bass").kind .. " " .. song.track("Drums").kind .. " " .. song.track("Pad").kind .. " " .. song.track("Vocal").kind)
print(count(song.tracks()))
`);
    expect(r).toEqual({ ok: true, song: null, actions: [], output: ['E 120 4', '12 sections, the first intro', 'verse1 has 8 bars', 'F#m7 E 8', 'bass drums pad vocal', '14'] });
  });

  it('reads the notes of a track as pitch, bar, beat, length and velocity (nil when the engine chooses)', async () => {
    const r = await run(`
local n = song.track("Bass").notes("chorus1")[1]
print(n.pitch .. " " .. n.bar .. " " .. n.beat .. " " .. n.length .. " " .. tostr(n.velocity))
`);
    expect(r.ok && r.output).toEqual(['40 1 1 1 [nil]']);
  });

  it('reads drum hits with their plain names', async () => {
    const r = await run(`
local h = song.track("Drums").hits("chorus1")[1]
print(h.drum .. " " .. h.pitch .. " " .. h.bar .. " " .. h.beat)
`);
    expect(r.ok && r.output).toEqual(['kick 36 1 1']);
  });
});

describe('changing notes', () => {
  it('moves a note to another beat and bar, and changes its length and velocity', async () => {
    const { song } = await changed(`
local bass = song.track("Bass")
local n = bass.notes("chorus1")[1]
n.beat = 2.5
n.bar = 3
n.length = 0.5
n.velocity = 90
`);
    const bar3 = bars(song, 'chorus1', 'Bass')[2]!.notes!;
    expect(bar3['1.5']).toContainEqual({ duration: 0.5, note: 40, type: 'note', velocity: 90 });
    expect(bars(song, 'chorus1', 'Bass')[0]!.notes!['0.0']).toBeUndefined();
  });

  it('adds notes (thirds of a beat become exact positions) and removes them', async () => {
    const { song } = await changed(`
local bass = song.track("Bass")
bass.clear("verse1")
bass.add_note("verse1", { pitch = note("E2"), bar = 1, beat = 1 + 1/3, length = 1/3, velocity = 100 })
local gone = bass.add_note("verse1", { pitch = 47, bar = 2, beat = 1, length = 1 })
bass.remove_note("verse1", gone)
`);
    expect(notesOf(song, 'verse1', 'Bass')).toEqual([[0, 1 / 3, 40, 1 / 3, 100]]);
    expect(Object.keys(bars(song, 'verse1', 'Bass')[0]!.notes!)).toEqual(['0.3333333333333333']);
  });

  it('a velocity set to nil goes back to the engine choosing it', async () => {
    const { song } = await changed(`
local n = song.track("Bass").notes("chorus1")[1]
n.velocity = 99
n.velocity = nil
n.pitch = 41
`);
    expect(bars(song, 'chorus1', 'Bass')[0]!.notes!['0.0']![0]).toEqual({ duration: 1, note: 41, type: 'note' });
  });

  it('a note added where the track was switched off switches it on', async () => {
    const song = referenceSong();
    song.arrangement.verse1!.instruments.Bass = false;
    const r = await changed('song.track("Bass").add_note("verse1", { pitch = 40, bar = 1, beat = 1, length = 1 })', { song });
    expect(r.song.arrangement.verse1!.instruments.Bass).toBe(true);
  });

  it('mutes and unmutes a track in a section', async () => {
    const { song } = await changed('song.track("Guitar").mute("chorus1")');
    expect(song.arrangement.chorus1!.mutes).toEqual({ Guitar: true });
    const back = await run('local g = song.track("Guitar")\ng.mute("chorus1")\ng.unmute("chorus1")');
    expect(back.ok && back.song).toBe(null);
  });
});

describe('section commands', () => {
  it('copies, renames, moves, resizes and deletes sections through the editor reducer', async () => {
    const { song } = await changed(`
local c = song.section("chorus1").copy()
print(c.name)
c.rename("big_chorus")
c.move_to(1)
c.set_bars(4)
song.section("outro").delete()
print(c.name .. " " .. c.bars)
`);
    const names = song.songStructure.map((s) => s.name);
    expect(names[0]).toBe('big_chorus');
    expect(names).not.toContain('outro');
    expect(song.songStructure[0]!.bars).toHaveLength(4);
    expect(song.arrangement.big_chorus).toBeDefined();
  });

  it('a note read before a section command cannot be used after it', async () => {
    const r = await failed(`
local n = song.track("Bass").notes("chorus1")[1]
song.section("verse1").rename("first_verse")
n.pitch = 50
`);
    expect(r.error).toMatchObject({ kind: 'runtime', line: 4 });
    expect(r.error.message).toMatch(/read before the song's sections changed/);
  });

  it('refuses a move to where the section already is, and positions outside the song', async () => {
    expect((await failed('song.section("intro").move_to(1)')).error.message).toBe('the section "intro" is already at position 1');
    expect((await failed('song.section("intro").move_to(13)')).error.message).toMatch(/from 1 to 12/);
  });
});

describe('music helpers and PICO-8 functions', () => {
  it('gives note numbers, names, chord notes and scales', async () => {
    const r = await run(`
print(note("C#4") .. " " .. note_name(61))
local c = chord_notes("Am7")
print(c[1] .. " " .. c[2] .. " " .. c[3] .. " " .. c[4] .. " (" .. #c .. ")")
local gb = chord_notes("G/B")
print(gb[1] .. " " .. gb[2])
local s = scale("C major")
print(s[1] .. " " .. s[3] .. " " .. s[7] .. " (" .. #s .. ")")
print(scale("A minor")[3])
`);
    expect(r.ok && r.output).toEqual(['61 C#4', '57 60 64 67 (4)', '47 55', '60 64 71 (7)', '72']);
  });

  it('has the PICO-8 helpers and not the standard Lua libraries', async () => {
    const r = await run(`
local t = {}
add(t, 5) add(t, 7) add(t, 5)
del(t, 7)
print(count(t) .. " " .. flr(3.7) .. " " .. sub("hello", 2, 3) .. " " .. max(2, 9) .. " " .. tostr(string) .. " " .. tostr(math) .. " " .. tostr(load))
local sum = 0
for v in all(t) do sum += v end
print(sum)
local r = rnd(10)
print(r >= 0 and r < 10)
`);
    expect(r.ok && r.output.slice(0, 3)).toEqual(['2 3 el 9 [nil] [nil] [nil]', '10', 'true']);
  });
});

describe('mistakes stop the script with a message and its line, and change nothing', () => {
  it('a syntax error names its line', async () => {
    const r = await failed('local a = 1\nlocal b = = 2');
    expect(r.error.kind).toBe('syntax');
    expect(r.error.line).toBe(2);
  });

  it('an unknown track lists the tracks, at the line that asked', async () => {
    const r = await failed('print("before")\nlocal x = song.track("Nope")');
    expect(r.error).toMatchObject({ kind: 'runtime', line: 2 });
    expect(r.error.message).toMatch(/^the song has no track "Nope"\. Its tracks are: Drums, Bass/);
    expect(r.output).toEqual(['before']);
  });

  it('refuses tracks written as chords or chord-following notes, sung tracks and the drums for notes', async () => {
    expect((await failed('song.track("Pad").notes("chorus1")')).error.message).toMatch(/"Pad" is written as chord events/);
    expect((await failed('song.track("Synths").notes("chorus1")')).error.message).toMatch(/noteRelative events/);
    expect((await failed('song.track("Vocal").notes("chorus1")')).error.message).toMatch(/is sung/);
    expect((await failed('song.track("Drums").notes("chorus1")')).error.message).toMatch(/plays drum hits, not notes/);
    expect((await failed('song.track("Bass").hit("chorus1", "kick", 1, 1)')).error.message).toMatch(/hit is for the Drums track/);
  });

  it('refuses values that do not fit, naming them', async () => {
    const e1 = await failed('local n = song.track("Bass").notes("chorus1")[1]\nn.pitch = 200');
    expect(e1.error).toMatchObject({ line: 2, message: 'pitch (a MIDI number) must be from 0 to 127, not 200' });
    expect((await failed('song.track("Bass").notes("chorus1")[1].velocity = 0')).error.message).toMatch(/velocity must be from 1 to 127/);
    expect((await failed('song.track("Bass").notes("chorus1")[1].beat = 5')).error.message).toMatch(/a bar here has 4 beats/);
    expect((await failed('song.track("Bass").notes("chorus1")[1].beat = 1.3')).error.message).toMatch(/is not a beat position the song can hold/);
    expect((await failed('song.track("Bass").notes("chorus1")[1].bar = 9')).error.message).toMatch(/chorus1 has 8 bars/);
    expect((await failed('song.track("Bass").notes("chorus1")[1].colour = 3')).error.message).toMatch(/^a note has pitch, bar, beat, length and velocity: there is no "colour"/);
    expect((await failed('song.track("Bass").add_note("verse1", { pitch = 40, bar = 1, beat = 1 })')).error.message).toBe('add_note needs length (in beats)');
    expect((await failed('song.track("Bass").add_note("verse1", { pitch = 40, bar = 1, beat = 1, length = 1, loud = 1 })')).error.message).toMatch(/"loud" is not one of them/);
    expect((await failed('song.tempo = 100')).error.message).toMatch(/song\.tempo cannot be changed/);
  });

  it('refuses a drum hit that is already there, and taking away one that is not', async () => {
    expect((await failed('song.track("Drums").hit("chorus1", "kick", 1, 1)')).error.message).toBe('there is already a kick at bar 1, beat 1 in chorus1');
    expect((await failed('song.track("Drums").unhit("chorus1", "crash", 1, 1.25)')).error.message).toBe('there is no crash at bar 1, beat 1.25 in chorus1 to take away');
    expect((await failed('song.track("Drums").hit("chorus1", "cowbell", 1, 1)')).error.message).toMatch(/no drum called "cowbell"/);
  });

  it('says to use a dot when a method is called with a colon', async () => {
    const r = await failed('local bass = song.track("Bass")\nbass:notes("chorus1")');
    expect(r.error).toMatchObject({ line: 2, message: 'use a dot, not a colon: write track.notes("verse1")' });
  });

  it('print takes one value', async () => {
    expect((await failed('print("a", 1, 2)')).error.message).toMatch(/^print takes one value here/);
  });

  it('a failed script leaves the input song untouched', async () => {
    const song = referenceSong();
    const r = await failed('song.track("Bass").notes("chorus1")[1].pitch = 70\nerror("stop here")', { song });
    expect(r.error).toMatchObject({ kind: 'runtime', line: 2, message: 'stop here' });
    expect(song).toEqual(referenceSong());
  });
});

describe('limits', () => {
  const quick: LuaLimits = { timeLimitMs: 200, memoryLimitBytes: SCRIPT_LIMITS.memoryLimitBytes };

  it('stops a script that runs too long', async () => {
    const r = await failed('print("go")\nwhile true do end', { limits: quick });
    expect(r.error).toMatchObject({ kind: 'timeout', line: 2, message: 'the script took too long (more than 0.2 seconds) and was stopped' });
  });

  it('stops it even when it catches the error with pcall', async () => {
    const r = await failed('while true do pcall(function() while true do end end) end', { limits: quick });
    expect(r.error.kind).toBe('timeout');
  });

  it('stops a script that uses too much memory, also inside pcall', async () => {
    const small: LuaLimits = { timeLimitMs: 2000, memoryLimitBytes: 2 * 1024 * 1024 };
    const grow = 'local t = {}\nlocal s = "0123456789"\nwhile true do s = s .. s add(t, s) end';
    const r = await failed(grow, { limits: small });
    expect(r.error).toMatchObject({ kind: 'memory', message: 'the script used more than 2 MB of memory and was stopped (out of memory)' });
    const caught = await failed(`local ok = pcall(function()\n${grow}\nend)\nprint("still running")`, { limits: small });
    expect(caught.error.kind).toBe('memory');
    expect(caught.output).toEqual([]);
  });

  it('a machine used after a memory error starts clean for the next run', async () => {
    const r = await run('print("fine")');
    expect(r.ok && r.output).toEqual(['fine']);
  });

  it('refuses numbers that do not fit PICO-8 numbers', () => {
    expect(toFixBits(32767.5)).toBe(32767.5 * 65536);
    expect(() => toFixBits(40000)).toThrow(/too big for Lua in this app: numbers go from -32768 to 32767/);
    expect(() => toFixBits(Number.NaN)).toThrow(/cannot be passed to Lua/);
  });
});

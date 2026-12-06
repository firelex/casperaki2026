// EDM ("Dance"), club form (owner 2026-12-02: "make EDM more varied, more club-like", after David Guetta & OneRepublic's
// "I Don't Wanna Wait"; then "review the algo/pattern ... make sure that the chosen drum and bass pattern work with each
// other ... on the instrumentation ... come up with your own" and "the instrument picker (which instruments, which
// combinations, which get doubled) and making the patterns work with each other is key"; docs/71-edm-club.md).
import { describe, expect, it } from 'vitest';
import { parseChord } from '@casperaki/music-theory';
import { BASE_GENRE_RECIPES } from '@casperaki/song-schema';

import { freshGenerateParams, orchestrate } from '../src/index.js';
import { fitsKick } from '../src/patterns/bass-fit.js';

// Fresh EDM songs carry the club rules' mark (freshGenerateParams); songs made before keep the legacy EDM.
const songs = Array.from({ length: 24 }, (_, i) => orchestrate(freshGenerateParams({ genre: 'edm', key: i % 3 === 0 ? 'Am' : 'A', bpm: 126 + (i % 4), seed: `club-${i}` })));
type Song = (typeof songs)[number];
type Bars = { notes: Record<string, { type: string; note?: number; duration?: number }[]> }[];
const bars = (song: Song, section: string, lane: string) => (song.arrangement[section]!.overrides[lane] as { bars: Bars } | undefined)?.bars;
const notes = (bar: Bars[number]) => Object.entries(bar.notes).flatMap(([k, es]) => es.map((e) => ({ beat: Number(k), ...e })));
const parts = (song: Song, section: string) => Object.keys(song.arrangement[section]!.overrides).filter((l) => !/Vocal|Backing/.test(l));
const typeOf = (song: Song, lane: string) => String(song.instrumentDefinitions.find((d) => d.name === lane)?.lowLevelType ?? '');
const isKeys = (song: Song, lane: string) => /^keys/.test(typeOf(song, lane));
const isPad = (song: Song, lane: string) => /Pad$/.test(typeOf(song, lane));
const isLead = (song: Song, lane: string) => /^leadSynths/.test(typeOf(song, lane));
const onsets = (b: Bars, pred: (n: number) => boolean) =>
  [...new Set(b.slice(0, 2).flatMap((bar, i) => notes(bar).filter((n) => pred(n.note!)).map((n) => Math.round((i * 4 + n.beat) * 8) / 8)))].sort((a, c) => a - c);

describe('EDM, club form', () => {
  it('stays the edm genre, draws its form from its choices (those of a radio length at its tempo): a drumless sung chorus, then the drop (the bridge)', () => {
    const forms = new Set(songs.map((s) => s.songStructure.map((x) => `${x.name}:${x.bars.length}`).join(' ')));
    const choices = new Set(BASE_GENRE_RECIPES.edm!.structureChoices!.map((c) => c.map(([n, b]) => `${n}:${b}`).join(' ')));
    // (at 126-129 bpm three of the four fit the radio length, the shortest runs 2:30; 24 songs may draw only two)
    expect(forms.size).toBeGreaterThanOrEqual(2);
    for (const f of forms) expect(choices.has(f), f).toBe(true);
    for (const song of songs) {
      expect(song.genre).toBe('edm');
      const names = song.songStructure.map((s) => s.name);
      expect(names.slice(0, 5)).toEqual(['intro1', 'verse1', 'preChorus1', 'chorus1', 'bridge1']);
      expect(names.at(-1)).toBe('outro1');
    }
  });

  it('every bass fits its section\'s kick: off a four-on-the-floor kick, locked to or clear of a broken one', () => {
    let checked = 0;
    let broken = 0;
    for (const song of songs) {
      for (const s of song.songStructure) {
        const drums = bars(song, s.name, 'Drums');
        const bass = bars(song, s.name, 'Bass');
        if (!drums || !bass) continue;
        const kicks = onsets(drums, (n) => n === 36 || n === 35);
        if (kicks.length < 8) broken++;
        expect(fitsKick(onsets(bass, () => true), kicks), `${s.name}: bass ${onsets(bass, () => true).join(',')} over kick ${kicks.join(',')}`).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(50);
    expect(broken, 'some drops and verses take a broken (garage, half-time) kick from the library').toBeGreaterThan(0);
  });

  it('the drums mix the club patterns with the library\'s; the basses the club lines with the library\'s', () => {
    const drumShapes = new Set<string>();
    const bassShapes = new Set<string>();
    for (const song of songs) {
      for (const name of ['verse1', 'bridge1']) {
        drumShapes.add(JSON.stringify(bars(song, name, 'Drums')![0]!.notes));
        bassShapes.add(onsets(bars(song, name, 'Bass')!, () => true).join(','));
      }
    }
    expect(drumShapes.size).toBeGreaterThan(8);
    expect(bassShapes.size).toBeGreaterThan(5);
  });

  it('parts by role: no drums under the sung chorus, chords alone in the break, a lead only in the drop or build', () => {
    for (const song of songs) {
      for (const s of song.songStructure) {
        const p = parts(song, s.name);
        if (/^(chorus|break)/.test(s.name)) expect(p, s.name).not.toContain('Drums');
        if (/^(intro|verse|chorus|break|outro)/.test(s.name)) expect(p.filter((l) => isLead(song, l)), s.name).toEqual([]);
        if (/^bridge/.test(s.name)) expect(p).toEqual(expect.arrayContaining(['Drums', 'Bass']));
        // Never the pad and the keys holding chords together under a pluck.
        const pluck = p.some((l) => typeOf(song, l) === 'synthsPlucked');
        if (pluck) expect(p.some((l) => isPad(song, l)) && p.some((l) => isKeys(song, l)), `${s.name}: pad, keys and pluck`).toBe(false);
      }
    }
  });

  it('the last drop has more parts than the first', () => {
    for (const song of songs) {
      const drops = song.songStructure.filter((s) => s.name.startsWith('bridge')).map((s) => s.name);
      expect(parts(song, drops.at(-1)!).length, drops.join(' ')).toBeGreaterThanOrEqual(parts(song, drops[0]!).length);
    }
    expect(songs.some((song) => parts(song, 'bridge2').length > parts(song, 'bridge1').length)).toBe(true);
  });

  it('doubling is deliberate: a lead in the drop stabs the same chords an octave above the rhythm part, or answers it', () => {
    let doubled = 0;
    let answered = 0;
    // Songs made before the lessons (since 2026-12-03 the drop lead plays the chorus melody: the lessons' test below).
    const before = Array.from({ length: 24 }, (_, i) => {
      const p = freshGenerateParams({ genre: 'edm', key: i % 3 === 0 ? 'Am' : 'A', bpm: 126 + (i % 4), seed: `club-${i}` });
      const { recipeLessons: _mark, ...rest } = p.params as Record<string, unknown>;
      return orchestrate({ ...p, params: rest });
    });
    for (const song of before) {
      const s = song.songStructure.find((x) => x.name === 'bridge1')!;
      const p = parts(song, 'bridge1');
      const pluck = p.find((l) => typeOf(song, l) === 'synthsPlucked');
      const lead = p.find((l) => isLead(song, l));
      if (!pluck || !lead) continue;
      const pl = notes(bars(song, 'bridge1', pluck)![0]!);
      const ld = notes(bars(song, 'bridge1', lead)![0]!);
      if ([...pl, ...ld].some((n) => n.type !== 'note')) continue; // a library pattern (chord-relative notes), not stabs
      for (const n of ld) {
        const chord = parseChord(s.bars[0]!.chords[Math.floor(n.beat)]!);
        expect(chord.intervals.map((iv) => (chord.root + iv) % 12)).toContain(n.note! % 12);
        expect(n.note!).toBeGreaterThanOrEqual(72);
      }
      const same = JSON.stringify([...new Set(pl.map((n) => n.beat))]) === JSON.stringify([...new Set(ld.map((n) => n.beat))]);
      if (same) doubled++;
      else answered++;
    }
    expect(doubled).toBeGreaterThan(0);
    expect(answered).toBeGreaterThan(0);
  });

  it('no guitars, pop strings or brass; one four-chord loop all song', () => {
    for (const song of songs) {
      expect(song.instrumentDefinitions.map((d) => String(d.lowLevelType)).filter((t) => /[Gg]uitar|popHigh|popLow|popStrings|popBrass/.test(t))).toEqual([]);
      expect(new Set(song.songStructure.map((s) => s.bars.slice(0, 4).map((b) => b.chords[0]).join(' '))).size).toBe(1);
    }
  });

  it('the bass and synths pump where the drums play; the build stops before the sung chorus', () => {
    for (const song of songs) {
      const sp = song.arrangement['bridge1']!.signalProcessors as Record<string, { volume?: { value: number }[] }>;
      expect(Math.min(...sp['Bass']!.volume!.map((p) => p.value))).toBe(-8);
      expect(notes(bars(song, 'preChorus1', 'Drums')!.at(-1)!).filter((n) => n.note === 36)).toEqual([]);
    }
  });
});

describe('EDM, club roster', () => {
  it('every track of the song plays somewhere (no unused tracks)', () => {
    for (const song of songs) {
      const used = new Set(song.songStructure.flatMap((s) => parts(song, s.name)));
      const tracks = song.instrumentDefinitions.map((d) => d.name).filter((n) => !/^(Vocal|Backing|Loop)/.test(n));
      expect(tracks.filter((t) => !used.has(t))).toEqual([]);
    }
  });
});

describe('the drop and the run-up to it (EDM and Bubblegum)', () => {
  const bubblegum = ['d1', 'd2', 'd3', 'd4'].map((seed) => orchestrate({ genre: 'casperakiPopBubblegum', key: 'B', bpm: 109, seed }));
  const all = [...songs.slice(0, 8), ...bubblegum];
  const transitionsOf = (song: Song, name: string) => song.arrangement[name]!.transitions as Record<string, { type: string; placement: string }>;

  it('every drop starts with a crash and a low impact and carries none of the bridge\'s other transitions', () => {
    for (const song of all) {
      for (const s of song.songStructure.filter((x) => x.name.startsWith('bridge'))) {
        const t = transitionsOf(song, s.name);
        const own = Object.keys(t).filter((k) => (t[k] as { atBar?: number }).atBar === undefined);
        expect(own.sort(), `${song.genre} ${s.name}`).toEqual(['cymbalsCrashHit', 'fxLowImpact']);
        for (const k of own) expect(t[k]!.placement).toBe('beginningOfSegment');
      }
    }
  });

  it('a drop of 16 bars or more runs up into its middle like a second drop (owner 2026-12-06), songs made before do not', () => {
    let long = 0;
    for (const song of songs) {
      for (const s of song.songStructure.filter((x) => x.name.startsWith('bridge'))) {
        const t = transitionsOf(song, s.name) as Record<string, { type: string; placement: string; atBar?: number }>;
        const mid = Object.entries(t).filter(([, e]) => e.atBar !== undefined);
        if (s.bars.length < 16) {
          expect(mid, `${s.name}`).toEqual([]);
          continue;
        }
        long++;
        const at = s.bars.length / 2 + 1;
        expect(Object.fromEntries(mid.map(([k, e]) => [k, [e.type, e.placement, e.atBar]])), `${song.seed} ${s.name}`).toEqual({
          fxNoiseRise: ['fxNoiseRise', 'endOfSegment', at],
          fxUplifter: ['fxUplifter', 'endOfSegment', at],
          edmSnareDrumRoll: ['edmSnareDrumRoll', 'endOfSegment', at],
          [`cymbalsCrashHit@${at}`]: ['cymbalsCrashHit', 'beginningOfSegment', at],
          [`fxLowImpact@${at}`]: ['fxLowImpact', 'beginningOfSegment', at],
        });
      }
    }
    expect(long).toBeGreaterThan(0);
    // made before the mark: no transition inside a drop
    const before = orchestrate({ ...freshGenerateParams({ genre: 'edm', key: 'A', bpm: 128, seed: 'club-0' }), params: { ...freshGenerateParams({ genre: 'edm', key: 'A', bpm: 128, seed: 'club-0' }).params, midDrop: false } });
    for (const s of before.songStructure) expect(Object.values(transitionsOf(before, s.name)).filter((e) => (e as { atBar?: number }).atBar !== undefined)).toEqual([]);
  });

  it('the section before a drop ends with a noise riser, an uplifter and a snare roll', () => {
    for (const song of all) {
      song.songStructure.forEach((s, i) => {
        if (!song.songStructure[i + 1]?.name.startsWith('bridge') || s.name.startsWith('bridge')) return;
        const t = transitionsOf(song, s.name);
        for (const tag of ['fxNoiseRise', 'fxUplifter', 'edmSnareDrumRoll']) expect(t[tag]?.placement, `${song.genre} ${s.name} ${tag}`).toBe('endOfSegment');
      });
    }
  });

  it('a drop\'s drums are not filtered; a drumless run-up opens a filter on its synths, pad and keys', () => {
    let swept = 0;
    for (const song of all) {
      song.songStructure.forEach((s, i) => {
        const sp = song.arrangement[s.name]!.signalProcessors as Record<string, { type?: string; lowPassFilter?: { value: number }[] }>;
        if (s.name.startsWith('bridge')) expect(sp['Drums']?.type, `${song.genre} ${s.name}`).toBeUndefined();
        if (!song.songStructure[i + 1]?.name.startsWith('bridge') || s.name.startsWith('bridge')) return;
        if (parts(song, s.name).includes('Drums')) return;
        const melodic = parts(song, s.name).filter((l) => l !== 'Bass');
        expect(melodic.length).toBeGreaterThan(0);
        for (const l of melodic) {
          const values = sp[l]!.lowPassFilter!.map((p) => p.value);
          expect(values[0]).toBe(300);
          expect(values.at(-1)).toBe(20000);
          swept++;
        }
      });
    }
    expect(swept).toBeGreaterThan(0);
  });

  it('the run-up breathes: nothing but the voice in its last half beat', () => {
    for (const song of all) {
      song.songStructure.forEach((s, i) => {
        if (!song.songStructure[i + 1]?.name.startsWith('bridge') || s.name.startsWith('bridge')) return;
        const end = s.bars.length * 4 - 0.5;
        for (const lane of parts(song, s.name)) {
          bars(song, s.name, lane)!.forEach((bar, b) =>
            notes(bar).forEach((n) => expect(b * 4 + n.beat + (n.duration ?? 0), `${song.genre} ${s.name} ${lane}`).toBeLessThanOrEqual(end + 1e-9)),
          );
        }
      });
    }
  });
});

describe('EDM songs made before the club rules', () => {
  it('regenerate as they were made (no club form, sung bridge): Sing and edits keep working on them', () => {
    const old = orchestrate({ genre: 'edm', key: 'A', bpm: 126, seed: 'club-0' });
    expect(old.songStructure.map((s) => s.name)).not.toEqual(songs[0]!.songStructure.map((s) => s.name));
    expect(old.songStructure.some((s) => s.name === 'intro' || s.name === 'intro1')).toBe(true);
    expect(JSON.stringify(old.generator?.params)).not.toContain('baseRecipe');
    expect(JSON.stringify(songs[0]!.generator?.params)).toContain('"baseRecipe":true');
  });
});

describe('Casperaki Dance – Extended', () => {
  const ext = Array.from({ length: 12 }, (_, i) => orchestrate({ genre: 'casperakiDanceExtended', key: i % 2 ? 'Am' : 'F', bpm: 124 + (i % 4), seed: `ext-${i}` }));
  const minutes = (song: Song) => (song.songStructure.reduce((n, s) => n + s.bars.length, 0) * 4 * 60) / song.bpm / 60;

  it('runs about 6 to 9 minutes in one of three DJ forms', () => {
    expect(new Set(ext.map((s) => s.songStructure.map((x) => `${x.name}:${x.bars.length}`).join(' '))).size).toBe(3);
    for (const song of ext) {
      expect(song.genre).toBe('casperakiDanceExtended');
      expect(minutes(song)).toBeGreaterThan(5.8);
      expect(minutes(song)).toBeLessThan(9);
    }
  });

  it('DJ intro and outro: drums and bass to mix in and out of, no chords; the bass fits the beat', () => {
    for (const song of ext) {
      for (const name of ['intro1', 'outro1']) {
        const p = parts(song, name);
        expect(p, name).toEqual(expect.arrayContaining(['Drums', 'Bass']));
        expect(p.filter((l) => isPad(song, l) || isKeys(song, l)), name).toEqual([]);
        const kicks = onsets(bars(song, name, 'Drums')!, (n) => n === 36 || n === 35);
        expect(fitsKick(onsets(bars(song, name, 'Bass')!, () => true), kicks), name).toBe(true);
      }
    }
  });

  it('sung sections of a type have one length (lyrics are written per type); the drops are not sung', () => {
    for (const song of ext) {
      const byType = new Map<string, Set<number>>();
      for (const s of song.songStructure) {
        const t = s.name.replace(/\d+$/u, '');
        if (!byType.has(t)) byType.set(t, new Set());
        byType.get(t)!.add(s.bars.length);
      }
      for (const t of ['verse', 'preChorus', 'chorus']) expect(byType.get(t)?.size ?? 1, t).toBe(1);
      for (const s of song.songStructure.filter((x) => x.name.startsWith('bridge'))) expect(parts(song, s.name)).not.toContain('Vocal');
    }
  });
});

describe('EDM lesson: quieter melodic parts under the voice (owner 2026-12-03)', () => {
  it('keys, pluck and synths are 6 dB down in the verse, 3 in the chorus; the drop and older songs unchanged', async () => {
    const { freshGenerateParams, orchestrate: make } = await import('../src/index.js');
    const p = freshGenerateParams({ genre: 'edm', key: 'Am', bpm: 128, seed: 'q-1' });
    const { recipeLessons: _mark, ...before } = p.params as Record<string, unknown>;
    const now = make(p);
    const old = make({ ...p, params: before });
    const vol = (song: ReturnType<typeof make>, sec: string, lane: string) =>
      ((song.arrangement[sec] as { signalProcessors?: Record<string, { volume?: { value: number }[] }> }).signalProcessors?.[lane]?.volume ?? []).map((x) => x.value);
    expect(Math.max(...vol(now, 'verse1', 'PluckedSynths'))).toBe(Math.max(...vol(old, 'verse1', 'PluckedSynths')) - 6);
    expect(vol(now, 'chorus1', 'PluckedSynths')).toEqual([-3, -3]);
    expect(vol(now, 'bridge1', 'PluckedSynths')).toEqual(vol(old, 'bridge1', 'PluckedSynths'));
    expect(vol(now, 'verse1', 'Bass')).toEqual(vol(old, 'verse1', 'Bass'));
  });
});

describe('EDM lesson: simple hooks sung whole (owner 2026-12-03: "much simpler" melodies)', () => {
  it('a song made with the lesson sings few notes a bar; an older song keeps its melody', async () => {
    const { freshGenerateParams, orchestrate: make } = await import('../src/index.js');
    const fresh = freshGenerateParams({ genre: 'edm', key: 'Am', bpm: 128, seed: 'simple-1' });
    // New songs follow the melody formula instead (owner 2026-12-04: "The new rules trump everything").
    const { catchyMelodies: _new, ...lesson } = fresh.params as Record<string, unknown>;
    const p = { ...fresh, params: lesson };
    const { recipeLessons: _mark, ...before } = lesson;
    const perBar = (song: ReturnType<typeof make>) => {
      // The verse and pre-chorus: the chorus comes from the Schlager bank (a later lesson).
      const bars = song.songStructure.filter((s) => /^(verse|preChorus)/.test(s.name)).flatMap((s) => ((song.arrangement[s.name]!.overrides as { Vocal?: { bars: { notes: object }[] } }).Vocal?.bars ?? []));
      return bars.reduce((a, b) => a + Object.keys(b.notes).length, 0) / bars.length;
    };
    expect(perBar(make(p))).toBeLessThanOrEqual(2.5);
    expect(perBar(make({ ...p, params: before }))).toBeGreaterThan(2.5);
  });
});

describe('EDM lessons: pulsing verse pad, lower pre-chorus and chorus (owner 2026-12-03)', () => {
  it('every verse has the pad, pumping 10 dB; pre-chorus and chorus sing no higher than B4', async () => {
    const { freshGenerateParams, orchestrate: make } = await import('../src/index.js');
    for (const [i, key] of ['Am', 'F', 'C#m', 'G'].entries()) {
      const song = make(freshGenerateParams({ genre: 'edm', key, bpm: 120 + i * 7, seed: `lower-${i}` }));
      for (const s of song.songStructure) {
        const type = s.name.replace(/\d+$/, '');
        const sec = song.arrangement[s.name] as { overrides: Record<string, { bars?: { notes: Record<string, { note?: number }[]> }[] }>; signalProcessors?: Record<string, { volume?: { value: number }[] }> };
        if (type === 'verse') {
          expect(sec.overrides.Pad).toBeDefined();
          expect(Math.min(...(sec.signalProcessors?.Pad?.volume ?? []).map((p) => p.value))).toBe(-10);
        }
        if (type === 'preChorus' || type === 'chorus') {
          const notes = (sec.overrides.Vocal?.bars ?? []).flatMap((b) => Object.values(b.notes).flat().map((e) => e.note ?? 0));
          expect(Math.max(...notes)).toBeLessThanOrEqual(71);
        }
      }
    }
  });
});

describe('EDM lessons after "more like Guetta" (owner 2026-12-03)', () => {
  it('an arpeggio simmers in the intro, verse and chorus; the drop lead plays the chorus melody', async () => {
    const { freshGenerateParams, orchestrate: make } = await import('../src/index.js');
    const song = make(freshGenerateParams({ genre: 'edm', key: 'Am', bpm: 126, seed: 'guetta-1' }));
    type Lane = { bars: { notes: Record<string, { note?: number; duration?: number }[]> }[] };
    const lane = (sec: string, l: string) => (song.arrangement[sec]!.overrides as Record<string, Lane | undefined>)[l];
    for (const sec of ['intro1', 'verse1', 'chorus1']) {
      const pluck = lane(sec, 'PluckedSynths');
      expect(pluck, sec).toBeDefined();
      expect(Object.keys(pluck!.bars[0]!.notes)).toHaveLength(16);
    }
    const chorus = lane('chorus1', 'Vocal')!.bars[0]!.notes;
    const drop = lane('bridge1', 'Synths')!.bars[0]!.notes;
    expect(Object.keys(drop).sort()).toEqual(Object.keys(chorus).sort());
    const first = Object.keys(chorus).sort((a, b) => +a - +b)[0]!;
    expect(drop[first]![0]!.note).toBe(chorus[first]![0]!.note! + 12);
  });
});

describe('EDM: an extended form with a sung bridge (owner 2026-12-03, "Extend the form")', () => {
  it('added sections are recorded, the existing ones regenerate unchanged, and the break is sung', async () => {
    const { addSection, freshGenerateParams, generatorParams, lyricsFirstParts, orchestrate: make, writeMelody } = await import('../src/index.js');
    let song = writeMelody(make(freshGenerateParams({ genre: 'edm', key: 'Am', bpm: 126, seed: 'extend-1' })));
    const orig = song;
    const at = (n: string) => song.songStructure.findIndex((s) => s.name === n);
    song = addSection(song, 'break', at('bridge2') + 1, 8).song;
    song = addSection(song, 'chorus', at('break1') + 1, 8).song;
    const regen = make(generatorParams(song));
    for (const s of orig.songStructure) {
      expect((regen.arrangement[s.name]!.overrides as Record<string, unknown>).Vocal, s.name).toEqual((orig.arrangement[s.name]!.overrides as Record<string, unknown>).Vocal);
    }
    expect(Object.keys(song.arrangement['break1']!.overrides)).toContain('Vocal');
    expect(lyricsFirstParts(generatorParams(song)).map((p) => p.part)).toContain('break');
  });
});

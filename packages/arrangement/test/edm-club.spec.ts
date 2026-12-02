// EDM ("Dance"), club form (owner 2026-12-02: "make EDM more varied, more club-like", after David Guetta & OneRepublic's
// "I Don't Wanna Wait"; then "review the algo/pattern ... make sure that the chosen drum and bass pattern work with each
// other ... on the instrumentation ... come up with your own" and "the instrument picker (which instruments, which
// combinations, which get doubled) and making the patterns work with each other is key"; docs/71-edm-club.md).
import { describe, expect, it } from 'vitest';
import { parseChord } from '@casperaki/music-theory';

import { orchestrate } from '../src/index.js';
import { fitsKick } from '../src/patterns/bass-fit.js';

const songs = Array.from({ length: 24 }, (_, i) => orchestrate({ genre: 'edm', key: i % 3 === 0 ? 'Am' : 'A', bpm: 126 + (i % 4), seed: `club-${i}` }));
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
  it('stays the edm genre, draws its form from three: a drumless sung chorus, then the drop (the bridge)', () => {
    expect(new Set(songs.map((s) => s.songStructure.map((x) => `${x.name}:${x.bars.length}`).join(' '))).size).toBe(3);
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
    for (const song of songs) {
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

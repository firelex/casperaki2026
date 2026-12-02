// Per-section generator settings used to rework a song (owner 2026-12-02 on Casper Pop: "vary the rhythm in the rap
// section", "Not 100% on the bass line in the bridge"): sectionDrumStyles and bass808Sections.
import { describe, expect, it } from 'vitest';

import { orchestrate } from '../src/index.js';

const base = { genre: 'casperakiPop', key: 'E', bpm: 120, seed: 'section-params' } as const;
const lane = (song: ReturnType<typeof orchestrate>, sec: string, name: string) => JSON.stringify(song.arrangement[sec]!.overrides[name]);

describe('per-section generator settings', () => {
  const plain = orchestrate(base);
  const bridge = plain.songStructure.find((s) => s.name.startsWith('bridge'))?.name;
  const verse = plain.songStructure.find((s) => s.name.startsWith('verse'))!.name;

  it('sectionDrumStyles changes only that section\'s drums', () => {
    const song = orchestrate({ ...base, params: { sectionDrumStyles: { [verse]: ['authored-urban-trap-hats'] } } });
    expect(lane(song, verse, 'Drums')).not.toEqual(lane(plain, verse, 'Drums'));
    for (const s of plain.songStructure) if (s.name !== verse) expect(lane(song, s.name, 'Drums')).toEqual(lane(plain, s.name, 'Drums'));
  });

  it('bass808Sections puts a bass note on each kick of that section, held', () => {
    const sec = bridge ?? verse;
    const song = orchestrate({ ...base, params: { bass808Sections: [sec] } });
    const bars = song.arrangement[sec]!.overrides.Bass!.bars;
    const drums = song.arrangement[sec]!.overrides.Drums!.bars;
    bars.forEach((bar, i) => {
      const kicks = Object.entries(drums[i]!.notes).filter(([, es]) => es.some((e) => 'note' in e && (e.note === 35 || e.note === 36))).map(([p]) => Number(p));
      const onsets = Object.keys(bar.notes).map(Number);
      for (const o of onsets) expect(kicks).toContain(o);
    });
  });

  it('sectionFills sets or removes a section\'s fill, the other fills stay', () => {
    const chorus = plain.songStructure.find((s) => s.name.startsWith('chorus'))!.name;
    const song = orchestrate({ ...base, params: { sectionFills: { [chorus]: { patternMiddleOfSegment: { figure: 'roll', beats: 2, take: 3 } }, [verse]: { patternMiddleOfSegment: null } } } });
    const mid = song.arrangement[chorus]!.fills?.Drums?.patterns?.patternMiddleOfSegment as Record<string, string>;
    expect(Object.values(mid).some((g) => g.slice(0, 16) === '-'.repeat(16) && g.includes('x'))).toBe(true);
    expect(song.arrangement[verse]!.fills?.Drums?.patterns?.patternMiddleOfSegment).toBeUndefined();
    for (const s of plain.songStructure) {
      if (s.name !== chorus && s.name !== verse) expect(JSON.stringify(song.arrangement[s.name]!.fills)).toEqual(JSON.stringify(plain.arrangement[s.name]!.fills));
    }
    expect(() => orchestrate({ ...base, params: { sectionFills: { [chorus]: { patternMiddleOfSegment: { figure: 'cowbell', beats: 2 } } } } })).toThrow(/no figure "cowbell"/);
  });

  it('sectionFills "over" keeps the drawn fill and lays the figure over its end', () => {
    const chorus = plain.songStructure.find((s) => s.name.startsWith('chorus'))!.name;
    const drawn = plain.arrangement[chorus]!.fills?.Drums?.patterns?.patternMiddleOfSegment as Record<string, string>;
    const song = orchestrate({ ...base, params: { sectionFills: { [chorus]: { patternMiddleOfSegment: { figure: 'stutter', beats: 0.5, over: true } } } } });
    const mid = song.arrangement[chorus]!.fills?.Drums?.patterns?.patternMiddleOfSegment as Record<string, string>;
    for (const [lane, grid] of Object.entries(drawn)) expect(mid[lane]!.slice(0, 28)).toEqual(grid.slice(0, 28));
  });

  it('sectionFills { grids } plays the given fill as is', () => {
    const chorus = plain.songStructure.find((s) => s.name.startsWith('chorus'))!.name;
    const grids = { snareDrum1: '----------------x000x0x0x0000000', clap: '----------------0000000000000000' };
    const song = orchestrate({ ...base, params: { sectionFills: { [chorus]: { patternMiddleOfSegment: { grids } } } } });
    expect(song.arrangement[chorus]!.fills?.Drums?.patterns?.patternMiddleOfSegment).toEqual(grids);
    expect(() => orchestrate({ ...base, params: { sectionFills: { [chorus]: { patternMiddleOfSegment: { grids: { clap: 'x' } } } } } })).toThrow(/32 cells/);
  });

  it('bassHeldSections holds one note a bar, the whole bar', () => {
    const sec = bridge ?? verse;
    const song = orchestrate({ ...base, params: { bassHeldSections: [sec] } });
    for (const bar of song.arrangement[sec]!.overrides.Bass!.bars) {
      const events = Object.entries(bar.notes).flatMap(([p, es]) => es.map((e) => [Number(p), (e as { duration?: number }).duration] as const));
      if (events.length === 0) continue;
      expect(events).toEqual([[0, 4]]);
    }
  });

  it('refuses malformed values', () => {
    expect(() => orchestrate({ ...base, params: { bass808Sections: 'bridge1' } })).toThrow(/list of section names/);
    expect(() => orchestrate({ ...base, params: { sectionDrumStyles: { [verse]: [] } } })).toThrow(/drum style names/);
  });
});

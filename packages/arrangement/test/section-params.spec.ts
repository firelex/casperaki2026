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

  it('refuses malformed values', () => {
    expect(() => orchestrate({ ...base, params: { bass808Sections: 'bridge1' } })).toThrow(/list of section names/);
    expect(() => orchestrate({ ...base, params: { sectionDrumStyles: { [verse]: [] } } })).toThrow(/drum style names/);
  });
});

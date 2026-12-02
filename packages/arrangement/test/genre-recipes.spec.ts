// Genre recipes in the generator (docs/superpowers/specs/2026-11-28-genre-recipes-design.md): Casperaki Pop is
// generated as Bright Pop with Dr. Luke drums, an electric guitar in every section and its own measured drum
// patterns (trap verses, pop elsewhere; docs/69-casperaki-pop-drums.md).
import { describe, expect, it } from 'vitest';
import { GENRE_RECIPES } from '@casperaki/song-schema';

import { createRng } from '@casperaki/music-theory';
import { drumKit, generateDrumPattern, generatorParams, orchestrate, selectDrumBlueprint } from '../src/index.js';
import { selectVirtualGuitaristPattern } from '../src/patterns/virtual-guitarist-bank.js';
import { drumStylesFor } from '../src/patterns/drums.js';

const ELECTRIC_CLEAN = ['electricGuitarsDominoStereo', 'electricGuitarsLpChorusStereo'];
const song = orchestrate({ genre: 'casperakiPop', key: 'C', bpm: 110, seed: 'casperaki-pop' });

describe('Casperaki Pop', () => {
  it('keeps its genre on the song and in its generator params (regenerating replays the recipe)', () => {
    expect(song.genre).toBe('casperakiPop');
    expect((song.generator!.params as { genre: string }).genre).toBe('casperakiPop');
    const again = orchestrate(generatorParams(song));
    expect(again.arrangement).toEqual(song.arrangement);
  });

  it('a clean electric guitar plays in every section', () => {
    const guitar = song.instrumentDefinitions.find((d) => ELECTRIC_CLEAN.includes(String(d.lowLevelType)));
    expect(guitar, JSON.stringify(song.instrumentDefinitions.map((d) => [d.name, d.lowLevelType]))).toBeDefined();
    for (const s of song.songStructure) expect(Object.keys(song.arrangement[s.name]!.overrides), s.name).toContain(guitar!.name);
  });

  it('its kick, snare and clap are Dr. Luke samples; the rest of the kit is Bright Pop\'s', () => {
    const kit = drumKit('casperakiPop');
    for (const role of ['bassDrum1', 'bassDrum2', 'snareDrum1', 'snareDrum2', 'clap', 'snap']) {
      expect(kit.find((s) => s.role === role)!.entry!.library, role).toBe('drLuke');
    }
    const bright = drumKit('brightPop');
    expect(kit.find((s) => s.role === 'hiHatClosed1')!.entry!.id).toBe(bright.find((s) => s.role === 'hiHatClosed1')!.entry!.id);
  });

  it('its verses take the trap-flavour generator, its pre-chorus, chorus and bridge the pop flavour; intros, outros and breaks Bright Pop\'s own (owner 2026-12-02)', () => {
    const r = { recipe: GENRE_RECIPES.casperakiPop };
    expect(drumStylesFor(r, 'verse2')).toEqual(['casperaki-pop-verse']);
    for (const s of ['preChorus1', 'chorus1', 'chorus2', 'bridge1']) expect(drumStylesFor(r, s), s).toEqual(['casperaki-pop-section']);
    for (const s of ['intro', 'outro', 'break1']) expect(drumStylesFor(r, s), s).toBeUndefined();
    expect(drumStylesFor({}, 'verse1')).toBeUndefined();
    expect(selectDrumBlueprint(createRng('v'), 'brightPop', ['casperaki-pop-verse']).blueprintBars).toBe(4);
    expect(() => selectDrumBlueprint(createRng('x'), 'brightPop', ['nope'])).toThrow(/nope/u);
  });

  // Owner 2026-11-28: "In the latest casperaki song I wasn't able to get proper strummed guitars" (the Funk and R&B
  // patterns are a strum a bar and single-string picking).
  it('its guitar strums: recorded strums only, at least 4 a bar, a third or more off the beat, from both banks', () => {
    const sources = new Set<string>();
    for (const bpm of [95, 110, 120, 129]) {
      for (let i = 0; i < 25; i++) {
        const sel = selectVirtualGuitaristPattern(createRng(`g${bpm}-${i}`), 'brightPop', bpm, GENRE_RECIPES.casperakiPop.guitarPatterns);
        sources.add(sel.source);
        const events = sel.pattern.bars.flatMap((bar) => Object.entries(bar.notes).flatMap(([beat, evs]) => evs.map((e) => ({ beat: Number.parseFloat(beat), e: e as { type: string; event?: string } }))));
        expect(events.filter((x) => x.e.type === 'strum'), sel.patternName).toEqual([]);
        const strums = events.filter((x) => x.e.type === 'virtualGuitarist' && x.e.event!.startsWith('chord'));
        expect(strums.length / sel.pattern.bars.length, sel.patternName).toBeGreaterThanOrEqual(4);
        expect(strums.filter((x) => x.beat % 1 !== 0).length / strums.length, sel.patternName).toBeGreaterThanOrEqual(0.3);
        // short, choppy pop strums (owner 2026-11-28: "the latest song sounds almost like a rock pattern"): 70% or more
        // short strums, and no Country patterns
        expect(strums.filter((x) => x.e.event!.includes('Short')).length / strums.length, sel.patternName).toBeGreaterThanOrEqual(0.7);
        expect(sel.patternName).not.toMatch(/-Country-/u);
      }
    }
    expect([...sources].sort()).toEqual(['main', 'stefan']);
    expect(() => selectVirtualGuitaristPattern(createRng('x'), 'brightPop', 110, { families: ['Nope'] })).toThrow(/Nope/u);
  });

  // Owner 2026-11-28: "casperaki pop should always use strum patterns, no finger-picking" (pattern-lab styles too).
  it('a song\'s guitars play no single strings, in any section', () => {
    for (const seed of ['s1', 's2', 's3', 's4', 's5', 's6']) {
      const song = orchestrate({ genre: 'casperakiPop', key: 'C', bpm: 118, seed });
      for (const [sec, a] of Object.entries(song.arrangement)) {
        for (const [track, o] of Object.entries(a.overrides)) {
          if (!track.startsWith('Guitar')) continue;
          for (const b of o.bars ?? []) for (const evs of Object.values(b.notes ?? {})) for (const e of evs ?? []) expect((e as { type: string }).type, `${seed} ${sec} ${track}`).not.toBe('strum');
        }
      }
    }
  });

  it('has no recipe hi-hats or half-time verses any more: the verse generator writes its own hats and is half time already', () => {
    const recipe = GENRE_RECIPES.casperakiPop as { hiHats?: unknown; drumHalfTime?: unknown };
    expect(recipe.hiHats).toBeUndefined();
    expect(recipe.drumHalfTime).toBeUndefined();
  });

  it('the legacy section variety never takes the verses\' hip-hop groove or their hi-hats (owner 2026-11-28: "not sure it always gets that hip hop rhythm in the verse")', () => {
    const HATS = new Set([42, 44, 46]);
    const notesOf = (pat: { bars: { notes?: Record<string, { note?: number }[]> }[] }) =>
      pat.bars.flatMap((b) => Object.values(b.notes ?? {}).flat().map((e) => e.note));
    for (let i = 0; i < 12; i++) {
      const s = orchestrate({ genre: 'casperakiPop', key: 'C', bpm: 105, seed: `groove-${i}` });
      for (const seg of s.songStructure.filter((x) => x.name.startsWith('verse'))) {
        const pat = s.arrangement[seg.name]!.overrides['Drums'] as never;
        if (!pat) continue;
        const notes = notesOf(pat);
        expect(notes.some((n) => HATS.has(n!)), `${i} ${seg.name} has hi-hats`).toBe(true);
        expect(notes.some((n) => n === 36 || n === 35), `${i} ${seg.name} has its kick`).toBe(true);
      }
    }
  });

  it('a bouncy plucked synth plays in every section but the verses, and every guitar is a clean electric, never acoustic or distorted (owner 2026-11-28)', () => {
    for (let i = 0; i < 12; i++) {
      const s = orchestrate({ genre: 'casperakiPop', key: 'C', bpm: 105, seed: `roster-${i}` });
      const types = s.instrumentDefinitions.map((d) => [d.name, String(d.instrumentGroup), String(d.lowLevelType)] as const);
      const pluck = types.find(([, , low]) => low === 'synthsPlucked');
      expect(pluck, `${i}: ${JSON.stringify(types)}`).toBeDefined();
      // every section but the lean verses (see "lean verse, full chorus")
      for (const seg of s.songStructure.filter((x) => !x.name.startsWith('verse'))) expect(Object.keys(s.arrangement[seg.name]!.overrides), `${i} ${seg.name}`).toContain(pluck![0]);
      for (const [name, group, low] of types) {
        if (!/guitar/iu.test(group) && !/guitar/iu.test(low)) continue;
        expect(ELECTRIC_CLEAN, `${i} ${name} ${low}`).toContain(low);
      }
    }
  });

  it('lean verse, full chorus: a verse plays drums, bass, the guitar and one more part (never the plucked synth); a chorus has more parts than the verse, rotating as the patterns do (owner 2026-11-28: "as long as we have more in the chorus than in the verse")', () => {
    const parts = (s: ReturnType<typeof orchestrate>, sec: string) =>
      Object.keys(s.arrangement[sec]!.overrides).filter((k) => !/^(Vocal|Backing vocals)/u.test(k) && k !== 'Loop').sort();
    let notFull = 0;
    for (let i = 0; i < 10; i++) {
      const s = orchestrate({ genre: 'casperakiPop', key: 'C', bpm: 110, seed: `variety-${i}` });
      const guitar = s.instrumentDefinitions.find((d) => ELECTRIC_CLEAN.includes(String(d.lowLevelType)))!.name;
      const pluck = s.instrumentDefinitions.find((d) => d.lowLevelType === 'synthsPlucked')!.name;
      const song = s.instrumentDefinitions.map((d) => d.name).filter((n) => !/^(Vocal|Backing vocals)/u.test(n) && n !== 'Loop').sort();
      for (const seg of s.songStructure) {
        const p = parts(s, seg.name);
        if (seg.name.startsWith('verse')) {
          expect(p, `${i} ${seg.name}`).toEqual(expect.arrayContaining(['Bass', 'Drums', guitar]));
          expect(p.length, `${i} ${seg.name} ${p}`).toBe(4);
          expect(p, `${i} ${seg.name}`).not.toContain(pluck);
        }
      }
      // the chorus has more parts than the verse, drawn as the patterns rotate (not every part of the song every time)
      const verseCount = parts(s, s.songStructure.find((x) => x.name.startsWith('verse'))!.name).length;
      for (const seg of s.songStructure.filter((x) => x.name.startsWith('chorus'))) {
        expect(parts(s, seg.name).length, `${i} ${seg.name}`).toBeGreaterThan(verseCount);
        if (parts(s, seg.name).length < song.length) notFull++;
      }
    }
    expect(notFull, 'some choruses rotate parts out').toBeGreaterThan(0);
  });

  it('a base genre is generated as before (no recipe)', () => {
    expect(orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'casperaki-pop' }).genre).toBe('brightPop');
  });
});

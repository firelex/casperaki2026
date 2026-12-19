// Organic Vibes brass (docs/superpowers/specs/2026-12-09-brass-writer-design.md). Owner 2026-12-09: "For Organic Vibes,
// I would use it with caution … Organic Vibes is the genre where we can be a bit more experimental."
import { createRng } from '@casperaki/music-theory';
import { describe, expect, it } from 'vitest';

import { BRASS_STYLES, pickVariant } from '../../src/arrangement-polish/brass-writer/styles.js';
import { writeBrassSection } from '../../src/arrangement-polish/brass-writer/write.js';
import { lead, spansOf } from './helpers.js';

const organic = BRASS_STYLES['organicVibes']!;
const chords = (bars: number) => Array.from({ length: bars }, () => ['D', 'D', 'G', 'G']);
/** Brass events: onsets more than a beat after the previous one start a new event. */
const events = (starts: number[]) => [...new Set(starts)].sort((a, b) => a - b).filter((s, i, a) => i === 0 || s - a[i - 1]! > 1).length;

describe('Organic Vibes brass', () => {
  it('one brass event per two bars at most, sung or not', () => {
    const sung = lead(16, Array.from({ length: 8 }, (_, i) => [i * 8, i * 8 + 5] as [number, number]));
    for (let i = 0; i < 50; i++) {
      const rng = createRng(`o${i}`);
      const variant = pickVariant(organic, rng.fork('v'));
      for (const l of [undefined, sung]) {
        const out = writeBrassSection({ style: organic, variant, bars: 16, chords: chords(16), ...(l ? { lead: l } : {}), timeSignature: '4/4', sectionType: 'chorus', solo: variant.name === 'reeds', rng: rng.fork(l ? 's' : 'u'), songRng: rng.fork('song') });
        const starts = [...spansOf(out.stabs), ...spansOf(out.long)].map(([s]) => s);
        expect(events(starts), `${variant.name} ${l ? 'sung' : 'unsung'}`).toBeLessThanOrEqual(16 / 2 / 2);
      }
    }
  });

  it('a song with brass plays it in its choruses or its bridges, not both, and sometimes the outro', () => {
    expect(organic.odds).toBe(0.2);
    const picks = Array.from({ length: 40 }, (_, i) => organic.sections(createRng(`p${i}`), new Set(['verse', 'chorus', 'bridge'] as const)));
    for (const s of picks) {
      expect(s.chorus + s.bridge).toBe(1);
      expect(s.verse + s.intro + s.preChorus + s.break).toBe(0);
      expect(s.outro).toBe(0.3);
    }
    expect(new Set(picks.map((s) => s.chorus)).size).toBe(2);
  });

  it('a song without a bridge plays its brass in its choruses', () => {
    for (let i = 0; i < 20; i++) expect(organic.sections(createRng(`n${i}`), new Set(['intro', 'verse', 'chorus'] as const)).chorus).toBe(1);
  });

  it('three variants; the reeds one plays a solo reed', () => {
    expect(organic.variants.map((v) => v.name).sort()).toEqual(['muted', 'reeds', 'swells']);
    expect(organic.variants.find((v) => v.name === 'reeds')!.sounds).toEqual(['popBrassReedsSoloStaccato', 'popBrassReedsSoloLegato']);
  });
});

// No leap of a seventh or more between joined notes on fresh songs (owner 2026-12-11, If I was boss: "we would dance
// on every floor has acrobatic melody jumps").
import { describe, expect, it } from 'vitest';

import { applyLyricsFirst, freshGenerateParams, generatorParams, lyricsFirstParts, orchestrate, sungSections } from '../src/index.js';
import { JOINED_LEAP, joinedLeaps, mendJoinedLeaps } from '../src/vocals/catchy/profile-rules.js';

describe('a leap between joined notes', () => {
  it('counts when the notes touch and the leap is a minor seventh or more', () => {
    expect(joinedLeaps([{ start: 0, duration: 0.5, midi: 67 }, { start: 0.5, duration: 0.5, midi: 67 - JOINED_LEAP }])).toBe(1);
    expect(joinedLeaps([{ start: 0, duration: 0.5, midi: 67 }, { start: 0.5, duration: 0.5, midi: 67 - JOINED_LEAP + 1 }])).toBe(0);
    // after a rest it is a new start, not a leap
    expect(joinedLeaps([{ start: 0, duration: 0.5, midi: 67 }, { start: 1, duration: 0.5, midi: 55 }])).toBe(0);
  });

  it('a kept melody has its joined leap mended: the outlying note moves an octave towards the others', () => {
    const notes = [{ start: 0, duration: 0.5, midi: 64 }, { start: 0.5, duration: 0.5, midi: 50 }, { start: 1, duration: 0.5, midi: 62 }, { start: 1.5, duration: 0.5, midi: 60 }];
    expect(mendJoinedLeaps(notes).map((n) => n.midi)).toEqual([64, 62, 62, 60]);
    expect(joinedLeaps(mendJoinedLeaps(notes))).toBe(0);
  });

  it('is not in the lyrics of fresh songs', () => {
    const verse = ['I climbed up in my dad\'s big office chair', 'I told the room that I would run the place', 'I put my crayon on the biggest desk', 'And drew a smile on every single face'];
    const chorus = ['If I was boss I\'d share the snacks', 'We would dance on every floor', 'I\'d give high fives at the door', 'If I was boss we\'d get more'];
    let leaps = 0;
    for (const genre of ['schlager', 'brightPop', 'latin', 'organicVibes']) for (let i = 0; i < 4; i++) {
      const base = orchestrate(freshGenerateParams({ genre, key: 'D', bpm: 118, seed: `joined-${i}` }));
      const song = applyLyricsFirst(base, Object.fromEntries(lyricsFirstParts(generatorParams(base)).map((p) => [p.part, Array.from({ length: p.lines }, (_, k) => (p.type === 'chorus' ? chorus : verse)[k % 4]!)])));
      for (const s of sungSections(song)) {
        const notes = (song.arrangement[s.name]?.overrides['Vocal']?.bars ?? []).flatMap((b, j) => Object.entries(b.notes ?? {}).flatMap(([k, evs]) => (evs ?? []).filter((e) => e.type === 'vocalNote').map((e) => ({ start: j * 4 + Number(k), duration: (e as { duration: number }).duration, midi: (e as { note: number }).note }))));
        leaps += joinedLeaps(notes);
      }
    }
    expect(leaps).toBe(0);
  }, 300_000);
});

// Per-section drum edits (owner 2026-12-13): Drum pattern… and New fill, here or in every section of a kind.
import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { editTrack, laneFamilyOf, newSectionFill, orchestrate, setDrumPattern, TrackEditError } from '../src/index.js';

const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'drum-sections-1' });
const withDrums = song.songStructure.map((s) => s.name).filter((n) => song.arrangement[n]!.overrides['Drums'] !== undefined);
const verses = withDrums.filter((n) => n.startsWith('verse'));
const drums = (s: Song, n: string) => JSON.stringify(s.arrangement[n]!.overrides['Drums']);
const fill = (s: Song, n: string) => JSON.stringify(s.arrangement[n]!.fills['Drums'] ?? null);
/** Kick hits (MIDI 36) per bar of a section's drums. */
const kicks = (s: Song, n: string) =>
  (s.arrangement[n]!.overrides['Drums']!.bars ?? []).map((b) => Object.values(b.notes ?? {}).flat().filter((e) => (e as { note?: number }).note === 36).length);

describe('setDrumPattern', () => {
  it('four on the floor in one verse: that verse has four kicks a bar; the other sections and its fill stay', () => {
    const v = verses[0]!;
    const out = setDrumPattern(song, { sections: [v], pattern: 'fourOnTheFloorBassDrum' });
    expect(kicks(out, v).every((k) => k === 4)).toBe(true);
    expect(fill(out, v)).toBe(fill(song, v));
    for (const n of withDrums) if (n !== v) expect(drums(out, n)).toBe(drums(song, n));
    // back to the generator's own: as before
    expect(drums(setDrumPattern(out, { sections: [v], pattern: null }), v)).toBe(drums(song, v));
  });

  it('all verses at once; kept by a later track edit', () => {
    const out = setDrumPattern(song, { sections: verses, pattern: 'hiHatOnly' });
    for (const v of verses) expect(kicks(out, v).every((k) => k === 0)).toBe(true);
    const other = song.instrumentDefinitions.find((d) => laneFamilyOf(d.name) === 'bass')!.name;
    const later = editTrack(out, { kind: 'newPattern', track: other }).song;
    for (const v of verses) expect(drums(later, v)).toBe(drums(out, v));
  });

  it('refuses a section without drums and an unknown pattern', () => {
    const silent = song.songStructure.map((s) => s.name).find((n) => song.arrangement[n]!.overrides['Drums'] === undefined);
    if (silent) expect(() => setDrumPattern(song, { sections: [silent], pattern: 'plain' })).toThrow(TrackEditError);
    expect(() => setDrumPattern(song, { sections: [verses[0]!], pattern: 'loud' as never })).toThrow(TrackEditError);
  });
});

describe('newSectionFill', () => {
  it('a new end fill in one section; again gives another; none takes it away; the pattern stays', () => {
    const v = verses[0]!;
    const once = newSectionFill(song, { sections: [v], size: 'big' });
    const twice = newSectionFill(once, { sections: [v], size: 'big' });
    const end = (s: Song) => JSON.stringify((s.arrangement[v]!.fills['Drums'] as { patterns?: Record<string, unknown> } | undefined)?.patterns?.['patternEndOfSegment'] ?? null);
    expect(end(once)).not.toBe('null');
    expect(end(twice)).not.toBe(end(once));
    expect(drums(twice, v)).toBe(drums(song, v));
    for (const n of withDrums) if (n !== v) expect(fill(twice, n)).toBe(fill(song, n));
    expect(end(newSectionFill(twice, { sections: [v], size: null }))).toBe('null');
  });
});

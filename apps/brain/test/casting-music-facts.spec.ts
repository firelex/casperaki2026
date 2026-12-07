// The facts about the music the judges are given (owner 2026-12-07: "I want them to comment on the music more"):
// read from the song file, so they are exact.
import { orchestrate } from '@casperaki/arrangement';
import type { Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { musicFacts, soundWords } from '../src/casting/musicFacts.js';

const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'casting-1' });
const sectionNames = song.songStructure.map((s) => s.name);
const verse = sectionNames.find((n) => n.startsWith('verse'))!;
const chorus = sectionNames.find((n) => n.startsWith('chorus'))!;

/** The song with only `on` playing in `section` (every other instrument off). */
function playing(s: Song, section: string, on: readonly string[]): Song {
  const names = s.instrumentDefinitions.map((d) => d.name);
  const payload = s.arrangement[section]!;
  return { ...s, arrangement: { ...s.arrangement, [section]: { ...payload, instruments: Object.fromEntries(names.map((n) => [n, on.includes(n)])) } } };
}

describe('the music facts', () => {
  it('turns an instrument type into plain words', () => {
    expect(soundWords('bassesSynthDistorted')).toBe('basses synth distorted');
    expect(soundWords('kickDrumsElectronic')).toBe('kick drums electronic');
  });

  it('names every sound once, with what kind of sound it is', () => {
    const facts = musicFacts(song, [verse, chorus]).join('\n');
    for (const d of song.instrumentDefinitions) if (!d.name.startsWith('Backing')) expect(facts).toContain(d.name);
  });

  it('says what the chorus adds and drops against the verse before it', () => {
    const names = song.instrumentDefinitions.map((d) => d.name);
    const [a, b, c] = names.filter((n) => n !== 'Vocal');
    const s = playing(playing(song, verse, ['Vocal', a!, b!]), chorus, ['Vocal', b!, c!]);
    const facts = musicFacts(s, [verse, chorus]);
    const line = facts.find((f) => f.startsWith('From the verse to the chorus'))!;
    expect(line).toContain(`adds ${c}`);
    expect(line).toContain(`drops ${a}`);
    expect(line).toMatch(/3 parts against 3/u);
  });

  it('compares where the chorus melody sits against the verse, and how wide it moves', () => {
    const facts = musicFacts(song, [verse, chorus]);
    expect(facts.some((f) => /^The chorus melody sits (higher than|lower than|about where) the verse/u.test(f))).toBe(true);
    expect(facts.some((f) => /^The melody of the performance moves over a (narrow|moderate|wide) range/u.test(f))).toBe(true);
  });

  it('says how the whole song is built: how many choruses and its special sections', () => {
    const facts = musicFacts(song, [verse, chorus]);
    const choruses = sectionNames.filter((n) => /^chorus/u.test(n)).length;
    expect(facts.some((f) => f.startsWith(`The full song has ${choruses} chorus`))).toBe(true);
  });

  it('refuses sections the song does not have', () => {
    expect(() => musicFacts(song, ['nowhere1'])).toThrow(/nowhere1/u);
  });
});

// The facts about the music the judges are given (owner 2026-12-07: "I want them to comment on the music more"):
// read from the song file, so they are exact.
import { orchestrate } from '@casperaki/arrangement';
import type { Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { musicFacts, plainSound } from '../src/casting/musicFacts.js';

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
  it('names a sound by its family in plain words, never by our track or library names (owner 2026-12-07)', () => {
    expect(['popHighStringsStaccato', 'orchestralCelloLegato', 'synthsPlucked', 'kickDrumsElectronic', 'keysAcousticPiano', 'leadSynthsAnalog', 'bassesSynthDistorted', 'electricGuitarsDominoStereo', 'percussionLoops', 'synthsSoftPad'].map(plainSound)).toEqual(
      ['strings', 'strings', 'plucked synth', 'drums', 'piano', 'lead synth', 'bass', 'electric guitar', 'percussion', 'synth pad'],
    );
    expect(() => plainSound('kazooSolo')).toThrow(/kazooSolo/u);
  });

  it("names the children's and Christmas sounds (2026-12-16)", () => {
    expect(['keysMallets', 'keysToy', 'orchestralHarp', 'orchestralWoodwindsSolo', 'popBrassHarmonica', 'popBrassSoloLegato'].map(plainSound)).toEqual(
      ['mallets', 'toy piano', 'harp', 'woodwinds', 'harmonica', 'brass'],
    );
  });

  it('names every sound heard by its family, and no track name of ours', () => {
    const facts = musicFacts(song, [verse, chorus]).join('\n');
    for (const d of song.instrumentDefinitions) {
      if (d.name === 'Vocal' || d.name.startsWith('Backing')) continue;
      expect(facts).toContain(plainSound(d.type!));
      if (d.name.toLowerCase() !== plainSound(d.type!)) expect(facts).not.toContain(d.name);
    }
  });

  it('says what the chorus adds and drops against the verse before it', () => {
    const names = song.instrumentDefinitions.map((d) => d.name);
    const [a, b, c] = names.filter((n) => n !== 'Vocal');
    const s = playing(playing(song, verse, ['Vocal', a!, b!]), chorus, ['Vocal', b!, c!]);
    const facts = musicFacts(s, [verse, chorus]);
    const line = facts.find((f) => f.startsWith('From the verse to the chorus'))!;
    const plain = (n: string) => plainSound(song.instrumentDefinitions.find((d) => d.name === n)!.type!);
    expect(line).toContain(`adds ${plain(c!)}`);
    expect(line).toContain(`drops ${plain(a!)}`);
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

  it('names the sections in plain words', () => {
    expect(musicFacts(song, [verse, chorus]).some((f) => /^In the verse \d+: /u.test(f))).toBe(true);
  });

  it('refuses sections the song does not have', () => {
    expect(() => musicFacts(song, ['nowhere1'])).toThrow(/nowhere1/u);
  });
});

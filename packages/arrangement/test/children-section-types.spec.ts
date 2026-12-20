// The Studio's Add a section offers a children's song only the section types it can sing or play
// (docs/superpowers/specs/2026-12-18-children-genre-design.md, "Form": no Verse–Pre-chorus–Chorus–Bridge): every type
// offered adds to a fresh song of each kind; other genres keep every type.
import { describe, expect, it } from 'vitest';
import { aiSongOffered, CHILDREN_KINDS, humSongOffered, SONG_SECTION_TYPES, sectionTypesForGenre } from '@casperaki/song-schema';

import { addSection, childrenTunes, freshGenerateParams, orchestrate } from '../src/index.js';

describe('section types a song can be given', () => {
  it('a children song: intro, verse, chorus and outro only; another genre: every type', () => {
    for (const genre of ['children', ...CHILDREN_KINDS]) expect(sectionTypesForGenre(genre)).toEqual(['intro', 'verse', 'chorus', 'outro']);
    expect(sectionTypesForGenre('brightPop')).toEqual(SONG_SECTION_TYPES);
  });

  for (const kind of CHILDREN_KINDS) {
    it(`${kind}: every type offered adds to a fresh song`, () => {
      let song: ReturnType<typeof orchestrate> | undefined;
      for (let i = 0; !song; i++) {
        if (i > 200) throw new Error(`no ${kind} song in 200 seeds`);
        const s = orchestrate(freshGenerateParams({ genre: 'children', timeSignature: '4/4', key: 'C', bpm: 100, seed: `st-${kind}-${i}` }));
        if (s.genre === kind) song = s;
      }
      for (const type of sectionTypesForGenre(kind)) {
        const added = addSection(song, type, song.songStructure.length);
        expect(added.song.songStructure.some((s) => s.name === added.name)).toBe(true);
        // every sung type keeps (or, new, gets) its stored tune
        expect(() => childrenTunes(added.song)).not.toThrow();
      }
    });
  }
});

describe("what a children's song cannot be made from", () => {
  it('neither the AI nor a hummed melody is offered for a children song; both are for another genre', () => {
    for (const genre of ['children', ...CHILDREN_KINDS]) {
      expect(aiSongOffered(genre)).toBe(false);
      expect(humSongOffered(genre)).toBe(false);
    }
    expect(humSongOffered('brightPop')).toBe(true);
  });

  it('a hummed chorus with a children genre is an error, saying so', () => {
    const userChorus = { melody: [{ beat: 0, midi: 64, duration: 1 }], chords: Array.from({ length: 16 }, () => 'C') };
    for (const genre of ['children', 'childrenAction']) {
      expect(() => freshGenerateParams({ genre, key: 'C', bpm: 100, seed: 'hum', params: { userChorus } })).toThrow(/a hummed chorus \(params.userChorus\) cannot make a children/u);
    }
    expect(() => freshGenerateParams({ genre: 'ballad', key: 'C', bpm: 80, seed: 'hum', params: { userChorus } })).not.toThrow();
  });
});

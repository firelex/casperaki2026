// The Studio's Add a section offers a children's song only the section types it can sing or play
// (docs/superpowers/specs/2026-12-18-children-genre-design.md, "Form": no Verse–Pre-chorus–Chorus–Bridge): every type
// offered adds to a fresh song of each kind; other genres keep every type.
import { describe, expect, it } from 'vitest';
import { CHILDREN_KINDS, SONG_SECTION_TYPES, sectionTypesForGenre } from '@casperaki/song-schema';

import { addSection, freshGenerateParams, orchestrate } from '../src/index.js';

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
        const s = orchestrate(freshGenerateParams({ genre: 'children', key: 'C', bpm: 100, seed: `st-${kind}-${i}` }));
        if (s.genre === kind) song = s;
      }
      for (const type of sectionTypesForGenre(kind)) {
        const added = addSection(song, type, song.songStructure.length);
        expect(added.song.songStructure.some((s) => s.name === added.name)).toBe(true);
      }
    });
  }
});

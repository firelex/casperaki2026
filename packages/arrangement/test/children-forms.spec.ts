// The children's genre takes its forms from the nursery songs (docs/superpowers/specs/2026-12-18-children-genre-design.md,
// "Form"): one tune repeated 3 to 8 times, or a verse and a refrain alternating; intro and ending 2 to 4 bars; at most
// 150 s; chorus-only nursery forms still make sung sections with a melody and lyric slots. The 9 film songs are not in
// the children's data.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHILDREN_KINDS, lyricSlots, type VocalBarsLike } from '@casperaki/song-schema';

import { freshGenerateParams, orchestrate } from '../src/index.js';
import { secondsOf } from '../src/structure/genre-forms.js';

const DATA = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const KEYS = ['C', 'G', 'F', 'D'];
const typeOf = (name: string) => name.replace(/[0-9]+$/u, '');

const songs = CHILDREN_KINDS.flatMap((kind) => {
  const out: ReturnType<typeof orchestrate>[] = [];
  for (let i = 0; out.length < 30; i++) {
    const song = orchestrate(freshGenerateParams({ genre: 'children', timeSignature: '4/4', key: KEYS[i % 4]!, bpm: 100, seed: `cf-${kind}-${i}` }));
    if (song.genre === kind) out.push(song);
    if (i > 600) throw new Error(`children forms: ${kind} not drawn 30 times in 600 seeds`);
  }
  return out;
});

describe("children's forms", () => {
  it('30 songs of each kind: at most 150 s, intro and outro 2 to 4 bars', () => {
    for (const song of songs) {
      const st = song.songStructure;
      expect(secondsOf(st.reduce((n, s) => n + s.bars.length, 0), song.bpm, '4/4'), song.title).toBeLessThanOrEqual(150);
      expect(st[0]!.name).toBe('intro');
      expect(st.at(-1)!.name).toBe('outro');
      for (const s of [st[0]!, st.at(-1)!]) {
        expect(s.bars.length).toBeGreaterThanOrEqual(2);
        expect(s.bars.length).toBeLessThanOrEqual(4);
      }
    }
  });

  it('the sung body is one or two section types (verse, chorus) repeated 3 to 8 times; no pre-chorus or bridge', () => {
    for (const song of songs) {
      const sung = song.songStructure.map((s) => typeOf(s.name)).filter((t) => t !== 'intro' && t !== 'outro');
      expect(sung.length, song.title).toBeGreaterThanOrEqual(3);
      expect(sung.length, song.title).toBeLessThanOrEqual(8);
      for (const t of sung) expect(['verse', 'chorus']).toContain(t);
    }
  });

  it('every sung section has melody notes and lyric slots, verse-only forms included; no chorus without a verse', () => {
    let verseOnly = 0;
    for (const song of songs) {
      const sung = song.songStructure.filter((s) => ['verse', 'chorus'].includes(typeOf(s.name)));
      // A tune sung alone (Baby Shark, This Old Man) is sung as verses, each with its own words (Task 7 review ruling).
      expect(sung.some((s) => typeOf(s.name) === 'verse'), song.title).toBe(true);
      if (sung.every((s) => typeOf(s.name) === 'verse')) verseOnly++;
      for (const s of sung) {
        const bars = song.arrangement[s.name]!.overrides.Vocal?.bars;
        expect(bars, `${song.title} ${s.name}`).toBeDefined();
        expect(lyricSlots(bars as VocalBarsLike, '4/4').length, `${song.title} ${s.name}`).toBeGreaterThan(0);
      }
    }
    expect(verseOnly).toBeGreaterThan(0);
  });

  it('the children bank names no film song', () => {
    const film = ['a-spoonful-of-sugar', 'hakuna-matata', 'i-just-cant-wait-to-be-king', 'i-wanna-be-like-you', 'surface-pressure', 'the-bare-necessities', 'try-everything', 'under-the-sea', 'youve-got-a-friend-in-me'];
    const files = readdirSync(resolve(DATA, 'vocals', 'transcriptions', 'children'));
    for (const f of film) expect(files).not.toContain(`${f}.json`);
    const filmTitles = film.map((f) => JSON.parse(readFileSync(resolve(DATA, 'vocals', 'transcriptions', 'childrenFilm', `${f}.json`), 'utf8')).title as string);
    const bank = readFileSync(resolve(DATA, 'vocals', 'precedents', 'mlDataRaw-real-children.json'), 'utf8');
    const forms = readFileSync(resolve(DATA, 'structures', 'real-forms-children.json'), 'utf8');
    for (const t of filmTitles) {
      expect(bank).not.toContain(t);
      expect(forms).not.toContain(t);
    }
  });
});

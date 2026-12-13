// Real songs' forms (owner 2026-12-13): the transcriptions' forms mapped to the app's (structure/real-forms.ts), and fresh
// songs of a genre with real forms drawing one of them (structure/genre-forms.ts).
import { describe, expect, it } from 'vitest';

import { freshGenerateParams, orchestrate } from '../src/index.js';
import { GENRE_FORMS, REAL_FORM_FOLDERS, REAL_FORMS_MARK, realGenreForms, STRUCTURE_PARAM } from '../src/structure/genre-forms.js';
import { checkForm, loadRealForms, mapRealForm, type TranscribedSection } from '../src/structure/real-forms.js';

const S = (type: string, bars: number, extra: Partial<TranscribedSection> = {}): TranscribedSection => ({ type, bars, ...extra });
const mapped = (sections: TranscribedSection[]) => {
  const r = mapRealForm(sections);
  if (!r.ok) throw new Error(`not mapped: ${r.reason}`);
  return r;
};

describe('mapRealForm', () => {
  it('maps the types; leading and trailing unsung sections are the intro and outro', () => {
    const r = mapped([S('Intro', 4), S('Verse', 8), S('Pre-chorus', 8), S('Chorus', 8), S('Post-chorus', 4), S('Rap', 8), S('Chorus', 8), S('Other', 8), S('Bridge', 8), S('Chorus', 8), S('Instrumental', 4), S('Outro', 4)]);
    expect(r.intro).toBe(4);
    expect(r.outro).toBe(8);
    expect(r.form).toEqual([['verse', 8], ['preChorus', 8], ['chorus', 8], ['break', 4], ['verse', 8], ['chorus', 8], ['break', 8], ['bridge', 8], ['chorus', 8]]);
  });

  it('an intro inside the song and an outro before the last sung section are breaks; neighbouring breaks join', () => {
    const r = mapped([S('Verse', 8), S('Intro', 4), S('Chorus', 8), S('Outro', 2), S('Instrumental', 2), S('Verse', 8), S('Chorus', 8)]);
    expect(r.intro).toBe(0);
    expect(r.outro).toBe(0);
    expect(r.form).toEqual([['verse', 8], ['break', 4], ['chorus', 8], ['break', 4], ['verse', 8], ['chorus', 8]]);
  });

  it('rounds to multiples of 4 and joins fragments to their neighbour of the same type', () => {
    // a verse split at a 2/4 bar (1 + 7 = 8), a 9-bar chorus (8), a 10-bar bridge (12), a one-bar turnaround (dropped)
    const r = mapped([S('Verse', 1, { timeSignature: '2/4' }), S('Verse', 7, { timeSignature: '4/4' }), S('Chorus', 9), S('Instrumental', 1), S('Verse', 8), S('Chorus', 9), S('Bridge', 10), S('Chorus', 7)]);
    expect(r.form).toEqual([['verse', 8], ['chorus', 8], ['verse', 8], ['chorus', 8], ['bridge', 12], ['chorus', 8]]);
    expect(r.metreChange).toBe(true);
    expect(r.keyChange).toBe(false);
    expect(r.droppedFragments).toBe(1);
  });

  it('keeps a doubled chorus as two choruses, drops a lone sung tag', () => {
    const r = mapped([S('Verse', 8), S('Chorus', 8), S('Chorus', 8), S('Verse', 8), S('Chorus', 1), S('Bridge', 8)]);
    expect(r.form).toEqual([['verse', 8], ['chorus', 8], ['chorus', 8], ['verse', 8], ['bridge', 8]]);
    expect(r.droppedFragments).toBe(1);
  });

  it('a sung section over 16 bars becomes two of its type; one length per sung type, the most common', () => {
    const r = mapped([S('Verse', 32), S('Chorus', 8), S('Verse', 16), S('Chorus', 16), S('Chorus', 8, { key: 'D' })]);
    expect(r.form).toEqual([['verse', 16], ['verse', 16], ['chorus', 8], ['verse', 16], ['chorus', 8], ['chorus', 8]]);
    expect(r.keyChange).toBe(true);
    // a tie goes to the length met first
    expect(mapped([S('Verse', 4), S('Chorus', 8), S('Verse', 8), S('Chorus', 8)]).form).toEqual([['verse', 4], ['chorus', 8], ['verse', 4], ['chorus', 8]]);
  });

  it('caps the intro and outro at 16 bars; one bar is none', () => {
    const r = mapped([S('Intro', 1), S('Verse', 8), S('Chorus', 8), S('Verse', 8), S('Chorus', 8), S('Outro', 19)]);
    expect([r.intro, r.outro]).toEqual([0, 16]);
  });

  it('refuses songs with under 3 sung sections or no chorus, and bad data loudly', () => {
    expect(mapRealForm([S('Intro', 4), S('Verse', 8), S('Chorus', 8)])).toMatchObject({ ok: false });
    expect(mapRealForm([S('Verse', 8), S('Verse', 8), S('Bridge', 8), S('Verse', 8)])).toMatchObject({ ok: false, reason: 'no chorus' });
    expect(() => mapRealForm([S('Coda', 4)])).toThrow(/unknown type "Coda"/);
    expect(() => mapRealForm([S('Verse', 0)])).toThrow(/positive whole number/);
    expect(() => mapRealForm([])).toThrow(/empty/);
  });
});

describe('real forms data', () => {
  for (const [genre, folder] of Object.entries(REAL_FORM_FOLDERS)) {
    it(`${genre}: every real form has sections of 4 to 16 bars and one length per sung type`, () => {
      const songs = loadRealForms(folder);
      expect(songs.length).toBeGreaterThan(0);
      for (const s of songs) {
        expect(() => checkForm(s.form, s.title)).not.toThrow();
        for (const [, bars] of s.form) expect(bars % 4).toBe(0);
      }
    });
  }

  it('rock, urban and organicVibes have no real forms and keep the hand-written ones', () => {
    for (const genre of ['rock', 'urban', 'organicVibes']) expect(realGenreForms(genre)).toBe(GENRE_FORMS[genre]);
  });
});

const body = (song: ReturnType<typeof orchestrate>) =>
  JSON.stringify(song.songStructure.filter((s) => s.name !== 'intro' && s.name !== 'outro').map((s) => [s.name.replace(/\d+$/, ''), s.bars.length]));

describe('drawing real forms', () => {
  it('a fresh song of a genre with real forms draws one of them; a song made before keeps the hand-written ones', () => {
    for (const [genre, bpm] of [['brightPop', 120], ['ballad', 72], ['latin', 98], ['schlager', 124]] as const) {
      const real = new Set(realGenreForms(genre).forms.map((f) => JSON.stringify(f)));
      const hand = new Set(GENRE_FORMS[genre]!.forms.map((f) => JSON.stringify(f)));
      for (const seed of ['r1', 'r2', 'r3']) {
        const fresh = orchestrate(freshGenerateParams({ genre, key: 'C', bpm, seed }));
        expect(fresh.generator?.params?.params?.[STRUCTURE_PARAM]).toBe(REAL_FORMS_MARK);
        expect(real.has(body(fresh)), `${genre} ${seed}: ${body(fresh)}`).toBe(true);
        const old = orchestrate({ genre, key: 'C', bpm, seed, params: { [STRUCTURE_PARAM]: true } });
        expect(hand.has(body(old)), `${genre} ${seed} old: ${body(old)}`).toBe(true);
      }
    }
  });

  it('refuses an unknown mark value', () => {
    expect(() => orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'x', params: { [STRUCTURE_PARAM]: 7 } })).toThrow(/unknown genreForms value 7/);
  });
});

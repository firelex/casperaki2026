// Real songs' forms (owner 2026-12-13): the transcriptions' forms mapped to the app's (structure/real-forms.ts), and fresh
// songs of a genre with real forms drawing one of them (structure/genre-forms.ts).
import { describe, expect, it } from 'vitest';

import { lyricLines } from '@casperaki/song-schema';

import { applyLyricsFirst, freshGenerateParams, generatorParams, lyricsFirstParts, orchestrate } from '../src/index.js';
import { expandMergedToSegment } from '../src/vocals/precedents.js';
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

describe('a section longer than its melody (12 bars over an 8-bar melody)', () => {
  // An 8-bar melody whose third line (bars 4-5) starts with a pickup in bar 3 (beats 3 and 3.5), its last line held.
  const notes: [number, number][] = [];
  for (let bar = 0; bar < 8; bar++) {
    if (bar % 2 === 0) for (const b of [0, 0.5, 1, 1.5]) notes.push([bar * 4 + b, 0.5]);
    else notes.push([bar * 4, bar === 7 ? 4 : bar === 3 ? 2 : 3]);
  }
  notes.push([15, 0.5], [15.5, 0.5]);
  const merged = { properties: { start: 0, end: 8 }, melody: Object.fromEntries(notes.map(([at, d]) => [String(at), [{ midi: 60, duration: d }]])) } as unknown as Parameters<typeof expandMergedToSegment>[0];
  const barsOf = (laid: ReturnType<typeof expandMergedToSegment>, n: number) => {
    const bars = Array.from({ length: n }, () => ({ notes: {} as Record<string, { type: string; duration: number }[]> }));
    for (const e of laid) bars[e.barIndex]!.notes[String(e.beat)] = [{ type: 'vocalNote', duration: e.duration }];
    return bars;
  };

  it('copies whole lyric lines: a copied line brings its pickup, and the note it runs into is cut short', () => {
    const laid = expandMergedToSegment(merged, 12);
    const at = (bar: number) => laid.filter((e) => e.barIndex === bar).map((e) => [e.beat, e.duration]).sort((a, b) => a[0]! - b[0]!);
    expect(at(7)).toEqual([[0, 3], [3, 0.5], [3.5, 0.5]]);
    expect(at(11)).toEqual([[0, 4]]);
    const pattern = lyricLines(barsOf(expandMergedToSegment(merged, 8), 8)).map((l) => l.length);
    const section = lyricLines(barsOf(laid, 12)).map((l) => l.length);
    // lines 4 and 5 sing pattern lines 2 and 3, note for note
    expect(section).toEqual([...pattern, pattern[2], pattern[3]]);
  });

  it('a lead-in that would start on a note of the line before moves later, a sixteenth after the note before it', () => {
    // the last bar ends on a note at beat 3: the copied pickup (beats 3 and 3.5) cannot start there
    const moved = { ...merged, melody: { ...merged.melody, '28': [{ midi: 60, duration: 2.5 }], '31': [{ midi: 62, duration: 1 }] } } as typeof merged;
    const laid = expandMergedToSegment(moved, 12);
    const bar7 = laid.filter((e) => e.barIndex === 7).map((e) => [e.beat, e.duration]).sort((a, b) => a[0]! - b[0]!);
    expect(bar7).toEqual([[0, 2.5], [3, 0.25], [3.25, 0.25], [3.5, 0.5]]);
    // no room at all: an error naming the beats
    const full = { ...merged, melody: { ...merged.melody, '28': [{ midi: 60, duration: 3 }], '31.5': [{ midi: 62, duration: 0.5 }], '31.75': [{ midi: 62, duration: 0.25 }] } } as typeof merged;
    expect(() => expandMergedToSegment(full, 12)).toThrow(/lead-in of the line copied to bar 8 does not fit/);
  });

  it('a fresh Bright Pop song with 12-bar choruses takes its words (seed profile-table-3)', () => {
    const base = orchestrate(freshGenerateParams({ genre: 'brightPop', key: 'F', bpm: 131, seed: 'profile-table-3' }));
    expect(base.songStructure.find((s) => s.name === 'chorus1')!.bars.length).toBe(12);
    const chorus = ['Dance with me under the summer moon', 'Hold me close and sing me a tune', 'Every night I am dreaming of you', 'Dance with me, my heart is in bloom'];
    const verse = ['Saw you standing by the sea', 'Golden light on you and me', 'Every wave was calling out', 'Telling me where I should be', 'Now the stars are shining bright', 'Hold my hand and hold me tight', 'Never let this feeling go', 'We will dance into the night'];
    const words = Object.fromEntries(lyricsFirstParts(generatorParams(base)).map((p) => [p.part, Array.from({ length: p.lines }, (_, k) => (p.type === 'chorus' ? chorus[k % 4] : verse[k % 8])!)]));
    expect(() => applyLyricsFirst(base, words)).not.toThrow();
  });
});

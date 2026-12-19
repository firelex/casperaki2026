// Lyrics edited on the notes (owner 2026-11-28: "make lyrics editable ... the piano roll editor for vocal tracks (would
// have to update the backing vocals as well)", Tab to the next note; "all choruses - important to preserve the link").
import { describe, expect, it } from 'vitest';
import type { Song } from '@casperaki/song-schema';

import { applyLyricsFirst, applySungVocals, editLyricSyllables, lineStressClashes, lyricLines, orchestrate, setLyricLines, sungSections } from '../src/index.js';
import { lineWordSplits } from '../src/vocals/written-lyrics.js';

const PARAMS = { genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' } as const;
const LYRICS = {
  verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
  preChorus: ['Now I am walking fast', 'Hoping this will last', 'Do not wait for me', 'I am already past'],
  chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
  bridge: ['Turn the corner lose the map', 'I do not want it back', 'Maybe it is nothing', 'But I like it like that'],
};
const written = applyLyricsFirst(orchestrate(PARAMS), LYRICS);
const names = sungSections(written).map((s) => s.name);
const choruses = names.filter((n) => n.startsWith('chorus'));
const verses = names.filter((n) => n.startsWith('verse'));

/** A track's notes in a section, in order: [beat from the section start, the syllable]. */
const notes = (song: Song, section: string, track = 'Vocal') =>
  (song.arrangement[section]!.overrides[track]?.bars ?? []).flatMap((b, bi) =>
    Object.entries(b.notes ?? {})
      .flatMap(([beat, evs]) => (evs ?? []).filter((e) => e.type === 'vocalNote').map((e) => [bi * 4 + Number.parseFloat(beat), (e as { fullWord?: string }).fullWord ?? ''] as const))
      .sort((x, y) => x[0] - y[0]),
  );
const syllables = (song: Song, section: string) => notes(song, section).map(([, w]) => w);
const onsets = (song: Song, section: string) => notes(song, section).map(([t]) => t);

describe('editLyricSyllables', () => {
  it('a word of the same length: the notes stay, every chorus and its backing vocals sing it', () => {
    expect(choruses.length).toBeGreaterThan(1);
    const [c1] = choruses as [string];
    const syl = syllables(written, c1);
    expect(syl[0]).toBe('You');
    const out = editLyricSyllables(written, c1, ['We', ...syl.slice(1)]);
    for (const c of choruses) {
      expect(onsets(out, c), c).toEqual(onsets(written, c));
      expect(syllables(out, c)[0], c).toBe('We');
    }
    const backing = choruses.find((c) => notes(out, c, 'Backing vocals 1').length > 0);
    expect(backing).toBeDefined();
    // the backing line sings the lead's words: one "You" (line 1's) is "We" now ("...wrong about you" stays)
    const count = (song: Song, w: string) => notes(song, backing!, 'Backing vocals 1').filter(([, x]) => x === w).length;
    expect(count(out, 'We')).toBe(count(written, 'We') + 1);
    expect(count(out, 'You')).toBe(count(written, 'You') - 1);
  });

  it('a longer word on a note: the line is recut to the new words, in every chorus', () => {
    const [c1] = choruses as [string];
    const syl = syllables(written, c1);
    const out = editLyricSyllables(written, c1, ['Somebody', ...syl.slice(1)]);
    for (const c of choruses) {
      expect(syllables(out, c).slice(0, 3), c).toEqual(['Some-', 'bo-', 'dy']);
      expect(onsets(out, c).length, c).toBe(onsets(written, c).length + 2);
    }
  });

  it('a verse has words of its own: only it changes', () => {
    expect(verses.length).toBeGreaterThan(1);
    const [v1, v2] = verses as [string, string];
    const syl = syllables(written, v1);
    const out = editLyricSyllables(written, v1, ['Seen', ...syl.slice(1)]);
    expect(syllables(out, v1)[0]).toBe('Seen');
    expect(syllables(out, v2)).toEqual(syllables(written, v2));
  });

  it('refuses a wrong count, an empty note or a word not in the dictionary', () => {
    const [c1] = choruses as [string];
    const syl = syllables(written, c1);
    expect(() => editLyricSyllables(written, c1, syl.slice(1))).toThrow(/notes/u);
    expect(() => editLyricSyllables(written, c1, ['  ', ...syl.slice(1)])).toThrow(/no syllable/u);
    expect(() => editLyricSyllables(written, c1, ['Zqxv', ...syl.slice(1)])).toThrow(/zqxv/iu);
  });
});

describe('setLyricLines (the Lyrics window: a line typed, or a part the lyrics chat rewrote)', () => {
  const words = (song: Song, section: string) => sungSections(song).find((s) => s.name === section)!.words;

  it('a line that still fits its notes keeps them, in every chorus', () => {
    const [c1] = choruses as [string];
    const lines = [...words(written, c1)];
    lines[0] = lines[0]!.replace(/^You/u, 'We');
    const out = setLyricLines(written, c1, lines);
    for (const c of choruses) {
      expect(onsets(out, c), c).toEqual(onsets(written, c));
      expect(words(out, c)[0], c).toBe(lines[0]);
    }
  });

  it('a longer line keeps the melody and recuts its rhythm, in that verse only', () => {
    const [v1, v2] = verses as [string, string];
    const lines = [...words(written, v1)];
    lines[1] = 'A name I never ever knew before';
    const out = setLyricLines(written, v1, lines);
    expect(words(out, v1)[1]!.toLowerCase()).toBe('a name i never ever knew before');
    expect(syllables(out, v2)).toEqual(syllables(written, v2));
  });

  it('a longer line recut in verse 2 leaves verse 1 and its singing as they were (owner 2026-12-13)', () => {
    // "If I was boss": verse 2's "yearly chart" became "P and L"; the recut drew one rhythm for every verse and dropped
    // verse 1's sung record, so verse 1's take went out of date though its words never changed.
    const [v1, v2] = verses as [string, string];
    const sungNotes = [{ start: 0, duration: 1, midi: 64, word: 'Saw', phonemes: ['s', 'ao1'] }];
    const sung = applySungVocals(written, { melody: { [v1]: sungNotes }, takes: [] }, { keepWritten: true, partial: true });
    const lines = [...words(sung, v2)];
    lines[1] = 'A name I never ever knew before';
    const out = setLyricLines(sung, v2, lines);
    expect(words(out, v2)[1]!.toLowerCase()).toBe('a name i never ever knew before');
    expect(onsets(out, v2)).not.toEqual(onsets(sung, v2));
    expect(notes(out, v1)).toEqual(notes(sung, v1));
    const sungAs = (song: Song) => (song.generator!.params.params as { sungAs?: Record<string, unknown> }).sungAs;
    expect(sungAs(out)?.[v1]).toEqual(sungNotes);
  });

  it('refuses an empty line or a word not in the dictionary, naming it', () => {
    const [c1] = choruses as [string];
    const lines = [...words(written, c1)];
    expect(() => setLyricLines(written, c1, ['', ...lines.slice(1)])).toThrow(/line 1/u);
    expect(() => setLyricLines(written, c1, ['Zorblax the night', ...lines.slice(1)])).toThrow(/zorblax/iu);
  });
});

describe('changed words re-fit the rhythm when a stress lands on a weak note (owner 2026-12-12: "play time")', () => {
  const words = (song: Song, section: string) => sungSections(song).find((s) => s.name === section)!.words;
  const lines = (song: Song, section: string) => lyricLines(song.arrangement[section]!.overrides.Vocal!.bars!, '4/4');

  it('a changed line sung against its stress is recut (the melody kept); its stresses then clash less', () => {
    const [v1] = verses as [string];
    const text = [...words(written, v1)];
    // "snack" (stressed: "snack time") would fall on the weak note "your" has
    text[0] = 'Your play time is up again';
    const old = lineStressClashes(text[0], lines(written, v1)[0]!)!;
    expect(old.length).toBeGreaterThan(0);
    const out = setLyricLines(written, v1, text);
    expect(onsets(out, v1)).not.toEqual(onsets(written, v1));
    expect(lineStressClashes(text[0], lines(out, v1)[0]!)!.length).toBeLessThan(old.length);
  });

  it('an unchanged line that already clashes does not make an edit elsewhere recut', () => {
    const p1 = names.find((n) => n.startsWith('preChorus'))!;
    const text = [...words(written, p1)];
    expect(lineStressClashes(text[1]!, lines(written, p1)[1]!)!.length).toBeGreaterThan(0);
    text[0] = text[0]!.replace(/Fast$/iu, 'Last');
    const out = setLyricLines(written, p1, text);
    expect(onsets(out, p1)).toEqual(onsets(written, p1));
  });
});

describe('a split word pair is named (owner 2026-12-12: "I\'ll run | it")', () => {
  it('a line whose rhythm keeps its word pairs together has none named', () => {
    for (const n of names) {
      const s = sungSections(written).find((x) => x.name === n)!;
      const ls = lyricLines(written.arrangement[n]!.overrides.Vocal!.bars!, '4/4');
      s.words.forEach((t, i) => expect(lineWordSplits(t, ls[i]!), `${n} ${t}`).toBeDefined());
    }
  });
});

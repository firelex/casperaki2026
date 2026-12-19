// Lyrics, Change melody and New rhythm on songs with catchy melodies; songs made before them behave as they did
// (docs/superpowers/specs/2026-12-04-catchier-melodies-design.md).
import { createHash } from 'node:crypto';

import type { Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { addSection, applyLyricsFirst, editLyricSyllables, freshGenerateParams, generatorParams, lyricLines, lyricsFirstParts, newMelody, newRhythm, orchestrate, sungSections, writeMelody } from '../src/index.js';
import { sungLineSyllables } from '../src/vocals/written-lyrics.js';
import { PHRASING_PARAM } from '../src/vocals/catchy/params.js';
import { SIXTEENTHS_ALLOWED } from '../src/vocals/recut.js';

const WORDS = {
  verse1: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
  verse2: ['Keys are on the kitchen floor', 'The coffee has gone cold', 'I am leaving in the morning', 'With a hand I cannot hold'],
  preChorus: ['Now I am walking fast', 'Hoping this will last', 'Do not wait for me', 'I am already past'],
  chorus: ['You gotta feel it', 'Take me home tonight', 'You gotta feel it', 'Hold me till the light'],
  bridge: ['Turn the corner lose the map', 'I do not want it back', 'Maybe it is nothing', 'But I like it like that'],
};
const words = (song: Song) =>
  Object.fromEntries(lyricsFirstParts(generatorParams(song)).map((p) => {
    const own = (WORDS as Record<string, string[]>)[p.part] ?? WORDS.verse2;
    return [p.part, Array.from({ length: p.lines }, (_, i) => own[i % own.length]!)];
  }));
const make = (genre: string, seed: string, bpm = 118) => orchestrate(freshGenerateParams({ genre, key: 'C', bpm, seed }));
const notes = (song: Song, name: string) =>
  (song.arrangement[name]?.overrides['Vocal']?.bars ?? []).flatMap((b, i) =>
    Object.entries(b.notes ?? {}).map(([at, n]) => ({ start: i * 4 + Number(at), ...(n![0] as { note: number; duration: number; fullWord?: string }) })).sort((a, c) => a.start - c.start));
const first = (song: Song, type: string) => sungSections(song).find((s) => s.type === type)!.name;
const mean = (song: Song, name: string) => notes(song, name).reduce((a, n) => a + n.note, 0) / notes(song, name).length;
const chords = (song: Song) => song.songStructure.map((s) => s.bars.map((b) => b.chords));
const others = (song: Song) =>
  Object.fromEntries(Object.entries(song.arrangement).map(([name, a]) => [name, Object.fromEntries(Object.entries(a.overrides).filter(([t]) => !/vocal/iu.test(t)))]));
const onsets = (song: Song, name: string) => notes(song, name).map((n) => [n.start, n.duration]);
const segmentTypeOf = (part: string) => part.replace(/\d+$/u, '');
const sung = (song: Song, name: string) => notes(song, name).map((n) => n.fullWord);

describe('lyrics on a catchy song', () => {
  const song = make('brightPop', 'edit1');
  const written = applyLyricsFirst(song, words(song));

  it('writing lyrics gives every syllable a note and keeps the song\'s chords', () => {
    expect(chords(written)).toEqual(chords(song));
    for (const s of sungSections(written)) {
      const text = words(song)[s.name] ?? words(song)[s.type]!;
      lyricLines(written.arrangement[s.name]!.overrides['Vocal']!.bars!, '4/4').forEach((line, i) => expect(sungLineSyllables(text[i % text.length]!, line, true), `${s.name} line ${i + 1}`).toBeDefined());
    }
    expect(orchestrate(generatorParams(written)).arrangement['chorus1']!.overrides['Vocal']).toEqual(written.arrangement['chorus1']!.overrides['Vocal']);
  });

  it('writing lyrics keeps every melody its shape, the words choosing its rhythm; writing them again too (owner 2026-12-11)', () => {
    const kept = (s: Song) => {
      const chosen = (generatorParams(s).params as { chosenMelodies: Record<string, { shape: unknown }> }).chosenMelodies;
      return Object.fromEntries(Object.entries(chosen).map(([part, m]) => [segmentTypeOf(part), JSON.stringify(m.shape)]));
    };
    expect(kept(written)).toEqual(kept(song));
    const again = applyLyricsFirst(written, { ...words(written), chorus: words(written)['chorus']!.map((_, k) => ['Never let me go tonight', 'Dancing on the edge of time', 'Hold me now and hold me tight', 'I will make you mine'][k % 4]!) });
    expect(kept(again)).toEqual(kept(song));
  });

  it('a line sung twice in the chorus has the same notes both times when its chords are the same', () => {
    let same = 0;
    for (let i = 0; i < 12; i++) {
      const s = make('casperakiPopBubblegum', `twice${i}`); // one chord loop of 4 bars
      const w = applyLyricsFirst(s, words(s));
      const name = first(w, 'chorus');
      const lines = lyricLines(w.arrangement[name]!.overrides['Vocal']!.bars!, '4/4');
      const all = notes(w, name);
      const pitches = (l: number) => lines[l]!.map((x) => all.find((n) => Math.abs(n.start - (x.barIndex * 4 + x.beat)) < 1e-6)!.note);
      if (JSON.stringify(pitches(0)) === JSON.stringify(pitches(2))) same++;
    }
    expect(same).toBeGreaterThanOrEqual(11);
  });

  it('the title line comes back on the same notes and rhythm, sung in one go; the chorus keeps its hook', () => {
    let same = 0;
    let whole = 0;
    let of = 0;
    for (const genre of ['casperakiPop', 'brightPop', 'edm', 'organicVibes', 'rock', 'ballad']) for (let i = 0; i < 4; i++) {
      const s = make(genre, `title${i}`, genre === 'ballad' ? 76 : 118);
      const w = applyLyricsFirst(s, { ...words(s), chorus: words(s)['chorus']!.map((_, k) => (k % 4 === 3 ? 'Hold me till the light' : 'Stay until the sunrise')) });
      // The chorus keeps its hook's tune; its rhythm is the one its words' stresses fit best (owner 2026-12-11), not
      // necessarily the hook's own.
      const all = notes(w, first(w, 'chorus'));
      const [a, b, c] = lyricLines(w.arrangement[first(w, 'chorus')]!.overrides['Vocal']!.bars!, '4/4').slice(0, 3).map((line, k) =>
        line.map((x) => ({ at: x.start - k * 8, end: x.start - k * 8 + x.duration, midi: all.find((n) => Math.abs(n.start - x.start) < 1e-6)!.note })));
      of++;
      // A repeat may come in up to a beat early where the first line could not (a section's first line has no pickup;
      // recut.ts gives its repeats the rhythm's own): the rest of the line is the same.
      for (const l of [b, c]) {
        expect(l!.slice(1).map((n) => n.at), `${genre} ${i}`).toEqual(a!.slice(1).map((n) => n.at));
        expect(a![0]!.at - l![0]!.at, `${genre} ${i}`).toBeGreaterThanOrEqual(0);
        expect(a![0]!.at - l![0]!.at, `${genre} ${i}`).toBeLessThanOrEqual(1);
      }
      // A held note may move where a new chord would clash with it.
      if ([b, c].every((l) => l!.filter((n, k) => n.midi !== a![k]!.midi).length <= 1)) same++;
      if (a!.every((n, k) => k === 0 || n.at - a![k - 1]!.end <= 0.5)) whole++;
    }
    expect(same / of).toBeGreaterThanOrEqual(0.75);
    expect(whole / of).toBeGreaterThanOrEqual(0.9);
  }, 60000);

  // Lyrics keep the melodies (owner 2026-12-11), so they keep how high the verse sits against its chorus: the lift is
  // the generator's (one Casperaki Pop song's verse is 6.3 over its chorus before any words). Words laid on other notes
  // move a section's average a little (2.7 at most in one EDM verse of 16 songs).
  it('after lyrics every verse sits where it sat against its chorus', () => {
    for (const genre of ['casperakiPop', 'brightPop', 'edm', 'organicVibes']) for (let i = 0; i < 4; i++) {
      const s = make(genre, `lift${i}`);
      const w = applyLyricsFirst(s, words(s));
      for (const v of sungSections(w).filter((x) => x.type === 'verse')) {
        const before = mean(s, first(s, 'chorus')) - mean(s, v.name);
        expect(Math.abs(mean(w, first(w, 'chorus')) - mean(w, v.name) - before), `${genre} ${i} ${v.name}`).toBeLessThanOrEqual(3);
      }
    }
  });

  it('Change melody changes pitches only: rhythm, words, chords and every other track stay', () => {
    for (const before of [song, written]) {
      const after = newMelody(before, 'chorus').song;
      const name = first(before, 'chorus');
      expect(notes(after, name).map((n) => n.note)).not.toEqual(notes(before, name).map((n) => n.note));
      expect(onsets(after, name)).toEqual(onsets(before, name));
      expect(sung(after, name)).toEqual(sung(before, name));
      expect(chords(after)).toEqual(chords(before));
      expect(others(after)).toEqual(others(before));
      expect(notes(after, 'verse1')).toEqual(notes(before, 'verse1'));
      expect(notes(newMelody(after, 'chorus').song, name)).not.toEqual(notes(after, name));
    }
  });

  it('New rhythm keeps the shape, words, chords and every other track', () => {
    const after = newRhythm(written, 'chorus');
    const name = first(written, 'chorus');
    expect(onsets(after, name)).not.toEqual(onsets(written, name));
    expect(sung(after, name).join(' ').replace(/- /gu, '')).toBe(sung(written, name).join(' ').replace(/- /gu, ''));
    expect(chords(after)).toEqual(chords(written));
    expect(others(after)).toEqual(others(written));
    const shape = (s: Song) => (generatorParams(s).params as { chosenMelodies: Record<string, { shape: unknown }> }).chosenMelodies['chorus']!.shape;
    expect(shape(after)).toEqual(shape(written));
  });

  it('a verse added after the lyrics sings the verses\' tune, and it is recorded', () => {
    for (const genre of ['brightPop', 'ballad']) {
      const s = make(genre, 'added');
      const w = applyLyricsFirst(s, words(s));
      const added = addSection(w, 'verse', w.songStructure.length - 1);
      expect(notes(added.song, added.name).length, genre).toBeGreaterThan(0);
      const chosen = (x: Song) => (generatorParams(x).params as { chosenMelodies: Record<string, { shape: { id: string } }> }).chosenMelodies;
      expect(chosen(added.song)['verse']!.shape.id).toBe(chosen(w)['verse1']!.shape.id);
    }
  });

  it('a 4-bar section takes a new rhythm, and songs differ in it', () => {
    const rhythms = new Set<string>();
    let found = 0;
    for (let i = 0; i < 12; i++) {
      const s = make('casperakiPopCandidate', `short${i}`);
      const pre = s.songStructure.find((x) => /^preChorus/u.test(x.name));
      if (pre?.bars.length !== 4) continue;
      found++;
      const w = applyLyricsFirst(s, words(s));
      rhythms.add((generatorParams(w).params as { chosenMelodies: Record<string, { rhythm: string }> }).chosenMelodies['preChorus']!.rhythm);
      expect(onsets(newRhythm(w, 'preChorus'), pre.name)).not.toEqual(onsets(w, pre.name));
    }
    expect(found).toBeGreaterThanOrEqual(6);
    expect(rhythms.size).toBeGreaterThanOrEqual(4);
  });

  it('editing the words of a chorus keeps its melody\'s shape and rhythm', () => {
    const name = first(written, 'chorus');
    const longer = sung(written, name).map((w) => w!);
    longer[0] = 'Everybody';
    const after = editLyricSyllables(written, name, longer);
    const melody = (s: Song) => (generatorParams(s).params as { chosenMelodies: Record<string, { shape: unknown; rhythm: string }> }).chosenMelodies['chorus']!;
    expect([melody(after).shape, melody(after).rhythm]).toEqual([melody(written).shape, melody(written).rhythm]);
    expect(sung(after, name).length).toBeGreaterThan(sung(written, name).length);
  });

  it('Write melody drops the words and writes another melody; so it does again', () => {
    const again = writeMelody(written);
    expect(sung(again, 'verse1').every((w) => w === undefined)).toBe(true);
    expect(notes(again, 'verse1')).not.toEqual(notes(written, 'verse1'));
    expect(notes(writeMelody(again), 'verse1')).not.toEqual(notes(again, 'verse1'));
  });

  it('words rules still hold: nothing under an eighth, every note on the eighth grid (songs made with phrasing: a sixteenth, while SIXTEENTHS_ALLOWED)', () => {
    for (let i = 0; i < 20; i++) {
      const genre = ['casperakiPop', 'brightPop', 'edm', 'ballad', 'rock'][i % 5]!;
      const phrased = i % 2 === 0;
      const params = freshGenerateParams({ genre, key: 'C', bpm: 80 + i * 4, seed: `rules${i}` });
      if (!phrased) delete (params.params as Record<string, unknown>)[PHRASING_PARAM];
      const s = orchestrate(params);
      const step = phrased && SIXTEENTHS_ALLOWED ? 0.25 : 0.5;
      const w = applyLyricsFirst(s, words(s));
      for (const x of sungSections(w)) for (const n of notes(w, x.name)) {
        expect(n.duration, x.name).toBeGreaterThanOrEqual(step);
        expect((n.start / step) % 1, x.name).toBeCloseTo(0);
      }
    }
  });

  it('writing lyrics chooses all melodies in at most 2 seconds', () => {
    const s = make('casperakiPop', 'time');
    const w = words(s);
    const t = performance.now();
    applyLyricsFirst(s, w);
    const all = performance.now() - t;
    const u = performance.now();
    orchestrate(generatorParams(s));
    expect(all - 2 * (performance.now() - u)).toBeLessThan(2000);
  });

  it('an older song behaves exactly as before', () => {
    // Hashes made with the code at the branch point (ac9162d); the lyric line marks (lineStart, 2026-12-12) only record
    // the lines the words were put on, so they are left out.
    const hash = (s: unknown) => createHash('sha256').update(JSON.stringify(s, (k, v) => (k === 'lineStart' ? undefined : v))).digest('hex').slice(0, 16);
    const old = orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' });
    const w = applyLyricsFirst(old, { verse: WORDS.verse1, chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'] });
    expect([old, newMelody(old, 'verse').song, w, newMelody(w, 'chorus').song, newRhythm(w, 'chorus'), writeMelody(w)].map(hash)).toEqual(['0de43d2904017215', 'eecbc2ac64c8e2e4', '649f793aeb0b8ac3', 'ae519c600d7c8b62', '9ac52587d9cd9bfe', 'b1d458f5f3cb3c96']);
  });
});

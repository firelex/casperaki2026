// Rhymes for make·write's Poems tab, from the real dictionary and word counts: perfect rhymes, near rhymes, the
// commonest words first, stress, unknown words, and the route.

import type { AddressInfo } from 'node:net';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { isNearRhyme, loadRhymeIndex, nearRhyme, normalise, rhymingPart, type RhymeAnswer, type RhymeIndex } from '../src/make/rhymes.js';
import { openSongsStore } from '../src/store.js';

let index: RhymeIndex;
beforeAll(async () => {
  index = await loadRhymeIndex();
});

const perfectWords = (a: RhymeAnswer) => a.perfect.flatMap((g) => g.words);
const sounds = (s: string) => s.split(' ');

describe('rhyme rules', () => {
  it('takes the rhyming part from the last stressed vowel', () => {
    expect(rhymingPart(sounds('T EY1 B AH0 L'))).toEqual(['EY', 'B', 'AH', 'L']);
    expect(rhymingPart(sounds('R IH0 K AO1 R D'))).toEqual(['AO', 'R', 'D']); // re-CORD
    expect(rhymingPart(sounds('R EH1 K ER0 D'))).toEqual(['EH', 'K', 'ER', 'D']); // REC-ord
    expect(rhymingPart(sounds('DH AH0'))).toEqual(['AH']); // no stressed vowel: the last vowel
  });

  it('counts the book’s near rhymes, and not words that only share a vowel', () => {
    const part = (s: string) => rhymingPart(sounds(s))!;
    expect(isNearRhyme(part('HH OW1 M'), part('S T OW1 N'))).toBe(true); // home / stone
    expect(isNearRhyme(part('R EY1 N'), part('G EY1 M'))).toBe(true); // rain / game
    expect(isNearRhyme(part('F IY1 T'), part('S L IY1 P'))).toBe(true); // feet / sleep
    expect(isNearRhyme(part('K AE1 T'), part('K AE1 S T'))).toBe(true); // cat / cast
    expect(isNearRhyme(part('L AY1 T'), part('M AY1'))).toBe(false); // light / my: nothing to swap
    expect(isNearRhyme(part('K AE1 T'), part('HH AE1 N D'))).toBe(false); // cat / hand: two sounds differ
    expect(isNearRhyme(part('K AE1 T'), part('K AH1 T'))).toBe(false); // cat / cut: another vowel
    expect(nearRhyme(part('HH OW1 M'), part('S T OW1 N'))).toBe(0); // M and N sound alike: close
    expect(nearRhyme(part('HH OW1 M'), part('HH OW1 P'))).toBe(1); // home / hope: further
  });

  it('takes the punctuation and capitals off the marked word', () => {
    expect(normalise('  Night,')).toBe('night');
    expect(normalise('“Cat!”')).toBe('cat');
    expect(normalise('don’t')).toBe("don't");
  });
});

describe('rhymes from the dictionary', () => {
  it('finds perfect rhymes, grouped by syllables', () => {
    const cat = index.rhymes('cat');
    expect(cat.known).toBe(true);
    expect(perfectWords(cat)).toEqual(expect.arrayContaining(['hat', 'bat', 'mat']));
    expect(perfectWords(cat)).not.toContain('cat');
    expect(cat.perfect.map((g) => g.syllables)).toEqual([...cat.perfect.map((g) => g.syllables)].sort((a, b) => a - b));
    expect(cat.perfect[0]).toMatchObject({ syllables: 1 });
    expect(cat.perfect.find((g) => g.syllables === 3)?.words).toContain('acrobat');

    expect(perfectWords(index.rhymes('light'))).toEqual(expect.arrayContaining(['night', 'kite', 'bright']));
    expect(perfectWords(index.rhymes('table'))).toEqual(expect.arrayContaining(['label', 'cable', 'stable']));
  });

  it('puts common words before rare ones', () => {
    const one = index.rhymes('cat').perfect[0].words;
    expect(one.indexOf('hat')).toBeLessThan(one.indexOf('gnat'));
    const light = index.rhymes('light').perfect[0].words;
    expect(light.indexOf('night')).toBeLessThan(light.indexOf('kite'));
  });

  it('finds near rhymes, and not the perfect ones again', () => {
    const rain = index.rhymes('rain');
    expect(rain.near).toEqual(expect.arrayContaining(['game', 'same']));
    expect(index.rhymes('home').near).toContain('stone');
    expect(index.rhymes('feet').near).toContain('sleep');
    expect(index.rhymes('light').near).toEqual(expect.arrayContaining(['ride', 'hide']));
    expect(index.rhymes('light').near).not.toContain('suicide');
    // Close near rhymes (a sound swapped for one like it) come before the others.
    const home = index.rhymes('home').near;
    expect(home.indexOf('stone')).toBeGreaterThanOrEqual(0);
    expect(home).not.toContain('hope'); // M to P: a near rhyme, but not as close, so further down than the first 24
    for (const w of perfectWords(rain)) expect(rain.near).not.toContain(w);
    expect(index.rhymes('table').near).not.toContain('tables');
  });

  it('has few rhymes for orange', () => {
    const orange = index.rhymes('orange');
    expect(orange.known).toBe(true);
    expect(orange.perfect).toEqual([]);
    expect(orange.near.length).toBeLessThan(10);
  });

  it('follows the stress: RE-cord and re-CORD each get their own rhymes, and "word" rhymes with neither', () => {
    expect(index.pronunciationsOf('record')?.map((p) => p.join(' '))).toEqual(expect.arrayContaining(['R EH1 K ER0 D', 'R IH0 K AO1 R D']));
    const record = perfectWords(index.rhymes('record'));
    expect(record).toEqual(expect.arrayContaining(['board', 'afford', 'checkered']));
    expect(record).not.toContain('word');
    expect(record).not.toContain('bird');
  });

  it('leaves out names and rude words', () => {
    expect(perfectWords(index.rhymes('cat'))).not.toContain('matt');
    expect(perfectWords(index.rhymes('cat'))).not.toContain('pussycat');
    expect(perfectWords(index.rhymes('rain'))).not.toContain('jane');
    expect(perfectWords(index.rhymes('rain'))).not.toContain('cocaine');
  });

  it('says when it does not know a word', () => {
    expect(index.rhymes('zzxqv')).toEqual({ word: 'zzxqv', known: false, perfect: [], near: [] });
  });
});

describe('GET /api/make/rhymes', () => {
  let stop: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await stop?.();
    stop = undefined;
  });
  async function boot(): Promise<string> {
    const store = openSongsStore({ path: ':memory:' });
    const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store });
    const server = await new Promise<ReturnType<typeof app.listen>>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    stop = () => new Promise<void>((r) => server.close(() => { store.close(); r(); }));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/make`;
  }

  it('answers rhymes for a word, and turns away a missing one', async () => {
    const url = await boot();
    const res = await fetch(`${url}/rhymes?word=Cat`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as RhymeAnswer;
    expect(body.word).toBe('cat');
    expect(body.known).toBe(true);
    expect(perfectWords(body)).toContain('hat');
    expect(Array.isArray(body.near)).toBe(true);

    const unknown = (await (await fetch(`${url}/rhymes?word=zzxqv`)).json()) as RhymeAnswer;
    expect(unknown.known).toBe(false);

    expect((await fetch(`${url}/rhymes`)).status).toBe(400);
    expect((await fetch(`${url}/rhymes?word=${'a'.repeat(41)}`)).status).toBe(400);
  });

  it('works out a poem’s rhyme scheme', async () => {
    const url = await boot();
    const post = (text: unknown) => fetch(`${url}/rhyme-scheme`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
    const res = await post(LIGHTHOUSE);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stanzas: ['ABCB', 'ABCB'] });
    expect((await post('x'.repeat(20_001))).status).toBe(400);
  });
});

// The poems book's examples (chapter 6, "Rhyming poems and stanzas").
const LIGHTHOUSE = `The lighthouse stands upon the rocks
and watches out to sea.
It swings its yellow eye around
to look for ships, and me.

It never sleeps a single night,
it never shuts its eye,
and when the fog comes rolling in
it sings a foghorn cry.`;

describe('rhyme schemes', () => {
  it('letters the book’s poems as the book does', () => {
    expect(index.rhymeScheme('I looked for Buster in the shed,\nI searched the garden, checked the gate,\nand found him snoring in my bed\nbeside the biscuits that he ate.')).toEqual(['ABAB']);
    expect(index.rhymeScheme('My little sister likes to sing\nat breakfast, lunch and everything.\n\nShe sings so loud, she sings so long,\nthe cat has learned to hate her song.')).toEqual(['AA', 'AA']);
    expect(index.rhymeScheme(LIGHTHOUSE)).toEqual(['ABCB', 'ABCB']);
  });

  it('marks a word it does not know, and a line with no word', () => {
    expect(index.rhymeScheme('the moon\nthe zzxqv\n!!!\na spoon')).toEqual(['A?-A']);
    expect(index.rhymeScheme('')).toEqual([]);
  });
});

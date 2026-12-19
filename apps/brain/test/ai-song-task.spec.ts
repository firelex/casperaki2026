import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { generatorParams, playedMelodyOf } from '@casperaki/arrangement';
import { canonicalStringifySong, type Song } from '@casperaki/song-schema';

import type { AceMusicClient, ScoreRequest } from '../src/aiSong/aceMusicClient.js';
import { AiSongOptionsSchema, keyscaleOf, runAiSong, type AiSongDeps } from '../src/aiSong/aiSongTask.js';
import type { LyricsFirstRequest } from '../src/lyrics/lyricsFirst.js';
import type { TaskStep } from '../src/store.js';

const SCORE = readFileSync(new URL('./fixtures/ace-scores/bright-pop-c.abc', import.meta.url), 'utf8');

function deps(over: Partial<AiSongDeps> = {}) {
  const asked: { lyrics: LyricsFirstRequest[]; score: ScoreRequest[]; saved: { song: Song; title: string }[] } = { lyrics: [], score: [], saved: [] };
  const aceMusic: AceMusicClient = {
    async writeScore(r) {
      asked.score.push(r);
      return SCORE;
    },
  };
  const d: AiSongDeps = {
    aceMusic,
    writeLyrics: async (r) => {
      asked.lyrics.push(r);
      return Object.fromEntries(r.types.map((t) => [t.type, Array.from({ length: t.lines }, (_, i) => `${t.label} line number ${i + 1} goes here`)]));
    },
    titleFor: async () => 'Say It Again',
    recentOpenings: () => [],
    save: async (_owner, song, title) => {
      asked.saved.push({ song, title });
      return 'song-1';
    },
    ...over,
  };
  return { d, asked };
}

const OPTIONS = AiSongOptionsSchema.parse({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'seed-ai' });

describe('AI song options', () => {
  it("refuse a children's song, saying why", () => {
    for (const genre of ['children', 'childrenAction']) {
      const r = AiSongOptionsSchema.safeParse({ genre, key: 'C', bpm: 100, seed: 's' });
      expect(r.success).toBe(false);
      expect(r.error!.issues[0]!.message).toContain("its words are written to a tune that Casperaki writes first");
    }
  });
});

describe('AI song options: the metre', () => {
  it('refuse 6/8 for Bright pop with the same message as a new song, and an unknown metre', () => {
    const r = AiSongOptionsSchema.safeParse({ genre: 'brightPop', key: 'C', bpm: 120, seed: 's', timeSignature: '6/8' });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))).toEqual([{ path: 'timeSignature', message: 'Bright pop songs can be 4/4 only.' }]);
    expect(AiSongOptionsSchema.safeParse({ genre: 'brightPop', key: 'C', bpm: 120, seed: 's', timeSignature: '5/4' }).success).toBe(false);
  });

  it('4/4 named makes the same song, byte for byte, as no metre named', async () => {
    const made = async (extra: object) => {
      const { d, asked } = deps();
      await runAiSong(d, 'owner', AiSongOptionsSchema.parse({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'seed-ai', ...extra }), () => {}, new AbortController().signal, () => 'now');
      return canonicalStringifySong(asked.saved[0]!.song, 2);
    };
    const named = await made({ timeSignature: '4/4' });
    expect(named).toBe(await made({}));
    expect(named).not.toContain('timeSignature');
  }, 60_000);
});

describe('runAiSong', () => {
  it('names the song, writes lyrics for the genre form, asks the AI for a score, and saves the song made from it', async () => {
    const { d, asked } = deps();
    const steps: (readonly TaskStep[])[] = [];
    const out = await runAiSong(d, 'owner', OPTIONS, (s) => steps.push(s), new AbortController().signal, () => '2026-12-18T00:00:00Z');
    expect(out).toEqual({ songId: 'song-1' });
    const last = steps[steps.length - 1]!;
    expect(last.map((s) => [s.label, s.state])).toEqual([
      ['Naming the song', 'done'],
      ['Writing lyrics', 'done'],
      ['AI is writing the melody and chords', 'done'],
      ['Reading the score', 'done'],
      ['Building the backing', 'done'],
    ]);
    expect(last[0]!.text).toBe('Say It Again');
    // The lyric writer gets the title; the AI gets the lyrics as a tagged sheet in the chosen key and tempo.
    expect(asked.lyrics[0]!.title).toBe('Say It Again');
    expect(asked.score[0]!.keyscale).toBe('C major');
    expect(asked.score[0]!.bpm).toBe(120);
    expect(asked.score[0]!.lyrics).toMatch(/\[Verse\]\nVerse/u);
    expect(asked.score[0]!.lyrics).toMatch(/\[Chorus\]\nChorus line number 1/u);
    // The saved song sings the AI's melody.
    const { song, title } = asked.saved[0]!;
    expect(title).toBe('Say It Again');
    expect(Object.keys(playedMelodyOf(generatorParams(song).params)).sort()).toEqual(['chorus1', 'verse1']);
  });

  it('keeps a title given in the dialog and does not ask the title model', async () => {
    const { d } = deps({ titleFor: () => Promise.reject(new Error('should not be asked')) });
    const steps: (readonly TaskStep[])[] = [];
    await runAiSong(d, 'owner', { ...OPTIONS, title: 'My Own Title' }, (s) => steps.push(s), new AbortController().signal, () => 'now');
    expect(steps[steps.length - 1]![0]).toMatchObject({ state: 'done', text: 'My Own Title' });
  });

  it('fails on the step that failed, with its reason, and leaves the later steps waiting', async () => {
    const { d, asked } = deps({ aceMusic: { writeScore: () => Promise.reject(new Error('The AI songwriter could not be reached')) } });
    const steps: (readonly TaskStep[])[] = [];
    await expect(runAiSong(d, 'owner', OPTIONS, (s) => steps.push(s), new AbortController().signal, () => 'now')).rejects.toThrow(/could not be reached/u);
    expect(steps[steps.length - 1]!.map((s) => s.state)).toEqual(['done', 'done', 'failed', 'waiting', 'waiting']);
    expect(steps[steps.length - 1]![2]!.text).toMatch(/could not be reached/u);
    expect(asked.saved).toEqual([]);
  });
});

describe('keyscaleOf', () => {
  it('writes keys as the AI reads them', () => {
    expect(keyscaleOf('Eb')).toBe('E♭ major');
    expect(keyscaleOf('F#m')).toBe('F# minor');
    expect(() => keyscaleOf('H')).toThrow(/H/u);
  });
});

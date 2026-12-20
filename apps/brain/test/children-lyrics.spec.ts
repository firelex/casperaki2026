// The lyric writer of a children's song (docs/superpowers/specs/2026-12-18-children-genre-design.md, "Words and
// singing"): a toddler brief (the words a two-year-old knows, short lines, the same line back often, one new word per
// verse), the kind's own line, and the tune's syllables per line, since every verse is sung to the same tune. Words that
// do not fit the tune (more than two split or merged notes a line) are sent back once, then the task fails with the
// message. No real language model: the answers are scripted.
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';

import { applyLyricsFirst, childrenTuneBounds, childrenTunes, childrenTuneSyllables, freshGenerateParams, generatorParams, lyricsFirstParts, orchestrate, TuneFitError, tuneChanges, tuneLines } from '@casperaki/arrangement';
import type { Song } from '@casperaki/song-schema';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import type { ChatMessage, ChatModel } from '../src/llm/chatModel.js';
import { writeLyricsFirst, type LyricsFirstRequest } from '../src/lyrics/lyricsFirst.js';
import { openSongsStore } from '../src/store.js';
import { childrenLyrics, type BackgroundTasks } from '../src/tasks/tasks.js';

function scripted(answers: readonly string[]): ChatModel & { calls: { messages: readonly ChatMessage[] }[] } {
  const calls: { messages: readonly ChatMessage[] }[] = [];
  return {
    calls,
    async complete(messages) {
      calls.push({ messages: [...messages] });
      const a = answers[calls.length - 1];
      if (a === undefined) throw new Error('no scripted answer');
      return a;
    },
  };
}

const VERSE1 = ['clap clap', 'stamp your feet', 'tap tap', 'what a treat'];
const VERSE2 = ['jump jump', 'jump up high', 'reach reach', 'touch the sky'];
const CHORUS = ['let us play', 'all the day'];
const answer = (v2 = VERSE2) => JSON.stringify({ sections: [{ name: 'Verse 1', lines: VERSE1 }, { name: 'Chorus', lines: CHORUS }, { name: 'Verse 2', lines: v2 }] });

/** Each line one syllable either way of the tune's notes. */
const bounds = (targets: number[]) => targets.map((target) => ({ target, min: target - 1, max: target + 1 }));

const REQUEST: LyricsFirstRequest = {
  types: [
    { type: 'verse1', label: 'Verse 1', lines: 4 },
    { type: 'chorus', label: 'Chorus', lines: 2 },
    { type: 'verse2', label: 'Verse 2', lines: 4 },
  ],
  title: 'Clap and Play',
  genre: 'childrenAction',
  recentOpenings: [],
  inspiration: { artist: 'Dua Lipa', situation: 'a text you should not send at 2 a.m.' },
  tuneSyllables: { verse1: bounds([2, 3, 2, 3]), chorus: bounds([3, 3]), verse2: bounds([2, 3, 2, 3]) },
};

describe("a children's song's lyric writer", () => {
  it('asks for a toddler song with the kind line and the syllables of every line of the tune', async () => {
    const model = scripted([answer()]);
    const out = await writeLyricsFirst(model, REQUEST);
    expect(out.lyrics).toEqual({ verse1: VERSE1, chorus: CHORUS, verse2: VERSE2 });
    const prompt = model.calls[0]!.messages.map((m) => m.content).join('\n');
    expect(prompt).toContain('a simple nursery song for toddlers aged 1 to 3');
    expect(prompt).toContain('Only English words a two-year-old knows: animals and the sounds they make, body parts, colours, counting up to five');
    expect(prompt).toContain('One new word in each verse');
    expect(prompt).toContain('This is an action song: every line says an action the children do');
    expect(prompt).toContain('- Verse 1: 2, 3, 2, 3 syllables');
    expect(prompt).toContain('- Chorus: 3, 3 syllables');
    expect(prompt).toContain('The Chorus is a refrain: it is sung with the same words every time it comes round.');
    // No chart-pop brief and no pop artist for toddlers.
    expect(prompt).not.toContain('Dua Lipa');
    expect(prompt).not.toContain('charts');
  });

  it('gives each kind its own line', async () => {
    for (const [genre, line] of [
      ['childrenListening', 'This is a listening song: it tells a little story or paints a picture'],
      ['childrenWindDown', 'This is a wind-down song for bedtime: sleepy things'],
    ] as const) {
      const model = scripted([answer()]);
      await writeLyricsFirst(model, { ...REQUEST, genre });
      expect(model.calls[0]!.messages.map((m) => m.content).join('\n')).toContain(line);
    }
  });

  it('sends back a line far off the tune, with the syllables the tune has', async () => {
    const model = scripted([answer(['jump jump', 'jump up high and wave goodbye', 'reach reach', 'touch the sky']), answer()]);
    const out = await writeLyricsFirst(model, REQUEST);
    expect(out.lyrics.verse2).toEqual(VERSE2);
    expect(model.calls[1]!.messages.at(-1)!.content).toContain('Verse 2, line 2: It has 7 syllables');
    expect(model.calls[1]!.messages.at(-1)!.content).toContain('give it 3 (2 to 4 at most) syllables');
  });

  it('has a line the tune cannot take rewritten once, then fails with the message', async () => {
    const problem = { type: 'verse2', line: 1, message: 'Line 2 of verse 2 ("jump up high") has 3 syllables, but the tune has 3 notes there and its notes are too short to split.' };
    let fits = 0;
    const once = scripted([answer(), answer()]);
    const out = await writeLyricsFirst(once, { ...REQUEST, fitTune: () => (fits++ === 0 ? problem : undefined) });
    expect(out.lyrics.verse2).toEqual(VERSE2);
    expect(once.calls).toHaveLength(2);
    expect(once.calls[1]!.messages.at(-1)!.content).toContain(`Verse 2, line 2: ${problem.message}`);
    const twice = scripted([answer(), answer(), answer()]);
    await expect(writeLyricsFirst(twice, { ...REQUEST, fitTune: () => problem })).rejects.toThrow(problem.message);
    expect(twice.calls).toHaveLength(2);
  });

  it('needs the tune', async () => {
    const { tuneSyllables: _t, ...without } = REQUEST;
    await expect(writeLyricsFirst(scripted([answer()]), without)).rejects.toThrow(/tune's syllables/u);
  });
});

/** A toddler lyric model: reads the parts and the tune's syllables from the brief and answers with lines of that many
 *  one-syllable words, each ending on a word of the title ("Play Day", so they may end many lines and all rhyme). From
 *  the second verse on, its first line has one syllable more than the tune (a note splits, or with no note long enough
 *  to split, one fewer: two merge). */
function toddlerModel(): ChatModel & { prompts: string[]; offFirstLine: boolean } {
  const FILL = ['clap', 'your', 'hands', 'and', 'jump', 'up', 'high', 'the', 'big', 'red', 'ball', 'spin', 'round'];
  const prompts: string[] = [];
  const model: ChatModel & { prompts: string[]; offFirstLine: boolean } = {
    prompts,
    offFirstLine: false,
    async stream(messages, options, onText) {
      const text = await model.complete(messages, options);
      onText(text);
      return text;
    },
    async complete(messages) {
      const brief = messages.find((m) => m.role === 'user')!.content;
      prompts.push(messages.at(-1)!.content);
      // once: verse 1's first line four syllables over its tune
      const off = model.offFirstLine;
      model.offFirstLine = false;
      const counts = new Map([...brief.matchAll(/^- (.+): ([\d, ]+) syllables$/gmu)].map((m) => [m[1]!, m[2]!.split(', ').map(Number)]));
      const form = JSON.parse(brief.split('\n').at(-1)!.replace(/^Answer with JSON only, in this form: /u, '')) as { sections: { name: string; lines: string[] }[] };
      const line = (n: number, k: number) => [...Array.from({ length: n - 1 }, (_, i) => FILL[(k + i) % FILL.length]!), k % 2 === 0 ? 'play' : 'day'].join(' ');
      return JSON.stringify({
        sections: form.sections.map((s) => {
          const tune = counts.get(s.name);
          if (!tune) throw new Error(`the brief gives no syllables for ${s.name}`);
          const later = /^Verse [2-9]/u.test(s.name);
          return { name: s.name, lines: tune.map((n, i) => line(off && s.name === 'Verse 1' && i === 0 ? n + 4 : later && i === 0 ? (n > 1 ? n - 1 : n + 1) : n, i)) };
        }),
      });
    },
  };
  return model;
}

const send = async (method: string, url: string, body?: unknown) => {
  const res = await fetch(url, { method, headers: { 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: (await res.json().catch(() => undefined)) as Record<string, unknown> };
};

describe("Write lyrics on a children's song", () => {
  it('writes to the tune and applies: every verse keeps the tune\'s notes, at most 2 split or merged a line', async () => {
    const model = toddlerModel();
    const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store: openSongsStore({ path: ':memory:' }), lyricModel: model });
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const tasks = (app.locals as { tasks: BackgroundTasks }).tasks;
    try {
      let made: { id: string; song: Song } | undefined;
      for (let i = 0; !made; i++) {
        if (i > 40) throw new Error('no children song with two verses in 40 seeds');
        const r = await send('POST', `${url}/api/songs/generate`, { genre: 'children', key: 'C', bpm: 100, seed: `cl-${i}`, title: 'Play Day', timeSignature: '4/4' });
        const song = r.body.song as Song;
        if (song.songStructure.filter((x) => /^verse/u.test(x.name)).length >= 2) made = { id: r.body.id as string, song };
      }
      const working = (await send('POST', `${url}/api/tracks/edit`, { song: made.song, op: { kind: 'writeMelody' } })).body.song as Song;
      const started = await send('POST', `${url}/api/tasks`, { kind: 'writeLyrics', songId: made.id, song: working });
      expect(started.status).toBe(201);
      await tasks.idle();
      const task = ((await send('GET', `${url}/api/tasks`)).body.tasks as { id: string; state: string; message?: string }[])[0]!;
      expect(task.state, task.message).toBe('ready');
      expect(model.prompts[0]).toContain('a simple nursery song for toddlers aged 1 to 3');
      const applied = await send('POST', `${url}/api/tasks/${task.id}/apply`);
      expect(applied.status).toBe(200);
      const saved = (await send('GET', `${url}/api/songs/${applied.body.songId as string}`)).body.song as Song;
      const chosen = (generatorParams(saved).params as { chosenMelodies: Record<string, { bars: number; notes: { start: number; duration: number; midi: number }[] }> }).chosenMelodies;
      const verses = Object.keys(chosen).filter((p) => /^verse\d+$/u.test(p)).sort();
      expect(verses.length).toBeGreaterThanOrEqual(2);
      const tune = childrenTunes(saved).verse!;
      const first = tuneLines(tune.notes, tune.bars);
      for (const part of verses.slice(1)) {
        const own = tuneLines(chosen[part]!.notes, chosen[part]!.bars);
        own.forEach((l, i) => expect(tuneChanges(first[i]!, l)).toBeLessThanOrEqual(2));
        expect(tuneChanges(first[0]!, own[0]!)).toBe(1);
      }
      // Verse 1 alone again: a line far off the tune is sent back with the count needed.
      const savedId = applied.body.songId as string;
      model.offFirstLine = true;
      const again = await send('POST', `${url}/api/tasks`, { kind: 'writeLyrics', songId: savedId, song: saved, types: ['verse1'] });
      expect(again.status).toBe(201);
      await tasks.idle();
      const second = ((await send('GET', `${url}/api/tasks`)).body.tasks as { id: string; state: string; message?: string }[]).find((t) => t.id === (again.body.task as { id: string }).id)!;
      expect(second.state, second.message).toBe('ready');
      expect(model.prompts.at(-1)).toMatch(/Verse 1, line 1: It has \d+ syllables .* give it/u);
    } finally {
      await tasks.idle();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 120_000);
});

describe("Write lyrics of one verse of a children's song", () => {
  it('asks for what the tune takes whatever the kept verses sing, and sends back only a line of the verse written now', () => {
    let song: Song | undefined;
    for (let i = 0; !song; i++) {
      if (i > 60) throw new Error('no children song with two verses and a line that can split and merge in 60 seeds');
      const s = orchestrate(freshGenerateParams({ genre: 'children', timeSignature: '4/4', key: 'C', bpm: 100, seed: `kv-${i}` }));
      const room = childrenTuneBounds(s).verse?.some((b) => b.max >= b.target + 1 && b.min <= b.target - 1);
      if (s.songStructure.filter((x) => /^verse/u.test(x.name)).length >= 2 && room) song = s;
    }
    const counts = childrenTuneSyllables(song).verse!;
    const bounds = childrenTuneBounds(song).verse!;
    // a line that can take one more syllable and one fewer: the kept verse sings one more, the new first verse one fewer
    const at = bounds.findIndex((b) => b.max >= b.target + 1 && b.min <= b.target - 1);
    const W = ['clap', 'your', 'hands', 'and', 'jump', 'up', 'high', 'the', 'big', 'red', 'ball', 'spin', 'round'];
    const line = (n: number) => Array.from({ length: n }, (_, k) => W[k % W.length]!).join(' ');
    const parts = lyricsFirstParts(generatorParams(song));
    const verses = parts.filter((p) => p.type === 'verse');
    const keptLines = counts.map((n, i) => line(i === at ? n + 1 : n));
    const words = Object.fromEntries(verses.map((p, k) => [p.part, k === 0 ? counts.map(line) : keptLines]));
    const written = applyLyricsFirst(song, { ...words, ...(parts.some((p) => p.type === 'chorus') ? { chorus: childrenTuneSyllables(song).chorus!.map(line) } : {}) });
    const unchanged = Object.fromEntries(verses.slice(1).map((p) => [p.part, keptLines]));
    const c = childrenLyrics(written, [{ type: verses[0]!.part, label: 'Verse 1' }], unchanged, undefined);
    // the tune's own bounds: every verse is sung to the tune, not to the first verse
    c.tuneSyllables![verses[0]!.part]!.forEach((b, i) => expect(b).toEqual({ target: bounds[i]!.target, min: Math.max(bounds[i]!.min, bounds[i]!.target - 1), max: Math.min(bounds[i]!.max, bounds[i]!.target + 1) }));
    // a first verse one under its tune where the kept verse is one over: both are sung to the tune
    expect(c.fitTune!({ [verses[0]!.part]: counts.map((n, i) => line(i === at ? n - 1 : n)) })).toBeUndefined();
    // a line three under the tune is sent back, naming it
    const far = counts.findIndex((n) => n > 3);
    const misfit = c.fitTune!({ [verses[0]!.part]: counts.map((n, i) => line(i === far ? n - 3 : n)) });
    expect(misfit).toMatchObject({ type: verses[0]!.part, line: far });
    // a kept verse the tune cannot take is not the writer's to fix: it stands as an error
    const off = { ...unchanged, [verses[1]!.part]: counts.map((n, i) => line(i === far ? n - 3 : n)) };
    expect(() => childrenLyrics(written, [{ type: verses[0]!.part, label: 'Verse 1' }], off, undefined).fitTune!({ [verses[0]!.part]: counts.map(line) })).toThrow(TuneFitError);
  });
});

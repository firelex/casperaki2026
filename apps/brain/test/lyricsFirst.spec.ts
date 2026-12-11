import { describe, expect, it } from 'vitest';

import { chorusFormOf, chorusFormText, chorusProblems, lyricHabits } from '../src/lyrics/genreHabits.js';

import type { ChatMessage, ChatModel } from '../src/llm/chatModel.js';
import { ARTISTS, drawInspiration, situations } from '../src/lyrics/inspiration.js';
import { applyLyricsFirst, loadMelodyStyles, orchestrate } from '@casperaki/arrangement';
import { canonicalStringifySong } from '@casperaki/song-schema';

import { draftSections, marksAfterLeadIns, MAX_ROUNDS, recentOpenings, verseRepeats, writeLyricsFirst, type LyricsDraft, type LyricsFirstRequest } from '../src/lyrics/lyricsFirst.js';
import { openSongsStore } from '../src/store.js';

const GOOD = {
  verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
  chorus: ['Cinnamon Boulevard that is where we are', 'Dancing in the summer heat', 'Cinnamon Boulevard that is where we are', 'Moving to the summer beat'],
};
const answer = (parts: Record<string, string[]>) =>
  JSON.stringify({ sections: Object.entries(parts).map(([type, lines]) => ({ name: type === 'verse' ? 'Verse' : 'Chorus', lines })) });

function scripted(answers: readonly string[]): ChatModel & { calls: { messages: readonly ChatMessage[]; thinking: boolean }[] } {
  const calls: { messages: readonly ChatMessage[]; thinking: boolean }[] = [];
  return {
    calls,
    async complete(messages, options) {
      calls.push({ messages, thinking: options.thinking });
      const a = answers[Math.min(calls.length, answers.length) - 1];
      if (a === undefined) throw new Error('no scripted answer');
      return a;
    },
  };
}

const REQUEST: LyricsFirstRequest = {
  types: [
    { type: 'verse', label: 'Verse', lines: 4 },
    { type: 'chorus', label: 'Chorus', lines: 4 },
  ],
  title: 'Cinnamon Boulevard',
  genre: 'brightPop',
  recentOpenings: [],
  inspiration: { artist: 'Dua Lipa', situation: 'a text you should not send at 2 a.m.' },
};

describe('the lyrics-first lyricist', () => {
  it('asks for every verse on its own, each going on with the story, and answers by section', async () => {
    const verse2 = ['Now your jacket on my chair', 'I want you back right now', 'I tell myself I do not care', 'But I do not know how'];
    const model = scripted([JSON.stringify({ sections: [{ name: 'Verse 1', lines: GOOD.verse }, { name: 'Chorus', lines: GOOD.chorus }, { name: 'Verse 2', lines: verse2 }] })]);
    const out = await writeLyricsFirst(model, {
      ...REQUEST,
      types: [{ type: 'verse1', label: 'Verse 1', lines: 4 }, { type: 'chorus', label: 'Chorus', lines: 4 }, { type: 'verse2', label: 'Verse 2', lines: 4 }],
    });
    expect(out.lyrics).toEqual({ verse1: GOOD.verse, chorus: GOOD.chorus, verse2 });
    const prompt = model.calls[0]!.messages.map((m) => m.content).join('\n');
    expect(prompt).toContain('Verse 1 (4 lines), Chorus (4 lines), Verse 2 (4 lines)');
    expect(prompt).toContain('Verse 1, Verse 2 are different verses: each one goes on with the story');
  });

  it('asks once, with reasoning, with the title, the artist, the situation and each part', async () => {
    const model = scripted([answer(GOOD)]);
    const out = await writeLyricsFirst(model, REQUEST);
    expect(out.lyrics).toEqual(GOOD);
    expect(model.calls).toHaveLength(1);
    expect(model.calls[0]!.thinking).toBe(true);
    const prompt = model.calls[0]!.messages.map((m) => m.content).join('\n');
    for (const s of ['Cinnamon Boulevard', 'Dua Lipa', 'a text you should not send at 2 a.m.', 'Verse (4 lines)', 'Chorus (4 lines)', '4 to 11 syllables']) expect(prompt).toContain(s);
  });

  it('asks for no filler words, so lines that start alike keep one rhythm (owner 2026-12-06, "nobody knows that I\'m still around")', async () => {
    const model = scripted([answer(GOOD)]);
    await writeLyricsFirst(model, REQUEST);
    const prompt = model.calls[0]!.messages.map((m) => m.content).join('\n');
    expect(prompt).toContain('No filler words: leave out any word that adds a syllable but no meaning');
    expect(prompt).toContain('Lines that start with the same words (a hook sung twice)');
  });

  it("tells the writer the genre's habits when the song has the new melodies, and nothing new otherwise", async () => {
    const ask = async (habits?: readonly string[]) => {
      const model = scripted([answer(GOOD)]);
      await writeLyricsFirst(model, { ...REQUEST, ...(habits ? { habits } : {}) });
      return model.calls[0]!.messages.map((m) => m.content).join('\n');
    };
    const marked = await ask(lyricHabits('brightPop'));
    expect(marked).toContain('The title lands at the start or the end of the chorus');
    expect(marked).toContain('8 in 10 chorus lines start with one or two unstressed syllables');
    expect(marked).not.toContain('most of them 5 to 9');
    expect(await ask()).toContain('most of them 5 to 9');
    expect(() => lyricHabits('casperakiTechno')).toThrow(/casperakiTechno/u);
  });

  // Owner 2026-12-08: Schlager songs differ in their line lengths, as the Schlager bank's do.
  it('tells the writer each part\'s line length when the song has one (Schlager variety), and nothing otherwise', async () => {
    const ask = async (lineSyllables?: Readonly<Record<string, number>>) => {
      const model = scripted([answer(GOOD)]);
      await writeLyricsFirst(model, { ...REQUEST, ...(lineSyllables ? { lineSyllables } : {}) });
      return model.calls[0]!.messages.map((m) => m.content).join('\n');
    };
    expect(await ask({ verse: 9, chorus: 6 })).toContain('In this song, the lines of each part have about this many syllables: Verse about 9, Chorus about 6. A line may have one or two more or fewer.');
    expect(await ask()).not.toContain('In this song, the lines of each part');
    await expect(ask({ verse: 9 })).rejects.toThrow(/no line length for the part "chorus"/u);
  });

  it('a chorus form: the title line comes back word for word, and no phrase is repeated inside a line', async () => {
    const hook = ['Walk down Cinnamon Boulevard', 'Walk down Cinnamon Boulevard', 'Walk down Cinnamon Boulevard', 'You and me, we got so far'];
    expect(chorusProblems(hook, 'AAAB', 'Cinnamon Boulevard')).toEqual([]);
    expect(chorusProblems(hook, 'ABAB', 'Cinnamon Boulevard').map((p) => p.line)).toEqual([3]);
    expect(chorusProblems(['Paper crown, paper crown', 'Paper crown, paper crown', 'Paper crown, paper crown', 'Look at me now'], 'AAAB', 'Cinnamon Boulevard').map((p) => p.line)).toEqual([0, 1, 2]);
    // A phrase the title itself repeats may come twice.
    expect(chorusProblems(Array(4).fill('Round and round and round we go'), 'AAAB', 'Round and Round and Round')).toEqual([]);
    expect(chorusProblems(['Nobody knows, knows, knows', 'Nobody knows, knows, knows', 'Nobody knows, knows, knows', 'How the story goes'], 'AAAB', 'Cinnamon Boulevard')).toEqual([]);
  });

  it('sends a bad rhyme back once, naming the line, and keeps the rest', async () => {
    const bad = { ...GOOD, verse: [...GOOD.verse.slice(0, 3), 'But I could feel it then'] };
    const model = scripted([answer(bad), answer(GOOD)]);
    expect((await writeLyricsFirst(model, REQUEST)).lyrics).toEqual(GOOD);
    expect(model.calls).toHaveLength(2);
    const repair = model.calls[1]!.messages.at(-1)!.content;
    expect(repair).toMatch(/Verse, line 4/u);
    expect(repair).toMatch(/rhyme/u);
  });

  it('rejects an opening like a recent song', async () => {
    const copy = { ...GOOD, verse: ['Met you at the gas station', ...GOOD.verse.slice(1)] };
    const model = scripted([answer(copy), answer(GOOD)]);
    expect((await writeLyricsFirst(model, { ...REQUEST, recentOpenings: ['Met you at the corner store'] })).lyrics).toEqual(GOOD);
    expect(model.calls[1]!.messages.at(-1)!.content).toMatch(/recent song/u);
  });

  it(`fails after ${MAX_ROUNDS} rounds, naming what is still wrong`, async () => {
    const bad = { ...GOOD, verse: [...GOOD.verse.slice(0, 3), 'But I could feel it then'] };
    const model = scripted([answer(bad)]);
    await expect(writeLyricsFirst(model, REQUEST)).rejects.toThrow(/Verse, line 4/u);
    expect(model.calls).toHaveLength(MAX_ROUNDS);
    // Every answer reasons (owner 2026-12-11).
    expect(model.calls.map((c) => c.thinking)).toEqual(Array.from({ length: MAX_ROUNDS }, () => true));
  });

  it('an answer that is not the asked form is sent back as such', async () => {
    const model = scripted(['not json', answer(GOOD)]);
    expect((await writeLyricsFirst(model, REQUEST)).lyrics).toEqual(GOOD);
    expect(model.calls[1]!.messages.at(-1)!.content).toMatch(/form/u);
  });
});

describe('the words shown as they are written (owner 2026-12-05)', () => {
  it('reads the parts of a partial answer: finished lines, and the line being written', () => {
    expect(draftSections('{"sec')).toEqual([]);
    expect(draftSections('{"sections": [{"name": "Verse", "lines": ["Saw your phone", "A na')).toEqual([{ name: 'Verse', lines: ['Saw your phone'], writing: 'A na' }]);
    expect(draftSections('{"sections":[{"name":"Verse","lines":["a \\"b\\"","c"]},{"name":"Chorus","lines":[')).toEqual([
      { name: 'Verse', lines: ['a "b"', 'c'] },
      { name: 'Chorus', lines: [] },
    ]);
  });

  it('streams every answer, the repair too, numbering the rounds; the words come back as without streaming', async () => {
    const bad = answer({ verse: [...GOOD.verse.slice(0, 3), 'But I could feel it then'], chorus: GOOD.chorus });
    const texts = [bad, answer(GOOD)];
    let call = 0;
    const model: ChatModel = {
      complete: () => Promise.reject(new Error('streaming was asked for')),
      async stream(_messages, _options, onText) {
        const text = texts[call++]!;
        for (let i = 10; i < text.length; i += 10) onText(text.slice(0, i));
        onText(text);
        return text;
      },
    };
    const drafts: LyricsDraft[] = [];
    expect((await writeLyricsFirst(model, { ...REQUEST, onDraft: (d) => drafts.push(d) })).lyrics).toEqual(GOOD);
    expect(new Set(drafts.map((d) => d.round))).toEqual(new Set([1, 2]));
    expect(drafts.filter((d) => d.round === 1).at(-1)!.sections.map((x) => x.name)).toEqual(['Verse', 'Chorus']);
    expect(drafts.at(-1)!.sections[0]!.lines).toEqual(GOOD.verse);
  });

  it('shows the reasoning as it comes, before the words, and keeps it whole, one per answer (owner 2026-12-11)', async () => {
    const long = `The child wants ${'x'.repeat(5000)} the big chair.`;
    const model: ChatModel = {
      complete: () => Promise.reject(new Error('streaming was asked for')),
      async stream(_messages, _options, onText, onReasoning) {
        onReasoning!('The child wants ');
        onReasoning!(long);
        const text = answer(GOOD);
        onText(text);
        return text;
      },
    };
    const drafts: LyricsDraft[] = [];
    const out = await writeLyricsFirst(model, { ...REQUEST, onDraft: (d) => drafts.push(d) });
    expect(drafts[0]).toEqual({ round: 1, sections: [], reasoning: ['The child wants '] });
    expect(drafts[1]!.reasoning).toEqual([long]);
    expect(drafts.at(-1)!.sections[0]!.lines).toEqual(GOOD.verse);
    expect(out.reasoning).toEqual([long]);
  });

  it('refuses to show the words as they come from a model that cannot stream', async () => {
    await expect(writeLyricsFirst(scripted([answer(GOOD)]), { ...REQUEST, onDraft: () => {} })).rejects.toThrow(/cannot stream/u);
  });
});

describe('inspiration', () => {
  it('draws an artist and a situation from the lists', () => {
    const a = drawInspiration(() => 0);
    expect(a).toEqual({ artist: ARTISTS[0], situation: situations()[0] });
    expect(drawInspiration(() => 0.999).artist).toBe(ARTISTS.at(-1));
  });
  it('has at least 150 distinct situations', () => {
    expect(new Set(situations()).size).toBeGreaterThanOrEqual(150);
  });
});

describe('recent openings', () => {
  it("are the first sung lines of the owner's most recently changed songs, without this one", () => {
    const store = openSongsStore({ path: ':memory:' });
    const verse = (first: string) => [first, 'A name I do not know', 'You said it was nothing', 'But I could see it show'];
    const chorus = GOOD.chorus;
    const pre = ['Now I am walking fast', 'Hoping this will last', 'Do not wait for me', 'I am already past'];
    const bridge = ['Turn the corner lose the map', 'I do not want it back', 'Maybe it is nothing', 'But I like it like that'];
    const songs = ['Met you at the corner store', 'Saw your phone light up again', 'Driving with the windows down'].map((first, i) =>
      applyLyricsFirst(orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' }), { verse: verse(first), preChorus: pre, chorus, bridge }),
    );
    songs.forEach((song, i) => {
      const id = `s${i}`;
      store.put({ id, song, canonical: canonicalStringifySong(song, 2), hash: `h${i}`, createdAt: '2026-11-27T00:00:00Z' });
      store.upsertProject({ ownerId: 'o', songId: id, title: `T${i}`, createdAt: '2026-11-27T00:00:00Z', updatedAt: `2026-11-27T0${i}:00:00Z` });
    });
    expect(recentOpenings(store, 'o', 's1')).toEqual(['Driving with the windows down', 'Met you at the corner store']);
    store.close();
  });
});

describe('the form of a chorus', () => {
  it('is asked for without a sentence that allows changed lines', async () => {
    const [a, b] = GOOD.chorus as [string, string];
    const model = scripted([answer({ ...GOOD, chorus: [a, b, a, b] })]);
    await writeLyricsFirst(model, { ...REQUEST, chorusForm: 'ABAB', habits: lyricHabits('brightPop') });
    const brief = model.calls[0]!.messages[1]!.content;
    expect(brief).toContain('word for word');
    expect(brief).not.toContain('one word changed');
  });

  it('is the same every time a song\'s lyrics are written, and mostly a four-bar tune sung twice', () => {
    expect(chorusFormOf('a')).toBe(chorusFormOf('a'));
    const forms = Array.from({ length: 400 }, (_, i) => chorusFormOf(`song-${i}`));
    const share = (f: string) => forms.filter((x) => x === f).length / forms.length;
    expect(share('ABAB')).toBeGreaterThan(0.55);
    expect(share('AAAB')).toBeGreaterThan(0.1);
    expect(share('AABA')).toBeGreaterThan(0.07);
  });
});

describe("a melody style's lyrics", () => {
  const STYLES = ['shortAndSweet', 'oneLineLoop', 'growingTune', 'smoothFlow'] as const;

  it("choruses come back as in the style's own songs, without the forms that contradict its name", () => {
    const contradict: Record<string, string[]> = { shortAndSweet: [], oneLineLoop: ['AABC', 'ABCD'], growingTune: ['AAAB', 'AABA', 'ABAB'], smoothFlow: ['AAAB', 'AABA', 'ABAB'] };
    for (const style of STYLES) {
      const drawn = Array.from({ length: 1000 }, (_, i) => chorusFormOf(`song-${i}`, style));
      const forms = Object.entries(loadMelodyStyles()[style].lyrics.forms).filter(([f]) => !contradict[style]!.includes(f));
      const total = forms.reduce((a, [, x]) => a + x, 0);
      expect(drawn.filter((f) => contradict[style]!.includes(f)), style).toEqual([]);
      for (const [form, share] of forms) expect(Math.abs(drawn.filter((f) => f === form).length / 1000 - share / total), `${style} ${form}`).toBeLessThan(0.05);
    }
  });

  it("lines are as long as its tunes need, and the genre's tone stays without its repeating", () => {
    const short = lyricHabits('casperakiPop', 'shortAndSweet');
    expect(short).toContain('Verse lines have 6 to 8 syllables.');
    expect(short).toContain('Lines are rhythmic, like something shouted at a party.');
    expect(short.join(' ')).not.toContain('again and again');
    expect(chorusFormText('ABAB', 'shortAndSweet')).toContain('6 to 8 syllables');
    expect(chorusFormText('ABCD', 'growingTune')).not.toContain('very repetitive');
    expect(() => lyricHabits('casperakiTechno', 'shortAndSweet')).toThrow(/casperakiTechno/u);
  });

  it('each form is checked, in a chorus of 2, 4 and 6 lines', () => {
    const line = { A: 'we are alive tonight', B: 'hold on to me', C: 'never look back again', D: 'running to the sea' } as Record<string, string>;
    for (const form of ['ABAC', 'AABC', 'ABCD'] as const) {
      for (const n of [2, 4, 6]) expect(chorusProblems(Array.from({ length: n }, (_, i) => line[form[i % 4]!]!), form, 'Alive Tonight'), `${form} ${n}`).toEqual([]);
    }
    expect(chorusProblems([line['A']!, line['B']!, line['D']!, line['C']!], 'ABAC', 'Alive Tonight').map((p) => p.line)).toEqual([2]);
  });

  it('lines that should differ must differ, and the advice never asks for a repeat', () => {
    const line = 'Dancing under paper moon';
    expect(chorusProblems([line, line, line, line], 'ABCD', 'Paper Moon', 'growingTune').map((p) => p.line)).toEqual([1, 2, 3]);
    expect(chorusProblems([line, 'Hold on to me', line, 'Hold on to me'], 'ABAC', 'Paper Moon', 'shortAndSweet').map((p) => p.line)).toEqual([3]);
    const [twice] = chorusProblems(['Hold me now and hold me now', 'b', 'c', 'd'], 'ABCD', 'Paper Moon', 'growingTune');
    expect(twice!.message).toContain('comes twice inside this line');
    expect(twice!.message).not.toContain('repeated as a line of its own');
    // Catchy hook, the standard, is checked as before.
    expect(chorusProblems([line, line, line, line], 'ABAB', 'Paper Moon')).toEqual([]);
  });
});

describe('a verse never repeats its own lines (owner 2026-12-11, If I was boss)', () => {
  it('finds a line that repeats an earlier one word for word, whatever its marks and case', () => {
    expect(verseRepeats(['I spin around / in the chair', 'I draw a crown', 'I spin around in the chair', 'I draw a crown.'])).toEqual([
      { line: 2, message: expect.stringContaining('repeats line 1 word for word') },
      { line: 3, message: expect.stringContaining('repeats line 2 word for word') },
    ]);
    expect(verseRepeats(['One line', 'Another line'])).toEqual([]);
  });

  it('sends a verse that repeats its lines back to be rewritten', async () => {
    const twice = { ...GOOD, verse: [GOOD.verse[0]!, GOOD.verse[1]!, GOOD.verse[2]!, GOOD.verse[0]!] };
    const model = scripted([answer(twice), answer(GOOD)]);
    expect((await writeLyricsFirst(model, REQUEST)).lyrics).toEqual(GOOD);
    expect(model.calls[1]!.messages.at(-1)!.content).toContain('Verse, line 4: This line repeats line 1 word for word');
  });
});

describe('sub-phrases (songs made with phrasing)', () => {
  const SENTENCE = "Split every line into the parts a singer would sing in one breath, and put ' / ' between them, for example: 'I was wrong / a thousand ways'. The singer pauses at each ' / ', so put it only where a speaker would pause too: between whole phrases, never inside one. Never between a word and the noun it describes ('the big / stuff' is wrong), and never after a word that leads into the next, such as 'the', 'a', 'my', 'every', 'to', 'for', 'in' or 'and'. A short line can be one part with no ' / '. Never start or end a line with ' / '.";
  const MARKED = {
    verse: ['Saw your phone / light up again', 'A name I do not know', 'You said / it was nothing', 'But I could see it show'],
    chorus: ['Cinnamon Boulevard / that is where we are', 'Dancing in the summer heat', 'Cinnamon Boulevard / that is where we are', 'Moving to the summer beat'],
  };

  it('asks for the marks only for songs made with phrasing', async () => {
    const plain = scripted([answer(GOOD)]);
    await writeLyricsFirst(plain, REQUEST);
    expect(plain.calls[0]!.messages.map((m) => m.content).join('\n')).not.toContain(SENTENCE);
    const marked = scripted([answer(MARKED)]);
    await writeLyricsFirst(marked, { ...REQUEST, subPhrases: true });
    expect(marked.calls[0]!.messages.map((m) => m.content).join('\n')).toContain(SENTENCE);
  });

  it('keeps the marks in the answer, and checks the lines without them', async () => {
    const model = scripted([answer(MARKED)]);
    expect((await writeLyricsFirst(model, { ...REQUEST, subPhrases: true })).lyrics).toEqual(MARKED);
    expect(model.calls).toHaveLength(1);
  });

  it('sends back a mark with only punctuation beside it', async () => {
    const bad = { ...MARKED, verse: ['Saw your phone / , / light up again', ...MARKED.verse.slice(1)] };
    const model = scripted([answer(bad), answer(MARKED)]);
    expect((await writeLyricsFirst(model, { ...REQUEST, subPhrases: true })).lyrics).toEqual(MARKED);
    expect(model.calls[1]!.messages.at(-1)!.content).toContain("Do not start or end a line with ' / ', and never put two in a row.");
  });

  it('finds a mark after a word that leads into the next (owner 2026-12-11: "For every / hard day")', () => {
    expect(marksAfterLeadIns('For every / hard day they get through')).toEqual(['every']);
    expect(marksAfterLeadIns('And we\'d have / a big old ball / and the / band')).toEqual(['the']);
    expect(marksAfterLeadIns("I'd / buy the team a pizza")).toEqual(["i'd"]);
    expect(marksAfterLeadIns('I was sitting / in your big office chair')).toEqual([]);
    expect(marksAfterLeadIns('Come in / and sit down / with you')).toEqual([]);
    expect(marksAfterLeadIns('No marks here')).toEqual([]);
  });

  it('sends back a mark after a word that leads into the next, naming the word', async () => {
    const bad = { ...MARKED, verse: ['Saw your phone light up for / every night', ...MARKED.verse.slice(1)] };
    const model = scripted([answer(bad), answer(MARKED)]);
    expect((await writeLyricsFirst(model, { ...REQUEST, subPhrases: true })).lyrics).toEqual(MARKED);
    expect(model.calls[1]!.messages.at(-1)!.content).toContain(`Verse, line 1: The ' / ' after "for" is in the wrong place`);
  });

  it('sends back a line that starts or ends with a mark, or has two in a row', async () => {
    const bad = { ...MARKED, verse: ['/ Saw your phone light up again', ...MARKED.verse.slice(1)] };
    const model = scripted([answer(bad), answer(MARKED)]);
    expect((await writeLyricsFirst(model, { ...REQUEST, subPhrases: true })).lyrics).toEqual(MARKED);
    expect(model.calls[1]!.messages.at(-1)!.content).toContain("Do not start or end a line with ' / ', and never put two in a row.");
  });
});

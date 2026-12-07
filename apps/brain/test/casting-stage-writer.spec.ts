import { describe, expect, it } from 'vitest';

import type { CastingFacts } from '../src/casting/facts.js';
import { repeatedLineProblems, stageScriptProblems, writeStageScript, type JudgeVoices, type StageLine } from '../src/casting/stageWriter.js';
import { scriptScenes, storedCastingScript } from '../src/casting/writer.js';
import { FOCUS_TOPICS, JUDGE_TASTES, judgeFocus, type JudgeId, type Vote } from '../src/casting/cast.js';
import { fakeChat, fakeStreamChat } from './fakeCastingChat.js';

const facts: CastingFacts = {
  title: 'Electric Daydream', genre: 'Bright Pop', bpm: 120, tempoWord: 'mid-tempo', sections: ['Verse', 'Chorus'],
  quotes: ['Dancing in the light'], singerName: 'Kesha Moon', singerDescription: null, avatarName: 'Mia', backstory: 'Grew up above a chip shop.',
  key: 'A minor', instruments: ['Drums', 'Bass', 'Funk guitar'], performedSections: ['Verse', 'Chorus'], performedLyrics: ['Walking on the wire', 'Dancing in the light'],
  music: ['From the verse to the chorus, the arrangement adds Strings (3 parts against 2).'],
  pronouns: 'she/her',
  listening: { description: 'A glossy electropop record with a female lead.', best: 'A sing-along chorus.', holdsBack: 'The intro takes its time.', rating: 'I would rate it 7 out of 10.' },
};
const voices: JudgeVoices = {
  examples: { ice: ['Ice bank line.'], nicky: ['Nicky bank line.'], love: ['Love bank line.'], bob: ['Bob bank line.'] },
  recent: { ice: ["Don't make me regret it."], nicky: [], love: [], bob: [] },
  focus: { ice: 'arrangement', nicky: 'listening', love: 'lyrics', bob: 'free' },
};
const votes: Record<JudgeId, Vote> = { ice: 'yes', nicky: 'yes', love: 'yes', bob: 'no' };
const ctl = new AbortController();

const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');
const L = (speaker: string, text: string, vote?: string) => ({ speaker, text, delivery: 'dry', gesture: 'nod', ...(vote ? { vote } : {}) });
const good = () => [
  L('Love', `The melody here is lovely and the chorus really lifts, ${words(14)}.`),
  L('Nicky', `I felt every bit of it, ${words(10)}.`),
  L('Ice', `Right, let us hear your votes, ${words(6)}.`),
  L('Nicky', 'Yes, from me.', 'yes'),
  L('Love', 'It is a yes for me.', 'yes'),
  L('Bob', 'No, sorry, not this time.', 'no'),
  L('Ice', 'And from me, yes.', 'yes'),
];
const answer = (lines: unknown[]) => JSON.stringify({ lines });
// Ice's vote is not last in `good` unless he is: make a 9-line valid answer.
const valid = () => [
  L('Love', `The melody here is lovely and the chorus really lifts, ${words(14)}.`),
  L('Bob', `I did not feel it, ${words(10)}.`),
  L('Nicky', `I felt every bit of it, ${words(10)}.`),
  L('Ice', `Right, let us hear your votes, ${words(6)}.`),
  L('Nicky', 'Yes, from me.', 'yes'),
  L('Love', 'It is a yes for me.', 'yes'),
  L('Bob', 'No, sorry, not this time.', 'no'),
  L('Nicky', `Brave choice, ${words(5)}.`),
  L('Ice', 'And from me, yes.', 'yes'),
];

describe('writeStageScript', () => {
  it('writes a stage script in one call', async () => {
    const chat = fakeStreamChat([answer(valid())]);
    const heard: number[] = [];
    const script = await writeStageScript(chat, facts, 'threeOne', votes, voices, ctl.signal, (_l, i) => heard.push(i));
    expect(chat.calls).toBe(1);
    expect(script.format).toBe('stage');
    expect(script.lines).toHaveLength(9);
    expect(script.lines.at(-1)).toMatchObject({ speaker: 'ice', vote: 'yes' });
    expect(heard).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(good().length).toBe(7);
  });

  it('tells the writer the song’s facts, each judge’s bank lines and what they said recently', async () => {
    const chat = fakeStreamChat([answer(valid())]);
    await writeStageScript(chat, facts, 'threeOne', votes, voices, ctl.signal);
    const prompt = chat.prompts[0]!;
    for (const x of ['Walking on the wire', 'Funk guitar', 'A minor', 'Grew up above a chip shop.', 'Ice bank line.', 'Bob bank line.', "Don't make me regret it."]) expect(prompt).toContain(x);
    expect(prompt).not.toContain('microwave');
  });

  it('gives the writer the facts about the music and each judge\'s subject for this episode', async () => {
    const chat = fakeStreamChat([answer(valid())]);
    await writeStageScript(chat, facts, 'threeOne', votes, voices, ctl.signal);
    const prompt = chat.prompts[0]!;
    expect(prompt).toContain('the arrangement adds Strings (3 parts against 2)');
    expect(prompt).toContain('refer to Kesha Moon as she/her');
    for (const t of Object.values(JUDGE_TASTES)) {
      expect(prompt).toContain(t.loves);
      expect(prompt).toContain(t.offBy);
    }
    for (const x of ['A glossy electropop record with a female lead.', 'A sing-along chorus.', 'The intro takes its time.', 'I would rate it 7 out of 10.']) expect(prompt).toContain(x);
    expect(prompt).toMatch(/where they differ, the facts above win/u);
    expect(prompt).toMatch(/ignore anything the listener says about the tempo/u);
    expect(prompt).toContain(`Ice talks mostly about ${FOCUS_TOPICS.arrangement}`);
    expect(prompt).toContain(`Nicky talks mostly about ${FOCUS_TOPICS.listening}`);
    expect(prompt).toContain(`Love talks mostly about ${FOCUS_TOPICS.lyrics}`);
    expect(prompt).toContain(`Bob talks mostly about ${FOCUS_TOPICS.free}`);
  });

  it('rewrites once when a judge only votes', async () => {
    const bad = valid().filter((l) => !(l.speaker === 'Bob' && !('vote' in l)));
    const chat = fakeStreamChat([answer(bad), answer(valid())]);
    await writeStageScript(chat, facts, 'threeOne', votes, voices, ctl.signal);
    expect(chat.prompts[1]!.slice(chat.prompts[0]!.length)).toContain('Bob only votes');
  });

  it('rewrites once when a judge does not vote', async () => {
    const bad = valid().filter((l) => !(l.speaker === 'Love' && 'vote' in l));
    const chat = fakeStreamChat([answer(bad), answer(valid())]);
    const script = await writeStageScript(chat, facts, 'threeOne', votes, voices, ctl.signal);
    expect(chat.calls).toBe(2);
    // Only the correction text counts: the base prompt already names Love and votes.
    const correction = chat.prompts[1]!.slice(chat.prompts[0]!.length);
    expect(correction).toContain('Your script breaks these rules');
    expect(correction).toContain('Love must have exactly one vote line');
    expect(script.lines).toHaveLength(9);
  });

  it('fails after a second bad answer, quoting both', async () => {
    const bad1 = answer(valid().filter((l) => !(l.speaker === 'Love' && 'vote' in l)));
    const bad2 = answer(valid().filter((l) => !(l.speaker === 'Nicky' && 'vote' in l)));
    const chat = fakeStreamChat([bad1, bad2]);
    const err = await writeStageScript(chat, facts, 'threeOne', votes, voices, ctl.signal).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain(bad1);
    expect((err as Error).message).toContain(bad2);
  });

  it('reports an unknown speaker once, by the name written, never as singer', async () => {
    const bad = valid().map((l, i) => (i === 1 ? { ...l, speaker: 'Bob2' } : l));
    const chat = fakeStreamChat([answer(bad), answer(valid())]);
    await writeStageScript(chat, facts, 'threeOne', votes, voices, ctl.signal);
    const correction = chat.prompts[1]!.slice(chat.prompts[0]!.length);
    expect(correction.split('spoken by "Bob2"')).toHaveLength(2);
    expect(correction).not.toContain('singer');
  });

  it('asks again when the first answer is malformed, then succeeds', async () => {
    const noDelivery = JSON.stringify({ lines: [{ speaker: 'Ice', text: 'Hello', gesture: 'nod' }] });
    for (const first of ['Sure! Here is the script.', noDelivery]) {
      const chat = fakeStreamChat([first, answer(valid())]);
      const script = await writeStageScript(chat, facts, 'threeOne', votes, voices, ctl.signal);
      expect(chat.calls).toBe(2);
      expect(chat.prompts[1]!.slice(chat.prompts[0]!.length)).toContain('Your script breaks these rules');
      expect(script.lines).toHaveLength(9);
    }
  });

  it('fails after two malformed answers, quoting both', async () => {
    const m1 = 'Sure! Here is the script.';
    const m2 = JSON.stringify({ lines: [{ speaker: 'Ice', text: 'Hello', gesture: 'nod' }] });
    const err = await writeStageScript(fakeStreamChat([m1, m2]), facts, 'threeOne', votes, voices, ctl.signal).catch((e: Error) => e);
    expect((err as Error).message).toContain(m1);
    expect((err as Error).message).toContain(m2);
  });

  it('rejects a vote against the drawn votes', () => {
    const lines = valid().map((l) => (l.speaker === 'Bob' && 'vote' in l ? L('Bob', 'Yes, I love it.', 'yes') : l));
    const parsed = lines.map((l) => ({ ...l, speaker: l.speaker.toLowerCase() })) as unknown as StageLine[];
    expect(stageScriptProblems(parsed, votes).join(' ')).toMatch(/Bob/u);
  });

  it('rejects a delivery note asking for any music: the judges only speak (owner 2026-12-07: "Love almost sang")', () => {
    const parsed = valid().map((l) => ({ ...l, speaker: l.speaker.toLowerCase() })) as unknown as StageLine[];
    expect(stageScriptProblems(parsed, votes)).toEqual([]);
    for (const note of ['sings the hook back', 'humming', 'sing-song', 'with a tiny squeak', 'crooning', 'melodic, gushing', 'chanting']) {
      const bad = parsed.map((l, i) => (i === 0 ? { ...l, delivery: note } : l));
      expect(stageScriptProblems(bad, votes).join(' ')).toMatch(/line 1 .*spoken/u);
    }
  });

  it('rejects a line that repeats six words in a row of a line from a recent casting', () => {
    const recent = { ice: [], nicky: ['Safe? Baby, that chorus is a whole fireworks show. The backing vocals earn it.'], love: [], bob: [] };
    const lines = [{ speaker: 'nicky', text: 'Baby, THAT chorus is a whole fireworks show!', delivery: 'x', gesture: 'nod' }, { speaker: 'love', text: 'That chorus is a whole lot of fun.', delivery: 'x', gesture: 'nod' }] as StageLine[];
    expect(repeatedLineProblems(lines, recent)).toEqual(['line 1 repeats "baby that chorus is a whole fireworks show" from a recent episode: write something new']);
  });

  it('keeps a script still too long after its one correction (owner 2026-12-07: "just do the long script")', async () => {
    const long = answer(valid().map((l) => ('vote' in l ? l : { ...l, text: `${l.text} ${words(40)}` })));
    const script = await writeStageScript(fakeStreamChat([long, long]), facts, 'threeOne', votes, voices, new AbortController().signal);
    expect(script.lines.length).toBe(valid().length);
  });

  it('keeps a script that still repeats recent lines after its one correction', async () => {
    const ans = answer(valid());
    const recent = { ice: [], nicky: [], love: [], bob: [] } as Record<JudgeId, string[]>;
    const first = JSON.parse(ans) as { lines: { speaker: string; text: string }[] };
    recent.love = [first.lines.find((l) => l.speaker === 'Love')!.text];
    const script = await writeStageScript(fakeStreamChat([ans, ans]), facts, 'threeOne', votes, { ...voices, recent }, new AbortController().signal);
    expect(script.lines.length).toBe(valid().length);
  });

  it('rejects a narrator or singer line', () => {
    const lines = [{ ...valid()[0]!, speaker: 'narrator' }, ...valid().slice(1).map((l) => ({ ...l, speaker: l.speaker.toLowerCase() }))] as unknown as StageLine[];
    expect(stageScriptProblems(lines, votes).join(' ')).toMatch(/narrator/u);
  });

  it('a stream cut mid-line throws and never reports a half line', async () => {
    const full = answer(valid());
    const chat = fakeStreamChat([full], full.indexOf('"Bob"') + 20);
    const heard: StageLine[] = [];
    await expect(writeStageScript(chat, facts, 'threeOne', votes, voices, ctl.signal, (l) => heard.push(l))).rejects.toThrow(/stopped streaming/u);
    expect(heard).toEqual([]);
  });

  it('a chat that cannot stream throws', async () => {
    const { stream: _stream, ...noStream } = fakeChat();
    await expect(writeStageScript(noStream, facts, 'threeOne', votes, voices, ctl.signal)).rejects.toThrow('casting writer: the chat model cannot stream');
  });
});

describe('storedCastingScript', () => {
  it('reads a stage script and an old director script', () => {
    const stage = { format: 'stage', outcome: 'threeOne', votes, lines: [{ speaker: 'ice', text: 'Yes.', delivery: 'dry', gesture: 'nod', vote: 'yes' }] };
    const s = storedCastingScript(stage);
    expect(scriptScenes(s)).toEqual([{ scene: 'judges', lines: stage.lines }]);
    const old = { outcome: 'fourYes', votes: { ice: 'yes', nicky: 'yes', love: 'yes', bob: 'yes' }, backstage: [], banter: [], verdicts: [] };
    expect(scriptScenes(storedCastingScript(old)).map((x) => x.scene)).toEqual(['backstage', 'meeting', 'verdicts']);
  });
});

describe('judgeFocus', () => {
  it('gives each judge a different subject, every subject once, and changes from casting to casting', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const f = judgeFocus(Math.random);
      expect(new Set(Object.values(f))).toEqual(new Set(['lyrics', 'listening', 'arrangement', 'free']));
      seen.add(JSON.stringify(f));
    }
    expect(seen.size).toBeGreaterThan(5);
  });
});

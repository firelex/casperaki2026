// The casting writer (docs/superpowers/plans/2026-11-28-casting-3-writer.md): the cast, the song facts, the scene
// plans and one model call per line, against a scripted fake language model.

import { orchestrate } from '@casperaki/arrangement';
import { describe, expect, it } from 'vitest';

import { JUDGES, verdictVotes } from '../src/casting/cast.js';
import { castingFacts, pickQuotes } from '../src/casting/facts.js';
import { songTiming } from '../src/video/videoInput.js';

const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'casting-1' });

describe('the cast', () => {
  it('is the four judges with their approved voices, in plain-English profiles naming no real person', () => {
    expect(JUDGES.map((j) => j.id)).toEqual(['ice', 'nicky', 'love', 'bob']);
    expect(JUDGES.map((j) => j.voice.seed)).toEqual([42, 7, 7, 21]);
    expect(JUDGES.find((j) => j.id === 'bob')!.voice.description).toMatch(/Irish man/);
    // Each judge's reference says the words of the take the owner approved.
    expect(JUDGES.find((j) => j.id === 'ice')!.voice.referenceText).toMatch(/^Right\. I'll be honest with you/);
    expect(JUDGES.find((j) => j.id === 'love')!.voice.referenceText).toMatch(/He hasn't smiled since about nineteen ninety eight/);
    expect(new Set(JUDGES.map((j) => j.voice.referenceText)).size).toBe(4);
    for (const j of JUDGES) {
      expect(j.profile.length).toBeGreaterThan(300);
      expect(j.profile).not.toMatch(/Cowell|Walsh|Minaj|Minogue/);
    }
  });
  it('votes as the outcome says; three to one picks one "no", the same for the same song', () => {
    expect(Object.values(verdictVotes('fourYes', 's1'))).toEqual(['yes', 'yes', 'yes', 'yes']);
    expect(Object.values(verdictVotes('notThisTime', 's1'))).toEqual(['no', 'no', 'no', 'no']);
    const v = verdictVotes('threeOne', 's1');
    expect(Object.values(v).filter((x) => x === 'no')).toHaveLength(1);
    expect(verdictVotes('threeOne', 's1')).toEqual(v);
    const noes = new Set(Array.from({ length: 40 }, (_, i) => Object.entries(verdictVotes('threeOne', `song-${i}`)).find(([, x]) => x === 'no')![0]));
    expect(noes.size).toBeGreaterThan(1);
  });
});

describe('the song facts', () => {
  it('quotes the first chorus and describes the tempo', () => {
    const f = castingFacts(song, 'Electric Daydream', { name: 'Kesha', description: 'bright pop voice' }, 'Mia', null, 'she/her', { description: 'd', best: 'b', holdsBack: 'h', rating: 'r' });
    expect(f.title).toBe('Electric Daydream');
    expect(f.bpm).toBe(120);
    expect(f.tempoWord).toBe('fast');
    const chorus = songTiming(song).sections.find((s) => /^chorus\b/iu.test(s.name))!;
    expect(f.sections).toContain(chorus.name);
    // Generated songs carry no words until lyrics are written (6b6ab03): the quotes are picked from given lines.
    const sections = [{ name: 'Verse 1', startSeconds: 0, endSeconds: 10 }, { name: 'Pre-chorus', startSeconds: 10, endSeconds: 20 }, { name: 'Chorus 1', startSeconds: 20, endSeconds: 40 }];
    const lines = ['v1', 'p1', 'c1', 'c2', 'c3', 'c4', 'c5'].map((text, i) => ({ text, startSeconds: [2, 12, 21, 25, 29, 33, 37][i]! }));
    expect(pickQuotes(lines, sections)).toEqual(['c1', 'c2', 'c3', 'c4']);
    expect(pickQuotes(lines.slice(0, 2), sections)).toEqual(['v1', 'p1']);
    expect(f).toMatchObject({ singerName: 'Kesha', singerDescription: 'bright pop voice', avatarName: 'Mia' });
    // What the judges ground their comments in: the key, the instruments, the sections and words the performance sings.
    expect(f.key).toBe(song.key);
    expect(f.instruments.length).toBeGreaterThan(0);
    expect(new Set(f.instruments).size).toBe(f.instruments.length);
    expect(f.performedSections.some((n) => /^chorus\b/iu.test(n))).toBe(true);
    expect(f.performedSections.length).toBeLessThanOrEqual(f.sections.length);
  });
  it('refuses a song without a title', () => {
    expect(() => castingFacts(song, ' ', { name: 'Kesha', description: null }, 'Mia', null, 'she/her', { description: 'd', best: 'b', holdsBack: 'h', rating: 'r' })).toThrow(/no title/);
  });
  it('has no quotes for a song without words', () => {
    const silent = { ...song, arrangement: Object.fromEntries(Object.entries(song.arrangement).map(([k, v]) => [k, { ...v, overrides: {} }])) } as typeof song;
    expect(castingFacts(silent, 'Electric Daydream', { name: 'Kesha', description: null }, 'Mia', null, 'she/her', { description: 'd', best: 'b', holdsBack: 'h', rating: 'r' }).quotes).toEqual([]);
  });
});

// ---- the writer, against a scripted fake model
import type { ChatMessage, ChatModel } from '../src/llm/chatModel.js';
import { checkCastingPlan, DEFAULT_CASTING_PLAN, type CastingPlan } from '@casperaki/video';
import { NARRATOR_ANGLE_MEANING } from '../src/casting/director.js';
import { storedCastingScript, writeScript, type CastingScript } from '../src/casting/writer.js';

type Plan = { beats: string[]; turns: { speaker: string; intent: string; words?: number }[] };
const words = (n: number) => Array.from({ length: n }, (_, i) => (i === 0 ? 'Well' : 'word')).join(' ') + '.';
const PLANS: Record<string, Plan> = {
  backstage: { beats: ['who she is', 'the song'], turns: Array.from({ length: 5 }, (_, i) => ({ speaker: 'Narrator', intent: `part ${i}` })) },
  meeting: {
    beats: ['greeting', 'question', 'teasing'],
    turns: [
      { speaker: 'Bob', intent: 'greets warmly' },
      { speaker: 'Kesha', intent: 'answers' },
      { speaker: 'Bob', intent: 'asks about the song' },
      { speaker: 'Kesha', intent: 'answers' },
      { speaker: 'Bob', intent: 'tells her to begin' },
    ],
  },
  verdicts: {
    beats: ['critique', 'votes', 'thanks'],
    turns: [
      { speaker: 'Love', intent: 'the critique' },
      { speaker: 'Nicky', intent: 'reacts' },
      { speaker: 'Ice', intent: 'starts the vote round' },
      { speaker: 'Bob', intent: 'votes' },
      { speaker: 'Nicky', intent: 'votes' },
      { speaker: 'Love', intent: 'votes' },
      { speaker: 'Ice', intent: 'last vote' },
      { speaker: 'Kesha', intent: 'thanks them' },
    ],
  },
};
const sceneOf = (system: string) =>
  system.includes('The scene: backstage')
    ? 'backstage'
    : system.includes('yes-or-no round')
      ? 'verdicts'
      : system.includes('sit at their desk in the hall')
        ? 'judgesChat'
        : system.includes('one more question')
          ? 'question'
          : system.includes('talk it over among themselves')
            ? 'discussion'
            : system.includes('last word of the show')
              ? 'closing'
              : 'meeting';
/** Today's show with Bob meeting the singer at length. */
const PLAN: CastingPlan = {
  ...DEFAULT_CASTING_PLAN,
  narrator: { ...DEFAULT_CASTING_PLAN.narrator, words: 80 },
  moments: [{ ...DEFAULT_CASTING_PLAN.moments[0]!, length: 'long', speakers: ['bob', 'singer'] }, DEFAULT_CASTING_PLAN.moments[1]!],
};

function fakeModel(over: { plan?: Partial<Record<string, Plan>>; turn?: (n: number) => unknown; wordsPerTurn?: number } = {}) {
  const calls: ChatMessage[][] = [];
  let turns = 0;
  const chat: ChatModel = {
    complete: async (messages) => {
      calls.push([...messages]);
      const system = messages[0]!.content;
      if (system.startsWith('You plan')) {
        const scene = sceneOf(system);
        const plan = over.plan?.[scene] ?? PLANS[scene]!;
        return JSON.stringify({ ...plan, turns: plan.turns.map((t) => ({ words: 12, ...t })) });
      }
      turns += 1;
      const vote = /This is your vote turn: say plainly, with the word "(yes|no)"/u.exec(system)?.[1];
      return JSON.stringify(over.turn?.(turns) ?? { text: words(over.wordsPerTurn ?? 10) + (vote ? ` ${vote}.` : ''), delivery: 'warm', gesture: 'nod' });
    },
  };
  return { chat, calls };
}
const facts = { ...castingFacts(song, 'Electric Daydream', { name: 'Kesha', description: 'a bright, clear pop voice' }, 'Mia', null, 'she/her', { description: 'd', best: 'b', holdsBack: 'h', rating: 'r' }), quotes: ['Hands up, hands up, under the lights'] };
const yes = { ice: 'yes', nicky: 'yes', love: 'yes', bob: 'yes' } as const;
const run = (chat: ChatModel, signal = new AbortController().signal, f = facts, plan = PLAN) => writeScript(chat, f, 'fourYes', yes, plan, signal);

describe('the writer', () => {
  it('writes the plan\'s scenes, line by line, the narrator alone backstage and Ice last in the verdicts', async () => {
    const { chat, calls } = fakeModel();
    const script: CastingScript = await run(chat);
    expect(script.plan).toEqual(PLAN);
    expect(script.backstage.map((l) => l.speaker)).toEqual(Array(5).fill('narrator'));
    expect(script.moments.map((m) => m.kind)).toEqual(['meeting', 'verdicts']);
    const [meeting, verdicts] = script.moments.map((m) => m.lines);
    expect(meeting!.map((l) => l.speaker)).toEqual(['bob', 'singer', 'bob', 'singer', 'bob']);
    expect(verdicts!.at(-1)!.speaker).toBe('singer');
    expect(verdicts!.at(-2)!.speaker).toBe('ice');
    expect(verdicts![0]).toMatchObject({ delivery: 'warm', gesture: 'nod' });
    // The narrator is never seen: no gesture.
    expect(script.backstage.every((l) => l.gesture === 'none')).toBe(true);
    expect(calls).toHaveLength(3 + 5 + 5 + 8);
    // Each line is written seeing the conversation so far.
    const lastTurn = calls.at(-1)!.map((m) => m.content).join('\n');
    expect(lastTurn).toContain('Bob:');
  });
  it('grounds the talk in the song, the singer and the votes, naming no real person', async () => {
    const { chat, calls } = fakeModel();
    await run(chat);
    const all = calls.flat().map((m) => m.content).join('\n');
    expect(all).toContain('Kesha');
    expect(all).toContain('a bright, clear pop voice');
    // The performer goes by the singer's name only (the avatar's name confused the narrator).
    expect(all).not.toContain('Mia');
    expect(all).toContain(facts.quotes[0]!);
    expect(all).toMatch(/Ice: yes/);
    expect(all).not.toMatch(/beats a minute/);
    expect(all).toMatch(/Bob's vote is YES: everything Bob says in this scene must fit that vote/);
    expect(all).not.toMatch(/Cowell|Walsh|Minaj|Minogue/);
  });
  it('tells the writer when the song has no words yet, and never quotes', async () => {
    const { chat, calls } = fakeModel();
    await run(chat, undefined, { ...facts, quotes: [] });
    const all = calls.flat().map((m) => m.content).join('\n');
    expect(all).toMatch(/has no words yet/);
  });
  it('leaves out the voice description when none was written', async () => {
    const { chat, calls } = fakeModel();
    await run(chat, undefined, { ...facts, singerDescription: null });
    expect(calls.flat().map((m) => m.content).join('\n')).not.toMatch(/wrote about the voice/);
  });
  it('refuses a plan with someone who is not in the scene', async () => {
    const { chat } = fakeModel({ plan: { backstage: { beats: ['x'], turns: [{ speaker: 'Ice', intent: 'x' }, ...PLANS.backstage!.turns] } } });
    await expect(run(chat)).rejects.toThrow(/backstage.*"Ice"/);
  });
  it('refuses verdicts where a judge has no turn, or Ice does not speak last', async () => {
    const noLove = { ...PLANS.verdicts!, turns: PLANS.verdicts!.turns.map((t) => (t.speaker === 'Love' ? { ...t, speaker: 'Nicky' } : t)) };
    await expect(run(fakeModel({ plan: { verdicts: noLove } }).chat)).rejects.toThrow(/Love/);
    const t = PLANS.verdicts!.turns;
    const loveVotesLast = { ...PLANS.verdicts!, turns: [...t.slice(0, 5), t[6]!, t[5]!, t[7]!] };
    await expect(run(fakeModel({ plan: { verdicts: loveVotesLast } }).chat)).rejects.toThrow(/Ice must give the last vote/);
    const iceDoesNotStart = { ...PLANS.verdicts!, turns: [t[0]!, t[1]!, t[3]!, t[2]!, t[4]!, t[5]!, t[6]!, t[7]!] };
    await expect(run(fakeModel({ plan: { verdicts: iceDoesNotStart } }).chat)).rejects.toThrow(/Ice must start the vote round/);
    const noThanks = { ...PLANS.verdicts!, turns: t.slice(0, 7) };
    // Seven turns: short verdicts (six or seven turns) in the show's plan.
    const shortVerdicts: CastingPlan = { ...PLAN, moments: [PLAN.moments[0]!, { ...PLAN.moments[1]!, length: 'short' }] };
    await expect(run(fakeModel({ plan: { verdicts: noThanks } }).chat, undefined, facts, shortVerdicts)).rejects.toThrow(/must speak once, last/);
    const twoJudges = { ...PLANS.meeting!, turns: [...PLANS.meeting!.turns.slice(0, 4), { speaker: 'Ice', intent: 'go' }] };
    await expect(run(fakeModel({ plan: { meeting: twoJudges } }).chat)).rejects.toThrow(/meeting plan gives turn 5 to "Ice", who is not in the scene/);
  });
  it('needs a vote turn for every judge, Ice\'s last, each vote said plainly; a judge voting no is unconvinced throughout', async () => {
    const { chat, calls } = fakeModel();
    await writeScript(chat, facts, 'threeOne', { ...yes, bob: 'no' }, PLAN, new AbortController().signal).catch(() => undefined);
    const bobVerdict = calls.find((c) => c[0]!.content.includes('spoken by Bob') && c[0]!.content.includes('did NOT like'));
    expect(bobVerdict?.[0]!.content).toMatch(/what this turn is for is "react honestly to a song Bob did not like, and give the no"/);
    // Bob speaks twice: only his last turn is his vote turn.
    const bobTwice = { ...PLANS.verdicts!, turns: [{ speaker: 'Bob', intent: 'first thoughts' }, ...PLANS.verdicts!.turns] };
    const { chat: c2, calls: k2 } = fakeModel({ plan: { verdicts: bobTwice } });
    await run(c2);
    expect(k2.filter((c) => c[0]!.content.includes('spoken by Bob') && c[0]!.content.includes('This is your vote turn'))).toHaveLength(1);
    // Bob's vote turn (the fourth verdicts turn, after 5 backstage and 5 meeting lines) says no although his vote is yes.
    await expect(run(fakeModel({ turn: (n) => (n === 14 ? { text: 'Sorry, it is a no from me.', delivery: 'x', gesture: 'nod' } : undefined) }).chat)).rejects.toThrow(/verdicts, turn 4 \(Bob\).*yes/);
  });
  it('lets the singer react only once in the verdicts, and has the narrator name them first', async () => {
    const twice = { ...PLANS.verdicts!, turns: [{ speaker: 'Kesha', intent: 'gasps' }, ...PLANS.verdicts!.turns] };
    await expect(run(fakeModel({ plan: { verdicts: twice } }).chat)).rejects.toThrow(/Kesha must speak once, last/);
    const { chat, calls } = fakeModel();
    await run(chat);
    expect(calls[0]![0]!.content).toContain('Say the name Kesha in the first turn');
  });
  it('makes Ice genuinely funny, and lets nobody react to a vote not yet said', async () => {
    const { chat, calls } = fakeModel();
    await run(chat);
    const ice = calls.filter((c) => c[0]!.content.startsWith('You write one line') && c[0]!.content.includes('spoken by Ice'));
    expect(ice.length).toBeGreaterThan(0);
    for (const c of ice) expect(c[0]!.content).toMatch(/Ice is the funniest person on the panel/);
    const bob = calls.find((c) => c[0]!.content.startsWith('You write one line') && c[0]!.content.includes('spoken by Bob'))!;
    expect(bob[0]!.content).not.toMatch(/funniest person/);
    const verdictLine = calls.find((c) => c[0]!.content.includes('This is your vote turn'))!;
    expect(verdictLine[0]!.content).toMatch(/Never refer to a judge's vote before that judge has said it/);
    // Votes are given decisively, not nonchalantly (the owner).
    expect(verdictLine[0]!.content).toMatch(/Say the vote with conviction/);
  });
  it('refuses an empty line or an unknown gesture, naming the turn', async () => {
    await expect(run(fakeModel({ turn: (n) => (n === 7 ? { text: ' ', delivery: 'x', gesture: 'nod' } : undefined) }).chat)).rejects.toThrow(/meeting, turn 2/);
    await expect(run(fakeModel({ turn: (n) => (n === 6 ? { text: 'Hi.', delivery: 'x', gesture: 'moonwalk' } : undefined) }).chat)).rejects.toThrow(/meeting, turn 1/);
  });
  it('refuses a scene far longer or shorter than its time, naming its length', async () => {
    await expect(run(fakeModel({ wordsPerTurn: 80 }).chat)).rejects.toThrow(/backstage.*400 words/);
  });
  it('tells the singer\'s back story when one is given, and makes up a light one when not', async () => {
    const a = fakeModel();
    await run(a.chat, undefined, { ...facts, backstory: 'A 19-year-old virtual singer conceived by Maddie, who lives in London.' });
    const told = a.calls.flat().map((m) => m.content).join('\n');
    expect(told).toContain('conceived by Maddie, who lives in London');
    expect(told).toMatch(/Do not keep saying that they are about to walk on stage/);
    const b = fakeModel();
    await run(b.chat);
    expect(b.calls.flat().map((m) => m.content).join('\n')).toMatch(/No back story was given: make up a short, believable one/);
  });
  it('keeps the meeting short with one judge, and the verdicts a critique then a quick yes-or-no round', async () => {
    const { chat, calls } = fakeModel();
    await run(chat);
    const all = calls.flat().map((m) => m.content).join('\n');
    expect(all).toMatch(/only ONE judge speaks/);
    expect(all).toMatch(/one judge leads and gives the real critique/);
    expect(all).toMatch(/Ice, the head judge, starts the yes-or-no round/);
    expect(all).toMatch(/thanks the judges in a few words: that is the last turn/);
    // A vote line is kept to a few words whatever the plan says.
    const vote = calls.find((c) => c[0]!.content.includes('This is your vote turn'))!;
    expect(vote[0]!.content).toMatch(/Keep it to about 12 words/);
  });
  it('stops at once when cancelled', async () => {
    const ac = new AbortController();
    const { chat, calls } = fakeModel({ turn: (n) => (n === 2 ? (ac.abort(), undefined) : undefined) });
    await expect(run(chat, ac.signal)).rejects.toThrow(/cancel/i);
    expect(calls.length).toBe(3);
  });
});

describe('review fixes', () => {
  it('counts only sections named chorus as a chorus, not a pre-chorus', async () => {
    const { isChorus } = await import('../src/casting/facts.js');
    expect(isChorus('Chorus')).toBe(true);
    expect(isChorus('Chorus 2')).toBe(true);
    expect(isChorus('Pre-chorus')).toBe(false);
    expect(isChorus('Post-chorus')).toBe(false);
    expect(isChorus('Verse 1')).toBe(false);
  });
  it('refuses a singer named like someone in the cast', async () => {
    const { chat } = fakeModel();
    await expect(run(chat, undefined, { ...facts, singerName: 'nicky' })).rejects.toThrow(/singer.*"nicky".*same name/i);
    await expect(run(chat, undefined, { ...facts, singerName: 'Narrator' })).rejects.toThrow(/same name/i);
  });
  it('refuses a plan with too many or too few turns before writing any line', async () => {
    const many = { beats: ['x'], turns: Array.from({ length: 25 }, () => ({ speaker: 'Narrator', intent: 'x' })) };
    const { chat, calls } = fakeModel({ plan: { backstage: many } });
    const err = (await run(chat).catch((e: Error) => e)) as Error;
    expect(err.message).toMatch(/backstage plan has 25 turns.*4 to 7.*after one correction/);
    // Both answers are quoted (here the model gave the same plan twice).
    expect(err.message.split(JSON.stringify({ ...many, turns: many.turns.map((t) => ({ words: 12, ...t })) })).length).toBe(3);
    // The plan, and its one correction (told the reason): no line written.
    expect(calls).toHaveLength(2);
    expect(calls[1]!.at(-1)!.content).toMatch(/Your plan breaks this rule: the backstage plan has 25 turns/);
  });

  it('takes a scene plan corrected once', async () => {
    const many = { beats: ['x'], turns: Array.from({ length: 25 }, () => ({ speaker: 'Narrator', intent: 'x' })) };
    const { chat: good, calls } = fakeModel();
    let first = true;
    const chat: ChatModel = {
      complete: async (messages) => {
        if (first && messages[0]!.content.startsWith('You plan')) {
          first = false;
          calls.push([...messages]);
          return JSON.stringify(many);
        }
        return good.complete(messages, { thinking: false });
      },
    };
    const script = await run(chat);
    expect(script.backstage.length).toBeGreaterThan(0);
    expect(calls[1]!.at(-2)).toEqual({ role: 'assistant', content: JSON.stringify(many) });
  });
});

describe('the narrator and the music', () => {
  it('never says what music is heard: the backstage music is the show’s theme, not the singer’s song', async () => {
    const { chat, calls } = fakeModel();
    await run(chat);
    const narratorTurns = calls.filter((c) => c.some((m) => m.content.includes('confident announcer')));
    expect(narratorTurns.length).toBeGreaterThan(0);
    for (const c of narratorTurns) expect(c.map((m) => m.content).join('\n')).toMatch(/never say what music is playing/u);
  });
});

describe('the writer follows the director\'s plan', () => {
  const all = ['ice', 'nicky', 'love', 'bob', 'singer'] as const;
  const plan = (moments: CastingPlan['moments']): CastingPlan => ({
    narrator: { angle: 'nerves', opening: 'with the clock ticking', words: 60 },
    backstage: [{ beat: 'pace', share: 1 }],
    moments,
    cameras: { backstage: 'roomWide', door: 'faceOn', performance: 'stageFront' },
  });
  const before = plan([
    { kind: 'judgesChat', length: 'short', speakers: ['nicky', 'bob'], purpose: 'Nicky teases Bob about his shoes', camera: 'sideOn' },
    { kind: 'meeting', length: 'short', speakers: ['love', 'singer'], purpose: 'Love welcomes her', camera: 'deskWide' },
    { kind: 'question', length: 'short', speakers: ['love', 'singer'], purpose: 'Love asks who the song is for', camera: 'overShoulder' },
    { kind: 'verdicts', length: 'short', speakers: [...all], purpose: 'the votes', camera: 'deskWide' },
    { kind: 'closing', length: 'short', speakers: ['narrator', 'singer'], purpose: 'a goodbye', camera: 'fromAudience' },
  ]);
  const after = plan([
    { kind: 'meeting', length: 'short', speakers: ['bob', 'singer'], purpose: 'Bob says hello', camera: 'deskWide' },
    { kind: 'discussion', length: 'short', speakers: ['ice', 'nicky'], purpose: 'Ice and Nicky disagree about the chorus', camera: 'fromAudience' },
    { kind: 'verdicts', length: 'short', speakers: [...all], purpose: 'the votes', camera: 'deskWide' },
    { kind: 'closing', length: 'short', speakers: ['ice'], purpose: 'Ice has the last word', camera: 'sideOn' },
  ]);
  const turns = (...speakers: string[]) => ({ beats: ['x'], turns: speakers.map((speaker) => ({ speaker, intent: 'x' })) });
  const scenePlans = {
    backstage: PLANS.backstage!,
    judgesChat: turns('Nicky', 'Bob', 'Nicky'),
    question: turns('Love', 'Kesha'),
    verdicts: turns('Ice', 'Bob', 'Nicky', 'Love', 'Ice', 'Kesha'),
    discussion: turns('Ice', 'Nicky', 'Ice'),
  };
  const planned = (calls: ChatMessage[][]) => calls.filter((c) => c[0]!.content.startsWith('You plan')).map((c) => sceneOf(c[0]!.content));

  it('writes the narrator then each moment in the plan\'s order, with exactly its speakers', async () => {
    expect(checkCastingPlan(before)).toEqual([]);
    const { chat, calls } = fakeModel({ plan: { ...scenePlans, meeting: turns('Love', 'Kesha', 'Love'), closing: turns('Narrator', 'Kesha') } });
    const script = await run(chat, undefined, facts, before);
    expect(planned(calls)).toEqual(['backstage', 'judgesChat', 'meeting', 'question', 'verdicts', 'closing']);
    expect(script.plan).toEqual(before);
    expect(script.moments.map((m) => [m.kind, [...new Set(m.lines.map((l) => l.speaker))].sort()])).toEqual([
      ['judgesChat', ['bob', 'nicky']],
      ['meeting', ['love', 'singer']],
      ['question', ['love', 'singer']],
      ['verdicts', ['bob', 'ice', 'love', 'nicky', 'singer']],
      ['closing', ['narrator', 'singer']],
    ]);
    // The narrator is heard, never seen, in the closing too.
    expect(script.moments.at(-1)!.lines.find((l) => l.speaker === 'narrator')!.gesture).toBe('none');
  });
  it('plans each moment to its length\'s turns and words and its purpose, the narrator to the plan\'s angle', async () => {
    const { chat, calls } = fakeModel({ plan: { ...scenePlans, meeting: turns('Love', 'Kesha', 'Love'), closing: turns('Narrator', 'Kesha') } });
    await run(chat, undefined, facts, before);
    const system = (scene: string) => calls.find((c) => c[0]!.content.startsWith('You plan') && sceneOf(c[0]!.content) === scene)![0]!.content;
    expect(system('backstage')).toContain(NARRATOR_ANGLE_MEANING.nerves);
    expect(system('backstage')).toContain('with the clock ticking');
    expect(system('backstage')).toMatch(/about 60 spoken words/);
    expect(system('judgesChat')).toMatch(/between 2 and 3 turns/);
    expect(system('judgesChat')).toMatch(/about 30 spoken words/);
    expect(system('judgesChat')).toContain('Nicky teases Bob about his shoes');
    expect(system('judgesChat')).toMatch(/Only these people speak in this scene, and each of them at least once: Nicky, Bob\./);
    expect(system('question')).toMatch(/between 2 and 2 turns/);
    // With a question to come, the meeting does not yet invite the singer to begin; the question does.
    expect(system('meeting')).not.toMatch(/invites them to begin/);
    expect(system('question')).toMatch(/invites Kesha to begin/);
    expect(system('verdicts')).toMatch(/between 6 and 7 turns/);
    expect(system('closing')).toMatch(/last word of the show/);
  });
  it('keeps the votes out of a discussion after the song', async () => {
    const { chat, calls } = fakeModel({ plan: { ...scenePlans, meeting: turns('Bob', 'Kesha'), closing: turns('Ice') } });
    const script = await writeScript(chat, facts, 'threeOne', { ...yes, nicky: 'no' }, after, new AbortController().signal);
    expect(planned(calls)).toEqual(['backstage', 'meeting', 'discussion', 'verdicts', 'closing']);
    expect(script.moments.find((m) => m.kind === 'discussion')!.lines.map((l) => l.speaker)).toEqual(['ice', 'nicky', 'ice']);
    const discussion = calls.filter((c) => c[0]!.content.startsWith('You write one line') && c[0]!.content.includes('talk it over among themselves'));
    expect(discussion).toHaveLength(3);
    for (const c of discussion) {
      expect(c[0]!.content).toMatch(/Nobody votes here and nobody hints how they will vote/);
      expect(c[0]!.content).not.toMatch(/This is your vote turn/);
    }
    expect(discussion.find((c) => c[0]!.content.includes('spoken by Nicky'))![0]!.content).toMatch(/Nicky did NOT like the performance \(a secret for now/);
  });
  it('refuses a scene plan with more turns than its length allows, or without one of its speakers', async () => {
    const { chat } = fakeModel({ plan: { ...scenePlans, judgesChat: turns('Nicky', 'Bob', 'Nicky', 'Bob'), meeting: turns('Love', 'Kesha', 'Love'), closing: turns('Narrator', 'Kesha') } });
    await expect(run(chat, undefined, facts, before)).rejects.toThrow(/judgesChat plan has 4 turns; it must have 2 to 3/);
    const { chat: c2 } = fakeModel({ plan: { ...scenePlans, judgesChat: turns('Nicky', 'Nicky'), meeting: turns('Love', 'Kesha', 'Love'), closing: turns('Narrator', 'Kesha') } });
    await expect(run(c2, undefined, facts, before)).rejects.toThrow(/judgesChat plan gives Bob no turn/);
  });
  it('refuses a plan that breaks the show\'s rules before asking anything', async () => {
    const { chat, calls } = fakeModel();
    await expect(run(chat, undefined, facts, plan([before.moments[3]!, before.moments[1]!]))).rejects.toThrow(/plan breaks its rules: .*out of order/);
    expect(calls).toHaveLength(0);
  });
});

describe('a script stored before the director', () => {
  const l = (speaker: string, text: string) => ({ speaker, text, delivery: 'x', gesture: 'nod' });
  const old = { outcome: 'fourYes', votes: yes, backstage: [l('narrator', 'Hi.')], banter: [l('bob', 'Hello.'), l('singer', 'Hi.')], verdicts: [l('ice', 'Yes.')] };
  it('is read as the default plan, its banter the meeting and its verdicts the verdicts', () => {
    const s = storedCastingScript(old);
    expect(s.plan).toEqual(DEFAULT_CASTING_PLAN);
    expect(s.moments).toEqual([{ kind: 'meeting', lines: old.banter }, { kind: 'verdicts', lines: old.verdicts }]);
    expect(s.backstage).toEqual(old.backstage);
    // A directed script is read as it is.
    expect(storedCastingScript(s)).toEqual(s);
  });
  it('refuses anything else, naming what is wrong', () => {
    expect(() => storedCastingScript({ ...old, banter: undefined })).toThrow(/not a casting script \(banter/);
    expect(() => storedCastingScript({ ...storedCastingScript(old), plan: { narrator: {} } })).toThrow(/plan is not a show plan/);
  });
});

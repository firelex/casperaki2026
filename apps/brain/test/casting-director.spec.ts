// The casting director (docs/superpowers/specs/2026-12-05-casting-director-design.md): one model call plans the show
// in the engine's vocabulary; the plan is checked, never repaired.

import { orchestrate } from '@casperaki/arrangement';
import { BACKSTAGE_BEATS, CAMERA_STYLES, DEFAULT_CASTING_PLAN, MOMENT_KINDS, NARRATOR_ANGLES, type CastingPlan } from '@casperaki/video';
import { describe, expect, it } from 'vitest';

import { JUDGES, JURY_DYNAMIC } from '../src/casting/cast.js';
import { directShow, planSummary } from '../src/casting/director.js';
import { castingFacts } from '../src/casting/facts.js';
import type { ChatMessage, ChatModel } from '../src/llm/chatModel.js';

const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'casting-director' });
const facts = { ...castingFacts(song, 'Electric Daydream', { name: 'Kesha', description: 'a bright, clear pop voice' }, 'Mia', 'Grew up above a chip shop in Leeds.', 'she/her', { description: 'd', best: 'b', holdsBack: 'h', rating: 'r' }), quotes: ['Hands up under the lights'] };
const votes = { ice: 'yes', nicky: 'no', love: 'yes', bob: 'yes' } as const;

const GOOD: CastingPlan = {
  narrator: { angle: 'comeback', opening: 'with a door closing', words: 90 },
  backstage: [{ beat: 'warmUp', share: 0.25 }, { beat: 'sofa', share: 0.75 }],
  moments: [
    { kind: 'judgesChat', length: 'short', speakers: ['nicky', 'love'], purpose: 'Nicky and Love argue about shoes', camera: 'sideOn' },
    { kind: 'meeting', length: 'short', speakers: ['ice', 'singer'], purpose: 'Ice is unimpressed by the outfit', camera: 'overShoulder' },
    { kind: 'verdicts', length: 'medium', speakers: ['ice', 'nicky', 'love', 'bob', 'singer'], purpose: 'Nicky holds out', camera: 'deskWide' },
  ],
  cameras: { backstage: 'throughDoorway', door: 'followBehind', performance: 'audienceView' },
};

function fake(answer: string): ChatModel & { calls: ChatMessage[][] } {
  const calls: ChatMessage[][] = [];
  return {
    calls,
    complete: async (messages) => {
      calls.push([...messages]);
      return answer;
    },
  };
}
/** A chat model answering with `answers` in turn. */
function seq(answers: string[]): ChatModel & { calls: ChatMessage[][] } {
  const calls: ChatMessage[][] = [];
  return {
    calls,
    complete: async (messages) => {
      calls.push([...messages]);
      const a = answers[calls.length - 1];
      if (a === undefined) throw new Error('the fake model was asked more times than it has answers');
      return a;
    },
  };
}
const direct = (chat: ChatModel, last: CastingPlan[] = []) => directShow(chat, facts, 'threeOne', votes, last, new AbortController().signal);

describe('the casting director', () => {
  it('gives back a plan that keeps the rules', async () => {
    const chat = fake(JSON.stringify(GOOD));
    expect(await direct(chat)).toEqual(GOOD);
    expect(chat.calls).toHaveLength(1);
  });
  it('explains the show, the people, the outcome and every word of the vocabulary in plain English', async () => {
    const chat = fake(JSON.stringify(GOOD));
    await direct(chat);
    const all = chat.calls[0]!.map((m) => m.content).join('\n');
    for (const j of JUDGES) expect(all).toContain(j.profile);
    expect(all).toContain(JURY_DYNAMIC);
    expect(all).toContain('Kesha');
    expect(all).toContain('a bright, clear pop voice');
    expect(all).toContain('Grew up above a chip shop in Leeds.');
    expect(all).toContain('Electric Daydream');
    expect(all).toMatch(/must not change: the singer goes through, three votes to one/);
    expect(all).toMatch(/Nicky no/);
    for (const word of [...MOMENT_KINDS, ...NARRATOR_ANGLES, ...BACKSTAGE_BEATS, ...Object.values(CAMERA_STYLES).flat()]) expect(all).toMatch(new RegExp(`\\b${word}\\b`, 'u'));
    // The limits come from the engine's numbers.
    expect(all).toMatch(/judgesChat: short 2 to 3, medium 3 to 4, long 4 to 6/);
    expect(all).toMatch(/verdicts: short 6 to 7, medium 8 to 9, long 10 to 11/);
    expect(all).toMatch(/short 30, medium 50, long 80/);
    expect(all).toMatch(/come to 150 to 320/);
    expect(all).toMatch(/Answer with JSON only/);
    expect(all).not.toMatch(/Cowell|Walsh|Minaj|Minogue/);
  });
  it('shows the last plans, at most five, and asks for something different', async () => {
    const chat = fake(JSON.stringify(GOOD));
    const last = Array.from({ length: 6 }, (_, i) => ({ ...DEFAULT_CASTING_PLAN, narrator: { ...DEFAULT_CASTING_PLAN.narrator, angle: NARRATOR_ANGLES[i]! } }));
    await direct(chat, last);
    const user = chat.calls[0]![1]!.content;
    for (const p of last.slice(0, 5)) expect(user).toContain(planSummary(p));
    expect(user).not.toContain(`narrator angle: ${NARRATOR_ANGLES[5]}`);
    expect(user).toMatch(/do not repeat their run of moments and lengths, their narrator angles, their backstage routines or their camera styles/);
    expect(planSummary(GOOD)).toBe(
      'talk: judgesChat (short, nicky+love), meeting (short, ice+singer), verdicts (medium, ice+nicky+love+bob+singer); narrator angle: comeback; backstage: warmUp 25%, sofa 75%; ' +
        'cameras: backstage throughDoorway, door followBehind, judgesChat sideOn, meeting overShoulder, verdicts deskWide, performance audienceView',
    );
    const first = fake(JSON.stringify(GOOD));
    await direct(first);
    expect(first.calls[0]![1]!.content).toMatch(/first show/);
  });
  it('fails on a plan outside the vocabulary or the rules, quoting the answer and every reason', async () => {
    const unknown = JSON.stringify({ ...GOOD, narrator: { ...GOOD.narrator, angle: 'heartbreak' } });
    await expect(direct(fake(unknown))).rejects.toThrow(/casting director: the plan still breaks the show's rules after one correction \(narrator\.angle: .*\): .*heartbreak/);
    const broken = { ...GOOD, narrator: { ...GOOD.narrator, words: 200 }, moments: [GOOD.moments[2]!, { ...GOOD.moments[1]!, speakers: ['ice', 'bob'] }] };
    const answer = JSON.stringify(broken);
    const err = (await direct(fake(answer)).catch((e: Error) => e)) as Error;
    expect(err.message).toMatch(/the plan still breaks the show's rules after one correction/);
    expect(err.message).toMatch(/out of order/);
    expect(err.message).toMatch(/the meeting cannot have bob speaking|the meeting needs exactly one judge and the singer/);
    expect(err.message).toMatch(/narration is planned for 200 words/);
    expect(err.message).toContain(answer);
    await expect(direct(fake('Sure! Here is a plan.'))).rejects.toThrow(/the answer is not JSON\): Sure! Here is a plan\./);
  });
  it('asks once more with what was wrong, and takes the corrected plan', async () => {
    const six = JSON.stringify({ ...GOOD, moments: [...GOOD.moments.slice(0, 2), { kind: 'question', length: 'long', speakers: ['bob', 'singer'], purpose: 'x', camera: 'sideOn' }, { kind: 'discussion', length: 'long', speakers: ['ice', 'bob'], purpose: 'x', camera: 'sideOn' }, GOOD.moments[2]!, { kind: 'closing', length: 'long', speakers: ['bob'], purpose: 'x', camera: 'sideOn' }] });
    const chat = seq([six, JSON.stringify(GOOD)]);
    expect(await direct(chat)).toEqual(GOOD);
    expect(chat.calls).toHaveLength(2);
    const second = chat.calls[1]!;
    expect(second.at(-2)).toEqual({ role: 'assistant', content: six });
    expect(second.at(-1)!.content).toMatch(/breaks these rules/);
    expect(second.at(-1)!.content).toMatch(/moments: Too big|at most 5/);
  });

  it('fails when the corrected plan still breaks the rules, quoting both answers', async () => {
    const a = JSON.stringify({ ...GOOD, narrator: { ...GOOD.narrator, words: 200 } });
    const b = JSON.stringify({ ...GOOD, narrator: { ...GOOD.narrator, words: 10 } });
    const err = (await direct(seq([a, b])).catch((e: Error) => e)) as Error;
    expect(err.message).toMatch(/after one correction/);
    expect(err.message).toContain(a);
    expect(err.message).toContain(b);
    expect(err.message).toMatch(/narration is planned for 10 words/);
  });

  it('spells the limits out: never all six moments, and the words added up', async () => {
    const chat = seq([JSON.stringify(GOOD)]);
    await direct(chat);
    const system = chat.calls[0]![0]!.content;
    expect(system).toMatch(/never all six/);
    expect(system).toMatch(/add up/i);
  });

  it('stops at once when cancelled', async () => {
    const ac = new AbortController();
    ac.abort();
    const chat = fake(JSON.stringify(GOOD));
    await expect(directShow(chat, facts, 'fourYes', votes, [], ac.signal)).rejects.toThrow(/cancel/i);
    expect(chat.calls).toHaveLength(0);
  });
});

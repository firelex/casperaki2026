// A fake language model for casting scripts: the director's show plan, and scene plans and lines that pass the
// writer's checks (shared by the casting specs).

import type { CastingPlan } from '@casperaki/video';

import type { ChatModel } from '../src/llm/chatModel.js';

/** The show the fake director plans: Bob meets the singer, short verdicts. */
export const SHOW: CastingPlan = {
  narrator: { angle: 'firstTime', opening: 'with a hush', words: 100 },
  backstage: [{ beat: 'standNervous', share: 0.3 }, { beat: 'atDoor', share: 0.7 }],
  moments: [
    { kind: 'meeting', length: 'medium', speakers: ['bob', 'singer'], purpose: 'Bob says hello', camera: 'overShoulder' },
    { kind: 'verdicts', length: 'short', speakers: ['ice', 'nicky', 'love', 'bob', 'singer'], purpose: 'the votes', camera: 'fromAudience' },
  ],
  cameras: { backstage: 'highCorner', door: 'followBehind', performance: 'judgesView' },
};

/** A fake model: a show plan, and scene plans and lines that pass the writer's checks (each vote said in the judge's
 *  last verdicts turn). `director` answers the director's call. */
export function fakeChat(director: () => string = () => JSON.stringify(SHOW)): ChatModel & { calls: number; prompts: string[] } {
  const fake = {
    calls: 0,
    prompts: [] as string[],
    complete: async (messages: readonly { content: string }[]) => {
      fake.calls += 1;
      fake.prompts.push(messages.map((m) => m.content).join('\n'));
      const system = messages[0]!.content;
      const narrator = system.includes('spoken by Narrator');
      const line = (extra = '') =>
        JSON.stringify({ text: narrator ? `Well this is a fine moment for everyone here today and I have to say it really is quite something${extra}.` : `Well this is a fine moment for everyone here${extra}.`, delivery: 'warm', gesture: 'nod' });
      if (system.startsWith('You are the director')) return director();
      if (system.startsWith('You plan')) {
        if (system.includes('The scene: backstage')) return JSON.stringify({ beats: ['b'], turns: Array.from({ length: 5 }, () => ({ speaker: 'Narrator', intent: 'x', words: 20 })) });
        if (system.includes('yes-or-no round')) return JSON.stringify({ beats: ['v'], turns: ['Ice', 'Bob', 'Nicky', 'Love', 'Ice', 'Kesha'].map((s) => ({ speaker: s, intent: 'votes', words: 12 })) });
        return JSON.stringify({ beats: ['t'], turns: ['Bob', 'Kesha', 'Bob'].map((s) => ({ speaker: s, intent: 'talk', words: 12 })) });
      }
      const vote = /say plainly, with the word "(yes|no)"/u.exec(system)?.[1];
      return line(vote ? `, ${vote}` : '');
    },
  };
  return fake;
}


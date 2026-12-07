import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// A fake language model for casting scripts: the director's show plan, and scene plans and lines that pass the
// writer's checks (shared by the casting specs).

import type { CastingPlan } from '@casperaki/video';

import type { ChatModel } from '../src/llm/chatModel.js';
import type { CastingDeps } from '../src/tasks/tasks.js';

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

let answers = 0;
/** A valid stage script answer for the votes named in the writer's prompt ("The votes: Ice: yes, Nicky: no, ...").
 *  Every answer's words are its own, so no casting repeats an earlier one's lines (the writer refuses repeats). */
export function stageAnswerFor(prompt: string): string {
  const votes = Object.fromEntries([...prompt.matchAll(/(Ice|Nicky|Love|Bob): (yes|no)\b/gu)].map((m) => [m[1]!, m[2]!]));
  const n = (answers += 1);
  let k = 0;
  const filler = () => Array.from({ length: 14 }, () => `w${n}x${(k += 1)}`).join(' ');
  const L = (speaker: string, text: string, vote?: string) => ({ speaker, text, delivery: 'dry', gesture: 'nod', ...(vote ? { vote } : {}) });
  const say = (j: string) => L(j, `${votes[j]![0]!.toUpperCase()}${votes[j]!.slice(1)}, from me.`, votes[j]);
  return JSON.stringify({
    lines: [L('Love', `The melody is lovely, ${filler()}.`), L('Nicky', `I felt it, ${filler()}.`), L('Bob', `I heard it, ${filler()}.`), L('Ice', `Right then, ${filler()}.`), say('Nicky'), say('Love'), say('Bob'), say('Ice')],
  });
}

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
    // The stage writer's one streamed call: a valid script for the votes in its prompt.
    stream: async (messages: readonly { content: string }[], _options: { thinking: boolean }, onText: (soFar: string) => void): Promise<string> => {
      fake.calls += 1;
      fake.prompts.push(messages.map((m) => m.content).join('\n'));
      const answer = stageAnswerFor(messages[0]!.content);
      onText(answer);
      return answer;
    },
  };
  return fake;
}


/** A fake model that streams: each answer in `answers` in turn (the last repeats), in small pieces; with
 *  `cutAfter` set, the stream rejects after that many characters of the first answer, as a dropped connection does. */
export function fakeStreamChat(answers: readonly string[], cutAfter?: number): ChatModel & { calls: number; prompts: string[] } {
  const fake = {
    calls: 0,
    prompts: [] as string[],
    complete: async (): Promise<string> => {
      throw new Error('fakeStreamChat: complete() is not expected');
    },
    stream: async (messages: readonly { content: string }[], _options: { thinking: boolean }, onText: (soFar: string) => void): Promise<string> => {
      const answer = answers[Math.min(fake.calls, answers.length - 1)]!;
      fake.prompts.push(messages.map((m) => m.content).join('\n'));
      fake.calls += 1;
      const limit = fake.calls === 1 && cutAfter !== undefined ? cutAfter : answer.length;
      for (let at = 0; at < limit; at += 40) onText(answer.slice(0, Math.min(at + 40, limit)));
      if (limit < answer.length) throw new Error('the language model stopped streaming before it finished its answer');
      return answer;
    },
  };
  return fake;
}

/** The casting's listening deps with a fake music-listening model (src/casting/listening.ts): every answer names its
 *  question, the rating answer gives `rating` out of 10; the song "export" is an empty file in `dir`. */
export function fakeListening(dir: string, rating = 7): CastingDeps['listening'] {
  return {
    listener: { describe: async (_audio: string, prompt: string) => (/rate/u.test(prompt) ? `I would rate it ${rating} out of 10.` : `The listener on: ${prompt.slice(0, 40)}`) },
    cacheDir: join(dir, 'listening'),
    exportSong: async () => {
      mkdirSync(dir, { recursive: true });
      const f = join(dir, 'song.wav');
      writeFileSync(f, '');
      return { path: f, seconds: 60 };
    },
  };
}

// Writes src/casting/judge-lines.json: 500 invented lines per judge, in their voice, the examples each stage script is
// written after (a few drawn at random per casting, src/casting/judgeLines.ts), as titles.json is for song titles
// (owner 2026-12-07: "a bank of lines - 500 per judge of which we randomly pass 5 to DeepSeek for variety"). Run once;
// the owner prunes the file when convenient.
//
//   set -a; . ~/.config/casperaki/brain.env; set +a
//   tsx scripts/write-judge-lines.ts [ice nicky love bob]   (only those judges; none named: all four)

import { readFileSync, writeFileSync } from 'node:fs';

import { OpenAiChatModel } from '../src/llm/chatModel.js';
import { judgeCharacter, JUDGES, JURY_DYNAMIC, type JudgeId } from '../src/casting/cast.js';
import { JUDGE_LINES_FILE, JUDGE_LINES_PER_JUDGE } from '../src/casting/judgeLines.js';

const url = process.env.ASSISTANT_LLM_URL;
const modelName = process.env.ASSISTANT_LLM_MODEL;
if (!url || !modelName) throw new Error('set ASSISTANT_LLM_URL and ASSISTANT_LLM_MODEL (the brain env)');
const model = new OpenAiChatModel({ baseUrl: url, model: modelName, ...(process.env.ASSISTANT_LLM_KEY ? { apiKey: process.env.ASSISTANT_LLM_KEY } : {}) });

/** What the lines are about: ten kinds, fifty lines each. */
const KINDS = [
  'praise for a specific part of a song they liked: the chorus, the hook, the melody, the lyrics, the beat, the production or the voice',
  'criticism of a specific part of a song they did not like: the chorus, the verse, the lyrics, the melody, the arrangement, the production or the voice',
  "remarks about the contestant's stage presence, nerves, confidence, look or charisma",
  'saying yes to send the contestant through, in a few words, with conviction (each line contains the word "yes")',
  'saying no, the contestant does not go through, in a few words (each line contains the word "no")',
  'teasing, contradicting or answering one of the other three judges by name (Ice, Nicky, Love or Bob, never themselves)',
  'quick reactions and interjections while someone else talks: surprise, laughter, outrage, agreement',
  'comparisons and images: what the song or the performance was like, sharp and unexpected',
  'advice to the contestant: one concrete thing to change or keep',
  'surprising themselves: liking something they expected to hate, or the reverse',
];

/** How each judge talks, above all (owner 2026-12-07: "Ice is dry, Bob is supportive/empathetic, Nicky is all black
 *  powerwoman/rapper, Love is sugarpop"). Every kind of line, praise included, is said their way. */
const STYLE: Record<JudgeId, string> = {
  ice: 'Ice is bone-dry and deadpan. No exclamation marks, no gushing, no warm adjectives. His praise is grudging, backhanded or a flat understatement; his criticism is a quiet, precise put-down. Every line should make a viewer smirk.',
  nicky: 'Nicky talks like a female rap superstar: punchy, rhythmic, confident and slangy, often with a little rhyme or wordplay, big boss energy; she calls people baby, superstar, queen or king.',
  love: 'Love is sugarpop: sweet, bubbly and gushing, sparkly words and feelings, little squeals of delight, yet her musical notes are precise and kind.',
  bob: 'Bob is warm and empathetic, a proud Irish uncle: he notices the person, the nerves and the courage, encourages them, and wraps any criticism gently.',
};
/** Lines a judge may not have: Ice never exclaims. */
const refused = (id: JudgeId, line: string) => id === 'ice' && line.includes('!');

/** Only these judges are written again (argv), the others keep their lines; none named: all four. */
const only = process.argv.slice(2) as JudgeId[];
for (const id of only) if (!JUDGES.some((j) => j.id === id)) throw new Error(`no judge "${id}": one of ${JUDGES.map((j) => j.id).join(', ')}`);
const bank = (only.length ? JSON.parse(readFileSync(JUDGE_LINES_FILE, 'utf8')) : {}) as Record<JudgeId, string[]>;
for (const j of JUDGES.filter((x) => only.length === 0 || only.includes(x.id))) {
  const all = new Map<string, string>();
  for (const kind of KINDS) {
    const want = JUDGE_LINES_PER_JUDGE / KINDS.length;
    const got = new Map<string, string>();
    for (let round = 0; got.size < want && round < 4; round++) {
      const prompt = [
        'You write lines for a fictional judge on an animated television talent show (a music audition programme), where contestants sing their own new pop songs to four judges.',
        `The judge: ${judgeCharacter(j)}`,
        `The panel: ${JURY_DYNAMIC}`,
        `Above all: ${STYLE[j.id]}`,
        `Write 60 different lines this judge might say on the show, all of this kind: ${kind}.`,
        'Each line is one to three short sentences of natural, spoken English, in this judge\'s own voice, and funny where the judge is funny.',
        'Every line must work for any contestant and any song: no names of contestants, no song titles, no quoted lyrics, no numbers such as tempos.',
        'Never mention or imitate real people, real bands or real songs. Every line must be clearly different from the others: no repeated catchphrases, no two lines starting the same way.',
        'Answer with JSON only: {"lines": ["...", "..."]}',
      ].join('\n');
      const text = await model.complete([{ role: 'user', content: prompt }], { thinking: false });
      const parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gu, '')) as { lines: unknown };
      if (!Array.isArray(parsed.lines)) throw new Error(`the model answered without a list for ${j.name}, "${kind}": ${text.slice(0, 200)}`);
      for (const l of parsed.lines) {
        if (typeof l !== 'string') continue;
        const line = l.trim().replace(/^["“]+|["”]+$/gu, '').trim();
        const key = line.toLowerCase().replace(/[^a-z' ]/gu, '');
        if (!line || /\d/u.test(line) || refused(j.id, line) || all.has(key) || got.has(key)) continue;
        got.set(key, line);
      }
    }
    if (got.size < want) throw new Error(`${j.name}: only ${got.size} different lines of the kind "${kind}" after four rounds (wanted ${want})`);
    for (const [k, v] of [...got].slice(0, want)) all.set(k, v);
    console.log(`${j.name}: ${all.size}`);
  }
  bank[j.id] = [...all.values()];
}
writeFileSync(JUDGE_LINES_FILE, `${JSON.stringify(bank, null, 1)}\n`);
console.log(`${JUDGE_LINES_PER_JUDGE} lines per judge written to ${JUDGE_LINES_FILE}`);

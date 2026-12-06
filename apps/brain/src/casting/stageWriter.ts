// The stage script (docs/superpowers/specs/2026-12-06-casting-stage-and-judges-design.md): the contestant has sung up to
// the end of the first chorus, and the four judges comment and vote. The whole script is written by ONE streamed call (the
// show format's writer in writer.ts plans each scene and writes line by line). The singer and the narrator do not speak.
// Nothing is repaired: an answer that breaks the rules goes back once with the problems and is written again; a second
// failure throws, quoting both answers.

import { z } from 'zod';

import type { ChatMessage, ChatModel } from '../llm/chatModel.js';
import { CancelledError } from '../sing/singTask.js';
import { castNames, JUDGES, JURY_DYNAMIC, JURY_RULES, type JudgeId, type Outcome, type Vote } from './cast.js';
import type { CastingFacts } from './facts.js';
import { GESTURES, type ScriptLine } from './writer.js';

/** A judge's line; the line on which the judge gives their vote carries it. */
export interface StageLine extends ScriptLine {
  readonly vote?: Vote;
}
/** The stage format's script: one scene of the four judges' comments and votes. */
export interface StageScript {
  readonly format: 'stage';
  readonly outcome: Outcome;
  readonly votes: Readonly<Record<JudgeId, Vote>>;
  readonly lines: readonly StageLine[];
}

/** The allowed total of spoken words in the script. */
export const STAGE_WORDS = [60, 160] as const;

const wordCount = (lines: readonly { text: string }[]) => lines.reduce((a, l) => a + l.text.split(/\s+/u).filter(Boolean).length, 0);

/** Every complete line object of a partial answer {"lines": [{…}, …]}: only objects whose closing brace has arrived. */
export function completeLines(text: string): unknown[] {
  const head = /"lines"\s*:\s*\[/u.exec(text);
  if (!head) return [];
  const out: unknown[] = [];
  let at = head.index + head[0].length;
  for (;;) {
    while (at < text.length && /[\s,]/u.test(text[at]!)) at++;
    if (at >= text.length || text[at] !== '{') break;
    let depth = 0;
    let inString = false;
    let end = -1;
    for (let i = at; i < text.length; i++) {
      const c = text[i]!;
      if (inString) {
        if (c === '\\') i++;
        else if (c === '"') inString = false;
      } else if (c === '"') inString = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        end = i;
        break;
      }
    }
    if (end < 0) break;
    out.push(JSON.parse(text.slice(at, end + 1)));
    at = end + 1;
  }
  return out;
}

const RawLine = z.object({ speaker: z.string(), text: z.string(), delivery: z.string(), gesture: z.string(), vote: z.enum(['yes', 'no']).optional() });
const RawAnswer = z.object({ lines: z.array(RawLine).min(1) });

/** The problems with a script's lines against the drawn votes (empty when it is good). */
export function stageScriptProblems(lines: readonly StageLine[], votes: Readonly<Record<JudgeId, Vote>>): string[] {
  const problems: string[] = [];
  for (const [i, l] of lines.entries()) {
    if (!JUDGES.some((j) => j.id === l.speaker)) problems.push(`line ${i + 1} is spoken by "${l.speaker}", who is not one of the four judges: only Ice, Nicky, Love and Bob speak`);
    if (!(GESTURES as readonly string[]).includes(l.gesture)) problems.push(`line ${i + 1} has the gesture "${l.gesture}", which is not one of: ${GESTURES.join(', ')}`);
    if (!l.text.trim()) problems.push(`line ${i + 1} is empty`);
  }
  for (const j of JUDGES) {
    if (!lines.some((l) => l.speaker === j.id)) problems.push(`${j.name} does not speak: every judge must speak`);
    const own = lines.map((l, i) => ({ l, i })).filter(({ l }) => l.speaker === j.id && l.vote !== undefined);
    if (own.length !== 1) {
      problems.push(`${j.name} must have exactly one vote line (with "vote" set to "${votes[j.id]}"); there are ${own.length}`);
      continue;
    }
    const { l, i } = own[0]!;
    if (l.vote !== votes[j.id]) problems.push(`${j.name}'s vote line (line ${i + 1}) says vote "${l.vote}", but ${j.name}'s vote is ${votes[j.id]}`);
    if (!new RegExp(`\\b${votes[j.id]}\\b`, 'iu').test(l.text)) problems.push(`${j.name}'s vote line (line ${i + 1}) must say the word "${votes[j.id]}" in its text`);
  }
  const voteAt = (id: JudgeId) => lines.findIndex((l) => l.speaker === id && l.vote !== undefined);
  const iceVote = voteAt('ice');
  if (iceVote >= 0 && iceVote !== lines.length - 1) problems.push("Ice's vote line must be the very last line: Ice votes last");
  const firstOther = Math.min(...JUDGES.filter((j) => j.id !== 'ice').map((j) => (voteAt(j.id) >= 0 ? voteAt(j.id) : Infinity)));
  const iceFirst = lines.findIndex((l) => l.speaker === 'ice');
  if (iceFirst < 0 || iceFirst >= firstOther) problems.push('Ice must speak, to start the vote round, before the first other judge votes');
  const total = wordCount(lines);
  if (total < STAGE_WORDS[0] || total > STAGE_WORDS[1]) problems.push(`the script has ${total} spoken words; it must have ${STAGE_WORDS[0]} to ${STAGE_WORDS[1]}`);
  return problems;
}

const OUTCOME_WORDS: Readonly<Record<Outcome, string>> = {
  fourYes: 'The contestant goes through with four yeses.',
  threeOne: 'The contestant goes through, three votes to one.',
  notThisTime: 'The contestant does not go through: every judge says no.',
};

const SHOW =
  'This is a short animated video in the style of a television talent show (like a music audition programme): a ' +
  'contestant sings their own new song to a panel of four judges. The talk must sound natural and spontaneous, like ' +
  'real people on television, never stilted or written. All characters are fictional; never mention or imitate real people.';

function messages(facts: CastingFacts, outcome: Outcome, votes: Readonly<Record<JudgeId, Vote>>): ChatMessage[] {
  const n = facts.singerName;
  const quotes = facts.quotes.length > 0 ? `Some of its words:\n${facts.quotes.map((q) => `  "${q}"`).join('\n')}` : 'The song has no words yet: do not quote or invent any lyrics.';
  const list = JUDGES.map((j) => `${j.name}: ${votes[j.id]}`).join(', ');
  return [
    {
      role: 'system',
      content:
        `You write the spoken script of one scene. ${SHOW}\n\n` +
        `The scene: the contestant, ${n}, has just sung the song up to the end of its first chorus and now stands and listens. ${n} does not speak in this scene, ` +
        `and nobody else speaks except the four judges: Ice, Nicky, Love and Bob. ${OUTCOME_WORDS[outcome]} The votes: ${list}. ` +
        'The scene has three parts. First, one judge leads and gives the real critique, talking a little longer (two to four sentences) about ' +
        'specific things in the song; one or two others may react briefly, but not every judge needs to speak here. Then Ice, the head judge, ' +
        'starts the yes-or-no round (for example by asking the others for their votes), and it is quick: each judge says their vote in a few words, ' +
        'in their own manner, and Ice gives his vote last, as the very last line of the scene. ' +
        "Every line of a judge fits that judge's vote: a judge voting no is unconvinced throughout (kind or harsh, as is their way), never praising the song " +
        'first and voting no later; a judge voting yes liked it. In this scene no judge changes their mind: ignore any advice below that says judges sometimes change their minds, ' +
        'because here each judge\'s comments fit their vote from their first word. Never refer to a judge\'s vote before that judge has said it. Never read out numbers such as the tempo. ' +
        "Ice is the funniest person on the panel: every line of his is short, dry and genuinely funny, with a sharp, unexpected comparison or put-down.\n\n" +
        `Rules: every judge speaks at least once. Each judge has exactly one vote line, the line where they say their vote plainly, using the word "yes" or "no" in the text, ` +
        'with conviction, like a television judge sending someone through or not; only that line has a "vote" field. Together the lines have between ' +
        `${STAGE_WORDS[0]} and ${STAGE_WORDS[1]} spoken words, so keep it tight; vote lines are only a few words. Each line also has a short delivery note for the voice actor ` +
        `(for example "dry, unimpressed" or "laughing") and one gesture for the body from this list: ${GESTURES.join(', ')}.\n\n` +
        'Answer with JSON only, in this form: {"lines": [{"speaker": "Ice" or "Nicky" or "Love" or "Bob", "text": "<the spoken words only>", "delivery": "...", "gesture": "...", "vote": "yes" or "no" (only on the judge\'s vote line)}, ...]}.',
    },
    {
      role: 'user',
      content:
        `${JUDGES.map((j) => `${j.name}: ${j.profile}`).join('\n\n')}\n\nHow the judges play together: ${JURY_DYNAMIC}\n\n${JURY_RULES}\n\n` +
        `The contestant: a singer called ${n} (always call them ${n}). ` +
        (facts.singerDescription ? `What the person who added this singer wrote about the voice: "${facts.singerDescription}". ` : '') +
        `\n\nThe song: "${facts.title}"${facts.genre ? `, ${facts.genre}` : ''}, ${facts.tempoWord}. Its sections in order: ${facts.sections.join(', ')}.\n${quotes}\n\nWrite the scene.`,
    },
  ];
}

/** An answer's lines (judges by id), and what is wrong with them as lines. */
function readAnswer(answer: string, facts: CastingFacts): { lines: StageLine[]; problems: string[]; malformed: boolean } {
  let json: unknown;
  try {
    json = JSON.parse(answer);
  } catch {
    return { lines: [], malformed: true, problems: ['the answer is not valid JSON: answer with the JSON object only, with no other text'] };
  }
  const r = RawAnswer.safeParse(json);
  if (!r.success) {
    const issues = r.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || 'the answer'}: ${i.message}`);
    return { lines: [], malformed: true, problems: [`the answer is not the JSON asked for (${issues.join('; ')}): every line needs "speaker", "text", "delivery" and "gesture"`] };
  }
  const problems: string[] = [];
  const lines = r.data.lines.map((l): StageLine => {
    const name = l.speaker.trim().toLowerCase();
    const judge = JUDGES.find((j) => j.name.toLowerCase() === name);
    let speaker: ScriptLine['speaker'];
    if (judge) speaker = judge.id;
    else if (name === 'narrator') speaker = 'narrator';
    else if (name === facts.singerName.trim().toLowerCase()) speaker = 'singer';
    // An unknown name stays as the model wrote it, so stageScriptProblems reports it once, by that name.
    else speaker = l.speaker.trim() as ScriptLine['speaker'];
    return { speaker, text: l.text.trim(), delivery: l.delivery.trim(), gesture: l.gesture as ScriptLine['gesture'], ...(l.vote ? { vote: l.vote } : {}) };
  });
  return { lines, problems, malformed: false };
}

/**
 * Writes the stage script in one streamed call. `onLine` hears each line of the accepted answer, once it has passed its
 * checks (hearing lines as they stream in is for stage B). Throws CancelledError when `signal` aborts.
 */
export async function writeStageScript(
  chat: ChatModel,
  facts: CastingFacts,
  outcome: Outcome,
  votes: Readonly<Record<JudgeId, Vote>>,
  signal: AbortSignal,
  onLine?: (line: StageLine, index: number) => void,
): Promise<StageScript> {
  if (!chat.stream) throw new Error('casting writer: the chat model cannot stream');
  if (castNames().includes(facts.singerName.trim().toLowerCase())) {
    throw new Error(`casting writer: the singer "${facts.singerName}" has the same name as someone in the cast: rename the singer`);
  }
  const stream = chat.stream.bind(chat);
  const ask = async (msgs: ChatMessage[]) => {
    if (signal.aborted) throw new CancelledError();
    // The complete line objects seen so far; a line that does not parse as JSON throws here, not later.
    const answer = await stream(msgs, { thinking: false }, (soFar) => void completeLines(soFar));
    if (signal.aborted) throw new CancelledError();
    return answer;
  };
  const base = messages(facts, outcome, votes);
  const check = (answer: string) => {
    const { lines, problems, malformed } = readAnswer(answer, facts);
    return { lines, problems: malformed ? problems : [...problems, ...stageScriptProblems(lines, votes)] };
  };

  const first = await ask(base);
  const a = check(first);
  let lines = a.lines;
  if (a.problems.length > 0) {
    const again = await ask([...base, { role: 'assistant', content: first }, { role: 'user', content: `Your script breaks these rules:\n- ${a.problems.join('\n- ')}\nWrite the whole script again, with every problem fixed, as JSON only.` }]);
    const b = check(again);
    if (b.problems.length > 0) {
      throw new Error(
        `casting writer: the stage script still breaks its rules after one correction: ${b.problems.join('; ')} (the first answer's problems: ${a.problems.join('; ')}). The corrected answer: ${again} The first answer: ${first}`,
      );
    }
    lines = b.lines;
  }
  lines.forEach((l, i) => onLine?.(l, i));
  return { format: 'stage', outcome, votes, lines };
}

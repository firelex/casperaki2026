// The stage script (docs/superpowers/specs/2026-12-06-casting-stage-and-judges-design.md): the contestant has sung the
// recut song (performanceCut.ts), and the four judges each comment (owner 2026-12-07: "each judge always speaks") and vote. The whole script is written by ONE streamed call (the
// show format's writer in writer.ts plans each scene and writes line by line). The singer and the narrator do not speak.
// Nothing is repaired: an answer that breaks the rules goes back once with the problems and is written again; a second
// failure throws, quoting both answers.

import { z } from 'zod';

import type { ChatMessage, ChatModel } from '../llm/chatModel.js';
import { CancelledError } from '../sing/singTask.js';
import { castNames, FOCUS_TOPICS, judgeCharacter, JUDGE_TASTES, JUDGES, JURY_DYNAMIC, JURY_RULES, type Focus, type JudgeId, type Outcome, type Vote } from './cast.js';
import type { CastingFacts } from './facts.js';
import type { RecentJudgeLines } from './judgeLines.js';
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
export const STAGE_WORDS = [80, 200] as const;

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

/** How many words in a row a line may share with a line from a recent casting. */
const REPEAT_WORDS = 6;
const wordsOf = (text: string) => text.toLowerCase().match(/[a-z0-9']+/gu) ?? [];

/** Lines that repeat REPEAT_WORDS words in a row of any judge's line in recent castings (the writer copied lines
 *  despite being told not to, 2026-12-07). */
export function repeatedLineProblems(lines: readonly StageLine[], recent: RecentJudgeLines): string[] {
  const seen = new Set<string>();
  for (const text of Object.values(recent).flat()) {
    const w = wordsOf(text);
    for (let i = 0; i + REPEAT_WORDS <= w.length; i++) seen.add(w.slice(i, i + REPEAT_WORDS).join(' '));
  }
  const problems: string[] = [];
  for (const [n, l] of lines.entries()) {
    const w = wordsOf(l.text);
    let from = -1;
    for (let i = 0; i + REPEAT_WORDS <= w.length; i++) if (seen.has(w.slice(i, i + REPEAT_WORDS).join(' '))) { from = i; break; }
    if (from < 0) continue;
    let to = from + REPEAT_WORDS;
    while (to < w.length && seen.has(w.slice(to - REPEAT_WORDS + 1, to + 1).join(' '))) to++;
    problems.push(`line ${n + 1} repeats "${w.slice(from, to).join(' ')}" from a recent episode: write something new`);
  }
  return problems;
}

/** The problems with a script's lines against the drawn votes (empty when it is good). */
/** `maxWords`: the most spoken words the script may have (STAGE_WORDS; no limit once the writer was asked to shorten). */
/** Delivery notes that would make the speech engine sing, hum or chant (owner 2026-12-07: "Love almost sang"). */
const MUSICAL_DELIVERY = /\b(sing|sings|singing|sang|sung|sing-song|singsong|hum|hums|humming|hummed|croon\w*|chant\w*|melod\w*|tun(e|es|eful|ing)|squeak\w*|squeal\w*|warbl\w*|lilt\w*|rhythmic|rap|rapping|rapped)\b/iu;

export function stageScriptProblems(lines: readonly StageLine[], votes: Readonly<Record<JudgeId, Vote>>, maxWords: number = STAGE_WORDS[1]): string[] {
  const problems: string[] = [];
  for (const [i, l] of lines.entries()) {
    if (!JUDGES.some((j) => j.id === l.speaker)) problems.push(`line ${i + 1} is spoken by "${l.speaker}", who is not one of the four judges: only Ice, Nicky, Love and Bob speak`);
    if (!(GESTURES as readonly string[]).includes(l.gesture)) problems.push(`line ${i + 1} has the gesture "${l.gesture}", which is not one of: ${GESTURES.join(', ')}`);
    if (!l.text.trim()) problems.push(`line ${i + 1} is empty`);
    if (MUSICAL_DELIVERY.test(l.delivery)) problems.push(`line ${i + 1} has the delivery note "${l.delivery}", which asks for music: the judges only ever speak, so describe how the line is spoken`);
  }
  for (const j of JUDGES) {
    if (!lines.some((l) => l.speaker === j.id)) problems.push(`${j.name} does not speak: every judge must speak`);
    else if (!lines.some((l) => l.speaker === j.id && l.vote === undefined)) problems.push(`${j.name} only votes: every judge must also say what they thought of the song, in a line of their own before the vote round`);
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
  if (total < STAGE_WORDS[0] || total > maxWords) problems.push(`the script has ${total} spoken words; it must have ${STAGE_WORDS[0]} to ${STAGE_WORDS[1]}`);
  return problems;
}

const OUTCOME_WORDS: Readonly<Record<Outcome, string>> = {
  fourYes: 'The contestant goes through with four yeses.',
  threeOne: 'The contestant goes through, three votes to one.',
  notThisTime: 'The contestant does not go through: fewer than three judges say yes.',
};

const SHOW =
  'This is a short animated video in the style of a television talent show (like a music audition programme): a ' +
  'contestant sings their own new song to a panel of four judges. The talk must sound natural and spontaneous, like ' +
  'real people on television, never stilted or written. All characters are fictional; never mention or imitate real people.';

/** How each judge sounds, for the writer: a few lines of the line bank (judgeLines.ts), drawn at random per casting,
 *  and what each said in the owner's recent castings (never to be repeated). */
export interface JudgeVoices {
  readonly examples: Readonly<Record<JudgeId, readonly string[]>>;
  readonly recent: RecentJudgeLines;
  /** What each judge mostly talks about in this casting (judgeFocus). */
  readonly focus: Readonly<Record<JudgeId, Focus>>;
}

function messages(facts: CastingFacts, outcome: Outcome, votes: Readonly<Record<JudgeId, Vote>>, voices: JudgeVoices): ChatMessage[] {
  const n = facts.singerName;
  const quotes =
    facts.performedLyrics.length > 0
      ? `The words ${n} sang, in order:\n${facts.performedLyrics.map((q) => `  "${q}"`).join('\n')}`
      : 'The song has no words yet: do not quote or invent any lyrics.';
  const judgeText = (j: (typeof JUDGES)[number]) => {
    const recent = voices.recent[j.id];
    return (
      `${j.name}: ${judgeCharacter(j)}\n` +
      `${j.name}'s taste in music: loves ${JUDGE_TASTES[j.id].loves}; put off by ${JUDGE_TASTES[j.id].offBy}.\n` +
      `Lines in ${j.name}'s voice (to show how ${j.name} talks; never reuse them or their jokes):\n${voices.examples[j.id].map((l) => `  "${l}"`).join('\n')}` +
      (recent.length > 0 ? `\nWhat ${j.name} said in recent episodes (never repeat these lines, their phrases, catchphrases or jokes):\n${recent.map((l) => `  "${l}"`).join('\n')}` : '')
    );
  };
  const list = JUDGES.map((j) => `${j.name}: ${votes[j.id]}`).join(', ');
  return [
    {
      role: 'system',
      content:
        `You write the spoken script of one scene. ${SHOW}\n\n` +
        `The scene: the contestant, ${n}, has just sung part of the song (${facts.performedSections.join(', ')}) and now stands and listens. ${n} does not speak in this scene, ` +
        `and nobody else speaks except the four judges: Ice, Nicky, Love and Bob. ${OUTCOME_WORDS[outcome]} The votes: ${list}. ` +
        'The scene has three parts. First, the critique: every one of the four judges says what they thought, about specific things in this song, ' +
        'each mostly about their own subject for this episode (given below), so the panel covers the words and the music: one judge leads and talks a little longer (two to four sentences), ' +
        'each of the others gives their own opinion in one or two sentences, and they react to each other. Then Ice, the head judge, ' +
        'starts the yes-or-no round (for example by asking the others for their votes), and it is quick: each judge says their vote in a few words, ' +
        'in their own manner, and Ice gives his vote last, as the very last line of the scene. ' +
        "Every line of a judge fits that judge's vote: a judge voting no is unconvinced throughout (kind or harsh, as is their way), never praising the song " +
        'first and voting no later; a judge voting yes liked it: their critique is mostly praise, with at most one small reservation said lightly, never a put-down of the song. In this scene no judge changes their mind: ignore any advice below that says judges sometimes change their minds, ' +
        'because here each judge\'s comments fit their vote from their first word. Each judge\'s vote comes from their taste in music (given below): a judge explains it through what they love or what puts them off in this song. ' +
        'Never refer to a judge\'s vote before that judge has said it. Never read out numbers such as the tempo. ' +
        "Ice is the funniest person on the panel because he is bone-dry: every line of his is short and deadpan, never exclaims and never gushes; his humour is the quiet understatement or the precise put-down, and even his praise is grudging.\n\n" +
        'Ground every opinion in the facts about the song below, so the comments could only be about this song: quote or play on its words, name its sounds, what the chorus adds, how the melody moves, how the song is built. Use only those facts; never invent musical details they do not give. ' +
        `Rules: every judge speaks at least twice: at least one line of opinion in the critique, then their vote line. Each judge has exactly one vote line, the line where they say their vote plainly, using the word "yes" or "no" in the text, ` +
        'with conviction, like a television judge sending someone through or not; only that line has a "vote" field. Together the lines have between ' +
        `${STAGE_WORDS[0]} and ${STAGE_WORDS[1]} spoken words, so keep it tight; vote lines are only a few words. Each line also has a short delivery note for the voice actor ` +
        `(for example "dry, unimpressed" or "laughing"; the judges only ever speak: never singing, humming, chanting, squeaking or anything musical in the note) and one gesture for the body from this list: ${GESTURES.join(', ')}.\n\n` +
        'Answer with JSON only, in this form: {"lines": [{"speaker": "Ice" or "Nicky" or "Love" or "Bob", "text": "<the spoken words only>", "delivery": "...", "gesture": "...", "vote": "yes" or "no" (only on the judge\'s vote line)}, ...]}.',
    },
    {
      role: 'user',
      content:
        `${JUDGES.map(judgeText).join('\n\n')}\n\nHow the judges play together: ${JURY_DYNAMIC}\n\n${JURY_RULES}\n\n` +
        `The contestant: a singer called ${n} (always call them ${n}; refer to ${n} as ${facts.pronouns}). ` +
        (facts.singerDescription ? `What the person who added this singer wrote about the voice: "${facts.singerDescription}". ` : '') +
        (facts.backstory ? `${n}'s back story: "${facts.backstory}". ` : '') +
        `\n\nThe song: "${facts.title}"${facts.genre ? `, ${facts.genre}` : ''}, ${facts.tempoWord}, in ${facts.key}. ` +
        `Its instruments: ${facts.instruments.join(', ')}. ${n} sang these parts of it: ${facts.performedSections.join(', ')}.\n${quotes}\n\n` +
        `Facts about the music (exact, from the song file):\n${facts.music.map((f) => `  ${f}`).join('\n')}\n\n` +
        `What a listener heard (a music-listening AI played the song; impressions, good on the voice, the words and the mood, often wrong about genre labels, instruments and numbers: where they differ, the facts above win; ignore anything the listener says about the tempo: the song is ${facts.bpm} BPM, ${facts.tempoWord}; never read out its numbers or quote it as a machine):\n` +
        `  Its description: ${facts.listening.description}\n  The song's best points for the charts: ${facts.listening.best}\n  What most holds it back: ${facts.listening.holdsBack}\n  Its overall rating: ${facts.listening.rating}\n\n` +
        `This episode's subjects (each judge talks mostly about theirs, in their own voice; any judge may still react to the others):\n${JUDGES.map((j) => `  ${j.name} talks mostly about ${FOCUS_TOPICS[voices.focus[j.id]]}.`).join('\n')}\n\nWrite the scene.`,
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
  voices: JudgeVoices,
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
  const base = messages(facts, outcome, votes, voices);
  const check = (answer: string, corrected = false) => {
    const { lines, problems, malformed } = readAnswer(answer, facts);
    if (malformed) return { lines, problems };
    // The corrected script is kept even when still too long or still repeating recent lines (owner 2026-12-07: "just
    // do the long script"; repeats of the song's own facts are hard to avoid on a song cast again).
    return { lines, problems: [...problems, ...stageScriptProblems(lines, votes, corrected ? Number.POSITIVE_INFINITY : STAGE_WORDS[1]), ...(corrected ? [] : repeatedLineProblems(lines, voices.recent))] };
  };

  const first = await ask(base);
  const a = check(first);
  let lines = a.lines;
  if (a.problems.length > 0) {
    const again = await ask([...base, { role: 'assistant', content: first }, { role: 'user', content: `Your script breaks these rules:\n- ${a.problems.join('\n- ')}\nWrite the whole script again, with every problem fixed, as JSON only.` }]);
    const b = check(again, true);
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

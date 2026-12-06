// The casting writer (docs/superpowers/specs/2026-11-28-video-modes-casting-design.md, "Writing the talk", and
// 2026-12-05-casting-director-design.md): the spoken script of a casting video, in the scenes the director's plan
// (director.ts) gives: the narrator backstage, then each talk moment of the plan in its order. Each scene is planned
// once (its beats and who speaks in which order), then written one line at a time: the speaker's line in character,
// seeing the plan, their profile and everything said so far. Every line carries a delivery note for the voice and a
// gesture for the body. Nothing is repaired: an answer that is not what was asked for fails the script, quoting it.

import { z } from 'zod';

import {
  CastingPlanSchema,
  checkCastingPlan,
  DEFAULT_CASTING_PLAN,
  MOMENT_TURNS,
  MOMENT_WORDS,
  type CastingPlan,
  type MomentKind,
  type PlannedMoment,
} from '@casperaki/video';

import type { ChatMessage, ChatModel } from '../llm/chatModel.js';
import { CancelledError } from '../sing/singTask.js';
import { castNames, JUDGES, JURY_DYNAMIC, JURY_RULES, NARRATOR_PROFILE, type JudgeId, type Outcome, type Vote } from './cast.js';
import { NARRATOR_ANGLE_MEANING } from './director.js';
import type { CastingFacts } from './facts.js';
import type { StageScript } from './stageWriter.js';

export const GESTURES = ['nod', 'shakeHead', 'laugh', 'leanBack', 'leanIn', 'point', 'clap', 'handsUp', 'shrug', 'none'] as const;
export type Gesture = (typeof GESTURES)[number];
export type Speaker = 'narrator' | JudgeId | 'singer';
export interface ScriptLine {
  readonly speaker: Speaker;
  readonly text: string;
  readonly delivery: string;
  readonly gesture: Gesture;
}
/** A scene of the script: the narrator backstage, or one of the plan's talk moments. */
export type SceneId = 'backstage' | MomentKind | 'judges';
/** The script of a show-format casting (the director's plan, the narrator, the talk moments). */
export interface ShowScript {
  readonly outcome: Outcome;
  readonly votes: Readonly<Record<JudgeId, Vote>>;
  /** The director's plan the script was written to. */
  readonly plan: CastingPlan;
  readonly backstage: readonly ScriptLine[];
  /** The plan's moments in its order, each with its lines. */
  readonly moments: readonly { readonly kind: MomentKind; readonly lines: readonly ScriptLine[] }[];
}

/** A casting script: the show format, or the stage format (the judges' one scene). */
export type CastingScript = ShowScript | StageScript;

/** The script's scenes in order, each with its lines. */
export function scriptScenes(script: CastingScript): { scene: SceneId; lines: readonly ScriptLine[] }[] {
  if ('format' in script) return [{ scene: 'judges', lines: script.lines }];
  return [{ scene: 'backstage', lines: script.backstage }, ...script.moments.map((m) => ({ scene: m.kind, lines: m.lines }))];
}
/** A line's id: "<scene>-<n>", n from 1 in the scene. */
/** "<scene>-<n>", the scene in kebab case ("judges-chat-1"): the speech service takes lower-case letters, digits and
 *  hyphens only. */
export const lineId = (scene: SceneId, index: number): string => `${scene.replace(/[A-Z]/gu, (c) => `-${c.toLowerCase()}`)}-${index + 1}`;

const StoredLineSchema = z
  .object({ speaker: z.enum(['narrator', 'ice', 'nicky', 'love', 'bob', 'singer']), text: z.string(), delivery: z.string(), gesture: z.enum(GESTURES) })
  .strict();
const vote = z.enum(['yes', 'no']);
const StoredBase = { outcome: z.enum(['fourYes', 'threeOne', 'notThisTime']), votes: z.object({ ice: vote, nicky: vote, love: vote, bob: vote }).strict(), backstage: z.array(StoredLineSchema) };
const StageScriptSchema = z
  .object({
    format: z.literal('stage'),
    outcome: StoredBase.outcome,
    votes: StoredBase.votes,
    lines: z.array(z.object({ speaker: z.enum(['ice', 'nicky', 'love', 'bob']), text: z.string(), delivery: z.string(), gesture: z.enum(GESTURES), vote: vote.optional() }).strict()),
  })
  .strict();
const DirectedScriptSchema = z
  .object({ ...StoredBase, plan: z.unknown(), moments: z.array(z.object({ kind: z.enum(['judgesChat', 'meeting', 'question', 'discussion', 'verdicts', 'closing']), lines: z.array(StoredLineSchema) }).strict()) })
  .strict();
/** A script written before the director (2026-12-05): three fixed scenes, no plan. */
const UndirectedScriptSchema = z.object({ ...StoredBase, banter: z.array(StoredLineSchema), verdicts: z.array(StoredLineSchema) }).strict();

/**
 * A castingScript task's stored result as a script. Castings written before the director have no plan: they are read
 * as the default plan (today's show), their banter as the meeting moment and their verdicts as the verdicts. Anything
 * else is not a casting script and throws, naming what is wrong.
 */
export function storedCastingScript(result: unknown): CastingScript {
  if (typeof result === 'object' && result !== null && 'format' in result) {
    const r = StageScriptSchema.safeParse(result);
    if (!r.success) throw new Error(`casting: the stored script is not a casting script (${r.error.issues[0]!.path.join('.')}: ${r.error.issues[0]!.message})`);
    return r.data;
  }
  if (typeof result === 'object' && result !== null && 'plan' in result) {
    const r = DirectedScriptSchema.safeParse(result);
    if (!r.success) throw new Error(`casting: the stored script is not a casting script (${r.error.issues[0]!.path.join('.')}: ${r.error.issues[0]!.message})`);
    // The plan is the engine's schema (its own zod).
    const plan = CastingPlanSchema.safeParse(r.data.plan);
    if (!plan.success) throw new Error(`casting: the stored script's plan is not a show plan (${plan.error.issues[0]!.path.join('.')}: ${plan.error.issues[0]!.message})`);
    return { ...r.data, plan: plan.data };
  }
  const old = UndirectedScriptSchema.safeParse(result);
  if (!old.success) throw new Error(`casting: the stored script is not a casting script (${old.error.issues[0]!.path.join('.')}: ${old.error.issues[0]!.message})`);
  const { banter, verdicts, ...rest } = old.data;
  return { ...rest, plan: DEFAULT_CASTING_PLAN, moments: [{ kind: 'meeting', lines: banter }, { kind: 'verdicts', lines: verdicts }] };
}

/** The backstage narration's turns, and its allowed words around the plan's: room either way, as before the director. */
const BACKSTAGE_TURNS = [4, 7] as const;
const backstageWords = (planned: number): readonly [number, number] => [Math.round(planned * 0.6), Math.round(planned * 1.7)];
/** A moment's allowed words around its planned words (MOMENT_WORDS): votes and the thanks take a few each. */
const momentWords = (planned: number): readonly [number, number] => [Math.round(planned * 0.25), Math.round(planned * 2.5)];

const OUTCOME_WORDS: Readonly<Record<Outcome, string>> = {
  fourYes: 'The singer goes through with four yeses.',
  threeOne: 'The singer goes through, three votes to one.',
  notThisTime: 'The singer does not go through: every judge says no.',
};

const PlanSchema = z.object({
  beats: z.array(z.string().min(1)).min(1),
  turns: z.array(z.object({ speaker: z.string().min(1), intent: z.string().min(1), words: z.number().int().min(2).max(70) })).min(1),
});
const TurnSchema = z.object({ text: z.string(), delivery: z.string(), gesture: z.string().optional() });

/** A scene plan that breaks the scene's rules (the writer asks for one correction). */
class ScenePlanProblem extends Error {}

function parse<T>(schema: z.ZodType<T>, answer: string, what: string): T {
  let json: unknown;
  try {
    json = JSON.parse(answer);
  } catch {
    throw new Error(`casting writer: ${what}: the answer is not JSON: ${answer.slice(0, 200)}`);
  }
  const r = schema.safeParse(json);
  if (!r.success) throw new Error(`casting writer: ${what}: the answer is not the JSON asked for (${r.error.issues[0]!.path.join('.')}: ${r.error.issues[0]!.message}): ${answer.slice(0, 200)}`);
  return r.data;
}

/** The people in the script by the names the model sees. */
function names(facts: CastingFacts): Record<Speaker, string> {
  return { narrator: 'Narrator', ice: 'Ice', nicky: 'Nicky', love: 'Love', bob: 'Bob', singer: facts.singerName };
}

function singerProfile(facts: CastingFacts): string {
  return (
    `The contestant: a singer called ${facts.singerName} (always call them ${facts.singerName}). ` +
    (facts.singerDescription ? `What the person who added this singer wrote about the voice: "${facts.singerDescription}". ` : '') +
    'Nervous but hopeful, polite, a little funny when relaxed; answers questions briefly and in their own words.'
  );
}

function songText(facts: CastingFacts): string {
  const quotes = facts.quotes.length > 0 ? `Some of its words:\n${facts.quotes.map((q) => `  "${q}"`).join('\n')}` : 'The song has no words yet: do not quote or invent any lyrics.';
  return (
    `The song: "${facts.title}"${facts.genre ? `, ${facts.genre}` : ''}, ${facts.tempoWord}. ` +
    `Its sections in order: ${facts.sections.join(', ')}. It was written for the contestant to sing.\n${quotes}`
  );
}

const listNames = (xs: readonly string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/** What a scene is about, for its planner and its lines' writers. */
function sceneText(scene: SceneId, moment: PlannedMoment | null, plan: CastingPlan, facts: CastingFacts, outcome: Outcome, votes: Readonly<Record<JudgeId, Vote>>): string {
  const n = names(facts);
  if (scene === 'backstage') {
    return (
      'The scene: backstage, before the audition. Only the Narrator speaks, over pictures of the contestant getting ready. ' +
      `Say the name ${n.singer} in the first turn. The narrator's angle in this show: ${NARRATOR_ANGLE_MEANING[plan.narrator.angle]} ` +
      `How the narrator opens: ${plan.narrator.opening}. Tell ${n.singer}'s story from that angle: who they are, who created them, where they come from, ` +
      'what this audition means to them, and a word about the song, with the angle leading. ' +
      (facts.backstory
        ? `The back story, from the person who made this singer: "${facts.backstory}". Use it; add colour, but do not contradict it. `
        : `No back story was given: make up a short, believable one that fits ${n.singer}'s name and voice, and keep it light. `) +
      'Do not keep saying that they are about to walk on stage (the audience knows): at most the last turn leads into it. ' +
      'Do not reveal how the audition ends.'
    );
  }
  if (!moment) throw new Error(`casting writer: the ${scene} scene has no moment in the plan`);
  const speakers = moment.speakers.map((s) => n[s]);
  const judges = moment.speakers.filter((s) => s !== 'singer' && s !== 'narrator').map((s) => n[s]);
  const purpose = `What this part is for, in the show's plan: ${moment.purpose}.`;
  const kinds = plan.moments.map((m) => m.kind);
  if (scene === 'judgesChat') {
    return (
      `The scene: the four judges sit at their desk in the hall before the next contestant, ${n.singer}, comes on; ${n.singer} is still backstage and hears nothing. ` +
      `Only ${listNames(judges)} speak: a quick chat among themselves (about the day, each other, what they hope to hear next), in character. ${purpose} ` +
      `They have not met ${n.singer} or heard the song; nobody guesses how the audition will end.`
    );
  }
  if (scene === 'meeting') {
    return (
      `The scene: ${n.singer} has just walked on stage to the judges' desk. It is short, and only ONE judge speaks: ${judges[0]} ` +
      `greets ${n.singer} and has a quick exchange with them (a question and ${n.singer}'s answer)` +
      (kinds.includes('question') ? '. ' : ', then invites them to begin. ') +
      `The other judges stay quiet. They have not heard the song yet. ${purpose}`
    );
  }
  if (scene === 'question') {
    return (
      `The scene: still before the song, ${judges[0]} asks ${n.singer} one more question, and ${n.singer} answers; nobody else speaks. ` +
      `${purpose} In the last turn ${judges[0]} invites ${n.singer} to begin. They have not heard the song yet.`
    );
  }
  if (scene === 'discussion') {
    return (
      `The scene: ${n.singer} has just sung the song up to the end of its first chorus. Before anyone votes, ${listNames(judges)} talk it over among themselves ` +
      `(${n.singer} stands and listens, silent). ${purpose} Nobody votes here and nobody hints how they will vote: no "yes", "no", "through" or "vote", ` +
      'keep the decision open. What each says must still fit how they really felt about the song.'
    );
  }
  if (scene === 'closing') {
    return (
      `The scene: the verdicts are in (${OUTCOME_WORDS[outcome]}), and this is the last word of the show, spoken by ${listNames(speakers)}. ${purpose} ` +
      'It is short and ends the show' +
      (moment.speakers.includes('narrator') ? '; the Narrator is heard, never seen, over the last pictures' : '') +
      '. Nobody changes a vote.'
    );
  }
  const list = JUDGES.map((j) => `${j.name}: ${votes[j.id]}`).join(', ');
  return (
    `The scene: ${n.singer} has just sung the song up to the end of its first chorus${kinds.includes('discussion') ? ', and the judges have talked it over' : ''}. ${OUTCOME_WORDS[outcome]} The votes: ${list}. ` +
    'It has three parts. First, one judge leads and gives the real critique, talking a little longer (two to four sentences) about ' +
    'specific things in the song; one or two others may react briefly, but not every judge needs to speak here. Then Ice, the ' +
    'head judge, starts the yes-or-no round (for example by asking the others for their votes), and it is quick: each judge says ' +
    "their vote in a few words, in their own manner, and Ice gives his vote last. Finally " +
    `${n.singer} thanks the judges in a few words: that is the last turn of the scene, and ${n.singer}'s only one. ` +
    `Every turn of a judge fits that judge's vote: a judge voting no is unconvinced throughout (kind or harsh, as is their way), ` +
    `never praising the song first and voting no later. ${purpose}`
  );
}

function castText(scene: SceneId, facts: CastingFacts, speakers: readonly Speaker[]): string {
  if (scene === 'backstage') return `The Narrator: ${NARRATOR_PROFILE}\n\n${singerProfile(facts)}`;
  return (
    `${JUDGES.map((j) => `${j.name}: ${j.profile}`).join('\n\n')}\n\nHow the judges play together: ${JURY_DYNAMIC}\n\n${JURY_RULES}\n\n${singerProfile(facts)}` +
    (speakers.includes('narrator') ? `\n\nThe Narrator: ${NARRATOR_PROFILE}` : '')
  );
}

const SHOW =
  'This is a short animated video in the style of a television talent show (like a music audition programme): a ' +
  'contestant sings their own new song to a panel of four judges. The talk must sound natural and spontaneous, like ' +
  'real people on television, never stilted or written. All characters are fictional; never mention or imitate real people.';

function transcript(lines: readonly { speaker: Speaker; text: string }[], n: Record<Speaker, string>): string {
  return lines.length ? lines.map((l) => `${n[l.speaker]}: ${l.text}`).join('\n') : '(nothing has been said yet)';
}

/** Writes the whole script to the director's plan. `onLine` hears each line as it is written. Throws CancelledError
 *  when `signal` aborts. */
export async function writeScript(
  chat: ChatModel,
  facts: CastingFacts,
  outcome: Outcome,
  votes: Readonly<Record<JudgeId, Vote>>,
  plan: CastingPlan,
  signal: AbortSignal,
  onLine?: (scene: SceneId, line: ScriptLine) => void,
): Promise<ShowScript> {
  if (castNames().includes(facts.singerName.trim().toLowerCase())) {
    throw new Error(`casting writer: the singer "${facts.singerName}" has the same name as someone in the cast: rename the singer`);
  }
  const problems = checkCastingPlan(plan);
  if (problems.length > 0) throw new Error(`casting writer: the show's plan breaks its rules: ${problems.join('; ')}`);
  const n = names(facts);
  const byName = new Map(Object.entries(n).map(([id, name]) => [name.toLowerCase(), id as Speaker]));
  const said: { speaker: Speaker; text: string }[] = [];
  const backstage: ScriptLine[] = [];
  const moments: { kind: MomentKind; lines: ScriptLine[] }[] = [];
  const ask = async (messages: ChatMessage[]) => {
    if (signal.aborted) throw new CancelledError();
    const answer = await chat.complete(messages, { thinking: false });
    if (signal.aborted) throw new CancelledError();
    return answer;
  };

  const scenes: { scene: SceneId; moment: PlannedMoment | null }[] = [{ scene: 'backstage', moment: null }, ...plan.moments.map((m) => ({ scene: m.kind, moment: m }))];
  for (const { scene, moment } of scenes) {
    const speakers: readonly Speaker[] = moment ? moment.speakers : ['narrator'];
    const allowed = speakers.map((s) => n[s]);
    const [minTurns, maxTurns] = moment ? MOMENT_TURNS[moment.kind][moment.length] : BACKSTAGE_TURNS;
    const target = moment ? MOMENT_WORDS[moment.length] : plan.narrator.words;
    const text = sceneText(scene, moment, plan, facts, outcome, votes);
    const planMessages: ChatMessage[] = [
        {
          role: 'system',
          content:
            `You plan one scene of a script. ${SHOW}\n\n${text}\n\n` +
            `Plan the scene's beats (what happens, in order) and its turns: who speaks, in order, and what each turn is for ` +
            `(its intent, in a few words) and roughly how many words it has. Use between ${minTurns} and ${maxTurns} turns; people ` +
            `may react to or interrupt each other. The whole scene is about ${target} spoken words in all, so keep it tight. ` +
            `Only these people speak in this scene, and each of them at least once: ${allowed.join(', ')}. ` +
            (scene === 'verdicts'
              ? `Every judge speaks at least once; each judge's last turn is the one where they give their vote. Ice starts the vote round and gives the last vote; the very last turn of the scene is ${n.singer}'s thank-you, ${n.singer}'s only turn. `
              : scene === 'meeting' || scene === 'question'
                ? `Only one judge speaks, with ${n.singer}. `
                : '') +
            `Answer with JSON only: {"beats": ["..."], "turns": [{"speaker": "<one of: ${allowed.join(', ')}>", "intent": "...", "words": <a whole number>}]}.`,
        },
        { role: 'user', content: `${castText(scene, facts, speakers)}\n\n${songText(facts)}\n\nWhat has been said so far in the video:\n${transcript(said, n)}\n\nPlan the scene.` },
      ];
    /** The scene plan's turns, or ScenePlanProblem naming what breaks the scene's rules. */
    const turnsOf = (answer: string) => {
      let scenePlan: z.infer<typeof PlanSchema>;
      try {
        scenePlan = parse(PlanSchema, answer, `the ${scene} plan`);
      } catch (err) {
        throw new ScenePlanProblem((err as Error).message);
      }
    if (scenePlan.turns.length < minTurns || scenePlan.turns.length > maxTurns) {
      throw new ScenePlanProblem(`casting writer: the ${scene} plan has ${scenePlan.turns.length} turns; it must have ${minTurns} to ${maxTurns}`);
    }
    const turns = scenePlan.turns.map((t, i) => {
      const speaker = byName.get(t.speaker.trim().toLowerCase());
      if (!speaker || !speakers.includes(speaker)) throw new ScenePlanProblem(`casting writer: the ${scene} plan gives turn ${i + 1} to "${t.speaker}", who is not in the scene (${allowed.join(', ')})`);
      return { speaker, intent: t.intent, words: t.words, vote: false };
    });
    // In the verdicts each judge votes in their last turn.
    if (scene === 'verdicts') {
      for (const j of JUDGES) {
        const last = turns.map((t) => t.speaker).lastIndexOf(j.id);
        if (last >= 0) turns[last]!.vote = true;
      }
      // Ice starts the vote round (a turn of his before the first other judge's vote), gives the last vote, and the
      // singer's thank-you closes the scene.
      const singerTurns = turns.filter((t) => t.speaker === 'singer').length;
      if (singerTurns !== 1 || turns.at(-1)!.speaker !== 'singer') throw new ScenePlanProblem(`casting writer: in the verdicts plan ${n.singer} must speak once, last (the thank-you); the plan has ${singerTurns} turns of ${n.singer}, the last by ${turns.at(-1)!.speaker}`);
      const judgesOnly = turns.slice(0, -1);
      if (judgesOnly.at(-1)!.speaker !== 'ice') throw new ScenePlanProblem('casting writer: in the verdicts plan Ice must give the last vote, right before the thank-you');
      const firstOtherVote = Math.min(...judgesOnly.map((t, i) => (t.vote && t.speaker !== 'ice' ? i : Infinity)));
      if (!judgesOnly.slice(0, firstOtherVote).some((t) => t.speaker === 'ice')) throw new ScenePlanProblem('casting writer: in the verdicts plan Ice must start the vote round (speak before the first other vote)');
    }
    const silent = speakers.filter((s) => !turns.some((t) => t.speaker === s));
    if (silent.length > 0) throw new ScenePlanProblem(`casting writer: the ${scene} plan gives ${silent.map((s) => n[s]).join(', ')} no turn, though the show's plan has them speak in it`);
      return { turns, beats: scenePlan.beats };
    };
    // One correction: a plan that breaks the scene's rules goes back with the reason; a second broken one fails the
    // script, quoting both reasons.
    const firstAnswer = await ask(planMessages);
    let planned: ReturnType<typeof turnsOf>;
    try {
      planned = turnsOf(firstAnswer);
    } catch (err) {
      if (!(err instanceof ScenePlanProblem)) throw err;
      const again = await ask([...planMessages, { role: 'assistant', content: firstAnswer }, { role: 'user', content: `Your plan breaks this rule: ${err.message.replace(/^casting writer: /u, '')}. Answer again with a corrected plan, JSON only.` }]);
      try {
        planned = turnsOf(again);
      } catch (err2) {
        if (!(err2 instanceof ScenePlanProblem)) throw err2;
        throw new Error(`${err2.message} (after one correction; the first plan: ${err.message.replace(/^casting writer: /u, '')}). The corrected answer: ${again} The first answer: ${firstAnswer}`);
      }
    }
    const { turns, beats } = planned;

    const lines: ScriptLine[] = [];
    for (const [i, turn] of turns.entries()) {
      const who = n[turn.speaker];
      const judge = turn.speaker !== 'narrator' && turn.speaker !== 'singer' ? turn.speaker : null;
      // A judge voting no is unconvinced in every verdicts turn: the plan's purpose for the turn (often written from the
      // judge's usual manner, e.g. Bob leaping up) gives way to the vote.
      const against = scene === 'verdicts' && judge !== null && votes[judge] === 'no';
      const intent = against ? `react honestly to a song ${who} did not like${turn.vote ? ', and give the no' : ''}` : turn.intent;
      // The plan's length for the line (a guide; the scene's total is checked below); votes are quick.
      const budget = turn.vote ? Math.min(turn.words, 12) : turn.words;
      // The narrator is heard, never seen: no gesture.
      const seen = turn.speaker !== 'narrator';
      const profile = turn.speaker === 'narrator' ? NARRATOR_PROFILE : turn.speaker === 'singer' ? singerProfile(facts) : JUDGES.find((j) => j.id === turn.speaker)!.profile;
      const answer = parse(
        TurnSchema,
        await ask([
          {
            role: 'system',
            content:
              `You write one line of a script, spoken by ${who}. ${SHOW}\n\n` +
              (scene === 'verdicts' && judge !== null
                ? votes[judge] === 'yes'
                  ? `Most important: in this scene ${who} LIKED the performance and votes yes.\n\n`
                  : `Most important: in this scene ${who} did NOT like the performance and votes no. Whatever ${who} is usually like, ${who} is not enthusiastic about this song: no praise that sounds like a yes.\n\n`
                : '') +
              (scene === 'discussion' && judge !== null
                ? `Most important: ${who} ${votes[judge] === 'yes' ? 'liked' : 'did NOT like'} the performance (a secret for now: ${who} neither says nor hints how they will vote, but nothing ${who} says may contradict it).\n\n`
                : '') +
              `Who ${who} is: ${profile}\n\n` +
              (turn.speaker === 'ice'
                ? "Ice is the funniest person on the panel (the owner wants him funnier): every line of his is short, dry and genuinely funny, with a sharp, unexpected comparison or put-down; never a plain line such as 'go on' or 'well done' on its own.\n\n"
                : '') +
              (scene === 'verdicts' ? "Never refer to a judge's vote before that judge has said it (react only to what has been said so far).\n\n" : '') +
              (judge !== null ? `The sample lines in that description show the voice; never copy them.\n\n` : '') +
              `${text}\n\nThe scene's beats: ${beats.join('; ')}.\n\n` +
              (scene === 'verdicts' && judge !== null
                ? `${who}'s vote is ${votes[judge].toUpperCase()}: everything ${who} says in this scene must fit that vote; if the turn's purpose below does not fit it, follow the vote. ` +
                  (turn.vote
                    ? `This is your vote turn: say plainly, with the word "${votes[judge]}", that ${who}'s vote is ${votes[judge]}. ` +
                      'Say the vote with conviction, like a TV judge sending someone through or not: a yes excited and warm, a no firm; never offhand. Make the delivery note say so. '
                    : '')
                : '') +
              `Write ${who}'s next line: what this turn is for is "${intent}". Keep it to about ${budget} words, never more than ` +
              `${budget * 2}; one or two sentences, as people really talk; react to what was just said. Never read out numbers such ` +
              'as the tempo. Also give a short delivery note for the voice actor (for example "dry, unimpressed" or "laughing")' +
              (seen
                ? ` and one gesture from this list: ${GESTURES.join(', ')}. Answer with JSON only: {"text": "<the spoken words only>", "delivery": "...", "gesture": "..."}.`
                : '. Answer with JSON only: {"text": "<the spoken words only>", "delivery": "..."}.'),
          },
          { role: 'user', content: `${songText(facts)}\n\nWhat has been said so far:\n${transcript(said, n)}\n\nWrite ${who}'s line.` },
        ]),
        `${scene}, turn ${i + 1} (${who})`,
      );
      const spoken = answer.text.trim();
      if (!spoken) throw new Error(`casting writer: ${scene}, turn ${i + 1} (${who}): the line is empty`);
      if (seen && !(GESTURES as readonly string[]).includes(answer.gesture ?? '')) throw new Error(`casting writer: ${scene}, turn ${i + 1} (${who}): "${answer.gesture}" is not one of the gestures (${GESTURES.join(', ')})`);
      if (turn.vote && judge !== null) {
        const v = votes[judge];
        if (!new RegExp(`\\b${v}\\b`, 'iu').test(spoken)) throw new Error(`casting writer: ${scene}, turn ${i + 1} (${who}): the vote turn does not say "${v}": ${spoken}`);
      }
      const line: ScriptLine = { speaker: turn.speaker, text: spoken, delivery: answer.delivery.trim(), gesture: seen ? (answer.gesture as Gesture) : 'none' };
      lines.push(line);
      said.push(line);
      onLine?.(scene, line);
    }
    const count = lines.reduce((a, l) => a + l.text.split(/\s+/u).filter(Boolean).length, 0);
    const [lo, hi] = moment ? momentWords(target) : backstageWords(target);
    if (count < lo || count > hi) throw new Error(`casting writer: the ${scene} scene is ${count} words; it must be ${lo} to ${hi} for its time`);
    if (moment) moments.push({ kind: moment.kind, lines });
    else backstage.push(...lines);
  }
  return { outcome, votes, plan, backstage, moments };
}

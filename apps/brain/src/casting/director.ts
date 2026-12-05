// The casting director (docs/superpowers/specs/2026-12-05-casting-director-design.md): before a word is written, one
// language-model call plans the show in a fixed vocabulary (@casperaki/video's castingPlan): which talk moments it has,
// in what order and how long, who speaks in each, the narrator's angle, the singer's routine backstage and a camera
// style for every part. It sees the owner's last plans and is asked not to repeat their shape. The plan is checked
// with the engine's schema and rules; a plan that breaks them fails the script, quoting the answer and the reasons.
// Nothing is repaired: a plan that breaks a rule goes back to the model once with the exact reasons (one correction);
// a second broken plan fails the script, quoting both answers.

import {
  BACKSTAGE_BEATS,
  BACKSTAGE_WORDS,
  CAMERA_STYLES,
  CastingPlanSchema,
  checkCastingPlan,
  MOMENT_KINDS,
  MOMENT_LENGTHS,
  MOMENT_TURNS,
  MOMENT_WORDS,
  NARRATOR_ANGLES,
  SHOW_WORDS,
  type CastingPlan,
  type MomentKind,
} from '@casperaki/video';

import type { ChatMessage, ChatModel } from '../llm/chatModel.js';
import { CancelledError } from '../sing/singTask.js';
import { JUDGES, JURY_DYNAMIC, JURY_RULES, NARRATOR_PROFILE, type JudgeId, type Outcome, type Vote } from './cast.js';
import type { CastingFacts } from './facts.js';

type Angle = (typeof NARRATOR_ANGLES)[number];
type Beat = (typeof BACKSTAGE_BEATS)[number];
type Camera = (typeof CAMERA_STYLES)[keyof typeof CAMERA_STYLES][number];

/** What each narrator angle means (the writer uses these words too). */
export const NARRATOR_ANGLE_MEANING: Readonly<Record<Angle, string>> = {
  backstory: 'the singer\'s life story: who they are and where they come from.',
  nerves: 'how nervous the singer is right now, waiting to go on.',
  theSong: 'the song they are about to sing: what it is about and why they wrote or chose it.',
  theJudges: 'the four judges waiting out there, and what facing them means.',
  stakes: 'what is at stake today: what this audition could change for the singer.',
  firstTime: 'this is the very first time the singer performs in front of anyone like this.',
  comeback: 'the singer is coming back after an earlier setback or a long break.',
};

const BEAT_MEANING: Readonly<Record<Beat, string>> = {
  sofa: 'sits on the backstage sofa',
  pace: 'walks up and down the room',
  standNervous: 'stands still, fidgeting nervously',
  warmUp: 'does a few dance moves to warm up',
  atDoor: 'waits right by the door to the stage',
};

const CAMERA_MEANING: Readonly<Record<Camera, string>> = {
  roomWide: 'a wide view of the whole backstage room',
  closeAndSide: 'close on the singer, from the side',
  throughDoorway: 'looking in at the singer through a doorway',
  highCorner: 'from high up in a corner of the room',
  followBehind: 'following the singer from behind as they walk out',
  faceOn: 'facing the singer as they come through the door',
  deskWide: 'a wide view of the judges\' desk and the stage',
  overShoulder: 'from behind the singer, over their shoulder, onto the judges',
  fromAudience: 'from the audience seats',
  sideOn: 'from the side of the stage',
  stageFront: 'from the front of the stage',
  audienceView: 'from among the audience',
  judgesView: 'from behind the judges\' desk',
  wingsView: 'from the wings at the side of the stage',
};

/** Each moment: when it happens, and who may speak in it. */
const MOMENT_MEANING: Readonly<Record<MomentKind, string>> = {
  judgesChat:
    'the judges chat among themselves at their desk before the singer comes out (the singer is still backstage and not seen). Two to four judges speak; nobody else.',
  meeting: 'the singer has just walked on stage and meets the judges. Exactly one judge and the singer speak. Every show has it.',
  question: 'still before the song: one judge asks the singer a question and the singer answers. Exactly one judge and the singer speak.',
  discussion:
    'after the song and before the votes: the judges talk the performance over among themselves. Two to four judges speak; nobody votes or hints at a vote here.',
  verdicts:
    'every judge gives a critique and a yes-or-no vote; Ice, the head judge, opens the vote round and votes last; the singer thanks the judges at the end. All four judges and the singer speak. Every show has it.',
  closing:
    'a last word after the verdicts, to end the show: any of the judges, the singer and the narrator may speak (at least one of them).',
};

const OUTCOME_MEANING: Readonly<Record<Outcome, string>> = {
  fourYes: 'the singer goes through with four yes votes',
  threeOne: 'the singer goes through, three votes to one',
  notThisTime: 'the singer does not go through: every judge votes no',
};

const range = ([lo, hi]: readonly [number, number]) => (lo === hi ? `${lo}` : `${lo} to ${hi}`);

/** One plain line summing up a plan: its moments with their lengths, the narrator's angle, the backstage routine and
 *  the cameras. */
export function planSummary(plan: CastingPlan): string {
  return (
    `talk: ${plan.moments.map((m) => `${m.kind} (${m.length}, ${m.speakers.join('+')})`).join(', ')}; ` +
    `narrator angle: ${plan.narrator.angle}; ` +
    `backstage: ${plan.backstage.map((b) => `${b.beat} ${Math.round(b.share * 100)}%`).join(', ')}; ` +
    `cameras: backstage ${plan.cameras.backstage}, door ${plan.cameras.door}, ${plan.moments.map((m) => `${m.kind} ${m.camera}`).join(', ')}, performance ${plan.cameras.performance}`
  );
}

/** The director's instructions: the show, its people, the vocabulary and the limits, and the answer's shape. */
function instructions(): string {
  const order = [...MOMENT_KINDS.slice(0, 3), '(the song)', ...MOMENT_KINDS.slice(3)].join(', ');
  return [
    'You are the director of a short animated video made like a television talent show (a music audition programme). ' +
      'Before anything is written, you plan how this one show unfolds. You do not write any of the spoken words: writers do that later from your plan.',
    'How every show goes: a narrator, who is heard but never seen, talks over pictures of the singer waiting backstage; the singer walks through a door onto the stage; ' +
      'there is talk between the singer and a panel of four judges; the singer sings their song (the first part of it, up to the end of the first chorus); ' +
      'there is more talk, the judges vote yes or no, and the show ends. Every show has the same four judges and the same order of events, ' +
      'but each show should feel fresh: different talk, more or less of it, before or after the song, a different angle for the narrator, ' +
      'a different routine for the singer backstage, and the cameras filming from different places.',
    `The talk moments you can choose from, in the only order they can come in (each at most once; "(the song)" marks where the song is sung):\n` +
      MOMENT_KINDS.map((k) => `- ${k}: ${MOMENT_MEANING[k]}`).join('\n'),
    `Each moment has a length: ${MOMENT_LENGTHS.join(', ')}. The number of spoken turns that each length allows:\n` +
      MOMENT_KINDS.map((k) => `- ${k}: ${MOMENT_LENGTHS.map((l) => `${l} ${range(MOMENT_TURNS[k][l])}`).join(', ')}`).join('\n') +
      `\nThe number of spoken words each length is planned for: ${MOMENT_LENGTHS.map((l) => `${l} ${MOMENT_WORDS[l]}`).join(', ')}.`,
    `The narrator's angle backstage (choose one):\n${NARRATOR_ANGLES.map((a) => `- ${a}: ${NARRATOR_ANGLE_MEANING[a]}`).join('\n')}\n` +
      'Also say in a few words how the narrator opens (for example "with a question to the audience" or "with the singer\'s hometown"), ' +
      `and how many words the narrator speaks backstage (${range(BACKSTAGE_WORDS)}).`,
    `What the singer does backstage while the narrator talks, as one to four steps in order, each with its share of the time ` +
      `(shares are numbers above 0 that add up to 1; each step at most once; the walk to the stage door always comes last by itself and is not planned):\n` +
      BACKSTAGE_BEATS.map((b) => `- ${b}: the singer ${BEAT_MEANING[b]}`).join('\n'),
    'Camera styles: where the camera films from, chosen for each part of the show:\n' +
      `- backstage (one of ${CAMERA_STYLES.backstage.join(', ')}): ${CAMERA_STYLES.backstage.map((c) => `${c} is ${CAMERA_MEANING[c]}`).join('; ')}.\n` +
      `- the walk through the stage door (one of ${CAMERA_STYLES.door.join(', ')}): ${CAMERA_STYLES.door.map((c) => `${c} is ${CAMERA_MEANING[c]}`).join('; ')}.\n` +
      `- each talk moment, chosen for that moment on its own (one of ${CAMERA_STYLES.talk.join(', ')}): ${CAMERA_STYLES.talk.map((c) => `${c} is ${CAMERA_MEANING[c]}`).join('; ')}.\n` +
      `- the song (one of ${CAMERA_STYLES.performance.join(', ')}): ${CAMERA_STYLES.performance.map((c) => `${c} is ${CAMERA_MEANING[c]}`).join('; ')}.`,
    'The rules your plan must keep:\n' +
      `- The moments come in this order: ${order}. The meeting and the verdicts are in every show; the others are your choice. A show has 2 to 5 moments, so never all six: leave out at least one.\n` +
      '- Who speaks in each moment is as described above, each person named once. People are named by these ids: narrator, ice, nicky, love, bob, singer.\n' +
      `- The narrator speaks ${range(BACKSTAGE_WORDS)} words backstage. All the planned words together (the narrator's plus each moment's words by its length) ` +
      `come to ${range(SHOW_WORDS)}: the talk must never dwarf the song. Add up your plan's words before you answer: the narrator's ` +
      `words, plus ${MOMENT_LENGTHS.map((l) => `${MOMENT_WORDS[l]} for each ${l} moment`).join(', ')}. With many moments, most must be short.\n` +
      '- Nobody votes before the verdicts, and the show must lead to the outcome you are given, never contradict it.',
    'Answer with JSON only, in exactly this shape:\n' +
      '{"narrator": {"angle": "<a narrator angle>", "opening": "<a few words>", "words": <a whole number>}, ' +
      '"backstage": [{"beat": "<a backstage step>", "share": <a number>}], ' +
      '"moments": [{"kind": "<a moment>", "length": "<short, medium or long>", "speakers": ["<id>", ...], "purpose": "<what this moment is for, in a few words>", "camera": "<a talk camera style>"}], ' +
      '"cameras": {"backstage": "<a backstage camera style>", "door": "<a stage door camera style>", "performance": "<a song camera style>"}}',
  ].join('\n\n');
}

function showFacts(facts: CastingFacts, outcome: Outcome, votes: Readonly<Record<JudgeId, Vote>>, lastPlans: readonly CastingPlan[]): string {
  const quotes = facts.quotes.length > 0 ? ` Some of its words: ${facts.quotes.map((q) => `"${q}"`).join(' / ')}.` : ' The song has no words yet.';
  return [
    `The narrator: ${NARRATOR_PROFILE}`,
    `The four judges:\n${JUDGES.map((j) => `${j.name} (id ${j.id}): ${j.profile}`).join('\n\n')}`,
    `How the judges play together: ${JURY_DYNAMIC}\n\n${JURY_RULES}`,
    `The singer: called ${facts.singerName}.` +
      (facts.singerDescription ? ` What was written about the voice: "${facts.singerDescription}".` : '') +
      (facts.backstory ? ` Their back story, from the person who made them: "${facts.backstory}".` : ' No back story was given.'),
    `The song: "${facts.title}"${facts.genre ? `, ${facts.genre}` : ''}, ${facts.tempoWord}; its sections in order: ${facts.sections.join(', ')}.${quotes}`,
    `The outcome, chosen by the show's owner, which you must not change: ${OUTCOME_MEANING[outcome]}. ` +
      `The votes: ${JUDGES.map((j) => `${j.name} ${votes[j.id]}`).join(', ')}.`,
    lastPlans.length > 0
      ? `The owner's last ${lastPlans.length} shows, newest first, in short:\n${lastPlans.map((p, i) => `${i + 1}. ${planSummary(p)}`).join('\n')}\n` +
        'Make this show clearly different from them: do not repeat their run of moments and lengths, their narrator angles, their backstage routines or their camera styles.'
      : 'This is the owner\'s first show: any shape within the rules is fine.',
  ].join('\n\n');
}

/** Plans one show. `lastPlans`: the owner's latest shows' plans, newest first (at most five are shown). Throws naming the
 *  answer and every reason when the answer is not a plan that keeps the rules. */
export async function directShow(
  chat: ChatModel,
  facts: CastingFacts,
  outcome: Outcome,
  votes: Readonly<Record<JudgeId, Vote>>,
  lastPlans: readonly CastingPlan[],
  signal: AbortSignal,
): Promise<CastingPlan> {
  if (signal.aborted) throw new CancelledError();
  const messages: ChatMessage[] = [
    { role: 'system', content: instructions() },
    { role: 'user', content: `${showFacts(facts, outcome, votes, lastPlans.slice(0, LAST_PLANS))}\n\nPlan this show.` },
  ];
  const first = await chat.complete(messages, { thinking: false });
  if (signal.aborted) throw new CancelledError();
  const tried = readPlan(first);
  if ('plan' in tried) return tried.plan;
  // One correction: the model is told exactly what broke the rules and answers again. A second broken plan fails the
  // script, quoting both answers.
  const again = await chat.complete(
    [
      ...messages,
      { role: 'assistant', content: first },
      { role: 'user', content: `Your plan breaks these rules: ${tried.reasons.join('; ')}. Answer again with a corrected plan that keeps every rule, JSON only.` },
    ],
    { thinking: false },
  );
  if (signal.aborted) throw new CancelledError();
  const second = readPlan(again);
  if ('plan' in second) return second.plan;
  throw new Error(
    `casting director: the plan still breaks the show's rules after one correction (${second.reasons.join('; ')}): ${again} ` +
      `(first answer, which broke them with: ${tried.reasons.join('; ')}: ${first})`,
  );
}

/** The plan in an answer, or every reason it is not a plan that keeps the rules. */
function readPlan(answer: string): { plan: CastingPlan } | { reasons: string[] } {
  let json: unknown;
  try {
    json = JSON.parse(answer);
  } catch {
    return { reasons: ['the answer is not JSON'] };
  }
  const parsed = CastingPlanSchema.safeParse(json);
  if (!parsed.success) return { reasons: parsed.error.issues.map((i) => `${i.path.join('.') || 'the plan'}: ${i.message}`) };
  const problems = checkCastingPlan(parsed.data);
  return problems.length > 0 ? { reasons: problems } : { plan: parsed.data };
}

/** How many of the owner's last plans the director sees. */
export const LAST_PLANS = 5;

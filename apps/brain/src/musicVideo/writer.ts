// The music video writer (docs/superpowers/specs/2026-11-29-music-video-shot-list-design.md, "DeepSeek writes the
// shot list"): first a treatment of the whole song (per section: now or a memory, the setting, what happens, and the
// name in the phone's chat), then, one call per section to be filmed, its shots and phone events, chosen only from
// what the video engine can film (its SHOT_VOCABULARY). The answers are checked with the engine's own schema and
// checks; nothing is repaired: an answer that is not what was asked for fails, quoting it.

import { ACTING, checkShotList, ROLES, SHOT_VOCABULARY, ShotListSchema, type RoleId, type ShotList } from '@casperaki/video';
import { z } from 'zod';
import { FOUR_FOUR } from '@casperaki/song-schema';

import type { ChatMessage, ChatModel } from '../llm/chatModel.js';
import type { MusicVideoFacts, MusicVideoSection } from './facts.js';

export class MusicVideoWriterError extends Error {}

export interface Treatment {
  readonly contact: string;
  readonly sections: readonly { name: string; time: 'now' | 'memory'; setting: string; happens: string }[];
}

const TreatmentSchema = z
  .object({
    contact: z.string().min(1),
    sections: z.array(z.object({ name: z.string().min(1), time: z.enum(['now', 'memory']), setting: z.string().min(1), happens: z.string().min(1) })),
  })
  .strict();

const SectionAnswerSchema = z.object({ shots: z.array(z.unknown()).min(1), phone: z.array(z.unknown()).optional() }).strict();

function parseJson(answer: string, what: string): unknown {
  try {
    return JSON.parse(answer);
  } catch {
    throw new MusicVideoWriterError(`music video writer: ${what}: the answer is not JSON: ${answer.slice(0, 300)}`);
  }
}

const list = (items: readonly { id: string; description: string }[]) => items.map((i) => `- ${i.id}: ${i.description}`).join('\n');

function songText(facts: MusicVideoFacts): string {
  const parts = facts.sections.map((s) => {
    const sung = s.lines.length ? s.lines.map((l) => `    "${l.text}"`).join('\n') : '    (no sung words)';
    const rap = s.rapLines.length ? `\n  Rapped lines:\n${s.rapLines.map((l) => `    "${l}"`).join('\n')}` : '';
    return `- ${s.name} (${s.bars} bars, ${s.seconds} seconds)\n  Sung lines:\n${sung}${rap}`;
  });
  return `The song "${facts.title}" (${facts.genre ? `${facts.genre}, ` : ''}${facts.bpm} beats per minute, ${facts.beatsPerBar} beats in a bar${facts.timeSignature === FOUR_FOUR ? '' : `, in ${facts.timeSignature} time`}). Its sections, in order:\n${parts.join('\n')}`;
}

const TREATMENT_SYSTEM = [
  'You are the director of a pop music video, writing its treatment: the story the video tells, section by section.',
  'Read the lyrics closely: they tell a story. A section can show the present ("now") or a memory of the past ("memory").',
  'For a pop song whose verses remember how a relationship happened and whose chorus is about the present, the verses are memories and the choruses are the present.',
  'The present-day choruses are pure high-energy performance: the singer with backup dancers, dancing and singing, with no props. Any story with her phone (messages, blocking, checking) belongs to the other sections.',
  'A rapped section (one with rapped lines) is performed by a guest rapper alone on a dark, rainy city street at night, rapping straight to the camera, with no singer and no dancers.',
  'Also give the name of the other person as it would show at the top of a chat on the singer\'s phone (a short first name).',
  'Answer with JSON only, no other text: {"contact": "<name>", "sections": [{"name": "<the section name exactly as given>", "time": "now" or "memory", "setting": "<one sentence: where it happens>", "happens": "<one or two sentences: what we see>"}]}, one entry for every section, in the order given.',
].join('\n');

/** What a performance section (a chorus: all dancing and singing, owner 2026-11-29: "in the chorus we focus on the
 *  dancing") may use: no phone, no close-up onto the phone, no shot from behind past someone's head ("remove the shot
 *  from back from the chorus"). */
const PERFORMANCE_ACTIONS = new Set(['sing', 'dance', 'idle', 'rap', 'slowDance']);
const PERFORMANCE_FRAMINGS_LEFT_OUT = new Set(['closeHands', 'overShoulder']);
/** The sets a performance section is filmed on: the neon set, the one lit for the film's bloom and blur (the dance
 *  floor's concert stage burned out white under it, 2026-11-29). */
const PERFORMANCE_SETS = new Set(['neonChorus']);
/** Where a rapped section is filmed: the rapper alone on the rainy night street (owner 2026-11-29: "a street scene,
 *  dark, no background dancers"). */
const RAP_SETS = new Set(['nightStreet']);
/** The effects of a rap only (owner 2026-11-29, the rap's editorial ideas). */
const RAP_EFFECTS = new Set(['slowMotion', 'monoGlitch', 'crashZoom', 'shake']);
/** Where the backup dancers stand in a rap: right beside him (owner 2026-11-29: "like they're really next to him"). */
const RAP_DANCER_MARKS = new Set(['besideLeft', 'besideRight']);
/** A rap has at most this many glitches (black and white, shakes, flashes) and this many wide or high shots (owner
 *  2026-11-29: "too much color glitch - appears too often", "stay a bit closer to the faces"). */
const RAP_MAX_GLITCHES = 4;
const RAP_MAX_FAR = 3;
/** What the prompt asks for, below the limits (DeepSeek miscounts: it wrote 4 glitches three times when asked for at
 *  most 3). */
const RAP_ASK_GLITCHES = 2;
const RAP_ASK_FAR = 3;

/** A memory section (2026-11-29 design: verses are memories, acted, intercut with her singing): where it may happen,
 *  what the two may do, who is in it. */
const MEMORY_SETS = new Set(['cornerStore', 'livingRoom', 'bedroom', 'nightStreet']);
const MEMORY_ACTIONS = new Set<string>([...ACTING, 'sing', 'idle']);
const MEMORY_ROLES = new Set(['singer', 'loveInterest']);
const SEATED = new Set(['sit', 'sitTalk', 'sitLaugh']);
const SEAT_MARKS = new Set(['front', 'besideLeft', 'besideRight']);

function memorySystem(): string {
  const roles = SHOT_VOCABULARY.roles.filter((r) => MEMORY_ROLES.has(r.id));
  return [
    'You are the director of a pop music video, writing the shot list of one section: shot by shot, where it happens, who is in it, what each person does and how the camera films it.',
    'This section is a memory: the story of this part of the song, acted out by the singer and the love interest (the acting actions below), on the set that fits what happens. Intercut a few shots of the singer singing straight to camera alone in the same place (action "sing"), on the key lines. The feeling is warm and tender: a new shot every two beats to a bar, slow gentle camera moves, close-ups of their faces and of the two of them together, over the shoulder from one to the other. No effects. Nobody else is in it.',
    'Times are bars and beats counted from the start of this section: bar 0 is its first bar, beats are 0 to 3 in a bar (a beat may be 0.25, 0.5 or 0.75). There is no beat 4: a shot that runs to the end of a bar ends at the next bar, beat 0.',
    'Rules (an answer breaking one is thrown away):',
    '- The shots follow each other with no gap and no overlap: the first starts at bar 0 beat 0, each starts where the one before ends, the last ends at the end of the section (the bar after its last bar, beat 0).',
    '- Everyone in a shot stands on a different mark; the two usually stand close (front and besideLeft or besideRight). The person the camera films ("on") is in that shot.',
    '- Sitting actions (sit, sitTalk, sitLaugh) only in the living room, on the marks front, besideLeft or besideRight (the couch). Lying (lie) only in the bedroom, on the front mark (the mattress).',
    '- "camera" is either an object {"framing", "on", "move"} or the word "auto" to let the cinematographer choose.',
    'The sets (where a shot happens):',
    list(SHOT_VOCABULARY.sets.filter((x) => MEMORY_SETS.has(x.id))),
    'The people (use only these):',
    list(roles),
    'The marks (where someone stands):',
    list(SHOT_VOCABULARY.marks),
    'The actions (what someone does):',
    list(SHOT_VOCABULARY.actions.filter((a) => MEMORY_ACTIONS.has(a.id))),
    'The framings (what the camera shows):',
    list(SHOT_VOCABULARY.framings.filter((f) => f.id !== 'closeHands')),
    'The camera moves (during a shot):',
    list(SHOT_VOCABULARY.moves),
    'Answer with JSON only, no other text: {"shots": [{"from": {"bar": 0, "beat": 0}, "to": {"bar": 1, "beat": 0}, "set": "<set>", "cast": [{"who": "<person>", "mark": "<mark>", "action": "<action>"}], "camera": {"framing": "<framing>", "on": "<person>", "move": "<move>"}}]}.',
  ].join('\n');
}

function shotSystem(dancers: number, performance: boolean, rapper: boolean, rapped: boolean): string {
  const roles = [...SHOT_VOCABULARY.roles.slice(0, 1 + dancers), ...(rapper ? SHOT_VOCABULARY.roles.filter((r) => r.id === 'rapper') : [])];
  // Rapping only where the song is rapped.
  const allowed = performance ? (rapped ? RAP_SETS : PERFORMANCE_SETS) : undefined;
  const sets = allowed ? SHOT_VOCABULARY.sets.filter((x) => allowed.has(x.id)) : SHOT_VOCABULARY.sets;
  // Rapping, and dancing slowly in the background, only where the song is rapped.
  const actions = (performance ? SHOT_VOCABULARY.actions.filter((a) => PERFORMANCE_ACTIONS.has(a.id)) : SHOT_VOCABULARY.actions).filter((a) => rapped || (a.id !== 'rap' && a.id !== 'slowDance'));
  // Slow motion and the black-and-white glitch only in a rap (owner 2026-11-29, the rap's editorial ideas).
  // Never slow motion: the cinematographer puts it where the rap pauses (owner 2026-11-29: "the slow mo doesn't fit").
  const effects = SHOT_VOCABULARY.effects.filter((e) => e.id !== 'slowMotion' && (rapped || !RAP_EFFECTS.has(e.id)));
  const framings = performance ? SHOT_VOCABULARY.framings.filter((f) => !PERFORMANCE_FRAMINGS_LEFT_OUT.has(f.id)) : SHOT_VOCABULARY.framings;
  return [
    'You are the director of a pop music video, writing the shot list of one section: shot by shot, where it happens, who is in it, what each person does and how the camera films it.',
    ...(performance && rapped
      ? [
          `This section is rapped, on the night street: the rapper raps (action "rap") on the front mark, filmed from every angle with the same quick cuts. No singer.${dancers > 0 ? ' The backup dancers dance in an exaggerated, sultry way right beside him (marks besideLeft and besideRight, nowhere else), action "slowDance", in many shots, with quick cuts to them.' : ''} Make it wild: a new shot on nearly every beat (most shots one beat long), crash zooms often (effect "crashZoom" on many cuts), big fast camera moves, low angles. Stay close on the faces: mostly face close-ups, full-face shots, medium and low shots, at most ${RAP_ASK_FAR} wide or high shots in the section. Use glitches rarely: at most ${RAP_ASK_GLITCHES} shots in the whole section with a black-and-white glitch (effect "monoGlitch") or a camera shake (effect "shake"), counted together. Nobody holds a phone or any other prop.`,
        ]
      : performance
        ? [`This section is pure performance: everyone dances, the singer sings and dances; nobody holds a phone or any other prop.${rapper ? ' Nobody raps here; the rapper may dance in it or be left out.' : ''}`]
        : []),
    'The style is a modern MTV pop video: very frequent cuts (a new shot every beat or two), slow, gentle camera movements in between (a slow push in, a slow drift, sometimes holding still), close-ups of the face and the hands, quick cuts to each of the backup dancers in turn (every backup dancer gets several close or medium shots of their own in each chorus, not only the singer), wide shots of everyone dancing, strobes and flashes only on the big moments.',
    'Times are bars and beats counted from the start of this section: bar 0 is its first bar, beats are 0 to 3 in a bar (a beat may be 0.25, 0.5 or 0.75 for an off-beat cut). There is no beat 4: a shot that runs to the end of a bar ends at the next bar, beat 0 (bar 3, beat 3 plus one beat is bar 4, beat 0).',
    'Rules (an answer breaking one is thrown away):',
    '- The shots follow each other with no gap and no overlap: the first starts at bar 0 beat 0, each starts where the one before ends, the last ends at the end of the section (the bar after its last bar, beat 0).',
    '- Cut on a beat (often on every beat or every second beat), and where a sung line starts. Use at least five different framings in the section and never the same framing twice in a row. Most shots are one or two beats long; a few may last a bar (a slow-motion shot lasts longer).',
    '- Everyone in a shot stands on a different mark. The person the camera films ("on") is in that shot.',
    ...(performance ? [] : ['- closeHands only on someone whose action is "phone" (it is seen from their own eyes).']),
    '- "camera" is either an object {"framing", "on", "move"} or the word "auto" to let the cinematographer choose (it cuts every beat or two with varied framings and slow moves).',
    'The sets (where a shot happens):',
    list(sets),
    'The people (use only these):',
    list(roles),
    'The marks (where someone stands):',
    list(SHOT_VOCABULARY.marks),
    'The actions (what someone does):',
    list(actions),
    'The framings (what the camera shows):',
    list(framings),
    'The camera moves (during a shot):',
    list(SHOT_VOCABULARY.moves),
    'The effects (optional, per shot):',
    list(effects),
    ...(performance
      ? ['Answer with JSON only, no other text: {"shots": [{"from": {"bar": 0, "beat": 0}, "to": {"bar": 1, "beat": 0}, "set": "<set>", "cast": [{"who": "<person>", "mark": "<mark>", "action": "<action>"}], "camera": {"framing": "<framing>", "on": "<person>", "move": "<move>"}, "effects": ["<effect>"]}]}.']
      : [
          'The phone screen: events in the chat on the singer\'s phone, at the bar and beat they happen (only while someone holds the phone):',
          list(SHOT_VOCABULARY.phoneEvents),
          'Answer with JSON only, no other text: {"shots": [{"from": {"bar": 0, "beat": 0}, "to": {"bar": 1, "beat": 0}, "set": "<set>", "cast": [{"who": "<person>", "mark": "<mark>", "action": "<action>"}], "camera": {"framing": "<framing>", "on": "<person>", "move": "<move>"}, "effects": ["<effect>"]}], "phone": [{"at": {"bar": 0, "beat": 0}, "kind": "<event>", "text": "<only for send and receive>"}]}.',
        ]),
  ].join('\n');
}

function sectionUser(facts: MusicVideoFacts, treatment: Treatment, s: MusicVideoSection): string {
  const story = treatment.sections.map((t) => `- ${t.name} (${t.time}): ${t.setting} ${t.happens}`).join('\n');
  const lines = s.lines.length ? s.lines.map((l) => `- bar ${l.bar}, beat ${l.beat}: "${l.text}"`).join('\n') : '- (no sung words)';
  return [
    `The video's story, section by section:\n${story}`,
    `The name in the phone's chat: ${treatment.contact}.`,
    `THE SECTION: ${s.name} — ${s.bars} bars (bar 0 to bar ${s.bars - 1}; the last shot ends at bar ${s.bars}, beat 0), ${s.seconds} seconds, at ${facts.bpm} beats per minute.`,
    `Its sung lines, where each starts:\n${lines}`,
    s.rapLines.length ? `Its rapped lines:\n${s.rapLines.map((l) => `- "${l}"`).join('\n')}` : '',
    'Write the shot list of this section.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Moves a bar and beat from the section's own count to the song's. */
const shift = (at: unknown, by: number): unknown => (at && typeof at === 'object' && 'bar' in at ? { ...(at as object), bar: (at as { bar: number }).bar + by } : at);

export async function writeShotList(model: ChatModel, facts: MusicVideoFacts, o: { filmSections: (s: MusicVideoSection) => boolean; performanceSections: (s: MusicVideoSection) => boolean; dancers: number }): Promise<{ treatment: Treatment; shotList: ShotList; rapper: boolean; loveInterest: boolean }> {
  if (!(Number.isInteger(o.dancers) && o.dancers >= 0 && o.dancers <= 4)) throw new Error(`writeShotList: dancers must be 0 to 4, got ${o.dancers}`);
  const filmed = facts.sections.filter((s) => o.filmSections(s));
  // A rapper is in the video when a filmed section is rapped.
  const rapper = filmed.some((s) => s.rapped === true);
  if (filmed.length === 0) throw new Error('writeShotList: no section of the song is to be filmed');
  const storyMessages: ChatMessage[] = [
    { role: 'system', content: TREATMENT_SYSTEM },
    { role: 'user', content: songText(facts) },
  ];
  const storyAnswer = await model.complete(storyMessages, { thinking: true });
  const t = TreatmentSchema.safeParse(parseJson(storyAnswer, 'the treatment'));
  if (!t.success) throw new MusicVideoWriterError(`music video writer: the treatment is not the JSON asked for (${t.error.issues[0]!.path.join('.')}: ${t.error.issues[0]!.message}): ${storyAnswer.slice(0, 300)}`);
  const treatment = t.data;
  const names = facts.sections.map((s) => s.name);
  if (treatment.sections.length !== names.length || treatment.sections.some((s, i) => s.name !== names[i])) {
    throw new MusicVideoWriterError(`music video writer: the treatment must have one entry per section, in order (${names.join(', ')}); it has ${treatment.sections.map((s) => s.name).join(', ')}: ${storyAnswer.slice(0, 300)}`);
  }

  // A memory: a filmed section the story remembers (not a chorus or a rap, which are performed).
  const isMemory = (s: MusicVideoSection) => !o.performanceSections(s) && treatment.sections.find((x) => x.name === s.name)!.time === 'memory';
  const loveInterest = filmed.some(isMemory);
  const roles = [...ROLES.slice(0, 1 + o.dancers), ...(rapper ? ['rapper'] : []), ...(loveInterest ? ['loveInterest'] : [])] as RoleId[];
  const shots: unknown[] = [];
  const events: unknown[] = [];
  for (const s of filmed) {
    const memory = isMemory(s);
    // The sections that are neither a memory nor a chorus or rap (the intro, a bridge, the outro) are performed.
    const performance = !memory;
    const rapped = s.rapped === true;
    const answer = await model.complete(
      [
        { role: 'system', content: memory ? memorySystem() : shotSystem(o.dancers, performance, rapper, rapped) },
        { role: 'user', content: sectionUser(facts, treatment, s) },
      ],
      { thinking: false },
    );
    const a = SectionAnswerSchema.safeParse(parseJson(answer, `the shots of ${s.name}`));
    if (!a.success) throw new MusicVideoWriterError(`music video writer: the shots of ${s.name} are not the JSON asked for (${a.error.issues[0]!.path.join('.')}: ${a.error.issues[0]!.message}): ${answer.slice(0, 300)}`);
    const own = a.data.shots.map((x) => (x && typeof x === 'object' ? { ...(x as object), from: shift((x as { from?: unknown }).from, s.fromBar), to: shift((x as { to?: unknown }).to, s.fromBar) } : x));
    const ownEvents = (a.data.phone ?? []).map((e) => (e && typeof e === 'object' ? { ...(e as object), at: shift((e as { at?: unknown }).at, s.fromBar) } : e));
    const parsed = ShotListSchema.safeParse({ shots: own, phone: { contact: treatment.contact, events: ownEvents } });
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      throw new MusicVideoWriterError(`music video writer: the shots of ${s.name} break the shot list's form (${issue.path.join('.')}: ${issue.message}): ${answer.slice(0, 400)}`);
    }
    try {
      checkShotList(parsed.data, { beatsPerBar: facts.beatsPerBar, span: { fromBar: s.fromBar, toBar: s.toBar }, boundRoles: roles });
    } catch (err) {
      throw new MusicVideoWriterError(`music video writer: the shots of ${s.name} break a rule (${(err as Error).message}; bars counted from the song's start): ${answer.slice(0, 400)}`);
    }
    const cast = parsed.data.shots.flatMap((x) => x.cast);
    if (memory) {
      const where = (x: { from: { bar: number } }) => `bar ${x.from.bar}`;
      for (const x of parsed.data.shots) {
        if (!MEMORY_SETS.has(x.set)) throw new MusicVideoWriterError(`music video writer: ${s.name} is a memory, but a shot (${where(x)}) is on the set ${x.set}: ${answer.slice(0, 400)}`);
        if (x.effects?.length) throw new MusicVideoWriterError(`music video writer: ${s.name} is a memory (no effects), but a shot (${where(x)}) has ${x.effects.join(', ')}: ${answer.slice(0, 400)}`);
        for (const c of x.cast) {
          if (!MEMORY_ROLES.has(c.who)) throw new MusicVideoWriterError(`music video writer: ${s.name} is a memory (the singer and the love interest only), but a shot (${where(x)}) has the ${c.who}: ${answer.slice(0, 400)}`);
          if (!MEMORY_ACTIONS.has(c.action)) throw new MusicVideoWriterError(`music video writer: ${s.name} is a memory, but ${c.who} is "${c.action}" (${where(x)}): ${answer.slice(0, 400)}`);
          if (SEATED.has(c.action) && (x.set !== 'livingRoom' || !SEAT_MARKS.has(c.mark))) throw new MusicVideoWriterError(`music video writer: ${c.who} is "${c.action}" (${where(x)}), but sitting is only on the living room couch (front, besideLeft, besideRight): ${answer.slice(0, 400)}`);
          if (c.action === 'lie' && (x.set !== 'bedroom' || c.mark !== 'front')) throw new MusicVideoWriterError(`music video writer: ${c.who} is "lie" (${where(x)}), but lying is only on the bedroom mattress, the front mark: ${answer.slice(0, 400)}`);
        }
      }
      // Marked a memory: the warm, faded look and the gentle cutting.
      shots.push(...parsed.data.shots.map((x) => ({ ...x, look: 'memory' as const })));
      continue;
    }
    const rapEffect = rapped ? undefined : parsed.data.shots.flatMap((x) => x.effects ?? []).find((e) => RAP_EFFECTS.has(e));
    if (rapEffect) throw new MusicVideoWriterError(`music video writer: ${s.name} is not rapped, but its shots have the effect "${rapEffect}": ${answer.slice(0, 400)}`);
    // Slow motion is the cinematographer's (where the rap pauses), never written.
    const slowShot = parsed.data.shots.find((x) => x.effects?.includes('slowMotion'));
    if (slowShot) throw new MusicVideoWriterError(`music video writer: ${s.name} has a slow motion shot (bar ${slowShot.from.bar}); slow motion is placed automatically where the rap pauses: ${answer.slice(0, 400)}`);
    if (!rapped && cast.some((c) => c.action === 'rap')) throw new MusicVideoWriterError(`music video writer: ${s.name} is not rapped, but its shots have someone "rap": ${answer.slice(0, 400)}`);
    // In a rap: the rapper, and the backup dancers only dancing slowly at the back.
    const other = cast.find((c) => c.who !== 'rapper' && !(/^dancer/u.test(c.who) && c.action === 'slowDance' && RAP_DANCER_MARKS.has(c.mark)));
    if (rapped && other) throw new MusicVideoWriterError(`music video writer: ${s.name} is rapped (the rapper, and backup dancers only dancing slowly at the back), but its shots have the ${other.who} "${other.action}" on ${other.mark}: ${answer.slice(0, 400)}`);
    if (rapped) {
      const glitches = parsed.data.shots.filter((x) => (x.effects ?? []).some((e) => e === 'monoGlitch' || e === 'shake')).length;
      if (glitches > RAP_MAX_GLITCHES) throw new MusicVideoWriterError(`music video writer: ${s.name} has ${glitches} shots with a glitch (black and white or shake), at most ${RAP_MAX_GLITCHES}: ${answer.slice(0, 400)}`);
      const far = parsed.data.shots.filter((x) => x.camera !== 'auto' && (x.camera.framing === 'wide' || x.camera.framing === 'high')).length;
      if (far > RAP_MAX_FAR) throw new MusicVideoWriterError(`music video writer: ${s.name} has ${far} wide or high shots, at most ${RAP_MAX_FAR} (stay close on the faces): ${answer.slice(0, 400)}`);
    }
    if (performance) {
      const prop = parsed.data.shots.flatMap((x) => x.cast).find((c) => !PERFORMANCE_ACTIONS.has(c.action));
      const hands = parsed.data.shots.find((x) => x.camera !== 'auto' && PERFORMANCE_FRAMINGS_LEFT_OUT.has(x.camera.framing));
      const elsewhere = parsed.data.shots.find((x) => !(rapped ? RAP_SETS : PERFORMANCE_SETS).has(x.set));
      if (prop || hands || elsewhere || (parsed.data.phone?.events.length ?? 0) > 0) {
        const what = prop ? `${prop.who} is "${prop.action}"` : hands && hands.camera !== 'auto' ? `a ${hands.camera.framing} camera` : elsewhere ? `the set ${elsewhere.set}` : 'phone events';
        throw new MusicVideoWriterError(`music video writer: ${s.name} is all dancing and singing, but its shots have ${what}: ${answer.slice(0, 400)}`);
      }
    }
    shots.push(...parsed.data.shots);
    events.push(...(parsed.data.phone?.events ?? []));
  }
  return { treatment, shotList: ShotListSchema.parse({ shots, phone: { contact: treatment.contact, events } }), rapper, loveInterest };
}

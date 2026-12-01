// Add vocal FX: effect cues from the language model reading the lyrics (docs/superpowers/specs/2026-11-29-vocal-fx-design.md
// §4). The model reads every sung line and suggests a few effects whose sound fits the words' meaning. Its JSON answer
// is checked; a wrong one goes back to it with what is wrong, and after MAX_ROUNDS wrong answers the task fails.
// The prompt is plain English for the model (owner's rule). Whether a cue fits the melody is checked later
// (moments.ts fitsMelody), and a cue that does not is dropped and named.

import type { VocalFxEffect } from '@casperaki/song-schema';
import { z } from 'zod';

import { sectionLabel } from '../ace/aceLayerTask.js';
import type { ChatMessage, ChatModel } from '../llm/chatModel.js';
import { beatRepeatWords, fitsMelody, LINE_EFFECTS, lineWords, MAX_DROPOUTS, MAX_ECHO_WORDS, MAX_ON, RAP_EFFECTS, RAP_ONLY_EFFECTS, SUGGESTED_EFFECTS, type Candidate, type Line } from './moments.js';

export const MAX_ROUNDS = 3;
/** The most cues the model may give. */
export const MAX_CUES = MAX_ON;

/** What each effect the model may suggest (SUGGESTED_EFFECTS: not the in-word stutter, owner 2026-11-29) sounds like
 *  and the words it suits. */
const EFFECT_HELP: Partial<Record<VocalFxEffect, string>> = {
  hardTune: 'every sung moment snapped to the melody\'s notes with instant jumps between them: the robotic Cher / T-Pain sound. Each note is held perfectly flat and the voice leaps to the next note with no slide, even at the ends of the phrases. On a whole line, and heard best on a line whose tune moves between several notes. Suits lines about robots, machines, electricity, computers, screens, being numb, cold or artificial.',
  delayThrow: 'the word repeats a few times as a fading echo after it is sung. On the last word of a line, with a pause after it. Suits words like "echo", "again", "calling", "away", "gone", names being called out.',
  stutter: 'a lead-in stutter: the start of the word is repeated quickly a few times in the beat just before the word is sung ("C-C-C-Casper", "g-g-g-go"), like a DJ scratch. On a short word that starts a line after a pause, best the first word of a chorus. Suits a name, or short punchy words like "go", "stop", "now", "break".',
  pingPongStutter: 'a ping-pong stutter: the start of a word bounced quickly between the left and right speakers, for a word worth punching. The first moment of the word is played four times in the beat just before the word is sung, jumping from the left speaker to the right and back. On a short word that starts a line after a pause, best the first word of a chorus.',
  telephone: 'the whole line sounds thin and crackly, as if heard through a phone or an old radio. On a whole line. Suits lines about phones, calls, radios, messages, voices from far away, memories.',
  underwater: 'the whole line sounds muffled and dark, as if heard underwater or through a wall. On a whole line. Suits lines about water, drowning, sinking, dreams, "far away", "in my head", being lost.',
  reverseSwell: 'a ghostly reversed echo rises up into the word, like a breath sucked in. On the first word of a line that starts on the first beat of a bar. Suits a big entrance: the first word of a chorus, words like "rise", "here", "now", "wake".',
  tapeStop: 'the speed and pitch of the voice wind down to a stop, like a record or tape losing power. On a word that ends a line, with a pause after it. Suits a word that hangs or drops away, like "yet", "gone", "down", "falling", "stop".',
  echo: 'the last word or last few words of the line are sung again in the pause after it, quieter and thinner, like a second voice answering from the side. On the last word of a line, with a pause after it. Suits a hook, or a question worth answering.',
  syllableDelay: 'only the last syllable of the line\'s last word repeats a few times as a fading echo after it is sung ("a-way-way-way"). On the last word of a line when that word has two or more syllables, with a pause after it. Suits the same words as the whole-word echo, when the end of the word is the part worth hearing again.',
  reverbBloom: 'the words swell into a big, bright hall while they are sung and ring on briefly after them, fading away before the next words. On one or more words anywhere in a line. Suits the title of the song, or words that should feel huge, like "forever", "heaven", "everything".',
  reverbThrow: 'the word rings on into a big, bright hall after it is sung, and the ring fades away slowly, even under the next line. On the last word of a line, with a pause after it. Suits a word that drifts or fades, like "away", "gone", "forever".',
  rhymeStack: 'a rhyme stack: the last word of a rapped line is doubled by two extra voices, one in the left speaker and one in the right, each a split second late and very slightly out of tune with the other, so the rhyme lands wider and thicker. On the last word of a rapped line only, best the rhyme that closes a pair of rhyming lines.',
  lowDouble: 'a low double: a copy of the word an octave lower is added under the voice, in the middle, like a deep second voice on that one word, so it hits harder. On one word of a rapped line: a punchline or hook word, the word the line is built to land on.',
  beatRepeat: 'a beat repeat: the last half bar of a verse\'s rap is chopped into a fast stutter, its first moment repeated on every sixteenth note like a drum roll and fading at the very end, so the rap rolls into the pre-chorus or chorus. Only at the end of a verse\'s rap that comes just before a pre-chorus or chorus; name the last word of that verse\'s last rapped line.',
  dropout: 'a dropout: the whole band drops out under the last word before the chorus, so the chorus hits harder. The instruments go silent from that word until the chorus starts, and the voices carry on alone. On the last word of the last line just before a chorus (sung or rapped), when the word ends a little before the chorus. At most one in the whole song.',
};

function helpOf(e: VocalFxEffect): string {
  const help = EFFECT_HELP[e];
  if (help === undefined) throw new Error(`Add vocal FX: the effect "${e}" is suggested but has no description for the language model`);
  return help;
}

const AnswerSchema = z.object({
  cues: z.array(
    z.object({
      section: z.string(),
      line: z.number().int(),
      word: z.string(),
      effect: z.string(),
      reason: z.string().trim().min(1),
      echoWords: z.unknown().optional(),
    }),
  ),
});

/** A line's part of the song as the model reads it: "Verse 2", or "Verse 2 (rap)" for a rap line. */
const partOf = (l: Pick<Line, 'segment' | 'rap'>) => `${sectionLabel(l.segment)}${l.rap !== undefined ? ' (rap)' : ''}`;

const norm = (w: string) => w.toLowerCase().replace(/[‘’`]/gu, "'").replace(/[^a-z0-9']/gu, '');

/** The effects the model is offered: every suggested effect, but the rap's own (RAP_ONLY_EFFECTS) only when the song
 *  has rap lines. */
const offeredEffects = (lines: readonly Line[]): readonly VocalFxEffect[] =>
  lines.some((l) => l.rap !== undefined) ? SUGGESTED_EFFECTS : SUGGESTED_EFFECTS.filter((e) => !RAP_ONLY_EFFECTS.includes(e));

function brief(lines: readonly Line[], title: string): string {
  const sung = lines.map((l) => `- ${partOf(l)}, line ${l.index + 1}: ${l.text}`);
  const rapped = lines.some((l) => l.rap !== undefined);
  const offered = offeredEffects(lines);
  const notOnRap = SUGGESTED_EFFECTS.filter((e) => !RAP_EFFECTS.includes(e));
  return [
    `Here are the ${rapped ? 'sung and rapped' : 'sung'} lines of a pop song called "${title}", in order. Each line is named by its part of the song (verse, chorus and so on) and its line number in that part.`,
    ...sung,
    ...(rapped
      ? [
          `The lines marked (rap) are rapped, not sung, and can take only these effects: ${RAP_EFFECTS.map((e) => `"${e}"`).join(', ')}.`,
          `These effects do not apply to the rap lines: ${notOnRap.map((e) => `"${e}"`).join(', ')}.`,
          `These effects go only on the rap lines: ${RAP_ONLY_EFFECTS.map((e) => `"${e}"`).join(', ')}.`,
        ]
      : []),
    '',
    'A music producer wants to add a few vocal effects to the lead singer\'s voice, on the moments where the sound of the effect matches what the words mean ("word painting"). These are the effects, each with the name to use in your answer:',
    ...offered.map((e) => `- "${e}": ${helpOf(e)}`),
    '',
    `Choose at most ${MAX_CUES} moments in the whole song, the best ones first. Most lines should get no effect at all: an effect only belongs where the words really call for it, and fewer good moments are better than many. If no line calls for an effect, give an empty list.`,
    'For each moment give:',
    `- "section": the part of the song, written exactly as above (for example "Chorus 1"${rapped ? ', or "Verse 2 (rap)" for a rapped line' : ''});`,
    '- "line": the line number in that part, as above;',
    `- "word": one word of that line, copied exactly as it is written there (for an effect on a whole line, the word that suggested it; for an "echo", the last word of the line; for a "syllableDelay", the last word of the line, which must have two or more syllables; for a "dropout", the last word of the last line before a chorus${rapped ? '; for a "rhymeStack", the last word of the rapped line; for a "beatRepeat", the last word of the verse\'s last rapped line' : ''});`,
    `- "effect": one of the effect names above (${offered.map((e) => `"${e}"`).join(', ')});`,
    '- "reason": one short sentence saying why this effect suits these words;',
    `- "echoWords": only for an "echo", and then always: the most of the line's last words the echo may repeat, a whole number from 1 to ${MAX_ECHO_WORDS} (1 for a short answer such as "yet", 2 or 3 for a hook or a question). The echo repeats as many of them as fit in the pause. Leave "echoWords" out for every other effect.`,
    `Answer with JSON only, in this form: ${JSON.stringify({
      cues: [
        { section: 'Chorus 1', line: 2, word: 'echo', effect: 'delayThrow', reason: 'The echo repeats the word "echo".' },
        { section: 'Chorus 1', line: 3, word: 'me', effect: 'echo', reason: 'A second voice answers "call me".', echoWords: 2 },
      ],
    })}`,
  ].join('\n');
}

/** The candidates of an answer, or what is wrong with it (for the model). */
function parse(text: string, lines: readonly Line[], bpm: number): Candidate[] | string {
  let raw: unknown;
  try {
    raw = JSON.parse(text.trim().replace(/^```(?:json)?\s*/u, '').replace(/\s*```$/u, ''));
  } catch {
    return 'Your last answer was not JSON.';
  }
  const a = AnswerSchema.safeParse(raw);
  if (!a.success) return 'Your last answer did not have a list "cues" of moments, each with a "section", a whole-number "line", a "word", an "effect" and a "reason" (one short sentence).';
  if (a.data.cues.length > MAX_CUES) return `Your last answer had ${a.data.cues.length} cues, but at most ${MAX_CUES} are wanted: keep only the best ones.`;
  const dropouts = a.data.cues.filter((c) => c.effect === 'dropout').length;
  if (dropouts > MAX_DROPOUTS) return `Your last answer had ${dropouts} "dropout" cues, but a song gets at most ${MAX_DROPOUTS}: keep only the best one.`;
  const problems: string[] = [];
  const out: Candidate[] = [];
  for (const cue of a.data.cues) {
    const sectionLines = lines.filter((l) => partOf(l).toLowerCase() === cue.section.trim().toLowerCase());
    if (sectionLines.length === 0) {
      problems.push(`There is no section "${cue.section}"; use the parts exactly as they are named in the list of lines.`);
      continue;
    }
    const label = partOf(sectionLines[0]!);
    const line = sectionLines.find((l) => l.index === cue.line - 1);
    if (!line) {
      problems.push(`${label} has no line ${cue.line}; it has lines 1 to ${sectionLines.length}.`);
      continue;
    }
    const offered = offeredEffects(lines);
    if (!(offered as readonly string[]).includes(cue.effect)) {
      problems.push(`"${cue.effect}" is not one of the effects; use one of ${offered.map((e) => `"${e}"`).join(', ')}.`);
      continue;
    }
    const effect = cue.effect as VocalFxEffect;
    if (line.rap !== undefined && !RAP_EFFECTS.includes(effect)) {
      problems.push(`"${effect}" cannot go on a rapped line (${label}, line ${cue.line}); a rapped line takes only ${RAP_EFFECTS.map((e) => `"${e}"`).join(', ')}.`);
      continue;
    }
    if (line.rap === undefined && RAP_ONLY_EFFECTS.includes(effect)) {
      problems.push(`"${effect}" goes only on a rapped line, and ${label}, line ${cue.line} is sung.`);
      continue;
    }
    const n = cue.echoWords;
    if (effect === 'echo' && !(typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_ECHO_WORDS)) {
      problems.push(`The echo on ${label}, line ${cue.line} needs "echoWords", a whole number from 1 to ${MAX_ECHO_WORDS}${n === undefined ? '' : `, not ${JSON.stringify(n)}`}.`);
      continue;
    }
    if (effect !== 'echo' && n !== undefined) {
      problems.push(`The ${effect} on ${label}, line ${cue.line} has "echoWords", which only an "echo" has; leave it out.`);
      continue;
    }
    const whole = LINE_EFFECTS.includes(effect);
    const last = line.notes.length - 1;
    const named = lineWords(line).filter((w) => norm(w.text) !== '' && norm(w.text) === norm(cue.word));
    if (named.length === 0) {
      problems.push(`"${cue.word}" is not a word of ${label}, line ${cue.line} ("${line.text}"); copy one word of that line exactly.`);
      continue;
    }
    // a beat repeat (Task R3) is its section's last half bar, wherever the model names it in the section's rap
    if (effect === 'beatRepeat') {
      const roll = beatRepeatWords(line.segment, true, lines);
      if (roll === undefined) {
        problems.push(`A "beatRepeat" needs a word rapped in the last half bar of ${label}, and none is; choose another effect there.`);
        continue;
      }
      out.push({ segment: line.segment, line: roll.line, firstNote: roll.firstNote, lastNote: roll.lastNote, effect, reason: cue.reason.trim(), source: 'lyrics', strength: 0, rap: true });
      continue;
    }
    // a syllable delay is on the line's last word, and its moment is that word's last note (the alternatives plan); a
    // rhyme stack is on the line's last word (Task R3)
    const syllable = effect === 'syllableDelay';
    const lastOnly = syllable || effect === 'rhymeStack';
    const matches = lastOnly ? named.filter((w) => w.lastNote === last) : named;
    if (matches.length === 0) {
      problems.push(`A "${effect}" goes on the last word of its line only: "${cue.word}" is not the last word of ${label}, line ${cue.line} ("${line.text}").`);
      continue;
    }
    const as = (w: (typeof matches)[number]): Candidate => ({
      segment: line.segment,
      line: line.index,
      firstNote: whole ? 0 : syllable ? w.lastNote : w.firstNote,
      lastNote: whole ? last : w.lastNote,
      effect,
      reason: cue.reason.trim(),
      source: 'lyrics',
      strength: 0,
      ...(effect === 'echo' ? { echoWords: n as number } : {}),
      ...(line.rap !== undefined ? { rap: true as const } : {}),
    });
    // A word sung more than once in the line: the first place where the effect fits the melody, else the first
    // (chooseMoments then drops it, naming why).
    const options = matches.map(as);
    out.push(options.find((c) => fitsMelody(c, lines, bpm) === null) ?? options[0]!);
  }
  return problems.length ? problems.join('\n') : out;
}

/** The model's effect cues for the song's sung lines, as candidates (source 'lyrics'), best first. */
export async function lyricCues(model: ChatModel, lines: readonly Line[], title: string, bpm: number): Promise<Candidate[]> {
  if (lines.length === 0) throw new Error('Add vocal FX: there are no sung lines to read');
  const messages: ChatMessage[] = [
    { role: 'system', content: 'You are a music producer who chooses vocal effects for pop songs. You answer in JSON.' },
    { role: 'user', content: brief(lines, title) },
  ];
  let wrong = '';
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const text = await model.complete(messages, { thinking: round === MAX_ROUNDS });
    const parsed = parse(text, lines, bpm);
    if (typeof parsed !== 'string') return parsed;
    wrong = parsed;
    messages.push({ role: 'assistant', content: text }, { role: 'user', content: `Your last answer needs fixing:\n${parsed}\nAnswer again with the whole list, as JSON in exactly the form asked for.` });
  }
  throw new Error(`Add vocal FX: the language model gave no usable answer: ${wrong}`);
}

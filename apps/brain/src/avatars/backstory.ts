// A singer's backstory (1 in 360's singer designer): a few sentences about who this fictional pop star is, kept with
// the avatar (avatars.json `backstory`, at most BACKSTORY_MAX characters) and used as the casting's back story.
// The language model can draft one from what the designer knows (the singer's name, their voice's description and
// their look) or polish the text the user wrote. Both answer with the text only; an empty or too-long answer is an
// error, never replaced by something else.

import { colorCollection, packItem, textureCollection, type AvatarRecipe, type PackManifest } from '@casperaki/video/avatar';
import { z } from 'zod';

import type { ChatModel } from '../llm/chatModel.js';
import type { RealisticDesign, RealisticLibrary } from './realisticDesign.js';

/** The longest backstory kept (characters); the casting's back story has the same limit. */
export const BACKSTORY_MAX = 1200;

/** What the draft is written from. `voice` null: the singer has no singing voice yet. */
export interface BackstoryFacts {
  readonly name: string;
  readonly voice: { readonly name: string; readonly description: string | null } | null;
  /** The look in plain words, one detail per line (animeLook, realisticLook). */
  readonly look: string;
}

/** An anime singer's look in plain words: the character pack, then each part with its colouring and colour. */
export function animeLook(recipe: AvatarRecipe, packTitle: string, manifest: PackManifest): string {
  const lines = [
    `A cartoon (anime-style) 3D character, from the "${packTitle}" set of parts. The words in quotes below are the names of ` +
      'parts in a catalogue: describe what the singer looks like in your own words and never repeat those names.',
  ];
  for (const [group, id] of Object.entries(recipe.parts)) {
    // The base body is the same for every singer of the set: nothing to say about it.
    if (group === 'body') continue;
    const item = packItem(manifest, group, id);
    if (!item) throw new Error(`backstory: the pack "${recipe.pack}" has no part "${id}" in "${group}"`);
    const extras: string[] = [];
    const textureId = recipe.textures[group];
    if (textureId !== undefined) {
      const texture = item.textureCollection ? textureCollection(manifest, item.textureCollection)?.collection.find((t) => t.id === textureId) : undefined;
      if (!texture) throw new Error(`backstory: the part "${item.name}" has no colouring "${textureId}"`);
      extras.push(`colouring "${texture.name}"`);
    }
    const hex = recipe.colors[group];
    if (hex !== undefined) {
      const named = item.colorCollection ? colorCollection(manifest, item.colorCollection)?.collection.find((c) => c.value.some((v) => v.toLowerCase() === hex.toLowerCase())) : undefined;
      extras.push(named ? `colour "${named.name}" (${hex})` : `colour ${hex}`);
    }
    lines.push(`- ${group}: ${item.name}${extras.length ? `, ${extras.join(', ')}` : ''}`);
  }
  return lines.join('\n');
}

const share = (x: number) => `${Math.round(x * 100)}%`;

/** A realistic singer's look in plain words: body, age, ancestry, skin, eyes, hair and clothes. */
export function realisticLook(design: RealisticDesign, lib: RealisticLibrary): string {
  const name = <T extends { id: string; name: string }>(list: readonly T[], kind: string, id: string): string => {
    const e = list.find((x) => x.id === id);
    if (!e) throw new Error(`backstory: there is no ${kind} "${id}" in the realistic library`);
    return e.name;
  };
  const b = design.body;
  const sex = b.gender < 0.35 ? 'a woman' : b.gender > 0.65 ? 'a man' : 'a person of androgynous build';
  const build = [b.weight < 0.35 ? 'slim' : b.weight > 0.65 ? 'heavy-set' : 'of medium weight', b.muscle > 0.65 ? 'muscular' : b.muscle < 0.35 ? 'not muscular' : 'of average muscle'];
  const hair = lib.hair.find((h) => h.id === design.hair);
  if (!hair) throw new Error(`backstory: there is no hair "${design.hair}" in the realistic library`);
  const hairColour = design.hairColour === null ? undefined : hair.colours.find((c) => c.id === design.hairColour)?.name;
  if (design.hairColour !== null && hairColour === undefined) throw new Error(`backstory: the hair "${hair.name}" has no colour "${design.hairColour}"`);
  const clothes = design.clothes.map((c) => name(lib.clothes, 'clothes', c));
  return [
    `A realistic 3D person: ${sex}, about ${Math.round(b.age)} years old, ${build.join(' and ')}.`,
    `- ancestry: ${share(design.ancestry.african)} African, ${share(design.ancestry.asian)} Asian, ${share(design.ancestry.european)} European`,
    `- skin: ${name(lib.skins, 'skin', design.skin)}`,
    `- eyes: ${name(lib.eyes, 'eyes', design.eyes)}`,
    `- hair: ${hair.name}${hairColour ? `, colour "${hairColour}"` : ''}${design.hairTint ? `, tinted ${design.hairTint}` : ''}`,
    `- clothes: ${clothes.length ? clothes.join(', ') : 'none chosen'}`,
  ].join('\n');
}

const RULES =
  'The singer is a fictional virtual pop star: a made-up character, not a real person. Never name, describe or imitate ' +
  'a real person (no real singers, celebrities or other public figures, and no one the singer is said to resemble). ' +
  'Write in English, in the third person, in plain warm prose, with no headings, lists or quotation marks around the whole text. ' +
  `The text must be at most ${BACKSTORY_MAX} characters long. ` +
  'Answer with JSON only, in exactly this form: {"backstory": "<the text>"}.';

/** The text from the model's answer: refused (an Error naming why) when it is not that JSON, empty or too long. */
export function backstoryAnswer(answer: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(answer);
  } catch {
    throw new Error(`The language model's answer is not the JSON asked for: ${answer.slice(0, 200)}`);
  }
  const r = z.object({ backstory: z.string() }).safeParse(parsed);
  if (!r.success) throw new Error(`The language model's answer has no backstory text: ${answer.slice(0, 200)}`);
  const text = r.data.backstory.trim();
  if (text === '') throw new Error('The language model answered with an empty backstory.');
  if (text.length > BACKSTORY_MAX) throw new Error(`The language model's backstory is ${text.length} characters long, more than the ${BACKSTORY_MAX} allowed.`);
  return text;
}

/** The messages asking for a fresh backstory (exported for the tests). */
export function draftMessages(facts: BackstoryFacts) {
  const system =
    'You write short backstories for singers who perform in an online talent show. A backstory says who the singer ' +
    'is: where they come from, what brought them to music, and what they hope for. It is 3 to 5 sentences long. ' +
    'Make it fit what you are told about the singer: their name, their singing voice and how they look. Do not ' +
    'describe their clothes or colours one by one; let the look set the mood and the character. ' +
    RULES;
  const voice = facts.voice
    ? // The voice's name is a label (it may be a person's name): only its description is given.
      facts.voice.description
      ? `A description of their singing voice: "${facts.voice.description}".`
      : 'Their singing voice has no description.'
    : 'They have no singing voice chosen yet.';
  const user = `Write a backstory for a singer called "${facts.name}".\n${voice}\nHow they look:\n${facts.look}`;
  return [
    { role: 'system' as const, content: system },
    { role: 'user' as const, content: user },
  ];
}

/** The messages asking for the user's text to be polished (exported for the tests). */
export function polishMessages(name: string, text: string) {
  const system =
    'You edit short backstories for singers who perform in an online talent show. You are given a backstory that a ' +
    'person wrote. Improve it: correct the spelling, grammar and punctuation, make it read smoothly, and tighten it by ' +
    'cutting repetition and filler. Keep every fact it states and do not add new facts. Keep the tone and voice of the ' +
    'writing, and keep the singer\'s name as it is. ' +
    RULES;
  const user = `The singer is called "${name}". Here is the backstory to improve:\n\n${text}`;
  return [
    { role: 'system' as const, content: system },
    { role: 'user' as const, content: user },
  ];
}

/** A short backstory (3 to 5 sentences) for the singer, written by the language model. */
export async function draftBackstory(chat: ChatModel, facts: BackstoryFacts): Promise<string> {
  return backstoryAnswer(await chat.complete(draftMessages(facts), { thinking: false }));
}

/** The user's backstory improved by the language model (facts and voice kept, language fixed, tightened). */
export async function polishBackstory(chat: ChatModel, name: string, text: string): Promise<string> {
  return backstoryAnswer(await chat.complete(polishMessages(name, text), { thinking: false }));
}

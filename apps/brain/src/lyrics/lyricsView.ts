// The Lyrics window (owner 2026-12-05): the song's words by part, as the writer writes them ("Verse 1", "Chorus"),
// and the lyrics chat that changes them on request. A part is a verse (each has words of its own) or every section of
// another sung type (they sing the same words); `section` is the one its words are read from and set in
// (setLyricLines puts a chorus's words into every chorus).

import { checkFreeLyrics, generatorParams, lyricsFirstParts, setLyricLines, sungSections, writtenLyricsOf } from '@casperaki/arrangement';
import { baseGenre, genreRecipe, type Song } from '@casperaki/song-schema';
import { z } from 'zod';

import type { ChatMessage, ChatModel } from '../llm/chatModel.js';
import { TYPE_LABELS } from './lyricsFirst.js';

export interface LyricPart {
  /** "verse1", "verse2", "chorus": a verse section, or a sung type. */
  readonly part: string;
  readonly type: string;
  /** As the writer names it: "Verse 1", "Chorus". */
  readonly label: string;
  /** The section its words are read from and set in. */
  readonly section: string;
  /** Its words now, one per line ("" for a line with no words yet). */
  readonly lines: readonly string[];
}

/** The song's lyric parts in song order, with their words now. */
export function lyricParts(song: Song): LyricPart[] {
  const params = generatorParams(song);
  const parts = lyricsFirstParts(params);
  const sung = sungSections(song);
  // the words as written (their own capitals), not as the notes carry them (each word capitalised)
  const written = writtenLyricsOf(params.params);
  return parts.map((p) => {
    const section = sung.find((s) => s.name === p.part) ?? sung.find((s) => s.type === p.part);
    if (!section) throw new Error(`lyrics: the song has no sung section for its part "${p.part}"`);
    const base = TYPE_LABELS[p.type] ?? p.type;
    const same = parts.filter((q) => q.type === p.type);
    const label = same.length > 1 ? `${base} ${same.findIndex((q) => q.part === p.part) + 1}` : base;
    const own = written[section.name] ?? [];
    const lines = Array.from({ length: p.lines }, (_, i) => own[i] ?? '');
    return { part: p.part, type: p.type, label, section: section.name, lines };
  });
}

/** Questions and repairs in one chat turn at most: the answer, then repairs of lines the checks refused. */
export const CHAT_ROUNDS = 4;

const AnswerSchema = z.object({
  reply: z.string(),
  sections: z.array(z.object({ name: z.string(), lines: z.array(z.string()) })).default([]),
});

export interface LyricsChatTurn {
  /** What the writer says back to the user. */
  readonly reply: string;
  /** The parts it changed (label → every line of the part), checked; empty when the user only asked something. */
  readonly changes: Readonly<Record<string, readonly string[]>>;
  /** The song with the changes in it (undefined when nothing changed). */
  readonly song?: Song;
}

/** A song's genre recipe (its line limits), none for a song without a genre or with a plain genre. */
const recipeOf = (song: Song) => (song.genre === undefined ? undefined : genreRecipe(song.genre));

function system(song: Song, title: string, parts: readonly LyricPart[]): string {
  const max = recipeOf(song)?.lyricLineMaxSyllables;
  return [
    `You are a professional pop songwriter helping the user edit the lyrics of their song "${title}"${song.genre === undefined ? '' : ` (a ${baseGenre(song.genre)} song)`}. The melody is already written: you change words only.`,
    '',
    'When the user asks for a change, rewrite only the parts it is about, and keep the other lines of those parts as they are unless the change needs them too. Keep the story and the voice of the song. When the user only asks a question, answer it and change nothing.',
    'Every part keeps its number of lines. Rules for every line you write:',
    `- Plain, conversational, common English words, the way people talk now; no made-up words and no digits. Between 4 and ${max ?? 11} syllables a line.`,
    '- In each group of 4 lines, line 4 rhymes with line 2; in a group of 2, the two lines rhyme; in a group of 3, line 3 rhymes with line 1. Near rhymes are fine. A word may end two lines of the song only when it is a word of the title or the whole line is repeated.',
    '- The chorus is the hook and is built on the title.',
    '',
    'The lyrics now:',
    ...parts.map((p) => `${p.label}:\n${p.lines.map((l, i) => `  ${i + 1}. ${l || '(no words yet)'}`).join('\n')}`),
    '',
    `Answer with JSON only, in this form: ${JSON.stringify({ reply: 'one or two short, friendly sentences to the user', sections: [{ name: parts[0]!.label, lines: ['every line of the part, changed or not'] }] })}. "sections" lists only the parts you changed (an empty list when you changed nothing), each with all of its lines.`,
  ].join('\n');
}

/** One turn of the lyrics chat: the writer's answer to `message`, its changes checked (the parts' line counts, the
 *  owner's line and rhyme rules: checkFreeLyrics on the changed parts with the rest of the song) and repaired up to
 *  CHAT_ROUNDS answers, then put into the song (setLyricLines, part by part). Still wrong after that: an error naming
 *  the lines. */
export async function lyricsChatTurn(
  model: ChatModel,
  song: Song,
  title: string,
  history: readonly { readonly role: 'user' | 'assistant'; readonly content: string }[],
  message: string,
): Promise<LyricsChatTurn> {
  const parts = lyricParts(song);
  if (parts.length === 0) throw new Error('the song has no sung part to write lyrics for');
  const byLabel = new Map(parts.map((p) => [p.label.toLowerCase(), p]));
  const messages: ChatMessage[] = [{ role: 'system', content: system(song, title, parts) }, ...history, { role: 'user', content: message }];
  const recipe = recipeOf(song);
  let wrong = '';
  for (let round = 1; round <= CHAT_ROUNDS; round++) {
    const text = await model.complete(messages, { thinking: round === CHAT_ROUNDS });
    const problem = (why: string) => {
      wrong = why;
      messages.push({ role: 'assistant', content: text }, { role: 'user', content: `${why} Answer again, as JSON in the same form.` });
    };
    let raw: unknown;
    try {
      raw = JSON.parse(text.trim().replace(/^```(?:json)?\s*/u, '').replace(/\s*```$/u, ''));
    } catch {
      problem('Your last answer was not JSON.');
      continue;
    }
    const a = AnswerSchema.safeParse(raw);
    if (!a.success) {
      problem('Your last answer did not have a "reply" and a list "sections" of parts, each with a "name" and its "lines".');
      continue;
    }
    const changes = new Map<LyricPart, string[]>();
    const unknown = a.data.sections.filter((s) => !byLabel.has(s.name.trim().toLowerCase()));
    if (unknown.length > 0) {
      problem(`The song has no part named ${unknown.map((s) => `"${s.name}"`).join(', ')}; its parts are ${parts.map((p) => `"${p.label}"`).join(', ')}.`);
      continue;
    }
    for (const s of a.data.sections) changes.set(byLabel.get(s.name.trim().toLowerCase())!, s.lines.map((l) => l.trim()));
    if (changes.size === 0) return { reply: a.data.reply, changes: {} };
    const words = Object.fromEntries(parts.map((p) => [p.part, changes.get(p) ?? p.lines.filter((l) => l.length > 0)]));
    const counts = Object.fromEntries([...changes.keys()].map((p) => [p.part, p.lines.length]));
    const changedParts = new Set([...changes.keys()].map((p) => p.part));
    const problems = checkFreeLyrics(words, counts, title, [], recipe?.vocalSpace?.shortLineMaxSyllables, recipe?.lyricLineMaxSyllables).filter((p) => changedParts.has(p.type));
    if (problems.length > 0) {
      const label = (part: string) => parts.find((p) => p.part === part)!.label;
      problem(`Some lines need rewriting:\n${problems.map((p) => (p.line < 0 ? `- ${label(p.type)}: ${p.message}` : `- ${label(p.type)}, line ${p.line + 1}: ${p.message}`)).join('\n')}\nRewrite those lines and keep every other line of your answer as it is.`);
      continue;
    }
    let out = song;
    for (const [p, lines] of changes) out = setLyricLines(out, p.section, lines);
    return { reply: a.data.reply, changes: Object.fromEntries([...changes].map(([p, lines]) => [p.label, lines])), song: out };
  }
  throw new Error(`the lyric writer could not make lines that pass the checks in ${CHAT_ROUNDS} answers:\n${wrong}`);
}

// Lyrics written first (docs/superpowers/specs/2026-11-27-lyrics-first-singing-design.md, step 1): the language model
// writes the words of every sung section type with no melody to fit, in the style of today's chart pop, in the way a
// drawn artist writes and about a drawn situation (inspiration.ts). The code checks them (@casperaki/arrangement
// checkFreeLyrics: dictionary words, 4 to 11 syllables a line, ABCB rhymes, rhyme words used once unless they are in
// the title or the line repeats, an opening unlike the owner's recent songs) and sends what is wrong back, naming the
// lines, up to MAX_ROUNDS answers in all, every one with reasoning (REASONING). Still wrong after that: an error
// naming the lines. The arrangement then bends a rhythm to the words (applyLyricsFirst).

import { baseGenre, genreRecipe } from '@casperaki/song-schema';
import type { MelodyStyle } from '@casperaki/song-schema/melody-styles';

import { chorusFormText, chorusProblems, type ChorusForm } from './genreHabits.js';
import { checkFreeLyrics, isChildren, MAX_LINE_SYLLABLES, MIN_LINE_SYLLABLES, splitMarks, type FreeLyricsProblem, type LyricsByType, type TuneLineBounds } from '@casperaki/arrangement';
import { z } from 'zod';

import type { ChatMessage, ChatModel } from '../llm/chatModel.js';
import type { SongsStore } from '../store.js';

/** A finished Write lyrics task's result: the words per section type. */
/** `reasoning`: the lyric writer's reasoning, one per answer (since 2026-12-11; the Lyrics window's Reasoning tab). */
export const LyricsFirstResultSchema = z.object({ lyricsFirst: z.record(z.string().min(1), z.array(z.string().min(1)).min(1)), reasoning: z.array(z.string()).optional() }).strict();

/** The section types' names for the lyric writer. */
export const TYPE_LABELS: Readonly<Record<string, string>> = { verse: 'Verse', preChorus: 'Pre-chorus', chorus: 'Chorus', bridge: 'Bridge', break: 'Bridge' };

/** How many of the owner's songs, most recently changed first, the new song's opening must not start like. */
export const RECENT_SONGS = 50;

/** The first sung line of each of the owner's most recently changed songs (other than `exceptSongId`) that has
 *  written words. */
export function recentOpenings(store: SongsStore, ownerId: string, exceptSongId: string): string[] {
  const out: string[] = [];
  for (const p of store.listProjects(ownerId)) {
    if (out.length >= RECENT_SONGS) break;
    if (p.songId === exceptSongId) continue;
    const stored = store.get(p.songId);
    if (!stored) throw new Error(`recent openings: the project "${p.title}" points at song ${p.songId}, which is not stored`);
    const song = JSON.parse(stored.canonical) as { songStructure?: { name: string }[]; generator?: { params?: { params?: { lyrics?: Record<string, string[]> } } } };
    const lyrics = song.generator?.params?.params?.lyrics;
    if (!lyrics) continue;
    const first = (song.songStructure ?? []).find((s) => lyrics[s.name]?.length);
    if (first) out.push(lyrics[first.name]![0]!);
  }
  return out;
}

/** Answers from the model in all: the first draft and its repairs. */
export const MAX_ROUNDS = 10;
/** Every answer reasons (owner 2026-12-11, after "If I was boss" got "For every / hard day"): on that song's request
 *  DeepSeek with reasoning passed every check with its first answer in 6 runs of 6 (about 105 s) and put its breaks
 *  where a speaker pauses; without, it needed 7.5 answers on average and split phrases ("and a big / smile"). */
export const REASONING = true;

export interface LyricsFirstRequest {
  /** The parts in song order (`type`: a section type, or a section with words of its own such as "verse2"): their
   *  label for the model and how many lines each needs. */
  readonly types: readonly { readonly type: string; readonly label: string; readonly lines: number }[];
  readonly title: string;
  /** Generator genre id ("brightPop"). */
  readonly genre: string;
  /** First lines of the owner's recent songs (the new song must not start like them). */
  readonly recentOpenings: readonly string[];
  readonly inspiration: { readonly artist: string; readonly situation: string };
  /** How the genre's lyrics are built (lyricHabits), for songs with the new melodies. */
  readonly habits?: readonly string[];
  /** How the chorus repeats, for the same songs. */
  readonly chorusForm?: ChorusForm;
  /** The song's melody style, whose form it is. */
  readonly melodyStyle?: MelodyStyle;
  /** Parts that keep their words (Write lyrics of some kinds only): shown to the model so the new words go with them,
   *  and checked with them (a rhyme word not used twice in the song). */
  readonly kept?: readonly { readonly type: string; readonly label: string; readonly lines: readonly string[] }[];
  /** Songs made with phrasing: the writer marks each line's sub-phrases with " / " (the arrangement stores them apart
   *  from the words and holds notes only at their ends). */
  readonly subPhrases?: boolean;
  /** Schlager variety: about how many syllables each part's lines have in this song (by part type), so songs differ. */
  readonly lineSyllables?: Readonly<Record<string, number>>;
  /** Called as the words are written (owner 2026-12-05: the Lyrics window shows them coming in): each answer's parts
   *  as far as they have arrived, by the model's part names. Needs a model that streams (ChatModel.stream). */
  readonly onDraft?: (draft: LyricsDraft) => void;
  /** A children's song (needed for one): by part, per line, the syllables of the tune it is sung to (`target`: every
   *  verse is sung to the same tune) and the counts the line may have (`min` to `max`: what the tune can take and what
   *  the verses that keep their words can follow; @casperaki/arrangement tuneLineBounds). The brief asks for the target,
   *  moved into min..max. */
  readonly tuneSyllables?: Readonly<Record<string, readonly TuneLineBounds[]>>;
  /** What the user said the song is about (a children's song is about that, or only its kind's things; the drawn pop
   *  situation and artist are not for toddlers). */
  readonly about?: string;
  /** A children's song: whether the words, once every check passes, can be sung to the tune (a problem naming the line
   *  that cannot, else undefined). A problem is sent back once; a second one is an error with its message. */
  readonly fitTune?: (lyrics: LyricsByType) => FreeLyricsProblem | undefined;
}

/** The words of one answer as far as they have arrived: its parts in order, each with its finished lines and the line
 *  being written (`writing`, absent between lines). `round`: which answer (1: the draft, then the repairs). */
export interface LyricsDraft {
  readonly round: number;
  readonly sections: readonly { readonly name: string; readonly lines: readonly string[]; readonly writing?: string }[];
  /** The model's reasoning, one per answer so far (the last still being written): kept whole (owner 2026-12-11: a
   *  Reasoning tab beside the Lyrics, both scrollable; the window first sat on "Starting the lyric writer…" while the
   *  model reasoned, so it looked frozen). */
  readonly reasoning: readonly string[];
}

const STRING = /"((?:[^"\\]|\\.)*)"/uy;
const unescape = (s: string): string => JSON.parse(`"${s}"`) as string;

/** The parts of a partial answer in the form {"sections": [{"name": …, "lines": […]}, …]}, as far as it goes. */
export function draftSections(text: string): LyricsDraft['sections'] {
  const out: { name: string; lines: string[]; writing?: string }[] = [];
  const head = /"name"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"lines"\s*:\s*\[/gu;
  let m: RegExpExecArray | null;
  while ((m = head.exec(text)) !== null) {
    const part: { name: string; lines: string[]; writing?: string } = { name: unescape(m[1]!), lines: [] };
    let at = head.lastIndex;
    for (;;) {
      while (at < text.length && /[\s,]/u.test(text[at]!)) at++;
      if (at >= text.length || text[at] === ']') break;
      if (text[at] !== '"') break;
      STRING.lastIndex = at;
      const str = STRING.exec(text);
      if (str) {
        part.lines.push(unescape(str[1]!));
        at = STRING.lastIndex;
        continue;
      }
      // the line being written: what has arrived of it (a half escape at its end left off)
      const rest = text.slice(at + 1).replace(/\\$/u, '');
      if (rest.length > 0) part.writing = unescape(rest.replace(/\\u[0-9a-fA-F]{0,3}$/u, ''));
      break;
    }
    out.push(part);
  }
  return out;
}

// Owner 2026-12-08: the writer marked "We'd get the big / stuff done", and the singer rested between "big" and "stuff".
const SUB_PHRASES_ASK = "Split every line into the parts a singer would sing in one breath, and put ' / ' between them, for example: 'I was wrong / a thousand ways'. The singer pauses at each ' / ', so put it only where a speaker would pause too: between whole phrases, never inside one. Never between a word and the noun it describes ('the big / stuff' is wrong), and never after a word that leads into the next, such as 'the', 'a', 'my', 'every', 'to', 'for', 'in' or 'and'. A short line can be one part with no ' / '. Never start or end a line with ' / '.";
const SUB_PHRASES_REPAIR = "Do not start or end a line with ' / ', and never put two in a row.";
/** Words that lead into the word after them, so a singer never pauses after one (owner 2026-12-11: "an algo that says a
 *  line breaks after 'for every' is just outright wrong"): articles and possessives, "every" and "each", prepositions
 *  that are never left at a phrase's end, joining words, and the subject pronouns with their contractions. Words that
 *  may end a phrase ("up", "in", "on" as in "come in", "you", "it", "is", "can") are not here. */
export const LEADS_INTO: ReadonlySet<string> = new Set([
  'a', 'an', 'the', 'my', 'your', 'our', 'their', 'every', 'each',
  'to', 'of', 'at', 'by', 'for', 'with', 'from', 'into', 'onto',
  'and', 'but', 'or', 'if', 'because', 'than',
  'i', 'we', 'they', 'he', 'she', "i'm", "i'd", "i've", "i'll", "we're", "we'd", "we've", "we'll", "they're", "they'd",
  "they've", "they'll", "you're", "you'd", "you've", "you'll", "he's", "he'd", "he'll", "she's", "she'd", "she'll", "it's",
]);
/** The words of a line that a mark follows although they lead into the next word (LEADS_INTO), in order. */
export function marksAfterLeadIns(line: string): string[] {
  const parts = line.split('/').slice(0, -1);
  return parts.flatMap((part) => {
    const last = part.trim().split(/\s+/u).at(-1)?.toLowerCase().replace(/[’]/gu, "'").replace(/[^a-z']/gu, '') ?? '';
    return LEADS_INTO.has(last) ? [last] : [];
  });
}
const leadInRepair = (word: string) =>
  `The ' / ' after "${word}" is in the wrong place: "${word}" leads into the word after it, so a singer never pauses there. Move the ' / ' to where a speaker would pause, or leave it out.`;
/** A verse's lines that repeat an earlier line of it word for word (owner 2026-12-11: If I was boss's verse 1 sang its
 *  first four lines twice). A verse goes on with the story; only a chorus repeats lines. */
export function verseRepeats(lines: readonly string[]): { readonly line: number; readonly message: string }[] {
  const key = (l: string) => l.toLowerCase().replace(/[^a-z0-9' ]+/gu, ' ').replace(/\s+/gu, ' ').trim();
  return lines.flatMap((l, i) => {
    const first = lines.findIndex((x) => key(x) === key(l));
    return first < i ? [{ line: i, message: `This line repeats line ${first + 1} word for word. A verse goes on with the story: write a new line here, with the same number of syllables and the same rhyme scheme.` }] : [];
  });
}

/** A line without its sub-phrase marks, as the checks read it. */
const unmarked = (line: string) => line.replace(/\s*\/\s*/gu, ' ').trim();
/** A line's marks are wrong as the arrangement reads them (splitMarks: one at its start or end, or two with no word between). */
const badMarks = (line: string): boolean => {
  try {
    splitMarks(line);
    return false;
  } catch (err) {
    // Only the arrangement's refusal of the marks; anything else is a bug and stands.
    if (err instanceof Error && err.message.startsWith('sub-phrases:')) return true;
    throw err;
  }
};

const GENRE_LABELS: Readonly<Record<string, string>> = {
  ballad: 'pop ballad',
  brightPop: 'bright, upbeat pop',
  edm: 'dance-pop (EDM)',
  latin: 'Latin pop',
  organicVibes: 'warm, organic, acoustic-leaning pop',
  rock: 'pop rock',
  schlager: 'Schlager-style sing-along pop',
  urban: 'urban pop (R&B and hip-hop feel)',
  children: 'simple nursery songs for toddlers aged 1 to 3',
};

const AnswerSchema = z.object({ sections: z.array(z.object({ name: z.string(), lines: z.array(z.string()) })) });

/** What the model is told about parts that come round: the same words every time, except verses when there are
 *  several (each its own). */
function verses(r: LyricsFirstRequest): string {
  const numbered = r.types.filter((t) => /^Verse \d+$/u.test(t.label)).map((t) => t.label);
  if (numbered.length === 0) return 'Each part is sung every time it comes round in the song, so write it once.';
  return `${numbered.join(', ')} are different verses: each one goes on with the story, with new lines and new details, and no line of one verse is repeated in another. Every other part is sung the same every time it comes round, so write it once.`;
}

/** The most syllables a line may have: the genre recipe's (EDM: short lines for its simple hooks), else the standard. */
/** Songs with the new melodies follow their own rules for lines, not the recipe's (owner 2026-12-04: "The new rules trump
 *  everything"). */
const recipeRules = (r: LyricsFirstRequest) => (r.chorusForm ? undefined : genreRecipe(r.genre));
const lineMax = (r: LyricsFirstRequest): number => recipeRules(r)?.lyricLineMaxSyllables ?? MAX_LINE_SYLLABLES;

/** A genre recipe's vocal space (Casperaki Pop): every second line ends early, the singer resting after it. */
const shortLineMax = (r: LyricsFirstRequest): number | undefined => recipeRules(r)?.vocalSpace?.shortLineMaxSyllables;

function shortLines(r: LyricsFirstRequest): string[] {
  const max = shortLineMax(r);
  if (max === undefined) return [];
  return [`- Leave space: every second line (lines 2, 4, 6 and so on) is short, at most ${max} syllables, because the singer stops after it and the music answers. A short line that lands hard (a phrase, a tag, a twist) is best.`];
}

/** Schlager variety: each part's line length in this song (the Schlager bank's songs differ in it). */
function lineLengths(r: LyricsFirstRequest): string[] {
  if (!r.lineSyllables) return [];
  const parts = r.types.map((t) => {
    const n = r.lineSyllables![t.type];
    if (n === undefined) throw new Error(`lyrics first: no line length for the part "${t.type}"`);
    return `${t.label} about ${n}`;
  });
  return [`- In this song, the lines of each part have about this many syllables: ${parts.join(', ')}. A line may have one or two more or fewer.`];
}

/** A children's song kind's own line in the brief (the design's kinds table, "Lyric brief"). */
const CHILDREN_KIND_LINES: Readonly<Record<string, string>> = {
  childrenAction: 'This is an action song: every line says an action the children do (clap, stamp, jump, wave, spin, nod), for example "clap, clap, clap your hands", and the music leaves a short gap after each line for doing it.',
  childrenListening: 'This is a listening song: it tells a little story or paints a picture, with animals, their sounds and colours.',
  childrenWindDown: 'This is a wind-down song for bedtime: sleepy things (the moon, the stars, cuddles, a teddy, a warm bed), said softly, and very repetitive.',
};

/** The brief of a children's song (docs/superpowers/specs/2026-12-18-children-genre-design.md, Goals and the kinds
 *  table): the words a toddler knows, the kind's line, and the tune's syllables per line. */
function childrenBrief(r: LyricsFirstRequest): string {
  const kind = CHILDREN_KIND_LINES[r.genre];
  if (!kind) throw new Error(`lyrics first: no lyric brief for the children's song kind "${r.genre}"`);
  const tune = r.tuneSyllables;
  if (!tune) throw new Error("lyrics first: a children's song needs the tune's syllables per line (tuneSyllables)");
  const counts = r.types.map((t) => {
    const n = tune[t.type];
    if (!n || n.length !== t.lines) throw new Error(`lyrics first: the tune's syllables for the ${t.label} are ${n ? `for ${n.length} lines, not ${t.lines}` : 'missing'}`);
    return `- ${t.label}: ${n.map((b) => Math.min(b.max, Math.max(b.min, b.target))).join(', ')} syllables`;
  });
  const refrain = r.types.some((t) => t.type === 'chorus') && r.types.some((t) => /^verse/u.test(t.type));
  const parts = r.types.map((t) => `${t.label} (${t.lines} lines)`).join(', ');
  return [
    `Write the words of a simple nursery song for toddlers aged 1 to 3, called "${r.title}". A warm grown-up sings it to small children, who join in.`,
    `Parts, in this order: ${parts}. ${verses(r)}`,
    kind,
    'How songs for toddlers are written:',
    '- Only English words a two-year-old knows: animals and the sounds they make, body parts, colours, counting up to five, everyday things (the bath, breakfast, bedtime) and moving (jump, clap, spin).',
    '- Very short lines, and the same line comes back often.',
    '- One new word in each verse, while the rest stays nearly the same (the cow in one verse, then the duck in the next).',
    '- Nothing scary, sad or hard to say for a small child.',
    ...(refrain ? ['The Chorus is a refrain: it is sung with the same words every time it comes round.'] : []),
    'The tune is already written, and every verse is sung to the same tune, one syllable on each note. So every line must have exactly the number of syllables its tune has. Here they are for each part, line by line:',
    ...counts,
    'Rhymes: in each group of 4 lines, line 4 rhymes with line 2 (lines 1 and 3 need not rhyme); in a group of 2 lines, the two lines rhyme; in a group of 3, line 3 rhymes with line 1. A word may end two lines of the song only when it is a word of the title or the whole line is repeated.',
    '- Use only common English words: no made-up words, no numbers written as digits.',
    ...(r.about ? [`The song is about: ${r.about}.`] : []),
    ...(r.kept && r.kept.length > 0
      ? [
          'These parts of the song already have their words and stay as they are. Write only the parts asked for above, so that they go with these, and do not end a line on a word that ends one of their lines:',
          ...r.kept.map((k) => `- ${k.label}: ${k.lines.join(' / ')}`),
        ]
      : []),
    `Answer with JSON only, in this form: ${JSON.stringify({ sections: r.types.map((t) => ({ name: t.label, lines: Array.from({ length: t.lines }, () => '...') })) })}`,
  ].join('\n');
}

function brief(r: LyricsFirstRequest): string {
  if (isChildren(r.genre)) return childrenBrief(r);
  // A genre recipe (Casperaki Pop) is written for as its base genre.
  const genre = GENRE_LABELS[baseGenre(r.genre)];
  if (!genre) throw new Error(`lyrics first: no description of the genre "${r.genre}" for the lyric writer`);
  const parts = r.types.map((t) => `${t.label} (${t.lines} lines)`).join(', ');
  return [
    `Write the lyrics of a contemporary ${genre} song called "${r.title}", the kind that is on the radio and streaming charts today.`,
    `Parts, in this order: ${parts}. ${verses(r)}`,
    "How today's chart pop lyrics are written:",
    '- Plain, conversational words, the way people talk and text now: contractions, everyday slang where it fits, mostly short words. Nothing poetic or old-fashioned.',
    lineMax(r) === MAX_LINE_SYLLABLES
      ? `- Short, punchy lines: every line has ${MIN_LINE_SYLLABLES} to ${MAX_LINE_SYLLABLES} syllables${r.habits ? '' : ', most of them 5 to 9'}.`
      : `- Very short lines, because the melody is simple, with few long notes: every line has ${MIN_LINE_SYLLABLES} to ${lineMax(r)} syllables, most of them ${MIN_LINE_SYLLABLES} or ${MIN_LINE_SYLLABLES + 1}.`,
    ...shortLines(r),
    ...lineLengths(r),
    ...(recipeRules(r)?.lyricBrief ?? []).map((line) => `- ${line}`),
    ...(r.habits ?? []).map((line) => `- ${line}`),
    ...(r.chorusForm ? [`- ${chorusFormText(r.chorusForm, r.melodyStyle)}`] : []),
    `- The chorus is the hook: it is built on the title (or a short phrase from it), sung at least twice in the chorus.${r.chorusForm ? '' : ' Repeating a line, or a line with one word changed, is good.'} It should be easy to sing along to after one listen.`,
    '- Verses tell a simple, relatable situation with one or two specific details (a place, a thing, a moment), not a list of images.',
    '- Direct emotion and attitude: confident, cheeky, hurt, defiant, giddy or in love. Say what you feel.',
    '- A pre-chorus builds tension toward the chorus; a bridge turns the story or the feeling.',
    '- Use only common English words: no made-up words, no numbers written as digits. The singer may be a man or a woman, so never say what the singer is (no "girl", "boy", "man", "woman" about the singer).',
    'Same shape twice: in the verses and the chorus, lines 3 and 4 are sung to the same rhythm as lines 1 and 2. So line 3 has the same number of syllables as line 1 (one more or one fewer at most), and line 4 the same as line 2, with the stressed syllables in about the same places. The bridge and the pre-chorus are free.',
    // Owner 2026-12-06, Nobody knows: the chorus sat better once "that" came out of "nobody knows that I'm still around".
    'No filler words: leave out any word that adds a syllable but no meaning, such as "that" in "nobody knows that I\'m still around", or "just", "so" and "really" used only to fill a line. Lines that start with the same words (a hook sung twice) are sung best when the words after them also have the same number of syllables, so the melody can repeat.',
    'Rhymes: in each group of 4 lines, line 4 rhymes with line 2 (lines 1 and 3 need not rhyme); in a group of 2 lines, the two lines rhyme; in a group of 3, line 3 rhymes with line 1. Near rhymes are fine, as in real pop. A word may end two lines of the song only when it is a word of the title or the whole line is repeated.',
    ...(r.subPhrases ? [SUB_PHRASES_ASK] : []),
    `Write it the way ${r.inspiration.artist} writes: their attitude, their kind of hook and their everyday wording. Write completely new lines; do not reuse any of their actual lyrics.`,
    `The song is about: ${r.inspiration.situation}.`,
    ...(r.kept && r.kept.length > 0
      ? [
          'These parts of the song already have their words and stay as they are. Write only the parts asked for above, so that they go with these (the same story, the same voice), and do not end a line on a word that ends one of their lines:',
          ...r.kept.map((k) => `- ${k.label}: ${k.lines.join(' / ')}`),
        ]
      : []),
    `Answer with JSON only, in this form: ${JSON.stringify({ sections: r.types.map((t) => ({ name: t.label, lines: Array.from({ length: t.lines }, () => '...') })) })}`,
  ].join('\n');
}

function parse(text: string, r: LyricsFirstRequest): LyricsByType | string {
  let raw: unknown;
  try {
    raw = JSON.parse(text.trim().replace(/^```(?:json)?\s*/u, '').replace(/\s*```$/u, ''));
  } catch {
    return 'Your last answer was not JSON.';
  }
  const a = AnswerSchema.safeParse(raw);
  if (!a.success) return 'Your last answer did not have a list "sections" of parts, each with a "name" and its "lines".';
  const out: Record<string, readonly string[]> = {};
  for (const t of r.types) {
    const s = a.data.sections.find((x) => x.name.trim().toLowerCase() === t.label.toLowerCase());
    if (!s) return `Your last answer had no part named "${t.label}".`;
    out[t.type] = s.lines.map((l) => l.trim());
  }
  return out;
}

const describeProblem = (p: FreeLyricsProblem, r: LyricsFirstRequest) => {
  const label = r.types.find((t) => t.type === p.type)?.label ?? p.type;
  return p.line < 0 ? `- ${label}: ${p.message}` : `- ${label}, line ${p.line + 1}: ${p.message}`;
};

/** The words of every requested section type (type → lines), and the model's reasoning, one per answer (empty where the
 *  model gave none). */
export async function writeLyricsFirst(model: ChatModel, r: LyricsFirstRequest): Promise<{ readonly lyrics: LyricsByType; readonly reasoning: readonly string[] }> {
  const children = isChildren(r.genre);
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: children ? 'You are a songwriter of nursery songs for toddlers. You write simple English song words that small children can sing, and you answer in JSON.' : 'You are a professional pop songwriter. You write English song lyrics for today\'s charts, and you answer in JSON.',
    },
    { role: 'user', content: brief(r) },
  ];
  // A children's song's words that cannot be sung to the tune are sent back once (fitTune).
  let tuneRetried = false;
  const counts = Object.fromEntries(r.types.map((t) => [t.type, t.lines]));
  let wrong = '';
  const reasoning: string[] = [];
  const answer = async (round: number, thinking: boolean): Promise<string> => {
    const onDraft = r.onDraft;
    reasoning.push('');
    if (!onDraft) return model.complete(messages, { thinking });
    if (!model.stream) throw new Error('lyrics first: the language model cannot stream, so the words cannot be shown as they are written');
    let soFarText = '';
    const send = () => onDraft({ round, sections: draftSections(soFarText), reasoning: [...reasoning] });
    return model.stream(
      messages,
      { thinking },
      (soFar) => {
        soFarText = soFar;
        send();
      },
      (soFar) => {
        reasoning[reasoning.length - 1] = soFar;
        send();
      },
    );
  };
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const text = await answer(round, REASONING);
    const parsed = parse(text, r);
    if (typeof parsed === 'string') {
      wrong = parsed;
      messages.push({ role: 'assistant', content: text }, { role: 'user', content: `${parsed} Answer again in exactly the form asked for: ${messages[1]!.content.split('\n').at(-1)!.replace(/^Answer with JSON only, in this form: /u, '')}` });
      continue;
    }
    // Checked with the parts that keep their words; only the new parts' problems are sent back.
    const keptLines = Object.fromEntries((r.kept ?? []).map((k) => [k.type, k.lines]));
    const keptCounts = Object.fromEntries((r.kept ?? []).map((k) => [k.type, k.lines.length]));
    // The checks read the lines without their sub-phrase marks.
    const plain = r.subPhrases ? Object.fromEntries(Object.entries(parsed).map(([type, lines]) => [type, lines.map(unmarked)])) : parsed;
    const problems = checkFreeLyrics({ ...keptLines, ...plain }, { ...keptCounts, ...counts }, r.title, r.recentOpenings, shortLineMax(r), lineMax(r), children ? r.tuneSyllables : undefined).filter((p) => p.type in counts);
    const form = r.chorusForm;
    if (form) {
      for (const t of r.types.filter((x) => x.type === 'chorus')) problems.push(...chorusProblems(plain[t.type] ?? [], form, r.title, r.melodyStyle).map((p) => ({ ...p, type: t.type })));
    }
    // A toddler's song sings the same line back often (the children's brief).
    if (!children) for (const t of r.types.filter((x) => /^verse/u.test(x.type))) problems.push(...verseRepeats(plain[t.type] ?? []).map((p) => ({ ...p, type: t.type })));
    if (r.subPhrases) {
      for (const [type, lines] of Object.entries(parsed)) {
        lines.forEach((line, i) => {
          if (badMarks(line)) problems.push({ type, line: i, message: SUB_PHRASES_REPAIR });
          for (const word of marksAfterLeadIns(line)) problems.push({ type, line: i, message: leadInRepair(word) });
        });
      }
    }
    if (problems.length === 0) {
      const misfit = r.fitTune?.(parsed);
      if (!misfit) return { lyrics: parsed, reasoning };
      if (tuneRetried) throw new Error(`lyrics first: the words still do not fit the tune after being sent back once: ${misfit.message}`);
      tuneRetried = true;
      problems.push(misfit);
    }
    wrong = problems.map((p) => describeProblem(p, r)).join('\n');
    messages.push(
      { role: 'assistant', content: text },
      {
        role: 'user',
        content: `Some lines need rewriting:\n${wrong}\nRewrite those lines (for a rhyme, the other line of the pair too if that works better) and keep every other line exactly as it is. Answer with the whole song again, as JSON in the same form.`,
      },
    );
  }
  throw new Error(`lyrics first: still wrong after ${MAX_ROUNDS} answers:\n${wrong}`);
}

// The AI songwriting journey's song (docs/superpowers/specs/2026-12-18-ai-songwriting-design.md): the AI (ACE Music
// Flash) wrote the form, the chords and the vocal melody; the genre's generator makes everything else around them.
//
// - The AI's sections are the song's form (generator param `structure`) and its chords the sections' chords (`chords`,
//   one per pulse of the song's metre). Both are applied after every draw, so the genre's arrangement is drawn as for any song.
// - The vocal melody is each sung section's lead, as if played in from a keyboard (`playedMelody`): the generator never
//   changes those notes, and the parts that follow the melody (backing vocals, strings, brass) follow it.
// - The lyrics written before the AI's melody (they shaped it) are recut onto its rhythm, one note a syllable at the
//   AI's pitches, as lyrics-first songs are (owner 2026-12-19; @casperaki/arrangement vocals/ai-melody.ts), and the AI's
//   own notes are kept (`aiMelody`) so later words are recut from them too.
// - A section the generator sings but the AI left without singing keeps its vocal tracks muted, as the AI wrote it.
// - The AI's instrument line is not used (owner 2026-12-18).

import { AI_MELODY_PARAM, aiLinesFor, orchestrate, PLAYED_MELODY_PARAM, refitLyrics, wordsOnAiMelody, WRITTEN_LYRICS_PARAM, type GenerateParams, type LyricsByType } from '@casperaki/arrangement';
import { parseSong, timeSignatureOf, type Song, type TimeSignature } from '@casperaki/song-schema';

import type { AceScore, ScoreSection, SectionType } from './aceScore.js';

const LEAD = 'Vocal';
const VOCAL_LANES = [LEAD, 'Backing vocals 1', 'Backing vocals 2'] as const;

/** The tag the AI reads for each kind of section; a sung break is sung as a bridge. */
const TAGS: Readonly<Record<SectionType, string>> = { intro: 'Intro', verse: 'Verse', preChorus: 'Pre-Chorus', chorus: 'Chorus', bridge: 'Bridge', break: 'Instrumental', outro: 'Outro' };

const typeOf = (name: string): SectionType => {
  const m = /^[A-Za-z]+/u.exec(name);
  if (!m || !(m[0] in TAGS)) throw new Error(`the section "${name}" is of no kind the AI knows`);
  return m[0] as SectionType;
};

/** The words of a section: its own (a verse's, "verse2"), else its kind's ("chorus"); a break sung as a bridge takes the
 *  bridge's and the other way round. Undefined: the lyrics have none for it. */
function wordsOf(lyrics: LyricsByType, name: string, type: SectionType): readonly string[] | undefined {
  return lyrics[name] ?? lyrics[type] ?? (type === 'break' ? lyrics['bridge'] : type === 'bridge' ? lyrics['break'] : undefined);
}

/**
 * The lyric sheet the AI writes its melody to: the genre's form (`form`, the sections the generator draws) as tagged
 * sections in order, each sung one with its words, the others as empty tags so the AI keeps the form's instrumental parts.
 */
export function aceLyricSheet(form: readonly { readonly name: string }[], lyrics: LyricsByType): string {
  return form
    .map(({ name }) => {
      const type = typeOf(name);
      const words = wordsOf(lyrics, name, type);
      return words ? `[${type === 'break' ? 'Bridge' : TAGS[type]}]\n${words.join('\n')}` : `[${TAGS[type]}]`;
    })
    .join('\n\n');
}

/**
 * The words for each of the AI's sections. A verse takes the words of the verse with its number; a later verse than the
 * lyrics have (the AI sang a third verse to two) takes the verses' words again in turn, as a song repeats a verse. Other
 * kinds take their kind's words. Each section takes a line per two bars (aiLinesFor): its lines again in turn where it
 * is longer than its words (a 24-bar chorus to 4 lines: the AI sings them again), its first lines where it is shorter.
 * Sections without words in the lyrics, or too short for a line, are left out.
 */
export function lyricsForScore(ts: TimeSignature, sections: readonly ScoreSection[], lyrics: LyricsByType): Record<string, readonly string[]> {
  const verses = Object.keys(lyrics).filter((k) => /^verse\d*$/u.test(k)).sort((a, b) => Number(a.slice(5) || 1) - Number(b.slice(5) || 1));
  const filled = (words: readonly string[], bars: number) => Array.from({ length: aiLinesFor(ts, bars) }, (_, i) => words[i % words.length]!);
  const out: Record<string, readonly string[]> = {};
  let verse = 0;
  for (const s of sections) {
    if (aiLinesFor(ts, s.chords.length) === 0) continue;
    if (s.type === 'verse') {
      if (verses.length === 0) continue;
      out[s.name] = filled(lyrics[verses[verse % verses.length]!]!, s.chords.length);
      verse++;
      continue;
    }
    const words = wordsOf(lyrics, s.name, s.type);
    if (words) out[s.name] = filled(words, s.chords.length);
  }
  return out;
}

const withInner = (params: GenerateParams, inner: Record<string, unknown>): GenerateParams => ({ ...params, params: { ...(params.params ?? {}), ...inner } });

/** The sections of a song with lead notes. */
function sungIn(song: Song): Set<string> {
  return new Set(song.songStructure.map((s) => s.name).filter((name) => (song.arrangement[name]?.overrides?.[LEAD]?.bars ?? []).some((b) => Object.keys((b as { notes?: object }).notes ?? {}).length > 0)));
}

/**
 * The song: `fresh` (a fresh song's params of the chosen genre and tempo) with the AI's form, chords and melody, and
 * `lyrics` fitted onto the melody. The song is in the score's key: its notes and chords are.
 */
export function aiSongFromScore(fresh: GenerateParams, score: AceScore, lyrics: LyricsByType): Song {
  const ts = timeSignatureOf(fresh);
  if (score.timeSignature !== ts) throw new Error(`the AI's score is in ${score.timeSignature}, but the song is in ${ts}`);
  const formed = withInner(
    { ...fresh, key: score.key },
    {
      structure: score.sections.map((s) => ({ name: s.name, bars: s.chords.length })),
      chords: Object.fromEntries(score.sections.map((s) => [s.name, s.chords])),
    },
  );
  // Which sections the genre sings (its drop, for one, is not sung): only those can take the AI's melody.
  const sung = sungIn(orchestrate(formed));
  const played = score.sections.filter((s) => sung.has(s.name) && s.vocal.length > 0);
  if (played.length === 0) throw new Error("the AI's score has no singing in any section the genre sings");
  const words = lyricsForScore(ts, played, lyrics);
  const aiNotes = (s: ScoreSection) => ({ bars: s.chords.length, notes: s.vocal.map((n) => ({ start: n.start, duration: n.duration, midi: n.midi })) });
  const params = withInner(formed, {
    [AI_MELODY_PARAM]: Object.fromEntries(played.map((s) => [s.name, aiNotes(s)])),
    // A section with words sings them recut onto the AI's rhythm; one without (no words written for its kind) the AI's notes.
    [PLAYED_MELODY_PARAM]: Object.fromEntries(played.map((s) => [s.name, words[s.name] ? wordsOnAiMelody(ts, aiNotes(s), words[s.name]!, { bpm: fresh.bpm }) : aiNotes(s).notes])),
    ...(Object.keys(words).length > 0 ? { [WRITTEN_LYRICS_PARAM]: words } : {}),
  });
  const generated = orchestrate(params);
  const fitted = Object.keys(words).length > 0 ? refitLyrics(generated, Object.keys(words)).song : generated;
  // Sections the genre sings but the AI did not: the vocal tracks stay silent there.
  const silent = [...sung].filter((name) => !played.some((s) => s.name === name));
  if (silent.length === 0) return fitted;
  const arrangement = { ...fitted.arrangement };
  for (const name of silent) {
    const payload = arrangement[name]!;
    const lanes = VOCAL_LANES.filter((lane) => payload.overrides[lane] !== undefined);
    arrangement[name] = { ...payload, mutes: { ...payload.mutes, ...Object.fromEntries(lanes.map((lane) => [lane, true])) } };
  }
  return parseSong({ ...fitted, arrangement });
}

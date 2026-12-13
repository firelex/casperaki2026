// Song forms of real songs (owner 2026-12-13: the genre forms come from the real songs' forms, so new songs are laid out
// like real songs of their genre). The sheet-music transcriptions (data/vocals/transcriptions/<genre>/*.json, their
// "form": every section of the sung song in order, with its bars) are turned into the app's forms by mapRealForm, and
// written per genre to data/structures/real-forms-<genre>.json by scripts/real-forms/build-real-forms.ts.
//
// The app's sections run 4 to 16 bars, and every sung section type keeps one length within a form (lyrics and melodies
// are written per type), so the real forms are normalised (the rules are in mapRealForm). Key and metre changes are
// dropped: the generator has no per-section key or metre yet.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Form, SectionType } from './genre-forms.js';

/** One section of a transcription's "form" (data/vocals/transcriptions/songs-5.md, part 1). */
export interface TranscribedSection {
  readonly type: string;
  readonly bars: number;
  readonly key?: string;
  readonly timeSignature?: string;
  readonly notes?: string;
}

/** A real song's form in the app's terms. */
export interface RealForm {
  readonly title: string;
  /** The transcription file, relative to data/vocals/transcriptions. */
  readonly file: string;
  /** Intro and outro bars (0 = none). */
  readonly intro: number;
  readonly outro: number;
  /** The body: no intro or outro. */
  readonly form: Form;
}

export type MapResult =
  | { readonly ok: true; readonly intro: number; readonly outro: number; readonly form: Form; readonly keyChange: boolean; readonly metreChange: boolean; readonly droppedFragments: number }
  | { readonly ok: false; readonly reason: string; readonly keyChange: boolean; readonly metreChange: boolean };

export const SUNG_TYPES = ['verse', 'preChorus', 'chorus', 'bridge'] as const;
const isSung = (t: SectionType) => (SUNG_TYPES as readonly string[]).includes(t);

/** The transcription types → the app's. Post-chorus and Instrumental become breaks (Casperaki has no post-chorus; a
 *  break is its section between sung parts). A rap is a verse (rapped verses are verses in the app; a "Rap" track is
 *  added over them). "Other" is always a break: in the transcriptions it marks spoken parts, wordless links, call and
 *  response tags and title echoes, none of them a verse, chorus or bridge melody the app could write per type. */
const TYPE_MAP: Readonly<Record<string, SectionType>> = {
  Intro: 'intro',
  Verse: 'verse',
  Rap: 'verse',
  'Pre-chorus': 'preChorus',
  Chorus: 'chorus',
  'Post-chorus': 'break',
  Instrumental: 'break',
  Other: 'break',
  Bridge: 'bridge',
  Outro: 'outro',
};

/** Bars rounded to the nearest multiple of 4 (halfway rounds up: 2 → 4, 6 → 8, 10 → 12). */
const round4 = (bars: number) => Math.round(bars / 4) * 4;

/** A real song's "form" in the app's terms, or why it cannot be mapped. The rules, in order:
 *  1. Types map as TYPE_MAP. An unknown type or a bar count that is not a positive whole number is an error.
 *  2. Intro and outro: everything before the first sung section is the intro (intro, instrumental, other: their bars
 *     added up), everything after the last sung section the outro. An "Intro" inside the song (after a sung section) is
 *     a break, as is an "Outro" before the last sung section.
 *  3. Fragments: a section under 4 bars (a short bar where the metre changes, a one-bar turnaround, a tag) joins the
 *     section next to it when that has the same type (a verse split at a 2/4 bar is one verse; consecutive sections
 *     of one type are separate sections only when both have 4 bars or more, as a doubled chorus). Breaks next to each other join into one break whatever their length (an instrumental
 *     after a post-chorus is one stretch without singing).
 *  4. Lengths round to the nearest multiple of 4 (halfway up). A break that rounds to 0 (a lone one-bar turnaround) is
 *     dropped; a sung fragment under 4 bars that joined nothing (a one-bar chorus tag) is dropped too, counted in
 *     droppedFragments. A sung section or break that rounds to more than 16 bars becomes two sections of the same type,
 *     each half of it rounded again (20 → 12 + 12, 24 → 12 + 12, 32 → 16 + 16). Intro and outro round the same way and
 *     are capped at 16 (an intro of 1 bar is none).
 *  5. One length per sung type: the most common length of the type in the song, for every section of the type (a tie
 *     goes to the length met first in the song).
 *  6. A song with fewer than 3 sung sections, or without a chorus (the app's songs are built around one: its hooks,
 *     drops and title lines are the chorus's), cannot be mapped.
 *  "key" and "timeSignature" are dropped; keyChange/metreChange say whether the song had them. */
export function mapRealForm(sections: readonly TranscribedSection[]): MapResult {
  if (!Array.isArray(sections) || sections.length === 0) throw new Error('mapRealForm: the form is empty');
  const keyChange = sections.some((s) => s.key !== undefined);
  const metreChange = sections.some((s) => s.timeSignature !== undefined);
  // 1. types
  let items: { type: SectionType; bars: number }[] = sections.map((s, i) => {
    const type = TYPE_MAP[s.type];
    if (!type) throw new Error(`mapRealForm: section ${i}: unknown type ${JSON.stringify(s.type)} (known: ${Object.keys(TYPE_MAP).join(', ')})`);
    if (!Number.isInteger(s.bars) || s.bars <= 0) throw new Error(`mapRealForm: section ${i} (${s.type}): bars must be a positive whole number, got ${JSON.stringify(s.bars)}`);
    return { type, bars: s.bars };
  });
  // 2. intro and outro
  const first = items.findIndex((s) => isSung(s.type));
  if (first < 0) return { ok: false, reason: 'no sung section', keyChange, metreChange };
  let last = items.length - 1;
  while (!isSung(items[last]!.type)) last--;
  const introBars = items.slice(0, first).reduce((n, s) => n + s.bars, 0);
  const outroBars = items.slice(last + 1).reduce((n, s) => n + s.bars, 0);
  items = items.slice(first, last + 1).map((s) => (s.type === 'intro' || s.type === 'outro' ? { type: 'break', bars: s.bars } : s));
  // 3. fragments and neighbouring breaks
  const joined: { type: SectionType; bars: number }[] = [];
  for (const s of items) {
    const p = joined[joined.length - 1];
    if (p && p.type === s.type && (s.type === 'break' || s.bars < 4 || p.bars < 4)) p.bars += s.bars;
    else joined.push({ ...s });
  }
  // 4. lengths
  let droppedFragments = 0;
  const sized: { type: SectionType; bars: number }[] = [];
  for (const s of joined) {
    if (s.bars < 4 && isSung(s.type)) {
      droppedFragments++;
      continue;
    }
    const bars = round4(s.bars);
    if (bars === 0) {
      droppedFragments++;
      continue;
    }
    if (bars <= 16) sized.push({ type: s.type, bars });
    else for (const half of [Math.floor(bars / 2), Math.ceil(bars / 2)]) sized.push({ type: s.type, bars: Math.min(16, Math.max(4, round4(half))) });
  }
  // 5. one length per sung type
  const lengthOf = new Map<SectionType, number>();
  for (const type of SUNG_TYPES) {
    const counts = new Map<number, number>();
    for (const s of sized) if (s.type === type) counts.set(s.bars, (counts.get(s.bars) ?? 0) + 1);
    let best: number | undefined;
    for (const [bars, n] of counts) if (best === undefined || n > counts.get(best)!) best = bars; // Map order = first met
    if (best !== undefined) lengthOf.set(type, best);
  }
  const form: [SectionType, number][] = sized.map((s) => [s.type, lengthOf.get(s.type) ?? s.bars]);
  // 6. enough to sing
  const sung = form.filter(([t]) => isSung(t)).length;
  if (sung < 3) return { ok: false, reason: `only ${sung} sung section(s) after mapping`, keyChange, metreChange };
  if (!form.some(([t]) => t === 'chorus')) return { ok: false, reason: 'no chorus', keyChange, metreChange };
  const edge = (bars: number) => Math.min(16, round4(bars));
  return { ok: true, intro: edge(introBars), outro: edge(outroBars), form, keyChange, metreChange, droppedFragments };
}

/** Throws unless `form` obeys the app's rules: sections of 4 to 16 bars, one length per sung type, no intro or outro in
 *  the body. */
export function checkForm(form: Form, where: string): void {
  const lengths = new Map<string, number>();
  for (const [type, bars] of form) {
    if (type === 'intro' || type === 'outro') throw new Error(`${where}: an ${type} inside the body`);
    if (!Number.isInteger(bars) || bars < 4 || bars > 16) throw new Error(`${where}: ${type} of ${bars} bars (4 to 16 only)`);
    if ((SUNG_TYPES as readonly string[]).includes(type)) {
      const seen = lengths.get(type);
      if (seen !== undefined && seen !== bars) throw new Error(`${where}: ${type} of ${seen} and ${bars} bars (one length per sung type)`);
      lengths.set(type, bars);
    }
  }
}

export const REAL_FORMS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'structures');
export const realFormsFile = (folder: string) => resolve(REAL_FORMS_DIR, `real-forms-${folder}.json`);

const cache = new Map<string, readonly RealForm[]>();

/** The real forms of a transcription folder (data/structures/real-forms-<folder>.json), checked. */
export function loadRealForms(folder: string): readonly RealForm[] {
  const hit = cache.get(folder);
  if (hit) return hit;
  const file = realFormsFile(folder);
  const raw = JSON.parse(readFileSync(file, 'utf8')) as { songs?: unknown };
  if (!Array.isArray(raw.songs) || raw.songs.length === 0) throw new Error(`loadRealForms: ${file} has no songs`);
  const songs = raw.songs as RealForm[];
  for (const s of songs) {
    const where = `${file}: ${s.title}`;
    checkForm(s.form, where);
    for (const edge of [s.intro, s.outro])
      if (!Number.isInteger(edge) || edge < 0 || edge > 16 || edge % 4 !== 0) throw new Error(`${where}: intro/outro of ${edge} bars (0 to 16, in fours)`);
  }
  cache.set(folder, songs);
  return songs;
}

// Genre-typical song forms of a length that suits the genre (owner 2026-12-02: "Sometimes we get really short songs
// like a 1:30 mins ... make sure we get genre-typical, but varied structures out of the structure generator").
//
// The legacy generator drew every genre but schlager from one pool of five pop forms counted in bars, so a song's length
// in time followed its tempo: 1:36 at 129 bpm, 6:53 for a slow urban song. Here each genre has its own forms and a
// length window; a song draws its form, intro and outro among the combinations whose length at its tempo falls in the
// window (the closest when none does). Fresh songs only (STRUCTURE_PARAM); songs made before keep the legacy pick.
//
// Real forms (owner 2026-12-13): a genre with real songs' forms (data/structures/real-forms-<folder>.json, from the
// sheet-music transcriptions, structure/real-forms.ts) draws among those, so new songs are laid out like real songs of
// their genre. Songs made with the hand-written lists below (STRUCTURE_PARAM true) keep them.
//
// Forms list section types and bars; sections are numbered in order (verse1, verse2, ...). Every sung section type
// keeps one length within a form (lyrics and melodies are written per type). Sections of 4 to 16 bars only (the
// melody banks have no longer patterns).

import type { Rng } from '@casperaki/music-theory';
import { beatsPerBar, FOUR_FOUR, type TimeSignature } from '@casperaki/song-schema';

import { loadRealForms } from './real-forms.js';

/** The generator param marking a song made with the genre forms: set on every fresh song (freshGenerateParams); songs
 *  made before lack it and regenerate with the legacy pick, exactly as they were made. `true`: the hand-written
 *  GENRE_FORMS; REAL_FORMS_MARK: the real songs' forms where the genre has them (realGenreForms). */
export const STRUCTURE_PARAM = 'genreForms';
/** STRUCTURE_PARAM's value on songs made with the real forms (fresh songs since 2026-12-13). */
export const REAL_FORMS_MARK = 2;

/** Genres (GENRE_FORMS keys) with real forms → their transcription folder (data/vocals/transcriptions/<folder>).
 *  Rock, urban and organicVibes have no transcribed forms yet (2026-12-13) and keep the hand-written lists; adding a
 *  genre here, or re-running the converter with new songs, changes the forms of songs made with REAL_FORMS_MARK on
 *  regenerate, so it needs a new mark value. The "dance" folder (EDM) has no entry: EDM's forms are its recipe's own
 *  (genre recipes' structureChoices), not GENRE_FORMS. */
export const REAL_FORM_FOLDERS: Readonly<Record<string, string>> = {
  brightPop: 'brightPop',
  latin: 'latin',
  ballad: 'ballad',
  schlager: 'schlager',
  children: 'children',
};

export type SectionType = 'intro' | 'verse' | 'preChorus' | 'chorus' | 'bridge' | 'break' | 'outro';
export type Form = readonly (readonly [SectionType, number])[];

export interface GenreForms {
  /** The song's length window, in seconds. */
  readonly minSec: number;
  readonly maxSec: number;
  /** The intro's length options (bars), 0 = none. */
  readonly intros: readonly number[];
  /** The outro's length options (bars), 0 = none. */
  readonly outros: readonly number[];
  /** The body of the song (no intro or outro). */
  readonly forms: readonly Form[];
}

/** The most repeats of the tune in a children's song (design: one tune repeated 3 to 8 times). */
const CHILDREN_MAX_SECTIONS = 8;

/** A nursery song's body capped at CHILDREN_MAX_SECTIONS sung sections: the first ones, cut back to end on the song's own
 *  last section type (a verse and refrain song ends on its refrain). */
export function cappedChildrenForm(form: Form): Form {
  if (form.length <= CHILDREN_MAX_SECTIONS) return form;
  const lastType = form[form.length - 1]![0];
  const kept = form.slice(0, CHILDREN_MAX_SECTIONS);
  while (kept[kept.length - 1]![0] !== lastType) kept.pop();
  return kept;
}

/** A nursery form whose only sung tune is one section type sings it as verses: every repeat has words of its own
 *  (OWN_WORDS_TYPES). A chorus is only ever the refrain between verses, keeping its words (controller ruling, Task 7). */
export function childrenTuneAsVerses(form: Form): Form {
  const sung = new Set(form.map(([type]) => type).filter((t) => t !== 'intro' && t !== 'outro' && t !== 'break'));
  if (sung.size !== 1 || sung.has('verse')) return form;
  const [only] = [...sung];
  return form.map(([type, bars]) => (type === only ? (['verse', bars] as const) : ([type, bars] as const)));
}

function childrenForms(): Form[] {
  const forms = new Map<string, Form>();
  for (const s of loadRealForms('children')) {
    const form = childrenTuneAsVerses(cappedChildrenForm(s.form));
    forms.set(JSON.stringify(form), form);
  }
  return [...forms.values()];
}

const V = (bars = 8) => ['verse', bars] as const;
const P = (bars = 8) => ['preChorus', bars] as const;
const C = (bars = 8) => ['chorus', bars] as const;
const B = (bars = 8) => ['bridge', bars] as const;
const K = (bars = 4) => ['break', bars] as const;

/** Pop forms (Bright Pop, Casperaki Pop, Organic, Latin): verse-pre-chorus-chorus, the double final chorus, chorus
 *  first, doubled verses, a post-chorus break; short and long ones, so every tempo of the genre finds one that fits. */
const POP: readonly Form[] = [
  [V(), P(), C(), V(), P(), C(), B(), C(), C()],
  [V(), C(), V(), C(), B(), C(), C()],
  [V(), V(), P(), C(), V(), V(), P(), C(), B(), C()],
  [C(), V(), C(), V(), C(), B(), C()],
  [V(), P(), C(), K(), V(), P(), C(), K(), B(), C(), C()],
  [V(), P(), C(), V(), P(), C(), B(4), C(), C(), C()],
  [V(), C(), V(), C(), C()],
  [V(), P(), C(), V(), P(), C(), C()],
  [V(), V(), C(), C(), K(), V(), V(), C(), C(), B(), C(), C()],
  [V(16), P(4), C(), V(16), P(4), C(), B(), C(), C()],
];

/** The hand-written forms (songs marked STRUCTURE_PARAM true; for genres without real forms, every fresh song). Frozen:
 *  songs made with them regenerate from them. */
export const GENRE_FORMS: Readonly<Record<string, GenreForms>> = {
  brightPop: { minSec: 170, maxSec: 230, intros: [4, 8], outros: [0, 4, 8], forms: POP },
  // (Casperaki Pop runs as Bright Pop: these forms when its recipe has no structure of its own)
  organicVibes: {
    minSec: 180, maxSec: 250, intros: [4, 8], outros: [4, 8],
    forms: [...POP.filter((f) => f.length <= 10), [V(), V(), C(), V(), V(), C(), B(), C(), C()], [V(), C(), V(), C(), K(), B(), C()]],
  },
  latin: {
    minSec: 170, maxSec: 230, intros: [4, 8], outros: [0, 4, 8],
    forms: [...POP, [C(), V(), P(), C(), V(), P(), C(), B(), C()], [C(), V(), C(), K(), V(), C(), C()]],
  },
  ballad: {
    minSec: 200, maxSec: 280, intros: [4], outros: [4, 8],
    forms: [
      [V(), V(), C(), V(), C(), B(), C()],
      [V(), P(), C(), V(), P(), C(), B(), C()],
      [V(), C(), V(), C(), C()],
      [V(), V(), C(), V(), V(), C(), B(), C()],
      [V(), C(), V(), C(), B(4), C()],
      [V(), P(4), C(), V(), P(4), C(), B(), C(), C()],
    ],
  },
  rock: {
    minSec: 180, maxSec: 260, intros: [4, 8], outros: [4, 8],
    forms: [
      [V(), C(), V(), C(), B(), C(), C()],
      [V(), P(), C(), V(), P(), C(), B(), C()],
      [V(), V(), C(), V(), V(), C(), B(), C(), C()],
      [V(), C(), V(), C(), K(), B(16), C(), C()],
      [V(), P(4), C(), V(), P(4), C(), B(), C(), C()],
      [V(), V(), C(), C(), V(), V(), C(), C(), B(), C(), C()],
    ],
  },
  urban: {
    minSec: 170, maxSec: 250, intros: [4, 8], outros: [0, 4],
    forms: [
      [C(), V(16), C(), V(16), C()],
      [V(16), C(), V(16), C(), B(), C()],
      [C(), V(), V(), C(), V(), V(), C(), C()],
      [V(16), C(), V(16), C(), V(16), C()],
      [V(), C(), V(), C(), B(), C(), C()],
      [C(), V(16), C(), B(), V(16), C()],
    ],
  },
  // The children's genre (its kinds run as it): forms from the nursery songs (real-forms-children.json, the film songs
  // are in the childrenFilm folder, not here): one tune repeated 3 to 8 times, or a verse and a refrain alternating;
  // short intros and endings (2 or 4 bars, whatever the sheets print), at most 2½ minutes. Children is new, so no song
  // was made with older forms and this mapping needs no new mark (REAL_FORMS_MARK covers it).
  children: {
    minSec: 40, maxSec: 150, intros: [2, 4], outros: [2, 4],
    forms: childrenForms(),
  },
  // Schlager is fast (120-129 bpm): its forms double the choruses and repeat the last one, as the genre does.
  schlager: {
    minSec: 180, maxSec: 250, intros: [4, 8], outros: [0, 4, 8],
    forms: [
      [V(), C(), C(), V(), C(), C(), B(), C(), C(), C()],
      [V(), P(), C(), C(), V(), P(), C(), C(), C(), C()],
      [C(), V(), C(), C(), V(), C(), C(), B(), C(), C()],
      [V(), V(), C(), C(), V(), V(), C(), C(), C(), C()],
      [V(), P(), C(), C(), V(), P(), C(), C(), B(), C(), C()],
      [C(), V(16), C(), C(), V(16), C(), C(), C()],
      [V(), P(4), C(), C(), K(), V(), P(4), C(), C(), B(), C(), C(), C()],
    ],
  },
};

const realCache = new Map<string, GenreForms>();

/** A genre's forms for songs made with the real forms: the real songs' bodies (each distinct form once) with the intro
 *  and outro lengths they had (0 = none), in the hand-written entry's length window; the hand-written entry for a genre
 *  without real forms. */
export function realGenreForms(genre: string): GenreForms {
  const own = GENRE_FORMS[genre];
  if (!own) throw new Error(`realGenreForms: no genre forms for "${genre}"`);
  const folder = REAL_FORM_FOLDERS[genre];
  if (!folder) return own;
  const hit = realCache.get(genre);
  if (hit) return hit;
  const songs = loadRealForms(folder);
  const forms = new Map<string, Form>();
  // Children: capped repeats, and intro and outro 2 or 4 bars (many nursery sheets print none): the entry's own.
  if (genre === 'children') {
    const spec: GenreForms = { ...own, forms: childrenForms() };
    realCache.set(genre, spec);
    return spec;
  }
  for (const s of songs) forms.set(JSON.stringify(s.form), s.form);
  const lengths = (xs: number[]) => [...new Set(xs)].sort((a, b) => a - b);
  const spec: GenreForms = { minSec: own.minSec, maxSec: own.maxSec, intros: lengths(songs.map((s) => s.intro)), outros: lengths(songs.map((s) => s.outro)), forms: [...forms.values()] };
  realCache.set(genre, spec);
  return spec;
}

/** The genre forms a song uses by its STRUCTURE_PARAM mark (undefined: none, the legacy pick). */
export function genreFormsOf(genre: string, mark: unknown): GenreForms | undefined {
  if (mark === undefined || mark === false) return undefined;
  if (mark === true) {
    const spec = GENRE_FORMS[genre];
    if (!spec) throw new Error(`genreFormsOf: no genre forms for "${genre}"`);
    return spec;
  }
  if (mark === REAL_FORMS_MARK) return realGenreForms(genre);
  throw new Error(`genreFormsOf: unknown ${STRUCTURE_PARAM} value ${JSON.stringify(mark)}`);
}

/** Song length windows for genre recipes with their own form choices (picked among those that fit). */
export const RECIPE_WINDOWS: Readonly<Record<string, { readonly minSec: number; readonly maxSec: number }>> = {
  edm: { minSec: 165, maxSec: 240 },
  casperakiTechno: { minSec: 300, maxSec: 420 },
  casperakiDanceExtended: { minSec: 300, maxSec: 470 },
  casperakiPopCandidate: { minSec: 150, maxSec: 210 },
};

/** A song's length in seconds: `bars` bars of the metre `ts` at `bpm` quarter notes a minute. */
export const secondsOf = (bars: number, bpm: number, ts: TimeSignature): number => (bars * beatsPerBar(ts) * 60) / bpm;

/** The metre forms are measured in when they are drawn: common time in every metre, so a song draws the same form in
 *  every metre (ruling 2026-12-19: forms, section order and bar counts, are the same in every metre; 16-bar sections are
 *  normal in three-four and six-eight). */
const FORM_METRE: TimeSignature = FOUR_FOUR;

/** The song's sections: a form and intro/outro lengths drawn among those that fit the window at `bpm` (the closest
 *  when none does; measured in FORM_METRE, so every metre draws the same form). `byForm` (the real songs' forms): each form that fits with some intro and outro is as likely as
 *  another, then its intro and outro are drawn; otherwise every fitting combination is (a short form fits with more
 *  intros and outros, so it came up more often: Latin at 100 bpm drew the 4-bar choruses of 2 of its 24 real songs in
 *  10 songs of 24, 2026-12-14). Deterministic for one rng state. */
export function drawGenreForm(rng: Rng, spec: GenreForms, bpm: number, byForm = false): [string, number][] {
  const candidates: (readonly [SectionType, number])[][] = [];
  for (const form of spec.forms)
    for (const intro of spec.intros)
      for (const outro of spec.outros)
        candidates.push([...(intro ? [['intro', intro] as const] : []), ...form, ...(outro ? [['outro', outro] as const] : [])]);
  const sec = (c: readonly (readonly [SectionType, number])[]) => secondsOf(c.reduce((s, [, b]) => s + b, 0), bpm, FORM_METRE);
  const fits = candidates.filter((c) => sec(c) >= spec.minSec && sec(c) <= spec.maxSec);
  const miss = (c: readonly (readonly [SectionType, number])[]) => Math.max(spec.minSec - sec(c), sec(c) - spec.maxSec);
  const pool = fits.length > 0 ? fits : [candidates.reduce((a, b) => (miss(b) < miss(a) ? b : a))];
  if (byForm && fits.length > 0) {
    const bodyOf = (c: readonly (readonly [SectionType, number])[]) => JSON.stringify(c.filter(([t]) => t !== 'intro' && t !== 'outro'));
    const body = rng.pick([...new Set(pool.map(bodyOf))]);
    return numbered(rng.pick(pool.filter((c) => bodyOf(c) === body)));
  }
  return numbered(rng.pick(pool));
}

/** The sung section types whose melody repeats a pattern of 4, 8 or 16 bars (vocals/catchy/choose.ts patternBars). */
const SUNG = new Set(['verse', 'preChorus', 'chorus', 'bridge']);

/** A drawn real form (numbered, intro and outro included) with every 12-bar sung section type made 8 or 16 bars: a
 *  melody pattern is 4, 8 or 16 bars, and a 12-bar section over an 8-bar pattern copies bars whose lyric lines do not
 *  match the words (owner's decision via the coordinator, 2026-12-13: real 12-bar sections become 8 or 16). Each such type
 *  keeps one length; of the 8/16 choices the one whose song length is nearest the window wins (0 inside it), and
 *  equally near ones are drawn with `rng`. 4-bar sections stay (a 4-bar pattern). */
export function eightBarSung(form: readonly (readonly [string, number])[], spec: GenreForms, bpm: number, rng: Rng): [string, number][] {
  const typeOf = (name: string) => name.replace(/[0-9]+$/u, '');
  const twelves = [...new Set(form.filter(([name, bars]) => SUNG.has(typeOf(name)) && bars === 12).map(([name]) => typeOf(name)))];
  if (twelves.length === 0) return form.map(([n, b]) => [n, b]);
  let choices: Map<string, number>[] = [new Map()];
  for (const type of twelves) choices = choices.flatMap((c) => [8, 16].map((bars) => new Map([...c, [type, bars]])));
  const apply = (c: Map<string, number>): [string, number][] => form.map(([name, bars]) => [name, SUNG.has(typeOf(name)) && bars === 12 ? c.get(typeOf(name))! : bars]);
  const miss = (f: [string, number][]) => {
    const sec = secondsOf(f.reduce((n, [, b]) => n + b, 0), bpm, FORM_METRE);
    return Math.max(0, spec.minSec - sec, sec - spec.maxSec);
  };
  const forms = choices.map(apply);
  const best = Math.min(...forms.map(miss));
  return rng.pick(forms.filter((f) => miss(f) === best));
}

/** Section names numbered per type in order (intro and outro unnumbered, as the legacy names). */
export function numbered(form: readonly (readonly [string, number])[]): [string, number][] {
  const count = new Map<string, number>();
  return form.map(([type, bars]) => {
    if (type === 'intro' || type === 'outro') return [type, bars];
    const n = (count.get(type) ?? 0) + 1;
    count.set(type, n);
    return [`${type}${n}`, bars];
  });
}

/** A recipe's form choices narrowed to those that fit its window at `bpm`, measured in FORM_METRE (all of them without
 *  a window; the closest one when none fits). */
export function fittingRecipeForms<T extends readonly (readonly [string, number])[]>(choices: readonly T[], window: { minSec: number; maxSec: number } | undefined, bpm: number): readonly T[] {
  if (!window) return choices;
  const sec = (c: T) => secondsOf(c.reduce((s, [, b]) => s + b, 0), bpm, FORM_METRE);
  const fits = choices.filter((c) => sec(c) >= window.minSec && sec(c) <= window.maxSec);
  if (fits.length > 0) return fits;
  const miss = (c: T) => Math.max(window.minSec - sec(c), sec(c) - window.maxSec);
  return [choices.reduce((a, b) => (miss(b) < miss(a) ? b : a))];
}

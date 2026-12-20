// Choosing a section type's melody (owner 2026-12-04: patterns "worked wonders for the production"): many pitch shapes are
// laid on many rhythms, cut to the words when there are any, repaired and scored by the genre's habits, and one of the
// best few is drawn. The chorus comes first; the rest is scored against it, so the song lifts. The notes are recorded in
// the song's generator params, so it regenerates the same when the banks change.
// docs/superpowers/specs/2026-12-04-catchier-melodies-design.md

import { beatsPerBar, beatStrength, chordAtBeat, genreRecipe, splitBeat, type TimeSignature } from '@casperaki/song-schema';
import type { Rng } from '@casperaki/music-theory';
import { z } from 'zod';

import { recipeLessons, type GeneratorContext } from '../../context.js';
import { userChorusOf } from '../../hum/user-chorus.js';
import { bareLine, ECHO_TYPES } from '../free-lyrics.js';
import { keyOffsetFromC } from '../fit.js';
import { hookFitsType, loadBankIndex, loadPrecedentBank, rhythmBankFor, rhythmPool, TYPE_TO_SEGMENT, type Precedent } from '../precedents.js';
import { LEGACY_INDEX_TO_MIDI, MIN_NOTE } from '../range.js';
import { lyricLines } from '../lyric-lines.js';
import { recutBarsIn, recutFitIn, recutRhythmIn, ROOMY_WORDS_PARAM, SIXTEENTHS_PARAM, SECTION_PICKUP_BEATS, SECTION_PICKUPS_PARAM, STRESS_PUSHES_PARAM, type RecutRhythm } from '../recut.js';
import { copiedSong } from './copy-check.js';
import { drawPhrasing, endingCostOn, melodyCostOn, register, rhythmCost } from './cost.js';
import { loadPhrasing, rhythmHabits, type RhythmHabits } from './phrasing-habits.js';
import { marksOf, subPhrasesOf } from '../sub-phrases.js';
import { FIVE_NOTES, isFormulaHook, rhythmCloseness } from './formula.js';
import { habitsOf, type Habit, type SungType } from './habits.js';
import { lineForm, measureMelodyOn, notesByCount, precedentNotes, precedentNotesOn, type MelodyGrid, type Measure, type MelodyNote } from './measure.js';
import { hasPhrasing, isCatchy, melodyStyleOf } from './params.js';
import { clashes, LONG_BEATS, repairMelodyOn } from './repair.js';
import { hookStrategy, loadCatchyHooks, loadStyleHooks } from './hooks.js';
import { layShapeOn, repeatedLines, shapeOf, shapeOfOn, type Shape } from './shape.js';
import { songGenre, songStrategy, type Strategy } from './strategy.js';
import { loadMelodyStyles } from './styles.js';
import { termOn } from './rule-audit.js';
import { childrenLineShapes, isDerivedTune, STEPPED, WALK } from './children-metre-shapes.js';
import { ACTION_GAP_BEATS, actionGapsOkOn, CHILDREN_DRAWS, childrenMelodyOkIn, isChildren, withActionGapsOn, withoutClosingPickup } from './children-rules.js';
import { drawRuleWeights, inOwnStyle, isMetreProfile, RuleWeightsSchema, type AnyMelodyProfile, type MetreMelodyProfile, type RuleWeights } from './melody-profile.js';
import { isMetreSong, metreHabits, metreRhythmHabits, metreRhythms, metreShapes, notesPerSecond, songGrid, songProfile } from './metre-melody.js';
import { BANK_CHORUSES, BANK_SHAPE_SHARE, bankSections, cellCostOn, chorusMeanCeiling, drawEndingsOn, drawLiftUnder, drawLineForm, drawProfileRecut, drawRegister, drawShapeTargets, formOnRhythmOn, JOINED_LEAP_COST, JOINED_LEAPS_PARAM, joinedLeaps, jumpCostOn, mendJoinedLeaps, strongBeatsOnChordsOn, LIFT_WINDOW, type LineForm, MEAN_WINDOW, newEnoughOn, pitchRuleCostOn, shapeTargetCostOn, songCells, songLiftUnder, songRegister, VERSE_MEAN, verseCeiling } from './profile-rules.js';

export const CHOSEN_MELODIES_PARAM = 'chosenMelodies';

/** Thrown when no melody of a type can be chosen for the song (every shape on every rhythm was dropped); the edits that
 *  ask for another melody (New melody, New rhythm) answer it as a refusal. */
export class NoMelodyError extends Error {
  constructor(readonly type: string, message: string) {
    super(message);
    this.name = 'NoMelodyError';
  }
}

// a section's pickup starts before it (recut.ts SECTION_PICKUP_BEATS)
const NoteSchema = z.object({ start: z.number().min(-SECTION_PICKUP_BEATS), duration: z.number().positive(), midi: z.number().int() }).strict();
const ShapeSchema = z
  .object({ id: z.string().min(1), bars: z.number().int().positive(), lines: z.array(z.array(z.object({ midi: z.number().int(), duration: z.number().positive() }).strict()).readonly()).readonly() })
  .strict();
/** A chosen melody: its pitch shape as placed in the song's key (kept, so New rhythm can lay it again), the id of its rhythm, and its notes over one
 *  pattern of `bars` bars (MIDI, in the song's key). */
/** `rules`: the rule weights a melody of a genre with a melody profile was chosen with (drawn per melody). */
export const ChosenMelodySchema = z.object({ shape: ShapeSchema, rhythm: z.string().min(1), bars: z.number().int().positive(), notes: z.array(NoteSchema).min(1).readonly(), rules: RuleWeightsSchema.optional() }).strict();
export type ChosenMelody = z.infer<typeof ChosenMelodySchema>;
/** By part: a section type, or a section with words of its own ("verse2"). */
export type ChosenMelodies = Readonly<Record<string, ChosenMelody>>;

export function chosenMelodiesOf(params: Readonly<Record<string, unknown>> | undefined): ChosenMelodies {
  const raw = params?.[CHOSEN_MELODIES_PARAM];
  return raw === undefined ? {} : z.record(z.string().min(1), ChosenMelodySchema).parse(raw);
}

/** How long a melody a section sings before it repeats: as many lyric lines as before catchy melodies. */
export const patternBars = (sectionBars: number): number =>
  sectionBars >= 16 ? 16 : sectionBars >= 8 ? 8 : sectionBars >= 4 ? 4 : sectionBars;

/** Whether a section type's melody is chosen here: a hummed chorus stays the user's. A three-four or six-eight song's
 *  melodies are all chosen here, on its metre's profile, whatever marks it carries (metre-melody.ts: the precedent
 *  dispatcher has only common-time banks). */
export const usesCatchy = (ctx: GeneratorContext, type: string): boolean => (isCatchy(ctx) || isMetreSong(ctx)) && !(type === 'chorus' && userChorusOf(ctx.params.params));

/** The song's melody style: none in three-four and six-eight (every style's hooks are common-time melodies, so the metre's
 *  profile sings its own real songs' tunes instead: metre-melody.ts), else its own (params.ts melodyStyleOf). */
const styleOf = (ctx: GeneratorContext) => (isMetreSong(ctx) ? undefined : melodyStyleOf(ctx));

/** The song's metre profile (metre songs only; an error for a common-time song). */
function metreProfileOf(ctx: GeneratorContext): MetreMelodyProfile {
  const profile = songProfile(ctx);
  if (!profile || !isMetreProfile(profile)) throw new Error(`catchy: a ${ctx.timeSignature} song has no metre melody profile`);
  return profile;
}

/** In three-four and six-eight, the cost of a melody all of whose lyric lines end on a weak beat (weakEnds): the metre
 *  banks end most lines on the bar's first beat (or six-eight's second pulse), and a line ending off them is heard to
 *  stop short. */
const METRE_WEAK_END = 4;

/** The share of a melody's lyric lines (as lyricLines cuts them in the metre `ts`) whose last note starts on a weak beat. */
function weakEnds(ts: TimeSignature, notes: readonly MelodyNote[], bars: number): number {
  const lines = lyricLines(recutBarsIn(ts, { bars, notes: notes.map((n) => ({ start: n.start, duration: n.duration })) }), ts);
  if (lines.length === 0) return 0;
  return lines.filter((l) => beatStrength(ts, splitBeat(ts, l.at(-1)!.start).beat) === 'weak').length / lines.length;
}

/** Lyric lines in a pattern of `bars` bars on the grid (common time: one per two bars). */
const linesIn = (grid: MelodyGrid, bars: number): number => Math.ceil((bars * grid.barBeats) / grid.lineBeats);

// ---- the pools ----

const RHYTHMS = 14;
const SHAPES = 14;
/** What a beat of silence inside a chorus line costs: its phrase is sung in one go. */
const BROKEN_PHRASE = 30;
/** Hooks drawn for a chorus without words: enough to choose from, few enough that songs differ. */
const HOOKS_WITHOUT_WORDS = 24;
/** Chorus hooks not written to the formula that are tried on words, besides all of the formula's. */
const OTHER_HOOKS = 40;
/** What a chorus costs whose words leave nothing of the hook's rhythm in its first line (half as much in its last). */
const HOOK_LOST = 24;
/** What a chorus costs whose every note clashes with its chords: a hook goes where its notes fit. */
const HOOK_CLASHES = 40;
/** What a hook of another strategy than the song's costs. */
const OTHER_STRATEGY = 2;
/** What a chorus hook not written to the formula costs in a genre that keeps its rhythm fully (formula.ts). */
const NOT_FORMULA = 5;
/** The share of other sections' rhythms and shapes drawn from the formula's hooks in such a genre. */
const FORMULA_SHARE = 0.8;
/** What a melody costs whose notes all lie outside the five that carry the formula's tunes. */
const OFF_FIVE_NOTES = 15;
/** Choruses of a melody style a song chooses from: not all, so its songs do not share the few that suit most words. */
const STYLE_HOOKS = 15;
/** The cheapest this many are drawn from evenly. */
const BEST = 6;
/** The chorus's average pitch (MIDI): room for the verse under it, and not at the top of the voice throughout. */
const CHORUS_MEAN = { min: 65, max: 68 } as const;
const PER_SEMITONE_OFF_MEAN = 1.5;
/** In three-four and six-eight the bank has two or three choruses to place, and the verse's lift is drawn under the
 *  chorus as placed (their real songs lift little or not at all: a chorus over its window leaves no verse in range), so a
 *  semitone off the window costs as much as a note out of range. */
const METRE_PER_SEMITONE_OFF_MEAN = 10;
/** How far a shape may move from where it was written, in steps of the scale. */
const SCALE_STEPS = 3;
/** What a note that will have to move costs while the placements are compared. */
const MISPLACED = 10;
/** Three-four and six-eight: what each note of a placement outside the singing range costs, more than any other term. */
const METRE_OUT_OF_RANGE = 1000;

const sungType = (type: string): SungType => (type === 'break' ? 'bridge' : (type as SungType));

/** Different entries drawn at random, up to `count`. */
function drawSome<T>(rng: Rng, from: readonly T[], count: number): T[] {
  const left = [...from];
  const out: T[] = [];
  while (out.length < count && left.length > 0) out.push(...left.splice(rng.int(0, left.length - 1), 1));
  return out;
}

const notesPerBar = (p: Precedent): number => Object.keys(p.melody).length / (p.properties.end - p.properties.start);

/** A three-four or six-eight song's rhythms for a section type: the metre bank's sung sections, its type's own among
 *  them, slow enough to sing at the song's tempo (metre-melody.ts metreRhythms); none is an error. */
export function metreRhythmsAt(ctx: GeneratorContext, type: string): Precedent[] {
  const profile = metreProfileOf(ctx);
  const singable = metreRhythms(profile, sungType(type)).filter((p) => notesPerSecond(ctx.timeSignature, notesPerBar(p), ctx.params.bpm) <= loadBankIndex().tempoFit.maxNotesPerSecond);
  if (singable.length === 0) throw new Error(`catchy: no ${profile.genre} rhythm is slow enough to sing at ${ctx.params.bpm} bpm in ${ctx.timeSignature}`);
  return singable;
}

function rhythmsFor(ctx: GeneratorContext, type: string, bars: number, rng: Rng): Precedent[] {
  // three-four and six-eight: the metre bank's sung sections, its type's own among them, slow enough to sing at the
  // song's tempo (metre-melody.ts)
  if (isMetreSong(ctx)) return drawSome(rng, metreRhythmsAt(ctx, type), RHYTHMS);
  const ofLength = (desiredPatternLength: number) => rhythmPool({ desiredPatternLength, segmentType: sungType(type), genre: ctx.params.genre, tempo: ctx.params.bpm });
  // The banks have few rhythms under 8 bars: a short pattern also takes the start of a longer one.
  const pool = bars < 8 ? [...new Set([...ofLength(bars), ...ofLength(8)])] : ofLength(bars);
  const formula = mainHooks(ctx, sungType(type));
  const own = drawSome(rng.fork('formula'), formula, Math.round(RHYTHMS * FORMULA_SHARE * (melodyStyleOf(ctx) ? 1 : rhythmCloseness(songGenre(ctx)))));
  return [...own, ...drawSome(rng, pool, RHYTHMS - own.length)];
}

/** The hooks a song's melodies mostly come from, slow enough to sing at its tempo: its melody style's, or those written to the formula. */
function mainHooks(ctx: GeneratorContext, type: SungType): Precedent[] {
  const style = melodyStyleOf(ctx);
  const hooks = style ? loadStyleHooks(style) : loadCatchyHooks().filter((p) => isFormulaHook(String(p.id)));
  return hooks.filter((p) => TYPE_TO_SEGMENT[p.properties.type ?? ''] === type && (notesPerBar(p) * ctx.params.bpm) / 240 <= loadBankIndex().tempoFit.maxNotesPerSecond);
}

/** Shapes for the section type: FORMULA_SHARE of them the formula's hooks, the others drawn from the banks by their
 *  recipe weights, half of those hooks from the song's strategy. The formula goes before a recipe's own melody lessons
 *  (owner 2026-12-04: "The new rules trump everything"). */
function shapesFor(ctx: GeneratorContext, type: string, rng: Rng): Shape[] {
  const own = sungType(type);
  // three-four and six-eight: the metre bank's sections of the type are the shapes (metre-melody.ts metreShapes)
  if (isMetreSong(ctx)) {
    const real = drawSome(rng, metreShapes(metreProfileOf(ctx), own), SHAPES).map((p) => shapeOfOn(songGrid(ctx), p));
    // A children's song: its few nursery tunes, every one, then the tunes made from their lines as extra material (the
    // stepped and walked ones, and others drawn up to SHAPES more; children-metre-shapes.ts). A fresh melody sings an
    // owner's tune whenever one keeps the rules (chooseOnce).
    if (!isChildren(songGenre(ctx))) return real;
    const made = childrenLineShapes(real);
    const always = made.filter((s) => s.id.endsWith(WALK) || s.id.endsWith(STEPPED));
    return [...real, ...always, ...drawSome(rng.fork('children-lines'), made.filter((s) => !always.includes(s)), SHAPES - real.length)];
  }
  const index = loadBankIndex();
  const weights = index.recipes?.[own];
  if (!weights || !index.hooks) throw new Error(`catchy: the bank index has no recipes for the ${own}`);
  const hooksId = index.hooks.bank;
  const ofType = (bank: string) => loadPrecedentBank(bank).filter((p) => TYPE_TO_SEGMENT[p.properties.type ?? ''] === own);
  const hooks = (style: string | undefined) =>
    [...ofType(hooksId), ...loadCatchyHooks().filter((p) => TYPE_TO_SEGMENT[p.properties.type ?? ''] === own)].filter((p) => p.properties.useRemix && hookFitsType(p, false) && (style === undefined || p.properties['style'] === style));

  const banks: { weight: number; shapes: readonly Precedent[] }[] = [];
  const styled = [...hooks(ctx.params.genre), ...hooks(undefined).filter((p) => p.properties['style'] === undefined)];
  const strategy = songStrategy(ctx);
  const weight = weights.hookWhole + weights.hookOnHook + weights.hookOnStyle;
  banks.push({ weight: weight / 2, shapes: styled }, { weight: weight / 2, shapes: styled.filter((p) => hookStrategy(String(p.id)) === strategy) });
  const curated = Object.entries(weights.curatedBanks);
  const total = curated.reduce((a, [, w]) => a + w, 0);
  for (const [bank, w] of curated) banks.push({ weight: ((weights.curatedOnStyle + weights.curatedOnHook) * w) / total, shapes: ofType(bank) });
  // His pitches for every genre: the formula's hooks are FORMULA_SHARE of the shapes drawn.
  const others = banks.reduce((a, b) => a + b.weight, 0);
  banks.push({ weight: (others * FORMULA_SHARE) / (1 - FORMULA_SHARE), shapes: mainHooks(ctx, own) });
  // A genre with a melody profile, in its own style: BANK_SHAPE_SHARE of the shapes from its real songs' sections.
  const profile = songProfile(ctx);
  if (profile && !isMetreProfile(profile) && inOwnStyle(profile, melodyStyleOf(ctx)) && termOn('bankShapes')) {
    const all = banks.reduce((a, b) => a + b.weight, 0);
    banks.push({ weight: (all * BANK_SHAPE_SHARE) / (1 - BANK_SHAPE_SHARE), shapes: bankSections(profile, own) });
  }
  const usable = banks.filter((b) => b.weight > 0 && b.shapes.length > 0);
  if (usable.length === 0) throw new Error(`catchy: no melody shape for a ${songGenre(ctx)} ${type}`);
  const drawn = new Map<string, Precedent>();
  for (let i = 0; i < SHAPES; i++) {
    const p = rng.pick(rng.pickWeighted(usable, usable.map((b) => b.weight)).shapes);
    drawn.set(String(p.id), p);
  }
  return [...drawn.values()].map(shapeOf);
}

/** Hooks of our own for a chorus: pitches and rhythm stay one idea (owner 2026-12-04: choruses of one song's shape on
 *  another's rhythm were "worse than the verses"). All are tried: the words have to fall on the hook's own rhythm. */
function chorusHooks(ctx: GeneratorContext): Precedent[] {
  if (melodyStyleOf(ctx)) {
    const own = mainHooks(ctx, 'chorus');
    if (own.length === 0) throw new Error(`catchy: no ${melodyStyleOf(ctx)} chorus for a song at ${ctx.params.bpm} bpm`);
    return own;
  }
  const index = loadBankIndex();
  if (!index.hooks) throw new Error('catchy: the bank index has no hooks');
  const pool = [...loadPrecedentBank(index.hooks.bank), ...loadCatchyHooks()].filter(
    (p) =>
      p.properties.type === 'Chorus' &&
      p.properties.useRemix &&
      (p.properties['style'] === ctx.params.genre || p.properties['style'] === undefined) &&
      (notesPerBar(p) * ctx.params.bpm) / 240 <= index.tempoFit.maxNotesPerSecond,
  );
  if (pool.length === 0) throw new Error(`catchy: no chorus hook for a ${songGenre(ctx)} song at ${ctx.params.bpm} bpm`);
  return pool;
}

/** A song's choice of its melody style's choruses: line 3's tune comes back where its words do; without words, as often
 *  as in the style. Where the style has too few of the wanted kind, all its choruses are tried. */
function styleChoruses(all: readonly Precedent[], parts: readonly Part[], rng: Rng, count = STYLE_HOOKS): Precedent[] {
  const comesBack = (p: Precedent) => lineForm(precedentNotes(p).notes)[2] === 'A';
  const words = parts.find((p) => p.lines)?.lines;
  const wanted = words ? words.length > 2 && bareLine(words[2]!) === bareLine(words[0]!) : comesBack(rng.pick(all));
  const fitting = all.filter((p) => comesBack(p) === wanted);
  return drawSome(rng, fitting.length >= BEST ? fitting : all, count);
}

/** The habits without notes per bar, which songs with phrasing take from precedents near their tempo (rhythmCost). */
function tempoFree<T extends object>(habits: T): T {
  const { notesPerBar: _, ...rest } = habits as T & { notesPerBar?: unknown };
  return rest as T;
}

// ---- rhythms over the section ----

/** One part's notes without pitches, and how they were cut when there are words. */
export interface LaidRhythm {
  readonly notes: readonly { readonly start: number; readonly duration: number }[];
  readonly recut?: RecutRhythm;
}
interface Laid {
  readonly id: string;
  readonly parts: Readonly<Record<string, LaidRhythm>>;
  /** recutFit, the average over the parts. */
  readonly wordFit: number;
}

/** The rhythm repeated over `bars` bars, one note at a time. */
function tiled(grid: MelodyGrid, p: Precedent, bars: number): { start: number; duration: number }[] {
  const own = precedentNotesOn(grid, p);
  const per = grid.barBeats;
  const out: { start: number; duration: number }[] = [];
  for (let at = 0; at < bars; at += own.bars) for (const n of own.notes) if (at * per + n.start < bars * per) out.push({ start: at * per + n.start, duration: n.duration });
  out.sort((a, b) => a.start - b.start);
  return out.map((n, i) => ({ ...n, duration: Math.min(n.duration, (out[i + 1]?.start ?? bars * per) - n.start) })).filter((n) => n.duration > 0);
}

export interface Part {
  readonly part: string;
  /** Its words, one line per two bars. */
  readonly lines?: readonly string[];
}

/** Beats of silence inside the lines, per line; half a beat is a breath between words. */
const silences = (ts: TimeSignature, recut: RecutRhythm): number => {
  const lines = lyricLines(recutBarsIn(ts, recut), ts);
  const rest = (line: (typeof lines)[number]) => line.reduce((a, n, i) => a + (i === 0 ? 0 : Math.max(0, n.start - line[i - 1]!.start - line[i - 1]!.duration - 0.5)), 0);
  return lines.reduce((a, line) => a + rest(line), 0) / lines.length;
};

/** How much of a hook's rhythm the words changed: in its first line, and half as much in its last. */
function hookLost(grid: MelodyGrid, hook: Precedent, recut: RecutRhythm): number {
  const ts = grid.timeSignature;
  const own = lyricLines(recutBarsIn(ts, { ...recut, notes: tiled(grid, hook, recut.bars) }), ts);
  const cut = lyricLines(recutBarsIn(ts, recut), ts);
  const lost = (line: number) => {
    const a = new Set(own[line]?.map((n) => n.start));
    const b = new Set(cut[line]!.map((n) => n.start));
    return 1 - [...a].filter((x) => b.has(x)).length / new Set([...a, ...b]).size;
  };
  return (2 * lost(0) + lost(Math.min(cut.length, 4) - 1)) / 3;
}

/** Lines 3 and 4 are sung to the rhythm of lines 1 and 2; in a melody style only where the melody itself does it. */
const ECHOES = 0.6;
const echoes = (ctx: GeneratorContext, type: string, p: Precedent): boolean => {
  if (!ECHO_TYPES.has(type)) return false;
  if (!styleOf(ctx)) return true;
  const { notes, bars } = precedentNotes(p);
  return measureMelodyOn(songGrid(ctx), notes, bars).rhythmRepeat >= ECHOES;
};

/** Songs with phrasing: the rhythm habits of the precedents near the song's tempo, from the style's songs or the
 *  genre's rhythm bank. */
function phrasingRhythm(ctx: GeneratorContext, type: string): RhythmHabits | undefined {
  // three-four and six-eight: the metre bank's lines (metre-melody.ts)
  if (isMetreSong(ctx)) return metreRhythmHabits(metreProfileOf(ctx), sungType(type));
  return hasPhrasing(ctx) ? rhythmHabits(melodyStyleOf(ctx) ?? rhythmBankFor(ctx.params.genre, sungType(type)), ctx.params.bpm) : undefined;
}

/** Whether the song was made with sixteenths allowed (recorded when it was made). */
function sixteenthsOf(ctx: GeneratorContext): boolean {
  // three-four and six-eight: as the metre's real songs sing them (its profile), every song alike
  if (isMetreSong(ctx)) return metreProfileOf(ctx).sixteenths;
  const v = ctx.params.params?.[SIXTEENTHS_PARAM];
  if (typeof v !== 'boolean') throw new Error(`catchy: a song made with phrasing has no record of whether sixteenths are allowed (params.${SIXTEENTHS_PARAM})`);
  return v;
}

function layRhythm(ctx: GeneratorContext, type: string, p: Precedent, bars: number, parts: readonly Part[], form?: LineForm, weights?: RuleWeights, opensSong = false, gap = false): Laid {
  const profile = songProfile(ctx);
  const grid = songGrid(ctx);
  const lines = linesIn(grid, bars);
  const out: Record<string, LaidRhythm> = {};
  const habits = phrasingRhythm(ctx, type);
  // Which lines may run eighths, at the precedents' share of such lines.
  const runsRng = ctx.rng.fork(`phrasing/runs/${type}/${p.id}`);
  const phrasing = habits && {
    runs: Array.from({ length: lines }, () => runsRng.next() < habits.measures.eighthRuns!.mean),
    sixteenths: sixteenthsOf(ctx),
    ...(ctx.params.params?.[ROOMY_WORDS_PARAM] === true ? { roomyWords: true } : {}),
    ...(ctx.params.params?.[STRESS_PUSHES_PARAM] === true ? { stressPushes: true } : {}),
    ...(ctx.params.params?.[SECTION_PICKUPS_PARAM] === true && !opensSong ? { sectionPickups: true } : {}),
    // A genre with a melody profile: pickups, held words and the song's own bar rhythms (rhythm rule, its weight).
    ...(profile ? { schlager: { ...drawProfileRecut(profile, lines, ctx.rng.fork(`schlager/recut/${type}/${p.id}`), weights && weights.rhythm > 0 ? songCells(profile, ctx.params.seed) : new Set<string>()), ...(form ? { echoFrom: form.map((f) => f?.from) } : {}), pickupWeight: weights?.rhythm ?? 1 } } : {}),
  };
  let wordFit = 0;
  for (const { part, lines: words } of parts) {
    if (!words) {
      // A children's tune in three-four or six-eight ends its section on its line's last strong note: a pickup into a
      // next line the section does not have is left out (children-rules.ts withoutClosingPickup).
      const notes = tiled(grid, p, bars);
      const end = bars * grid.barBeats;
      out[part] = { notes: isChildren(songGenre(ctx)) && isMetreSong(ctx) ? withoutClosingPickup(ctx.timeSignature, notes, bars, gap ? end - ACTION_GAP_BEATS : end) : notes };
      continue;
    }
    const lines = words;
    // The lines' sub-phrase marks, stored apart from the words (sub-phrases.ts).
    const marked = phrasing && { ...phrasing, subPhrases: marksOf(subPhrasesOf(ctx.params.params), part, lines) };
    // An action song's tune (children-rules.ts): every line leaves its last 2 beats empty, under words too.
    const recut = recutRhythmIn(ctx.timeSignature, p, lines, { bpm: ctx.params.bpm, bars, echo: echoes(ctx, type, p), repeatLines: type === 'chorus', ...(gap ? { restBeats: ACTION_GAP_BEATS, everyLineRests: true } : {}), ...(marked ? { phrasing: marked } : {}) });
    out[part] = { notes: recut.notes, recut };
    wordFit += (recutFitIn(ctx.timeSignature, recut, lines) + (type === 'chorus' ? BROKEN_PHRASE * silences(ctx.timeSignature, recut) + HOOK_LOST * hookLost(grid, p, recut) : 0)) / parts.length;
  }
  return { id: String(p.id), parts: out, wordFit };
}

// ---- placing a shape ----

const pc = (midi: number) => ((midi % 12) + 12) % 12;
const MAJOR = [0, 2, 4, 5, 7, 9, 11];

/** The note moved by steps of the major scale on `tonic`; a note between two steps keeps its distance to the lower one. */
function moveInScale(midi: number, tonic: number, steps: number): number {
  const at = pc(midi - tonic);
  const degree = MAJOR.filter((s) => s <= at).length - 1;
  const to = degree + steps;
  return midi - MAJOR[degree]! + 12 * Math.floor(to / 7) + MAJOR[((to % 7) + 7) % 7]!;
}

const habitsFor = (ctx: GeneratorContext, type: string): Readonly<Record<Measure, Habit>> => {
  // three-four and six-eight: measured on the metre bank (metre-melody.ts)
  if (isMetreSong(ctx)) return metreHabits(metreProfileOf(ctx), sungType(type));
  const style = melodyStyleOf(ctx);
  return style ? loadMelodyStyles()[style].sections[sungType(type)].measures : habitsOf(songGenre(ctx), sungType(type));
};

/** The type's highest note (MIDI): the recipe's lesson or the banks' ceiling, and never over the chorus. */
function ceiling(ctx: GeneratorContext, type: string, chorus: { readonly peak: number } | undefined): number {
  const lesson = recipeLessons(ctx)?.melodyMaxNote?.[type as 'chorus'];
  const own = lesson ?? loadBankIndex().hooks?.maxNote[sungType(type)];
  if (own === undefined) throw new Error(`catchy: the bank index has no highest note for the ${type}`);
  return Math.min(own + LEGACY_INDEX_TO_MIDI, chorus?.peak ?? Infinity);
}

// ---- choosing ----

export interface ChooseRequest {
  readonly ctx: GeneratorContext;
  readonly type: string;
  /** The pattern's length. */
  readonly bars: number;
  readonly chordAt: (beat: number) => string;
  readonly parts: readonly Part[];
  /** The chosen chorus; not for the chorus itself. */
  readonly chorus?: { readonly mean: number; readonly peak: number };
  /** Only the other half is drawn again: a chosen melody's shape kept where it was, or the laid rhythm of each part, or the rhythm to cut to new words
   *  (`otherRhythms`: that rhythm and the type's usual candidates, the words' stresses choosing among them). */
  readonly keep?: { readonly shape?: Shape; readonly laid?: Readonly<Record<string, LaidRhythm>>; readonly rhythmId?: string; readonly source?: Precedent; readonly otherRhythms?: boolean };
  /** Melodies it must differ from. */
  readonly not?: ChosenMelodies;
  /** The rng fork. */
  readonly stream: string;
  /** The type opens the song: its sections take no pickup (there is nothing before the song). */
  readonly opensSong?: boolean;
  /** The song's sung section types (children's songs: the repeated tune is the verse, or the chorus without one). */
  readonly sungTypes?: readonly string[];
}
export type Chosen = Readonly<Record<string, ChosenMelody & { readonly recut?: RecutRhythm }>>;

const isRecutError = (err: unknown): err is Error => err instanceof Error && err.message.startsWith('recut:');

/** Whether a melody is sung on a walked tune, or on any tune made from the owner's tunes' lines (children-metre-shapes.ts). */
const isWalked = (melodies: Chosen): boolean => Object.values(melodies).some((m) => m.shape.id.endsWith(WALK));
const isDerived = (melodies: Chosen): boolean => Object.values(melodies).some((m) => isDerivedTune(m.shape.id));

/** A section type's melody. A children's song's is drawn again until it keeps the toddler rules (children-rules.ts):
 *  a narrow range, mostly steps, and in an action song the gap at the end of every line of the repeated tune; after
 *  CHILDREN_DRAWS draws it is an error naming the last reason. */
export function chooseMelody(r: ChooseRequest): Chosen {
  const genre = songGenre(r.ctx);
  if (!isChildren(genre)) return chooseOnce(r, false);
  if (!r.sungTypes) throw new Error(`catchy: a children's ${r.type} melody needs the song's sung section types (which one is the repeated tune)`);
  const tune = r.sungTypes.includes('verse') ? 'verse' : 'chorus';
  const gap = genre === 'childrenAction' && r.type === tune;
  let why = '';
  // (three-four and six-eight: a draw with no melody that keeps the rules, NoMelodyError, gives way to the next draw;
  // the last draw's stands)
  const metre = isMetreSong(r.ctx);
  for (let draw = 0; draw < CHILDREN_DRAWS; draw++) {
    let chosen: Chosen;
    try {
      chosen = chooseOnce(draw === 0 ? r : { ...r, stream: `${r.stream}/children-${draw}` }, gap);
    } catch (err) {
      if (!metre || !(err instanceof NoMelodyError) || draw === CHILDREN_DRAWS - 1) throw err;
      continue;
    }
    // Every melody keeps the rules, a kept shape on a new rhythm too (words go on the tune without choosing again:
    // children-words.ts); the gap is the rhythm's.
    why = Object.entries(chosen).flatMap(([part, m]) => [childrenMelodyOkIn(r.ctx.timeSignature, m.notes), ...(gap ? [actionGapsOkOn(songGrid(r.ctx), m.notes, m.bars)] : [])].filter((c) => !c.ok).map((c) => `${part}: ${c.why}`))[0] ?? '';
    if (why === '') return chosen;
  }
  throw new Error(`catchy: no children's ${r.type} melody kept the toddler melody rules in ${CHILDREN_DRAWS} draws (the last: ${why})`);
}

/** A rhythm with the action gap (children-rules.ts), laid over `bars` bars: the precedent repeated to the section's
 *  length, then the last 2 beats of each 2-bar line left empty. */
function withGaps(grid: MelodyGrid, p: Precedent, bars: number): Precedent {
  const per = grid.barBeats;
  const from = p.properties.start * per;
  const length = (p.properties.end - p.properties.start) * per;
  const own = Object.entries(p.melody).map(([beat, ns]) => ({ start: Number.parseFloat(beat) - from, duration: ns[0]!.duration, ns })).filter((n) => n.start >= 0 && n.start < length);
  const laid: typeof own = [];
  for (let at = 0; at < bars * per; at += length) for (const n of own) if (at + n.start < bars * per) laid.push({ ...n, start: at + n.start });
  laid.sort((a, b) => a.start - b.start);
  const clipped = laid.map((n, i) => ({ ...n, duration: Math.min(n.duration, (laid[i + 1]?.start ?? bars * per) - n.start) }));
  const key = (b: number) => (Number.isInteger(b) ? `${b}.0` : String(b));
  const kept = withActionGapsOn(grid, clipped, bars);
  if (kept.length === 0) throw new Error(`catchy: the rhythm ${String(p.id)} has no notes outside the action gaps`);
  return { ...p, properties: { ...p.properties, start: 0, end: bars }, melody: Object.fromEntries(kept.map((n) => [key(n.start), n.ns.map((x, i) => (i === 0 ? { ...x, duration: n.duration } : x))])) };
}

/** A children's song's words cut onto `rhythm` as its melodies' rhythms are (layRhythm: the song's phrasing, sixteenths
 *  and pickups; in an action song's tune the gaps): New rhythm keeps the tune's pitches on it (vocal-edits.ts). Throws a
 *  `recut:` error when the words do not go on it. */
export function cutChildrenWords(ctx: GeneratorContext, type: string, rhythm: Precedent, bars: number, part: string, lines: readonly string[], opensSong: boolean, gap: boolean): RecutRhythm {
  const laid = layRhythm(ctx, type, gap ? withGaps(songGrid(ctx), rhythm, bars) : rhythm, bars, [{ part, lines }], undefined, undefined, opensSong, gap).parts[part]?.recut;
  if (!laid) throw new Error(`catchy: the ${part}'s words were not cut onto the rhythm ${String(rhythm.id)}`);
  return laid;
}

function chooseOnce(r: ChooseRequest, gap: boolean): Chosen {
  const { ctx, type, bars, chorus } = r;
  const rng = ctx.rng.fork(r.stream);
  const strategy: Strategy = songStrategy(ctx);
  // three-four and six-eight: the metre's profile and its real songs' tunes for every rule (metre-melody.ts)
  const metre = isMetreSong(ctx);
  const grid = songGrid(ctx);
  const lines = linesIn(grid, r.bars);
  const style = styleOf(ctx);
  const habits = habitsFor(ctx, type);
  const tonic = keyOffsetFromC(ctx.params.key);
  const scale = new Set(MAJOR.map((s) => (s + tonic) % 12));
  // Songs with phrasing: notes sit on their chords, leap and end their lines as the precedents do (Catchy hook: Dr. Luke's).
  // Their rhythms come close to the precedents' near the song's tempo: the style's songs, or the genre's rhythm bank.
  const rhythmHabit = phrasingRhythm(ctx, type);
  // A genre with a melody profile: its key rules, each weighted afresh for this melody (a rule may sit out), recorded with it.
  const profile: AnyMelodyProfile | undefined = songProfile(ctx);
  const weights = profile ? drawRuleWeights(rng.fork('rules')) : undefined;
  // (a metre song always phrases: the pitch habits read here are shares of notes and leaps, not of bars)
  const drawn = metre || hasPhrasing(ctx) ? drawPhrasing(loadPhrasing().pitch[style ?? 'catchyHook'], sungType(type), lines, tonic, rng.fork('phrasing')) : undefined;
  // Schlager variety: each line's ending degree drawn too; the song's register (a new melody draws again); the
  // section's widest leap, motif reuse and contour mix drawn from one of the bank's sections of its type.
  // Line endings: each line's drawn from the real songs' endings on the chord its ending sits on (the endings rule).
  const phrasing = drawn && profile ? { ...drawn, endings: weights!.endings > 0 && termOn('endings') ? drawEndingsOn(grid, profile, sungType(type), lines, r.chordAt, tonic, rng.fork('schlager/endings')) : undefined } : drawn;
  const reg = profile && weights!.register > 0 ? (r.not ? drawRegister(profile, rng.fork('schlager/register')) : songRegister(profile, ctx.params.seed)) : undefined;
  // (in three-four and six-eight no higher than a verse can lie under at the profile's lifts: their real songs lift little.
  // That holds whether or not this chorus weighs the register: the verse after it may, and then needs a lift under it.)
  const top = ceiling(ctx, 'chorus', undefined);
  const metreCeiling = metre && type === 'chorus' && profile ? chorusMeanCeiling(profile, top) : undefined;
  const chorusWindow = reg && type === 'chorus' && termOn('chorusMean')
    ? { min: reg.chorusMean - MEAN_WINDOW, max: metreCeiling !== undefined ? Math.min(reg.chorusMean + MEAN_WINDOW, metreCeiling) : reg.chorusMean + MEAN_WINDOW }
    : metreCeiling !== undefined ? { min: Math.min(CHORUS_MEAN.min, metreCeiling), max: Math.min(CHORUS_MEAN.max, metreCeiling) } : CHORUS_MEAN;
  const lift = profile && reg && type === 'verse' && chorus ? (r.not ? drawLiftUnder(profile, chorus.mean, top, rng.fork('schlager/lift')) : songLiftUnder(profile, ctx.params.seed, reg.lift, chorus.mean, top)) : undefined;
  const targets = profile ? drawShapeTargets(profile, sungType(type), rng.fork('schlager/targets')) : undefined;
  // Schlager variety: which lines repeat an earlier one's tune (and rhythm, with words), drawn from the bank's forms.
  const lightForms = profile !== undefined && style !== undefined && !inOwnStyle(profile, style);
  const form = profile && weights!.form > 0 && termOn('form') ? drawLineForm(profile, sungType(type), lines, rng.fork('schlager/form'), lightForms) : undefined;
  // A kept shape (the song's own melody, under new words or a new rhythm) keeps the range it is already sung in.
  const keptMidi = r.keep?.shape?.lines.flat().map((n) => n.midi);
  const low = Math.min(MIN_NOTE + LEGACY_INDEX_TO_MIDI, ...(keptMidi ?? []));
  const high = Math.max(lift !== undefined ? verseCeiling(chorus!.mean, lift, top) : ceiling(ctx, type, chorus), ...(keptMidi ?? []));
  const dropped = { recut: 0, range: 0, copies: 0, same: 0, toddler: 0 };
  const toddler = metre && isChildren(songGenre(ctx));

  // (a metre song's chorus is a shape of its bank on one of its rhythms, as its other sections are: the metre banks have
  // two or three choruses, too few to sing each only on its own rhythm)
  const all = type === 'chorus' && !r.keep?.shape && !metre ? chorusHooks(ctx) : undefined;
  // A genre with a melody profile, in its own style (a style the user picked keeps its own tunes): BANK_CHORUSES of the
  // choruses tried are its real songs' own, each sung on its own rhythm. In a style, they take the place of style
  // choruses; in the standard Catchy hook, they join the hooks and are all tried.
  const bankChoruses = () => bankSections(profile as Exclude<AnyMelodyProfile, MetreMelodyProfile>, 'chorus').filter((p) => (notesPerBar(p) * ctx.params.bpm) / 240 <= loadBankIndex().tempoFit.maxNotesPerSecond);
  const ownBank = !metre && profile !== undefined && inOwnStyle(profile, style) && termOn('bankShapes');
  const fromBank = all && ownBank ? styleChoruses(bankChoruses(), r.parts, rng.fork('schlager/bank-choruses'), BANK_CHORUSES) : [];
  const hooks = all && (style ? (ownBank ? [...styleChoruses(all, r.parts, rng.fork('style'), STYLE_HOOKS - BANK_CHORUSES), ...fromBank] : styleChoruses(all, r.parts, rng.fork('style'))) : [...all, ...fromBank]);
  const formula = hooks?.filter((p) => style !== undefined || isFormulaHook(String(p.id)) || fromBank.includes(p));
  const bankIds = new Set(fromBank.map((p) => String(p.id)));
  const whole = hooks && (r.parts.some((p) => p.lines) ? [...formula!, ...drawSome(rng.fork('hooks'), hooks.filter((p) => !formula!.includes(p)), OTHER_HOOKS)] : drawSome(rng.fork('hooks'), hooks, HOOKS_WITHOUT_WORDS));
  let rhythms: Laid[];
  if (r.keep?.laid) rhythms = [{ id: r.keep.rhythmId ?? 'kept', parts: r.keep.laid, wordFit: 0 }];
  else {
    rhythms = [];
    const candidates = r.keep?.source ? [r.keep.source, ...(r.keep.otherRhythms ? rhythmsFor(ctx, type, bars, rng.fork('rhythms')) : [])] : whole ?? rhythmsFor(ctx, type, bars, rng.fork('rhythms'));
    for (const p of candidates) {
      try {
        rhythms.push(layRhythm(ctx, type, gap ? withGaps(grid, p, bars) : p, bars, r.parts, form, weights, r.opensSong === true, gap));
      } catch (err) {
        // These words do not go on this rhythm; the others are tried, and none left stops below.
        if (!isRecutError(err)) throw err;
        dropped.recut++;
      }
    }
  }
  const shapes = r.keep?.shape ? [r.keep.shape] : whole ? whole.map(shapeOf) : shapesFor(ctx, type, rng.fork('shapes'));

  // A style's own chorus, sung whole, keeps the line endings it was written with.
  const phrased = phrasing && style && whole ? { ...phrasing, endings: undefined } : phrasing;
  const made: { cost: number; melodies: Chosen }[] = [];
  for (const shape of shapes) {
    const repeats = repeatedLines(shape);
    const tiledRepeats = Array.from({ length: lines }, (_, i) => (i < shape.lines.length ? repeats[i] : i % shape.lines.length));
    for (const rhythm of rhythms) {
      // A chorus hook keeps its own rhythm.
      if (whole && !r.keep?.laid && rhythm.id !== shape.id) continue;
      const laid = Object.entries(rhythm.parts).map(([part, l]) => {
        const counts = l.recut && lyricLines(recutBarsIn(ctx.timeSignature, l.recut), ctx.timeSignature).map((line) => line.length);
        const words = r.parts.find((p) => p.part === part)?.lines?.map(bareLine);
        const sameWords = counts && words?.map((line, i) => (words.indexOf(line) < i ? words.indexOf(line) : undefined));
        const own = layShapeOn(grid, shape, l.notes, bars, r.keep?.shape ? 0 : tonic, counts);
        // A line that comes back is judged as it will be sung: on the notes it had the first time.
        const lines = counts && notesByCount(own, counts);
        const notes = lines ? lines.flatMap((line, i) => line.map((n, k) => ({ ...n, midi: lines[sameWords?.[i] ?? i]![k]!.midi }))) : own;
        return { part, recut: l.recut, counts, sameWords, notes };
      });
      // Where the shape sits best before anything is mended.
      const place = (notes: readonly MelodyNote[], steps: number, octaves: number) => notes.map((n) => ({ ...n, midi: moveInScale(n.midi, tonic, steps) + 12 * octaves }));
      const offCost = (notes: readonly MelodyNote[]) => {
        const at = register(notes);
        const off = notes.filter((n) => n.midi < low || n.midi > high).length / notes.length;
        // A verse under a drawn lift keeps its average in VERSE_MEAN, as a chorus keeps its window (2026-12-09: the lift's
        // own cost alone let a Bright pop verse sit 4 semitones under it).
        const mean = type === 'chorus' ? (reg ? weights!.register : 1) * (metre ? METRE_PER_SEMITONE_OFF_MEAN : PER_SEMITONE_OFF_MEAN) * Math.max(0, chorusWindow.min - at.mean, at.mean - chorusWindow.max)
          : lift !== undefined && termOn('lift') ? weights!.register * PER_SEMITONE_OFF_MEAN * Math.max(0, VERSE_MEAN.min - at.mean, at.mean - VERSE_MEAN.max) : 0;
        return mean + MISPLACED * off;
      };
      // Our own hooks pay for another strategy or for not being a formula hook; a real song's chorus has neither.
      const other = type === 'chorus' && whole && !style && !bankIds.has(shape.id) ? (hookStrategy(shape.id) === strategy ? 0 : OTHER_STRATEGY) + (isFormulaHook(shape.id) ? 0 : NOT_FORMULA * rhythmCloseness(songGenre(ctx))) : 0;
      const offFive = (notes: readonly MelodyNote[]) => style || metre ? 0 : (OFF_FIVE_NOTES * notes.filter((n) => !FIVE_NOTES.has(pc(n.midi - tonic))).length) / notes.length;
      const clash = (notes: readonly MelodyNote[]) => (type === 'chorus' ? (HOOK_CLASHES * notes.filter((n) => clashes(n, r.chordAt, scale, LONG_BEATS)).length) / notes.length : 0);
      // A genre with a melody profile: chord notes on the strong beats, jumps, the section's drawn targets and the cells, each by its weight.
      const profileCost = (notes: readonly MelodyNote[]) =>
        pitchRuleCostOn(grid, profile!, notes, r.chordAt, weights!.strongBeats) + weights!.jumps * jumpCostOn(grid, profile!, notes, bars, sungType(type), targets!.largestLeap) + weights!.form * shapeTargetCostOn(grid, notes, bars, targets!) + (termOn('cells') ? weights!.cells * cellCostOn(grid, profile!, notes, bars) : 0);
      const joined = ctx.params.params?.[JOINED_LEAPS_PARAM] === true;
      const costOf = (notes: readonly MelodyNote[], repairedShare: number) =>
        (joined ? JOINED_LEAP_COST * joinedLeaps(notes) : 0) + other + offFive(notes) + offCost(notes) + (profile ? profileCost(notes) : 0) + (phrased ? (profile ? weights!.endings : 1) * endingCostOn(grid, notes, bars, r.chordAt, phrased) : 0) + (rhythmHabit && !(style && whole) && !profile ? rhythmCost(notes, bars, rhythmHabit) : 0) + melodyCostOn(grid, { notes, bars, type: sungType(type), habits: style && whole ? {} : rhythmHabit ? tempoFree(habits) : habits, strategy, wordFit: rhythm.wordFit, repairedShare, ...(chorus ? { chorus } : {}), ...(lift !== undefined && termOn('lift') ? { lift: { min: lift - LIFT_WINDOW, max: lift + LIFT_WINDOW }, overPeak: lift <= 2, liftWeight: weights!.register } : {}) });
      const probe = laid[0]!.notes;
      const middle = Math.round((((chorus?.mean ?? chorusWindow.max) - register(probe).mean) / 12));
      let best: { cost: number; steps: number; octaves: number } | undefined;
      if (r.keep?.shape) best = { cost: 0, steps: 0, octaves: 0 };
      else for (const octaves of [middle - 1, middle, middle + 1]) for (let steps = -SCALE_STEPS; steps <= SCALE_STEPS; steps++) {
        const placedProbe = place(probe, steps, octaves);
        // (three-four and six-eight: a placement with fewer notes out of the singing range always comes first: their banks
        // are small, and a tune placed where it cannot be sung leaves the song without one)
        const outside = metre ? placedProbe.filter((n) => n.midi < low || n.midi > high).length : 0;
        const cost = METRE_OUT_OF_RANGE * outside + costOf(placedProbe, 0) + clash(placedProbe) + Math.abs(steps) * 0.01;
        if (!best || cost < best.cost) best = { cost, steps, octaves };
      }
      let cost = 0;
      const melodies: Record<string, ChosenMelody & { recut?: RecutRhythm }> = {};
      const placed: Shape = r.keep?.shape ?? { ...shape, lines: shape.lines.map((l) => l.map((n) => ({ ...n, midi: moveInScale(n.midi + tonic, tonic, best!.steps) + 12 * best!.octaves }))) };
      for (const { part, recut, notes, counts, sameWords } of laid) {
        // A line repeats an earlier one's tune only on its rhythm: a kept rhythm (New melody keeps the words') may not fit the form drawn.
        // A line past the shape's own sings its line again, beat for beat (as a near repeat), where the form repeats nothing.
        const fitted = form && formOnRhythmOn(grid, profile!, sungType(type), form, notes, lines, rng.fork(`schlager/form/${rhythm.id}/${part}`), lightForms);
        const repaired = repairMelodyOn(grid, { notes: place(notes, best!.steps, best!.octaves), bars, chordAt: r.chordAt, scale, low, high, repeats: fitted ? fitted.map((f, i) => f?.from ?? (i >= shape.lines.length ? tiledRepeats[i] : undefined)) : tiledRepeats, ...(fitted ? { wholeRepeats: fitted.map((f) => f?.whole === true) } : {}), hook: true, ...(counts ? { counts } : {}), ...(sameWords ? { sameWords } : {}), ...(phrased ? { phrasing: phrased } : {}), ...(profile ? { keepRange: weights!.register > 0, jumpCare: weights!.jumps } : {}) });
        if (!repaired) {
          dropped.range++;
          break;
        }
        // A kept melody is not weighed against others, so its joined leaps are mended instead.
        // and its strong beats brought onto their chords as far as the genre's real songs have them.
        const onChords = r.keep?.shape && profile && weights!.strongBeats > 0 && termOn('strongBeats') ? strongBeatsOnChordsOn(grid, repaired.notes, r.chordAt, profile.pitch.strongChordTone.mean) : repaired.notes;
        let mended = { ...repaired, notes: r.keep?.shape && joined ? mendJoinedLeaps(onChords) : onChords };
        // A line with an earlier line's words is sung on that line's notes, as mended (owner 2026-12-11: the repeat rule
        // trumps; mending a leap into the repeat must not change its first note).
        if (counts && sameWords?.some((from) => from !== undefined)) {
          const lines = notesByCount(mended.notes, counts);
          mended = { ...repaired, notes: lines.flatMap((line, i) => line.map((n, k) => ({ ...n, midi: lines[sameWords[i] ?? i]![k]!.midi }))) };
        }
        // Three-four and six-eight: a chorus over the highest a verse can lie under (chorusMeanCeiling) leaves the song no
        // verse, so it is not one to choose (its real songs lift little or not at all).
        if (metreCeiling !== undefined && !r.keep?.shape && register(mended.notes).mean > metreCeiling) {
          dropped.range++;
          break;
        }
        if (!r.keep?.shape && copiedSong(mended.notes)) { // a kept shape is the song's own melody, checked when it was chosen
          dropped.copies++;
          break;
        }
        // (three-four and six-eight: the lines' weak ends, once for the part's rhythm; the same for every placement)
        cost += (costOf(mended.notes, mended.repairedShare) + clash(place(notes, best!.steps, best!.octaves)) + (metre ? METRE_WEAK_END * weakEnds(ctx.timeSignature, notes, bars) : 0)) / laid.length;
        melodies[part] = { shape: placed, rhythm: rhythm.id, bars, notes: mended.notes, ...(weights ? { rules: weights } : {}), ...(recut ? { recut } : {}) };
      }
      if (Object.keys(melodies).length < laid.length) continue;
      // A children's song in three-four or six-eight: only melodies that keep the toddler rules are weighed (its banks
      // are small, so the cheapest might break them in every draw chooseMelody makes).
      if (toddler && Object.values(melodies).some((m) => !childrenMelodyOkIn(ctx.timeSignature, m.notes).ok || (gap && !actionGapsOkOn(grid, m.notes, m.bars).ok))) {
        dropped.toddler++;
        continue;
      }
      const pitches = (m: ChosenMelody) => JSON.stringify(m.notes.map((n) => [n.start, n.midi]));
      if (r.not && Object.entries(melodies).every(([part, m]) => r.not![part] && pitches(r.not![part]!) === pitches(m))) {
        dropped.same++;
        continue;
      }
      // Schlager variety: a new melody is another tune, not the old one's shape again, nor its first line's shape in its
      // register. A new rhythm keeps its tune (r.keep.shape): only its rhythm is new.
      if (profile && r.not && !r.keep?.shape && Object.entries(melodies).some(([part, m]) => r.not![part] && (r.not![part]!.shape.id === m.shape.id || !newEnoughOn(grid, m.notes, r.not![part]!.notes, bars)))) {
        dropped.same++;
        continue;
      }
      made.push({ cost, melodies });
    }
  }
  if (made.length === 0) {
    throw new NoMelodyError(type, `catchy: no ${type} melody for this ${songGenre(ctx)} song in ${ctx.params.key}: of ${shapes.length} shapes on ${rhythms.length} rhythms, ${dropped.range} could not be sung over the chords between ${low} and ${high}, ${dropped.copies} copied a known song, ${dropped.same} were the melody it has; ${dropped.recut} rhythms did not take the words${toddler ? `; ${dropped.toddler} broke the toddler melody rules` : ''}`);
  }
  // A shape counts once among the best few, so one good shape on many rhythms does not crowd out the rest.
  // A children's song in three-four or six-eight (controller ruling 2026-12-20: the owner's transcribed tunes come
  // first): a fresh melody is one of the owner's tunes whenever one keeps the rules; New melody and Write melody (a
  // melody it must differ from) weigh the tunes made from their lines too (children-metre-shapes.ts); a walked tune only
  // when no other keeps the rules.
  const owners = toddler && !r.not ? made.filter((m) => !isDerived(m.melodies)) : [];
  const unwalked = made.filter((m) => !isWalked(m.melodies));
  const tunes = owners.length > 0 ? owners : toddler && unwalked.length > 0 ? unwalked : made;
  const ranked = tunes.sort((a, b) => a.cost - b.cost);
  const seen = new Set<string>();
  const perShape = ranked.filter((m) => {
    const id = `${Object.values(m.melodies)[0]!.shape.id}`;
    return seen.has(id) ? false : (seen.add(id), true);
  });
  const few = (perShape.length >= BEST ? perShape : ranked).slice(0, BEST);
  return rng.fork('draw').pick(few).melodies;
}

/** The chords under a section of the metre `ts`, by beat; a pattern longer than the section hears them again. A pickup
 *  (a beat before the section) is heard over its first chord, as the engine places it. */
export const chordsOf = (ts: TimeSignature, bars: readonly { readonly chords: readonly string[] }[]) => (at: number): string => {
  const beat = Math.max(0, at);
  const per = beatsPerBar(ts);
  const chords = bars[Math.floor(beat / per) % bars.length]!.chords;
  const chord = chords.length > 0 ? chordAtBeat(ts, chords, beat % per) : undefined;
  if (!chord) throw new Error(`catchy: no chord at beat ${beat}`);
  return chord;
};

/** The melodies of these sung sections: the recorded ones kept, missing types chosen, the chorus first. `hummed` is the
 *  register of a hummed chorus. */
export function songMelodies(
  ctx: GeneratorContext,
  sections: readonly { readonly name: string; readonly type: string; readonly bars: readonly { readonly chords: readonly string[] }[] }[],
  hummed?: { readonly mean: number; readonly peak: number },
): ChosenMelodies {
  const out: Record<string, ChosenMelody> = { ...chosenMelodiesOf(ctx.params.params) };
  const has = (type: string) => Object.keys(out).some((part) => part === type || part.replace(/[0-9]+$/u, '') === type);
  const ofType = (type: string) => Object.entries(out).find(([part]) => part === type || part.replace(/[0-9]+$/u, '') === type)?.[1];
  const types = [...new Set(sections.map((s) => s.type))].sort((a, b) => Number(b === 'chorus') - Number(a === 'chorus'));
  for (const type of types) {
    if (!usesCatchy(ctx, type)) continue;
    // A section added after its type's sections got words of their own sings the first one's tune.
    if (!out[type] && has(type) && sections.some((s) => s.type === type && !out[s.name])) out[type] = ofType(type)!;
    if (has(type)) continue;
    const section = sections.find((s) => s.type === type)!;
    const sungChorus = ofType('chorus');
    const chorus = type === 'chorus' ? undefined : (hummed ?? (sungChorus ? register(sungChorus.notes) : undefined));
    Object.assign(out, chooseMelody({ ctx, type, bars: patternBars(section.bars.length), chordAt: chordsOf(ctx.timeSignature, section.bars), parts: [{ part: type }], ...(chorus ? { chorus } : {}), stream: `vocals/catchy/${type}`, sungTypes: types }));
  }
  return out;
}

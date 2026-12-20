// Pattern proposals — Casperaki-written patterns waiting for review in the
// pattern lab (admin page). Each file in data/patterns/proposals/ holds a
// list of proposals:
//   - drums: fixed blueprints (like a legacy bank file) or the name of a
//     generator in drums-authored.ts;
//   - bass: chord-relative lines (legacy SM format);
//   - keys, pad, strings, brass, synths, plucked synths: chord-tone patterns,
//     guitar: picked / strummed strings (chord-tones.ts).
//
// Review decisions live in the brain's database; approved proposals are
// exported into the library (drums/ and bass/ bank-index.json, and
// authored/index.json for the other families) by
// apps/brain/scripts/export-approved-patterns.ts.
//
// Previews pass a proposal to the generators through GenerateParams.params
// (`drumPreview`, `bassPreview`, `lanePreview`), so the same orchestrator
// writes a full song around it.

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import { baseGenre, GenreSchema, SongGenreSchema, StoredTimeSignatureSchema, timeSignatureOf, type StoredTimeSignature, type TimeSignature } from '@casperaki/song-schema';

import {
  CHORD_TONE_FAMILIES,
  ChordTonePatternSchema,
  energyCoverageProblem,
  GuitarPickPatternSchema,
  GuitarStrumPatternSchema,
  patternMetre,
  type AuthoredPatterns,
} from './chord-tones.js';
import { DRUM_METRE_FEELS, DRUM_METRE_RECIPE_STYLES, DRUM_METRE_STYLES, metreDrumBank, type DrumMetreFeel } from './drums-metre.js';
import { METRE_BANK_STYLES, METRE_BANKS, metreBankFile, METRE_STYLES_BY_FAMILY, MONO_LEAD_METRE_STYLE, type MetreBank, type MetreLaneFamily, type MetreStyle } from './tonal-metre.js';
import { BassHitSchema, BassPatternSchema } from './bass-bank.js';
import { drumLaneNames, type DrumPreview } from './drums-bank.js';
import { AUTHORED_DRUM_ALGOS } from './drums-authored.js';
import type { InstrumentFamily } from './types.js';
import { familySoundPool } from '../selection/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const PROPOSALS_DIR = resolve(HERE, '..', '..', 'data', 'patterns', 'proposals');
/** The drum bank (bank-index.json + bank files) approved proposals are exported into. */
export const DRUM_BANK_DIR = resolve(HERE, '..', '..', 'data', 'patterns', 'drums');
/** The bass bank approved bass proposals are exported into (bank-index.json `authored`). */
export const BASS_BANK_DIR = resolve(HERE, '..', '..', 'data', 'patterns', 'bass');

/** bank-index.json style name of an exported proposal. */
export const authoredStyleName = (proposalId: string) => `authored-${proposalId}`;

const DrumBlueprintSchema = z.record(z.string().min(1), z.array(z.number().min(0)).min(1));

export { BassHitSchema, BassPatternSchema };

const ProposalBase = z.object({
  /** Stable id, kebab-case; the review decision is keyed on it. */
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/u),
  name: z.string().min(1),
  /** Genres this pattern is meant for; previews and export use them. */
  genres: z.array(SongGenreSchema).min(1),
  /** Why it fits the style, in plain words, for the reviewer. */
  rationale: z.string().min(1),
  /** The metre of patterns written for three-four or six-eight (the metre banks); none for common time. */
  timeSignature: StoredTimeSignatureSchema.optional(),
});

export const PatternProposalSchema = z.discriminatedUnion('kind', [
  ProposalBase.extend({ family: z.literal('drums'), kind: z.literal('blueprints'), blueprints: z.array(DrumBlueprintSchema).min(1) }),
  ProposalBase.extend({ family: z.literal('drums'), kind: z.literal('algo'), algo: z.string().min(1) }),
  ProposalBase.extend({ family: z.literal('bass'), kind: z.literal('bassPatterns'), patterns: z.array(BassPatternSchema).min(1) }),
  // Pitched families: fixed pitches that move to the nearest chord tone (chord-tones.ts).
  ProposalBase.extend({ family: z.enum(CHORD_TONE_FAMILIES), kind: z.literal('chordTones'), patterns: z.array(ChordTonePatternSchema).min(1) }),
  // Guitar: strings of the chord shape, picked or strummed (chord-tones.ts).
  ProposalBase.extend({ family: z.literal('guitar'), kind: z.literal('guitarPicks'), patterns: z.array(GuitarPickPatternSchema).min(1) }),
  // Guitar: recorded whole-chord strums (Virtual Guitarist samples), with optional picks and fx.
  ProposalBase.extend({ family: z.literal('guitar'), kind: z.literal('guitarStrums'), patterns: z.array(GuitarStrumPatternSchema).min(1) }),
]);
export type PatternProposal = z.infer<typeof PatternProposalSchema>;

/** A proposal's metre: its `timeSignature`; the proposal files were written before metres and carry none (common
 *  time). Reading a stored proposal, like reading a song file. */
export function proposalMetre(p: { readonly timeSignature?: StoredTimeSignature }): TimeSignature {
  return timeSignatureOf(p);
}

/** Every proposal on disk, validated (lanes, generator names, unique ids). */
export function loadPatternProposals(dir: string = PROPOSALS_DIR): PatternProposal[] {
  const lanes = new Set(drumLaneNames());
  const out: PatternProposal[] = [];
  const seen = new Set<string>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const raw = JSON.parse(readFileSync(resolve(dir, file), 'utf8')) as unknown;
    const list = z.array(PatternProposalSchema).safeParse(raw);
    if (!list.success) {
      const issue = list.error.issues[0];
      throw new Error(`proposals/${file}: ${issue?.path.join('.')}: ${issue?.message}`);
    }
    for (const p of list.data) {
      if (seen.has(p.id)) throw new Error(`proposals/${file}: duplicate proposal id "${p.id}"`);
      seen.add(p.id);
      if (p.kind === 'algo' && !(p.algo in AUTHORED_DRUM_ALGOS)) {
        throw new Error(`proposals/${file}: "${p.id}" names unknown generator "${p.algo}"`);
      }
      if (p.kind === 'chordTones' || p.kind === 'guitarPicks' || p.kind === 'guitarStrums') {
        const problem = energyCoverageProblem(p.patterns);
        if (problem) throw new Error(`proposals/${file}: "${p.id}": ${problem}`);
        p.patterns.forEach((t, i) => {
          if (patternMetre(t) !== proposalMetre(p)) throw new Error(`proposals/${file}: "${p.id}" pattern ${i} is in ${patternMetre(t)}, the proposal in ${proposalMetre(p)}`);
        });
        // The family must be playable in each genre (sounds, and the orchestral gate).
        for (const genre of p.genres) {
          if (familySoundPool(p.family, baseGenre(genre)).length === 0) {
            throw new Error(`proposals/${file}: "${p.id}": ${p.family} cannot play in ${genre} (no sounds or no lane for it there)`);
          }
        }
      }
      if (p.kind === 'blueprints') {
        p.blueprints.forEach((bp, i) => {
          for (const lane of Object.keys(bp)) {
            if (!lanes.has(lane)) throw new Error(`proposals/${file}: "${p.id}" blueprint ${i} uses unknown lane "${lane}"`);
          }
        });
      }
      out.push(p);
    }
  }
  return out;
}

/** The generator-params value that previews a proposal. */
/** Generator params that make a song play a proposal. With `take`, only that one pattern plays,
 *  in every section (its verse / chorus mark is dropped); without it the song picks among all the
 *  patterns section by section, as an approved style would. */
export function previewParamsFor(p: PatternProposal, take?: number): Record<string, unknown> {
  const count = p.kind === 'algo' ? 1 : p.kind === 'blueprints' ? p.blueprints.length : p.patterns.length;
  if (take !== undefined && !(Number.isInteger(take) && take >= 0 && take < count)) {
    throw new Error(`proposal "${p.id}" has ${count} pattern(s); there is no pattern ${take + 1}`);
  }
  const pick = <T,>(all: readonly T[]): T[] => (take === undefined ? [...all] : [all[take]!]);
  // A pattern of a three-four or six-eight bank carries its metre into the preview (its song must be in that metre).
  const metre = p.timeSignature === undefined ? {} : { timeSignature: p.timeSignature };
  if (p.kind === 'bassPatterns') return { bassPreview: { patterns: pick(p.patterns), ...metre } };
  if (p.kind === 'chordTones') {
    const patterns = take === undefined ? p.patterns : pick(p.patterns).map(({ energy: _energy, ...rest }) => rest);
    return { lanePreview: { family: p.family, kind: p.kind, patterns } };
  }
  if (p.kind === 'guitarPicks') {
    const patterns = take === undefined ? p.patterns : pick(p.patterns).map(({ energy: _energy, ...rest }) => rest);
    return { lanePreview: { family: p.family, kind: p.kind, patterns } };
  }
  if (p.kind === 'guitarStrums') {
    const patterns = take === undefined ? p.patterns : pick(p.patterns).map(({ energy: _energy, ...rest }) => rest);
    return { lanePreview: { family: p.family, kind: p.kind, patterns } };
  }
  const drumPreview: DrumPreview =
    p.kind === 'algo' ? { kind: 'algo', algo: p.algo } : { kind: 'blueprints', blueprints: pick(p.blueprints), ...metre };
  return { drumPreview };
}

const DrumPreviewSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('blueprints'), blueprints: z.array(DrumBlueprintSchema).min(1), timeSignature: StoredTimeSignatureSchema.optional() }),
  z.object({ kind: z.literal('algo'), algo: z.string().min(1) }),
]);

/** Read `drumPreview` from GenerateParams.params, if present. */
export function drumPreviewFromParams(params: Readonly<Record<string, unknown>> | undefined): DrumPreview | undefined {
  if (!params || params.drumPreview === undefined) return undefined;
  const parsed = DrumPreviewSchema.safeParse(params.drumPreview);
  if (!parsed.success) throw new Error(`invalid drumPreview: ${parsed.error.issues[0]?.message}`);
  return parsed.data;
}

const BassPreviewSchema = z.object({ patterns: z.array(BassPatternSchema).min(1), timeSignature: StoredTimeSignatureSchema.optional() });
export type BassPreview = z.infer<typeof BassPreviewSchema>;

/** Read `bassPreview` from GenerateParams.params, if present. */
export function bassPreviewFromParams(params: Readonly<Record<string, unknown>> | undefined): BassPreview | undefined {
  if (!params || params.bassPreview === undefined) return undefined;
  const parsed = BassPreviewSchema.safeParse(params.bassPreview);
  if (!parsed.success) throw new Error(`invalid bassPreview: ${parsed.error.issues[0]?.message}`);
  return parsed.data;
}

const LanePreviewSchema = z.discriminatedUnion('kind', [
  z.object({ family: z.enum(CHORD_TONE_FAMILIES), kind: z.literal('chordTones'), patterns: z.array(ChordTonePatternSchema).min(1) }),
  z.object({ family: z.literal('guitar'), kind: z.literal('guitarPicks'), patterns: z.array(GuitarPickPatternSchema).min(1) }),
  z.object({ family: z.literal('guitar'), kind: z.literal('guitarStrums'), patterns: z.array(GuitarStrumPatternSchema).min(1) }),
]);
export interface LanePreview {
  readonly family: InstrumentFamily;
  readonly patterns: AuthoredPatterns;
}

/** Read `lanePreview` (a proposed keys / pad / strings / brass / synths / guitar style) from GenerateParams.params, if present. */
export function lanePreviewFromParams(params: Readonly<Record<string, unknown>> | undefined): LanePreview | undefined {
  if (!params || params.lanePreview === undefined) return undefined;
  const parsed = LanePreviewSchema.safeParse(params.lanePreview);
  if (!parsed.success) throw new Error(`invalid lanePreview: ${parsed.error.issues[0]?.message}`);
  const { family, ...patterns } = parsed.data;
  return { family, patterns: patterns as AuthoredPatterns };
}

// ---- the metre banks in the lab ----

/** The family whose lanes a metre bank's lab entry plays on (the bank's first family). */
const LAB_FAMILY: Readonly<Record<MetreBank, MetreLaneFamily>> = {
  keys: 'keys',
  piano: 'keys',
  pad: 'pad',
  strings: 'popStrings',
  brass: 'popBrass',
  synths: 'synths',
  'chord-tones': 'pluckedSynths',
  guitar: 'guitar',
  bass: 'bass',
};

/** What each drum feel of the metre banks is, for the reviewer. */
const DRUM_FEEL_RATIONALE: Readonly<Record<DrumMetreFeel, string>> = {
  soft: 'A light kit for quiet songs: the kick on the downbeat, soft snare or rim on the weak beats, few hi-hats.',
  steady: 'The everyday groove of the metre: the kick on the downbeat, the snare on the backbeat of the bar, hi-hats on the eighths.',
  driving: 'A busier, louder groove for full choruses: more kicks, the snare on the backbeat and hi-hats throughout.',
  children: "A simple kit for children's songs: the downbeat and the backbeat clearly marked, nothing busy.",
  rolling: 'A rolling six-eight ballad feel: the kick on eighth 1, the snare on eighth 4 and every eighth on the hi-hat.',
  'children-shaker': "A listening children's song: a shaker on the eighths and a soft clap on the weak beats, no kick.",
  'children-lullaby': 'A wind-down lullaby: a soft shaker and a heartbeat kick on the downbeat (sometimes the bar\'s second pulse too), nothing else.',
};

const metreId = (ts: TimeSignature) => `metre-${ts.replace('/', '-')}`;
const METRES = StoredTimeSignatureSchema.options;

/** The pattern-lab entries of the three-four and six-eight banks (the accompaniment banks, tonal-metre.ts, and the drum
 *  banks, drums-metre.ts): one entry a style file, with its metre, for the genres whose tables draw it. They are library
 *  patterns already (the owner judges them by ear in the lab); a decision on one does not change the banks. */
export function metreLabPatterns(): PatternProposal[] {
  const out: PatternProposal[] = [];
  for (const ts of METRES) {
    for (const bank of METRE_BANKS) {
      for (const name of METRE_BANK_STYLES[bank][ts] as readonly string[]) {
        const style = `${bank}/${name}` as MetreStyle;
        const file = metreBankFile(ts, style);
        const family = LAB_FAMILY[bank];
        // The mono lead's style is drawn by a monophonic lead synth of any genre (not by the genre tables).
        const drawn = (g: (typeof GenreSchema.options)[number]) => style === MONO_LEAD_METRE_STYLE || METRE_STYLES_BY_FAMILY[family][g][ts].includes(style);
        const genres = GenreSchema.options.filter((g) => drawn(g) && (family === 'bass' || familySoundPool(family, g).length > 0));
        if (genres.length === 0) throw new Error(`the ${ts} style "${style}" is drawn by no genre's ${family} lane that has sounds`);
        out.push(PatternProposalSchema.parse({ id: `${metreId(ts)}-${bank}-${name}`, family, name: `${file.name} (${ts})`, genres, rationale: file.rationale, timeSignature: ts, kind: file.kind, patterns: file.patterns }));
      }
    }
    for (const feel of DRUM_METRE_FEELS[ts] as readonly DrumMetreFeel[]) {
      const recipes = Object.entries(DRUM_METRE_RECIPE_STYLES).filter(([, row]) => (row[ts] as readonly string[]).includes(feel)).map(([g]) => SongGenreSchema.parse(g));
      const genres = [...GenreSchema.options.filter((g) => (DRUM_METRE_STYLES[g][ts] as readonly string[]).includes(feel)), ...recipes];
      if (genres.length === 0) throw new Error(`the ${ts} drum feel "${feel}" is drawn by no genre`);
      out.push(PatternProposalSchema.parse({ id: `${metreId(ts)}-drums-${feel}`, family: 'drums', name: `${feel[0]!.toUpperCase()}${feel.slice(1)} drums (${ts})`, genres, rationale: DRUM_FEEL_RATIONALE[feel], timeSignature: ts, kind: 'blueprints', blueprints: metreDrumBank(ts, feel) }));
    }
  }
  return out;
}

/** Everything the pattern lab lists: the proposals on disk, then the three-four and six-eight banks. */
export function loadLabPatterns(): PatternProposal[] {
  const proposals = loadPatternProposals();
  const ids = new Set(proposals.map((p) => p.id));
  const metre = metreLabPatterns();
  for (const p of metre) if (ids.has(p.id)) throw new Error(`pattern lab: the metre bank entry "${p.id}" has the id of a proposal`);
  return [...proposals, ...metre];
}

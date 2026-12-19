// Melody profiles of three-four and six-eight songs (docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md, "Content per
// genre"): measured by scripts/melody-profile/build-metre-profiles.ts (profile-build.ts buildMetreProfile) from the
// transcriptions in those metres, converted by scripts/transcriptions/convert.py into the metre banks
// data/vocals/precedents/metre/mlDataRaw-<bank>.json, into data/vocals/profiles/metre/<profile>.json. Which profile a
// genre's songs follow in each metre is METRE_MELODY_PROFILE: every base genre is named, a genre without an entry throws.
// The metre banks are not in bank-index.json: they are read here only (the common-time selection and the melody library never
// see them).

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { baseGenre, parseTimeSignature, TIME_SIGNATURES, type Genre, type TimeSignature } from '@casperaki/song-schema';
import { z } from 'zod';

import { PrecedentSchema, type Precedent } from '../precedents.js';
import { MetreMelodyProfileSchema, PROFILES_DIR, type MetreMelodyProfile } from './melody-profile.js';
import { mergeBanks } from './profile-rules.js';

const [COMMON, THREE_FOUR, SIX_EIGHT] = TIME_SIGNATURES;

/** The metres with melody profiles of their own (common time has the genres' profiles, melody-profile.ts). */
export type MelodyMetre = typeof THREE_FOUR | typeof SIX_EIGHT;
export const MELODY_METRES: readonly MelodyMetre[] = [THREE_FOUR, SIX_EIGHT];

/** The metre profiles and the metre banks each is measured from (merged in order, as the common-time profiles' banks):
 *  children-* the nursery tunes only; shared-* every transcription in the metre (children's, Christmas and any
 *  genre's). */
export const METRE_PROFILES = {
  'children-3-4': { timeSignature: THREE_FOUR, banks: ['real-children-3-4'] },
  'children-6-8': { timeSignature: SIX_EIGHT, banks: ['real-children-6-8'] },
  'shared-3-4': { timeSignature: THREE_FOUR, banks: ['real-children-3-4', 'real-christmas-3-4', 'real-ballad-3-4'] },
  'shared-6-8': { timeSignature: SIX_EIGHT, banks: ['real-children-6-8', 'real-rock-6-8'] },
} as const satisfies Readonly<Record<string, { readonly timeSignature: MelodyMetre; readonly banks: readonly string[] }>>;
export type MetreProfileId = keyof typeof METRE_PROFILES;
export const METRE_PROFILE_IDS = Object.keys(METRE_PROFILES) as MetreProfileId[];

const children = { [THREE_FOUR]: 'children-3-4', [SIX_EIGHT]: 'children-6-8' } as const;
const shared = { [THREE_FOUR]: 'shared-3-4', [SIX_EIGHT]: 'shared-6-8' } as const;

/** The profile each base genre's melodies follow in three-four and in six-eight: the children's genre its own tunes', every other
 *  genre the shared profiles until its own plan gives it one. */
export const METRE_MELODY_PROFILE: Readonly<Record<Genre, Readonly<Record<MelodyMetre, MetreProfileId>>>> = {
  ballad: shared,
  brightPop: shared,
  edm: shared,
  latin: shared,
  organicVibes: shared,
  rock: shared,
  schlager: shared,
  urban: shared,
  children,
};

function melodyMetre(ts: TimeSignature): MelodyMetre {
  const metre = parseTimeSignature(ts);
  if (metre === THREE_FOUR || metre === SIX_EIGHT) return metre;
  throw new Error(`metre melody profiles: ${metre} has none (${COMMON} melodies follow their genre's profile, melody-profile.ts)`);
}

/** The metre profile a genre (a recipe genre reads its base genre's) follows in `ts`; a genre without an entry, or a
 *  metre without metre profiles, throws. */
export function metreProfileId(genre: string, ts: TimeSignature): MetreProfileId {
  const base = baseGenre(genre);
  const row = (METRE_MELODY_PROFILE as Readonly<Record<string, Readonly<Record<MelodyMetre, MetreProfileId>> | undefined>>)[base];
  if (!row) throw new Error(`metre melody profiles: the genre ${base} has no row in METRE_MELODY_PROFILE`);
  return row[melodyMetre(ts)];
}

export const METRE_BANKS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'data', 'vocals', 'precedents', 'metre');
export const METRE_PROFILES_DIR = resolve(PROFILES_DIR, 'metre');

const MetreBankSchema = z.array(PrecedentSchema).min(1);
const banks = new Map<string, readonly Precedent[]>();

/** A metre bank ("real-<genre>-3-4" or "-6-8"): every entry must name the bank's metre. */
export function loadMetreBank(bankId: string): readonly Precedent[] {
  const cached = banks.get(bankId);
  if (cached) return cached;
  const m = /^real-[A-Za-z]+-(3-4|6-8)$/u.exec(bankId);
  if (!m) throw new Error(`metre banks: "${bankId}" is not a metre bank name (real-<genre>-3-4 or real-<genre>-6-8)`);
  const ts = m[1]!.replace('-', '/');
  const file = resolve(METRE_BANKS_DIR, `mlDataRaw-${bankId}.json`);
  if (!existsSync(file)) throw new Error(`metre banks: no file ${file} (run scripts/transcriptions/convert.py)`);
  const parsed = MetreBankSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) throw new Error(`${file} is not a precedent bank: ${parsed.error.message}`);
  for (const p of parsed.data) {
    if (p.properties['timeSignature'] !== ts) throw new Error(`${file}: entry ${String(p.id)} is in ${String(p.properties['timeSignature'])}, not ${ts}`);
  }
  const bank = Object.freeze(parsed.data) as readonly Precedent[];
  banks.set(bankId, bank);
  return bank;
}

const merged = new Map<string, readonly Precedent[]>();

/** Metre banks merged as the common-time profiles' banks are (profile-rules.ts profileBank). */
export function metreProfileBank(bankIds: readonly string[]): readonly Precedent[] {
  return mergeBanks(bankIds, loadMetreBank, merged);
}

const profiles = new Map<MetreProfileId, MetreMelodyProfile>();

/** A metre profile by its id, as the build script wrote it. */
export function loadMetreProfileById(id: MetreProfileId): MetreMelodyProfile {
  const cached = profiles.get(id);
  if (cached) return cached;
  const source = METRE_PROFILES[id];
  if (!source) throw new Error(`metre melody profiles: no profile "${String(id)}"`);
  const file = resolve(METRE_PROFILES_DIR, `${id}.json`);
  if (!existsSync(file)) throw new Error(`metre melody profiles: no file ${file} (run scripts/melody-profile/build-metre-profiles.ts)`);
  const parsed = MetreMelodyProfileSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) throw new Error(`${file} is not a metre melody profile: ${parsed.error.message}`);
  if (parsed.data.timeSignature !== source.timeSignature) throw new Error(`${file}: in ${parsed.data.timeSignature}, but ${id} is a ${source.timeSignature} profile`);
  profiles.set(id, parsed.data);
  return parsed.data;
}

/** The profile a genre's melodies follow in three-four or six-eight (METRE_MELODY_PROFILE). */
export function loadMetreProfile(genre: string, ts: TimeSignature): MetreMelodyProfile {
  return loadMetreProfileById(metreProfileId(genre, ts));
}

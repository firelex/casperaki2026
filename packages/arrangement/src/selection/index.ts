// Step 5 — instrument selection (docs/58i lane-oriented rewrite).
//
// Faithful port of the LEGACY two-phase probabilistic selection model
// (memory: "Phase-58: port legacy, no A/B"):
//
//   1. ROSTER ROLL — `rollRoster` ports `casperaki1/.../controllers/
//      patterns.js getPattern`. Per genre it rolls a probabilistic
//      *combination* of instrument lanes (`furtherInstruments[]`). Drums +
//      Bass + a pad are always present; the genre `switch` then rolls a
//      nested decision tree (e.g. ballad: guitar/piano/guitarPiano;
//      edm/schlager: focusOnPiano/focusOnSynths/focusOnBass → nested
//      decision2). The legacy `decision1 = '…'` hard-overrides that
//      discarded the first roll are treated as debug artifacts — we restore
//      the underlying weighted rolls so the full designed tree fires.
//
//   2. PER-SEGMENT ACTIVATION — `activateSegment` ports
//      `casperaki1/.../arrangements/ArrangementsClass.js:578-739`. Computed
//      once per segment TYPE (so chorus1 === chorus2). Chorus uses the whole
//      base roster; every other type keeps the essentials (Drums + Bass +
//      pad), uses `rng.int(0, N-1)` of the N non-essential lanes (dropping
//      the rest) and — if ≥1 was dropped — adds ONE extra lane from a genre
//      permitted-set (legacy `_addInstrument`; edm/schlager also add a
//      plucked synth). Added lanes join the roster but activate only where
//      used.
//
// DETERMINISM — every legacy `Math.random` / `Tools.selectRandomly` /
// `Tools.tossCoin` becomes a seeded `Rng` draw (`ctx.rng.fork(...)`),
// mirroring the drums port (`patterns/drums-algo.ts`).
//
// LANE MODEL — the roster is an ordered list of {@link SelectedInstrument}
// lanes, each with a unique display name. A family may carry more than one
// lane (e.g. rock's two electric guitars → `Guitar` + `Guitar 2`).
// `InstrumentFamily` is the catalog-family classifier (pattern dispatch +
// engine routing), NOT a uniqueness key.
//
// brightPop ⇐ legacy popTight, organicVibes ⇐ legacy popLoose (the workbook
// rename — `casperaki1/googleApi/updateSoundDatabase.js:77`).
//
// The input structure is read-only; we project from it rather than mutate.

import { BASE_GENRE_RECIPES, FOUR_FOUR, parseTimeSignature, type AlwaysPlayingLane, type Genre, type SongStructure, type TimeSignature } from '@casperaki/song-schema';

import { brassSongRng, brassVariantOf, BRASS_WRITER_GENRES, BRASS_WRITER_PARAM } from '../arrangement-polish/brass-writer/index.js';
import { brassStyleFor } from '../arrangement-polish/brass-writer/styles.js';
import { BRASS_LONG_LANE, brassPairOf, pairedBrass } from './brass-pair.js';

import { parseKey, type Rng } from '@casperaki/music-theory';
import { recipeLessons, type GeneratorContext } from '../context.js';
import { clubParts, type ClubLanes } from './club-parts.js';
import { popParts, type PopLanes } from './pop-parts.js';
import { technoParts, type TechnoLanes } from './techno-parts.js';
import { isGeneralSound } from '../catalog/pack-styles.js';
import { authoredStylesFor } from '../patterns/authored-bank.js';
import {
  loadValidatedCatalog,
  type ValidatedCatalogEntry,
} from '../catalog/validated-catalog.js';
import type { InstrumentSheetFamily, MainStyle, AddStyle } from '../catalog/types.js';
import {
  type InstrumentFamily,
  type SegmentActivity,
  type SelectedInstrument,
  type SelectedLoop,
  type SelectionResult,
} from './types.js';

// ---------------------------------------------------------------------------
// Lane display-name bases. The orchestrator + engine adapter key on these
// (must stay in sync with orchestrate `DISPLAY_NAME_FOR_ROLE` + adapter
// `*_DISPLAY_NAME`). A family with >1 lane suffixes ` 2`, ` 3` (see
// `RosterBuilder.add`).
// ---------------------------------------------------------------------------
const LANE_BASE_NAME: Readonly<Record<InstrumentFamily, string>> = {
  drums: 'Drums',
  bass: 'Bass',
  keys: 'Keys',
  pad: 'Pad',
  guitar: 'Guitar',
  synths: 'Synths',
  pluckedSynths: 'PluckedSynths',
  popStrings: 'PopStrings',
  popBrass: 'PopBrass',
  orchestral: 'Orchestral',
};

// Legacy `ArrangementsClass.js:508-523 + 681-708` — the genres that activate
// a percussion loop on verse segments. (Loop is an orthogonal sample lane
// handled by `selectLoop` + the per-segment `loopActive` flag, not part of
// the tonal roster.)
const LOOP_GENRES: ReadonlySet<string> = new Set([
  'ballad',
  'brightPop',
  'edm',
  'latin',
  'organicVibes',
  'schlager',
  'urban',
]);

// Display name for the loop track (legacy routed by `instrument->name`).
const LOOP_DISPLAY_NAME = 'Loop';

const SUPPORTED_GENRES: ReadonlySet<string> = new Set([
  'ballad', 'brightPop', 'edm', 'latin', 'organicVibes', 'rock', 'schlager', 'urban', 'children',
]);

// docs/58i — orchestral (popStrings / popBrass) pattern coverage. Selection
// only emits those lanes for the genres whose pattern banks actually map a
// style (`data/patterns/{strings,brass}/bank-index.json#genreStyles`): brass =
// schlager / latin / organicVibes (docs/62 A5 — casperaki2 plays brass in
// all three via the genre-independent StefanSchlagerPatterns bank); strings =
// ballad / edm / schlager / organicVibes / urban (the real stringPatterns.json
// buckets — to-do #3). A rolled/added orchestral lane for an
// unsupported genre is skipped (the union stays additive, so widening the bank
// lights the lane up with no selection change). Families absent from this
// table have full genre coverage.
const ORCHESTRAL_GENRE_SUPPORT: Readonly<Partial<Record<InstrumentFamily, ReadonlySet<string>>>> = {
  // strings: the real stringPatterns.json covers ballad / edm / organicVibes
  // buckets; legacy dispatch maps edm+schlager -> edm and urban -> organicVibes
  // (data/patterns/strings/bank-index.json#genreStyles).
  popStrings: new Set(['ballad', 'edm', 'schlager', 'organicVibes', 'urban', 'children']),
  // docs/62 A5: casperaki2 (canonical) rosters+plays brass in latin and
  // organicVibes too — its LibraryBrass loads the genre-independent
  // StefanSchlagerPatterns bank for those genres (config brassPatterns
  // latin/organicVibes → library*/libraryStabs). The brass bank-index now
  // maps latin/organicVibes → the existing `schlager` style, so widening the
  // gate lights up the BRASS lanes that rollLatin/rollPopLoose already push.
  // (c1 was schlager-only; we follow c2.)
  popBrass: new Set(['schlager', 'latin', 'organicVibes']),
  // Harp, solo woodwinds and fiddle: only the children's genre rolls them (the roster comes with its genre).
  orchestral: new Set(['children']),
};

function laneSupportedForGenre(familyClass: InstrumentFamily, genre: string): boolean {
  const set = ORCHESTRAL_GENRE_SUPPORT[familyClass];
  return set === undefined || set.has(genre);
}

/**
 * Families a user may add (Add track, Change sound) and the pattern lab may
 * preview in every genre, although the generator only rolls them in the
 * genres above. Brass: the library's horns suit every style; generated songs
 * keep brass to schlager / latin / organicVibes until more styles have brass
 * patterns of their own (docs/68). Strings (owner 2026-12-04, stabbed strings on the chorus of a Casperaki Pop song):
 * the same, with the edm string stabs for the styles without string patterns of their own.
 */
const USER_ANY_GENRE: ReadonlySet<InstrumentFamily> = new Set(['popBrass', 'popStrings', 'orchestral']);

// ---------------------------------------------------------------------------
// Lane catalog-resolution config (the original ROLE_CONFIG, generalized to a
// per-lane spec). `familyClass` is the lane's InstrumentFamily classifier;
// `cfg` is the catalog filter used by `candidatesFor`.
// ---------------------------------------------------------------------------
interface RoleConfig {
  /** Single catalog family. */
  readonly family?: InstrumentSheetFamily;
  /** Multi-family pool (docs/54u — guitar spans acoustic + electric). */
  readonly families?: readonly InstrumentSheetFamily[];
  /** Restrict candidates to entries whose lowLevel is in this set. */
  readonly lowLevels?: readonly string[];
  /** Chord stabs (catalogue info "chord stab, ...") may be drawn: only the pluck, whose stabs then play the chord's root
   *  alone (club-lines.ts); any other track's chords would stack on the stab's chord. */
  readonly chordStabs?: boolean;
  /** Take the genre's own sounds even when the recipe has a sound style (the children's soft acoustic piano beside
   *  the kids keys of its style). */
  readonly ignoreSoundStyle?: true;
  /** Restrict candidates to entries whose `preset` EQUALS one of these. */
  readonly presetEquals?: readonly string[];
  /** When the genre-tagged pool is empty, fall back to the any-genre pool at
   *  the same family/lowLevel/preset filter (the LEGACY default — tonal
   *  samples were picked from the full pool, only PREFERRING genre-tagged
   *  rows; `ArrangementsClass.js:64-198`). Defaults to ENABLED; set `false`
   *  to force the strict drop-if-empty behaviour. */
  readonly fallbackToAnyGenre?: boolean;
}

interface LaneSpec {
  /** Lane classifier → display-name base + pattern dispatch. */
  readonly familyClass: InstrumentFamily;
  /** Legacy lowLevelType token (diagnostics only). */
  readonly token: string;
  readonly cfg: RoleConfig;
}

// Guitar stereo "Default Notes" rows (chromatic renders guitarNotes.json can
// slice) — split clean vs distorted electric for the legacy clean/distorted
// tokens (Domino/LpChorus ≈ clean, StratDrive/WarmCrunch ≈ driven).
const ACOUSTIC_GUITAR_LOWLEVELS = [
  'acousticGuitarsNylonStereo',
  'acousticGuitarsSteelStereo',
] as const;
const ELECTRIC_CLEAN_LOWLEVELS = [
  'electricGuitarsDominoStereo',
  'electricGuitarsLpChorusStereo',
] as const;
const ELECTRIC_DIST_LOWLEVELS = [
  'electricGuitarsStratDriveStereo',
  'electricGuitarsWarmCrunchStereo',
] as const;

// --- Lane specs (legacy lowLevelType token → catalog filter) ---------------
const DRUMS_SPEC: LaneSpec = {
  familyClass: 'drums',
  token: 'kickDrums',
  cfg: { family: 'kickDrums', fallbackToAnyGenre: true },
};
const BASS_SPEC: LaneSpec = {
  familyClass: 'bass',
  token: 'basses',
  cfg: { family: 'basses', fallbackToAnyGenre: true },
};
const SOFT_PAD: LaneSpec = {
  familyClass: 'pad',
  token: 'synthsSoftPad',
  cfg: { family: 'synths', lowLevels: ['synthsSoftPad'] },
};
const BRIGHT_PAD: LaneSpec = {
  familyClass: 'pad',
  token: 'synthsBrightPad',
  cfg: { family: 'synths', lowLevels: ['synthsBrightPad'] },
};
const ACOUSTIC_GUITAR: LaneSpec = {
  familyClass: 'guitar',
  token: 'acousticGuitarsPatternPlayed',
  cfg: {
    families: ['acousticGuitars'],
    lowLevels: ACOUSTIC_GUITAR_LOWLEVELS,
    presetEquals: ['Default Notes'],
  },
};
const ELECTRIC_GUITAR_CLEAN: LaneSpec = {
  familyClass: 'guitar',
  token: 'electricGuitarsPatternPlayedClean',
  cfg: {
    families: ['electricGuitars'],
    lowLevels: ELECTRIC_CLEAN_LOWLEVELS,
    presetEquals: ['Default Notes'],
  },
};
const ELECTRIC_GUITAR_DIST: LaneSpec = {
  familyClass: 'guitar',
  token: 'electricGuitarsPatternPlayedDistorted',
  cfg: {
    families: ['electricGuitars'],
    lowLevels: ELECTRIC_DIST_LOWLEVELS,
    presetEquals: ['Default Notes'],
  },
};
const PIANO_ACOUSTIC: LaneSpec = {
  familyClass: 'keys',
  token: 'keysAcousticPiano',
  cfg: { family: 'keys', lowLevels: ['keysAcousticPiano'] },
};
const PIANO_ELECTRONIC: LaneSpec = {
  familyClass: 'keys',
  token: 'keysElectronicPiano',
  cfg: { family: 'keys', lowLevels: ['keysElectronicPiano'] },
};
const LEAD_SOFT: LaneSpec = {
  familyClass: 'synths',
  token: 'leadSynthsSoft',
  cfg: { family: 'leadSynths', lowLevels: ['leadSynthsSoft'] },
};
const LEAD_BRIGHT: LaneSpec = {
  familyClass: 'synths',
  token: 'leadSynthsBright',
  cfg: { family: 'leadSynths', lowLevels: ['leadSynthsBright'] },
};
const LEAD_ANALOG: LaneSpec = {
  familyClass: 'synths',
  token: 'leadSynthsAnalog',
  cfg: { family: 'leadSynths', lowLevels: ['leadSynthsAnalog'] },
};
const PLUCKED: LaneSpec = {
  familyClass: 'pluckedSynths',
  token: 'synthsPlucked',
  cfg: { family: 'synths', lowLevels: ['synthsPlucked'], chordStabs: true },
};
/** Casperaki Techno's sequence track (techno-lines.ts): a synths-class track on a plucked sound, never a chord stab. */
const SEQUENCE: LaneSpec = {
  familyClass: 'synths',
  token: 'synthsPlucked',
  cfg: { family: 'synths', lowLevels: ['synthsPlucked'] },
};
// popStrings → legacy `popStringsGeneric` (the `stabs` string pattern); the
// union catalog split it into High/Low × articulation, we take the high
// Staccato (stab) rows: the stab patterns are written for the whole section
// (a low note under three notes an octave apart), and a double-bass patch has
// no sound above F#3, so on "Basses Staccato" only the low note was heard
// (owner 2026-12-07, "If I could be boss"). popBrass → legacy
// `popBrassBrightBrassSection`.
const STRINGS: LaneSpec = {
  familyClass: 'popStrings',
  token: 'popStringsGeneric',
  cfg: {
    family: 'popStrings',
    lowLevels: ['popHighStringsStaccato'],
    fallbackToAnyGenre: true,
  },
};
const BRASS: LaneSpec = {
  familyClass: 'popBrass',
  token: 'popBrassBrightBrassSection',
  cfg: {
    family: 'popBrass',
    lowLevels: [
      'popBrassBrightBrassSectionLegato',
      'popBrassBrightBrassSectionStaccato',
    ],
    fallbackToAnyGenre: true,
  },
};

/** The children's genre's orchestral track: harp, solo woodwinds (flute, oboe, clarinet, recorder, harmonica) and solo violin (fiddle). */
export const ORCHESTRAL_KIDS: LaneSpec = {
  familyClass: 'orchestral',
  token: 'orchestralKids',
  cfg: {
    family: 'orchestral',
    lowLevels: ['orchestralHarp', 'orchestralWoodwindsSolo', 'orchestralViolinSolo'],
  },
};

/** The children's keys: the kids mallets (celesta, glockenspiel, vibraphone, xylophone) and toy keys (music box, toy
 *  piano) of the recipe's sound style. */
const KIDS_KEYS: LaneSpec = {
  familyClass: 'keys',
  token: 'keysKids',
  cfg: { family: 'keys', lowLevels: ['keysMallets', 'keysToy'] },
};
/** The children's other keys: a soft acoustic piano (in 1 song of 4, rollChildrenRoster), whatever the sound style. */
const KIDS_PIANO: LaneSpec = {
  familyClass: 'keys',
  token: 'keysAcousticPiano',
  cfg: { family: 'keys', lowLevels: ['keysAcousticPiano'], ignoreSoundStyle: true },
};
/** The children's strings: a soft legato section (the kids "Whole Ensemble" of the recipe's sound style). */
const STRINGS_LEGATO: LaneSpec = {
  familyClass: 'popStrings',
  token: 'popStringsLegato',
  cfg: { family: 'popStrings', lowLevels: ['popHighStringsLegato'], fallbackToAnyGenre: true },
};

// ---------------------------------------------------------------------------
// Per-segment "add one" permitted-sets (legacy `ArrangementsClass.js:683-714`)
// — the lane added back when a non-chorus segment dropped ≥1 non-essential.
// `break` segments use a narrower set (`:658-669`).
// ---------------------------------------------------------------------------
const ADD_ONE_SPECS: Readonly<Record<string, readonly LaneSpec[]>> = {
  ballad: [ACOUSTIC_GUITAR, PIANO_ACOUSTIC],
  edm: [PIANO_ACOUSTIC, LEAD_ANALOG, LEAD_SOFT, BRASS, STRINGS, PLUCKED],
  schlager: [PIANO_ACOUSTIC, LEAD_ANALOG, LEAD_SOFT, BRASS, STRINGS, PLUCKED],
  latin: [ACOUSTIC_GUITAR, ELECTRIC_GUITAR_CLEAN, PIANO_ACOUSTIC, LEAD_SOFT, BRASS, PLUCKED],
  brightPop: [ACOUSTIC_GUITAR, ELECTRIC_GUITAR_CLEAN, PIANO_ACOUSTIC, PIANO_ELECTRONIC, LEAD_ANALOG, LEAD_SOFT],
  organicVibes: [ACOUSTIC_GUITAR, ELECTRIC_GUITAR_CLEAN, PIANO_ACOUSTIC, PIANO_ELECTRONIC, BRASS],
  rock: [ELECTRIC_GUITAR_CLEAN, ELECTRIC_GUITAR_DIST, PIANO_ACOUSTIC],
  urban: [PIANO_ACOUSTIC, PIANO_ELECTRONIC, LEAD_ANALOG, PLUCKED],
  children: [KIDS_KEYS, KIDS_PIANO, ORCHESTRAL_KIDS],
};
const BREAK_ADD_ONE_SPECS: Readonly<Record<string, readonly LaneSpec[]>> = {
  ballad: [PIANO_ACOUSTIC],
  // legacy `default` break set
  edm: [PIANO_ACOUSTIC, PIANO_ELECTRONIC, PLUCKED],
  schlager: [PIANO_ACOUSTIC, PIANO_ELECTRONIC, PLUCKED],
  latin: [PIANO_ACOUSTIC, PIANO_ELECTRONIC, PLUCKED],
  brightPop: [PIANO_ACOUSTIC, PIANO_ELECTRONIC, PLUCKED],
  organicVibes: [PIANO_ACOUSTIC, PIANO_ELECTRONIC, PLUCKED],
  rock: [PIANO_ACOUSTIC, PIANO_ELECTRONIC, PLUCKED],
  urban: [PIANO_ACOUSTIC, PIANO_ELECTRONIC, PLUCKED],
  children: [KIDS_KEYS],
};

// ===========================================================================
// Phase 1 — roster roll (port of patterns.js getPattern)
// ===========================================================================

/** Rolled per-song combination, before catalog resolution: the mandatory pad
 *  lane + the genre's non-essential tonal lanes. Drums + Bass are implicit
 *  essentials (added by `buildRoster`). */
/** The lane specs of the lanes a genre recipe can make play in every section. */
const ALWAYS_PLAYING_SPECS: Readonly<Record<AlwaysPlayingLane, LaneSpec>> = {
  electricGuitarClean: ELECTRIC_GUITAR_CLEAN,
  synthsPlucked: PLUCKED,
  leadSynthsBright: LEAD_BRIGHT,
};

interface RosterRoll {
  /** The mandatory pad; null: the song has no pad (the children's genre, which takes no synths). */
  readonly padSpec: LaneSpec | null;
  readonly nonEssential: readonly LaneSpec[];
  /** The essentials the song goes without (the children's wind-down kind: a bass in half the songs). */
  readonly without?: { readonly drums?: true; readonly bass?: true };
}

function rollRoster(rng: Rng, genre: string, withChorus: boolean): RosterRoll {
  switch (genre) {
    case 'children':
      return rollChildrenRoster(rng, genre, withChorus);
    case 'ballad':
      return rollBallad(rng);
    case 'brightPop':
      return rollPopTight(rng);
    case 'organicVibes':
      return rollPopLoose(rng);
    case 'edm':
    case 'schlager':
      return rollEdmSchlager(rng);
    case 'latin':
      return rollLatin(rng);
    case 'rock':
      return rollRock(rng);
    case 'urban':
      return rollUrban(rng);
    default:
      throw new Error(
        `rollRoster: unsupported genre "${genre}" — supported: ${[...SUPPORTED_GENRES].join(', ')}`,
      );
  }
}

function rollBallad(rng: Rng): RosterRoll {
  const padSpec = rng.pick([SOFT_PAD, BRIGHT_PAD]);
  const nonEssential: LaneSpec[] = [];
  // legacy: selectRandomly(['guitar','piano','piano','guitarPiano','strings'])
  // (patterns.js:480) — the 1-in-5 `strings` branch rosters a pop/orchestral
  // string section.
  switch (rng.pick(['guitar', 'piano', 'piano', 'guitarPiano', 'strings'])) {
    case 'guitar':
      nonEssential.push(ACOUSTIC_GUITAR);
      break;
    case 'piano':
      nonEssential.push(PIANO_ACOUSTIC);
      break;
    case 'guitarPiano':
      nonEssential.push(ACOUSTIC_GUITAR, PIANO_ACOUSTIC);
      break;
    case 'strings':
      nonEssential.push(STRINGS);
      break;
  }
  return { padSpec, nonEssential };
}

// brightPop ⇐ legacy popTight. NB: the legacy 'piano' branch pushes lead
// synths (the keys push is commented out) and intentionally duplicates
// leadSynthsSoft.
function rollPopTight(rng: Rng): RosterRoll {
  const padSpec = BRIGHT_PAD; // legacy fixes synthsBrightPad for popTight
  const nonEssential: LaneSpec[] = [];
  switch (rng.pick(['guitar', 'piano', 'piano', 'guitarPiano'])) {
    case 'guitar':
      // virtualGuitaristAcoustic | virtualGuitaristElectricClean
      nonEssential.push(rng.pick([ACOUSTIC_GUITAR, ELECTRIC_GUITAR_CLEAN]));
      break;
    case 'piano':
      nonEssential.push(rng.pick([LEAD_SOFT, LEAD_BRIGHT]));
      nonEssential.push(LEAD_SOFT);
      nonEssential.push(LEAD_ANALOG);
      break;
    case 'guitarPiano':
      nonEssential.push(rng.pick([ACOUSTIC_GUITAR, ELECTRIC_GUITAR_CLEAN]));
      nonEssential.push(rng.pick([PIANO_ACOUSTIC, PIANO_ACOUSTIC, PIANO_ELECTRONIC]));
      break;
  }
  return { padSpec, nonEssential };
}

// organicVibes ⇐ legacy popLoose.
function rollPopLoose(rng: Rng): RosterRoll {
  const padSpec = rng.pick([SOFT_PAD, BRIGHT_PAD]);
  const nonEssential: LaneSpec[] = [];
  // legacy: every decision1 branch rolls a 1-in-2 pop-high-strings section
  // (patterns.js:866-871,880-885,899-904).
  switch (rng.pick(['guitar', 'piano', 'piano', 'guitarPiano'])) {
    case 'guitar':
      nonEssential.push(rng.pick([ACOUSTIC_GUITAR, ELECTRIC_GUITAR_CLEAN]));
      if (rng.pick([false, true])) nonEssential.push(STRINGS);
      break;
    case 'piano':
      nonEssential.push(rng.pick([PIANO_ACOUSTIC, PIANO_ACOUSTIC, PIANO_ACOUSTIC, PIANO_ELECTRONIC]));
      if (rng.pick([false, true])) nonEssential.push(STRINGS);
      break;
    case 'guitarPiano':
      nonEssential.push(rng.pick([ACOUSTIC_GUITAR, ELECTRIC_GUITAR_CLEAN]));
      nonEssential.push(rng.pick([PIANO_ACOUSTIC, PIANO_ACOUSTIC, PIANO_ELECTRONIC]));
      if (rng.pick([false, true])) nonEssential.push(STRINGS);
      break;
  }
  // legacy: 1-in-5 chance of a brass section.
  if (rng.pick([false, false, false, false, true])) nonEssential.push(BRASS);
  return { padSpec, nonEssential };
}

function rollEdmSchlager(rng: Rng): RosterRoll {
  const padSpec = rng.pick([SOFT_PAD, BRIGHT_PAD]);
  const nonEssential: LaneSpec[] = [];
  // decision1 (legacy hard-override removed — full designed tree)
  switch (rng.pick(['focusOnPiano', 'focusOnSynths', 'focusOnBass'])) {
    case 'focusOnPiano': {
      nonEssential.push(PIANO_ACOUSTIC); // keysAcousticPianoHouse
      switch (rng.pick(['bassSupport', 'synthsSupport'])) {
        case 'bassSupport':
          nonEssential.push(PLUCKED);
          break;
        case 'synthsSupport':
          nonEssential.push(rng.pick([LEAD_SOFT, PLUCKED]));
          break;
      }
      break;
    }
    case 'focusOnSynths':
      nonEssential.push(rng.pick([LEAD_BRIGHT, PLUCKED]));
      // legacy: each synth sub-branch rolls a 1-in-2 accented pop-strings
      // section (patterns.js:592-599,609-616) — same gate for both, so it
      // lifts out of the sub-switch.
      if (rng.pick([false, true])) nonEssential.push(STRINGS);
      // (bass simple/complex — style only, no lane)
      rng.pick(['simpleBass', 'complexBass']);
      break;
    case 'focusOnBass':
      // legacy `focusOnBass` decision2 = selectRandomly(['stringSupport'])
      // — the `brassSupport` case is unreachable dead code, so BOTH edm and
      // schlager always take string support (patterns.js:645-671). (Earlier
      // rebuild used `edm ? STRINGS : BRASS`, which mis-rostered schlager.)
      nonEssential.push(STRINGS);
      break;
  }
  return { padSpec, nonEssential };
}

function rollLatin(rng: Rng): RosterRoll {
  const padSpec = BRIGHT_PAD; // legacy fixes synthsBrightPad
  const nonEssential: LaneSpec[] = [LEAD_SOFT]; // legacy always adds leadSynthsSoft
  switch (
    rng.pick(['guitarBrass', 'piano', 'pianoBrass', 'guitarPiano', 'guitarPianoBrass'])
  ) {
    case 'guitarBrass':
      nonEssential.push(rng.pick([ACOUSTIC_GUITAR, ELECTRIC_GUITAR_CLEAN]), BRASS);
      break;
    case 'piano':
      nonEssential.push(PIANO_ACOUSTIC);
      break;
    case 'pianoBrass':
      nonEssential.push(PIANO_ACOUSTIC, BRASS);
      break;
    case 'guitarPiano':
      nonEssential.push(rng.pick([ACOUSTIC_GUITAR, ELECTRIC_GUITAR_CLEAN]), PIANO_ACOUSTIC);
      break;
    case 'guitarPianoBrass':
      nonEssential.push(rng.pick([ACOUSTIC_GUITAR, ELECTRIC_GUITAR_CLEAN]), PIANO_ACOUSTIC, BRASS);
      break;
  }
  return { padSpec, nonEssential };
}

function rollRock(rng: Rng): RosterRoll {
  const padSpec = rng.pick([SOFT_PAD, BRIGHT_PAD]);
  const nonEssential: LaneSpec[] = [ELECTRIC_GUITAR_DIST]; // distorted electric always
  // legacy: 50% chance of a second electric (clean or distorted)
  if (rng.pick([false, true])) {
    nonEssential.push(rng.pick([ELECTRIC_GUITAR_CLEAN, ELECTRIC_GUITAR_DIST]));
  }
  nonEssential.push(PIANO_ACOUSTIC); // keysAcousticPiano always
  return { padSpec, nonEssential };
}

function rollUrban(rng: Rng): RosterRoll {
  const padSpec = BRIGHT_PAD; // legacy fixes synthsBrightPad
  const nonEssential: LaneSpec[] = [];
  // legacy: 2-in-3 → keys (+ maybe analog synth); else lead/plucked + keys
  if (rng.pick([false, true, true])) {
    nonEssential.push(rng.pick([PIANO_ACOUSTIC, PIANO_ACOUSTIC, PIANO_ELECTRONIC]));
    if (rng.pick([false, false, true])) nonEssential.push(LEAD_ANALOG);
  } else {
    nonEssential.push(rng.pick([LEAD_SOFT, PLUCKED]));
    nonEssential.push(rng.pick([PIANO_ACOUSTIC, PIANO_ACOUSTIC, PIANO_ELECTRONIC]));
  }
  // legacy: trailing 1-in-2 pop-high-strings section (patterns.js:993-998).
  if (rng.pick([false, true])) nonEssential.push(STRINGS);
  return { padSpec, nonEssential };
}

// ===========================================================================
// Catalog resolution
// ===========================================================================

interface CandidatePool {
  readonly candidates: readonly ValidatedCatalogEntry[];
  /** 'genre' — picked row is genre-tagged; 'fallback' — explicitly tracked
   *  any-genre fallback (mirrors {@link selectLoop}). */
  readonly pickSource: 'genre' | 'fallback';
}

/**
 * The genre whose guitar sounds a genre's guitar lanes use (owner, 2026-11-25): urban takes the ballad
 * guitars; schlager, latin and EDM take the brightPop guitars; the rest their own.
 */
const GUITAR_SOUND_GENRE: Readonly<Record<string, string>> = { urban: 'ballad', schlager: 'brightPop', latin: 'brightPop', edm: 'brightPop' };

/** The genre a lane looks its sounds up under. */
function soundGenre(familyClass: InstrumentFamily, genre: string): string {
  return familyClass === 'guitar' ? (GUITAR_SOUND_GENRE[genre] ?? genre) : genre;
}

function candidatesFor(
  entries: readonly ValidatedCatalogEntry[],
  cfg: RoleConfig,
  genre: string,
  /** A recipe's sound style (docs/74): its sounds come first, when the family has any. */
  soundStyle?: string,
): CandidatePool {
  const allowedFamilies = cfg.families ?? (cfg.family ? [cfg.family] : []);
  if (allowedFamilies.length === 0) {
    throw new Error('candidatesFor: RoleConfig has neither family nor families');
  }
  const inFamily = entries.filter((e) => {
    if (!allowedFamilies.includes(e.family)) return false;
    if (cfg.lowLevels && !cfg.lowLevels.includes(e.lowLevel)) return false;
    if (cfg.presetEquals && (e.preset === null || !cfg.presetEquals.includes(e.preset))) {
      return false;
    }
    return true;
  });

  if (soundStyle !== undefined && cfg.ignoreSoundStyle !== true) {
    // Chord stabs sound a whole chord on every note: only the pluck takes them, whose stabs then play the chord's root
    // alone (club-lines.ts); the other tonal lanes' chord voicings would stack chords.
    const own = inFamily.filter((e) => e.mainStyle === (soundStyle as MainStyle) && (cfg.chordStabs === true || !(e.info ?? '').startsWith('chord stab')));
    if (own.length > 0) return { candidates: sortById(own), pickSource: 'genre' };
  }

  // Style filter: mainStyle → addStyles → any-genre fallback (legacy default).
  const primary = inFamily.filter((e) => e.mainStyle === (genre as MainStyle));
  if (primary.length > 0) return { candidates: sortById(primary), pickSource: 'genre' };

  const addFallback = inFamily.filter((e) => e.addStyles.includes(genre as AddStyle));
  if (addFallback.length > 0) return { candidates: sortById(addFallback), pickSource: 'genre' };

  // Any style, but never a pack's own sounds (pack-styles.ts) unless the recipe asked for them.
  const anyStyle = inFamily.filter((e) => isGeneralSound(e) || e.mainStyle === soundStyle);
  if (cfg.fallbackToAnyGenre !== false && anyStyle.length > 0) {
    return { candidates: sortById(anyStyle), pickSource: 'fallback' };
  }

  return { candidates: [], pickSource: 'genre' };
}

function sortById(
  entries: readonly ValidatedCatalogEntry[],
): readonly ValidatedCatalogEntry[] {
  return [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// ===========================================================================
// Roster builder — resolves lane specs to catalog rows, assigns unique lane
// names, and supports per-segment "add one" appends.
// ===========================================================================

class RosterBuilder {
  readonly lanes: SelectedInstrument[] = [];
  private readonly usedIds = new Set<string>();
  private readonly nameCounts = new Map<string, number>();
  /** familyClass+':'+lowLevel → existing lane name (for add-one reuse). */
  private readonly laneByKey = new Map<string, string>();

  constructor(
    private readonly entries: readonly ValidatedCatalogEntry[],
    private readonly genre: string,
    private readonly rng: Rng,
    /** Lanes this song may not have (a genre recipe's: Casperaki Pop takes no acoustic or distorted guitar). */
    private readonly refuses: (spec: LaneSpec) => boolean = () => false,
    /** A recipe's sound style, whose sounds the lanes take first (docs/74). */
    private readonly soundStyle?: string,
  ) {}

  /** Resolve a spec to a fresh lane and append it. Returns the lane name, or
   *  undefined when the lane is unsupported for the genre (orchestral coverage
   *  gate) or the catalog has no candidate at all (lane skipped). */
  add(spec: LaneSpec, essential: boolean, perSegment = false, anyGenre = false): string | undefined {
    if (this.refuses(spec)) return undefined;
    if (!anyGenre && !laneSupportedForGenre(spec.familyClass, this.genre)) return undefined;
    const pool = candidatesFor(this.entries, spec.cfg, soundGenre(spec.familyClass, this.genre), this.soundStyle);
    if (pool.candidates.length === 0) return undefined;
    const entry = this.pickDistinct(pool.candidates);
    const lane = this.assignName(spec.familyClass);
    this.lanes.push({
      lane,
      family: spec.familyClass,
      lowLevel: entry.lowLevel,
      entry,
      essential,
      perSegment,
      pickSource: pool.pickSource,
    });
    this.laneByKey.set(`${spec.familyClass}:${entry.lowLevel}`, lane);
    return lane;
  }

  /** Reuse an existing lane of the same family+lowLevel if present, else add a
   *  new per-segment lane (legacy `_addInstrument` per-segment tonal
   *  addition). */
  ensure(spec: LaneSpec): string | undefined {
    if (this.refuses(spec)) return undefined;
    if (!laneSupportedForGenre(spec.familyClass, this.genre)) return undefined;
    const pool = candidatesFor(this.entries, spec.cfg, soundGenre(spec.familyClass, this.genre), this.soundStyle);
    if (pool.candidates.length === 0) return undefined;
    // Probe a candidate's lowLevel for the reuse key (deterministic: first by
    // id). If a lane with that family+lowLevel already exists, reuse it.
    for (const cand of pool.candidates) {
      const existing = this.laneByKey.get(`${spec.familyClass}:${cand.lowLevel}`);
      if (existing) return existing;
    }
    return this.add(spec, false, true);
  }

  /** The brass writer's two brass lanes: a Staccato sound of `lowLevels` (one with a Legato recording) as "PopBrass",
   *  its Legato recording as "PopBrass Long". Throws when the catalog has none. */
  addBrassPair(lowLevels: readonly string[], rng: Rng): void {
    const cfg = { family: 'popBrass' as const, lowLevels, fallbackToAnyGenre: true };
    const pool = candidatesFor(this.entries, cfg, soundGenre('popBrass', this.genre), this.soundStyle);
    const paired = new Set(pairedBrass(this.entries).map((e) => e.id));
    const candidates = pool.candidates.filter((e) => paired.has(e.id));
    if (candidates.length === 0) throw new Error(`selectInstruments: no brass sound of ${lowLevels.join(', ')} with a Legato recording (genre "${this.genre}")`);
    const stabs = rng.pick(candidates);
    const long = brassPairOf(stabs, this.entries);
    for (const [entry, lane] of [[stabs, this.assignName('popBrass')], [long, BRASS_LONG_LANE]] as const) {
      this.usedIds.add(entry.id);
      this.lanes.push({ lane, family: 'popBrass', lowLevel: entry.lowLevel, entry, essential: false, perSegment: false, pickSource: pool.pickSource });
      this.laneByKey.set(`popBrass:${entry.lowLevel}`, lane);
    }
  }

  private pickDistinct(candidates: readonly ValidatedCatalogEntry[]): ValidatedCatalogEntry {
    const fresh = candidates.filter((e) => !this.usedIds.has(e.id));
    const entry = this.rng.pick(fresh.length > 0 ? fresh : candidates);
    this.usedIds.add(entry.id);
    return entry;
  }

  private assignName(family: InstrumentFamily): string {
    const base = LANE_BASE_NAME[family];
    const n = (this.nameCounts.get(base) ?? 0) + 1;
    this.nameCounts.set(base, n);
    return n === 1 ? base : `${base} ${n}`;
  }
}

// ===========================================================================
// Phase 2 — per-segment activation (port of ArrangementsClass.js:578-739)
// ===========================================================================

/** Compute the active lane names for a segment TYPE. Chorus = whole base
 *  roster; every other type = essentials + a rolled subset of non-essentials
 *  + a possible "add one" extra (which may append a new lane to `builder`).
 *
 *  `baseNonEssential` is the lane-name list of the BASE roster's
 *  non-essential lanes (excludes per-segment add-ones — legacy chorus uses
 *  `allInstrumentsUsedInPattern`, the pre-`_addInstrument` set). */
function activateType(
  rng: Rng,
  genre: string,
  type: string,
  builder: RosterBuilder,
  essentialLaneNames: readonly string[],
  baseNonEssential: readonly string[],
): string[] {
  if (type === 'chorus') {
    // Whole base roster (essentials + all base non-essentials).
    return [...essentialLaneNames, ...baseNonEssential];
  }

  const active = new Set<string>(essentialLaneNames);
  const N = baseNonEssential.length;
  if (N === 0) return [...active];

  // legacy: numberOfUsed = floor(rng * N) ∈ [0, N-1]; the rest are dropped.
  const used = rng.int(0, N - 1);
  const pool = [...baseNonEssential];
  for (let i = 0; i < used; i++) {
    const idx = rng.int(0, pool.length - 1);
    active.add(pool.splice(idx, 1)[0]!);
  }
  const dropped = N - used;

  // legacy: if ≥1 dropped, always add one extra (the `selectRandomly([true])`
  // gate is unconditionally true).
  if (dropped >= 1) {
    const permitted = (type === 'break' ? BREAK_ADD_ONE_SPECS : ADD_ONE_SPECS)[genre];
    if (permitted && permitted.length > 0) {
      const added = builder.ensure(rng.pick(permitted));
      if (added) active.add(added);
    }
    // legacy: edm/schlager also add a plucked synth on the non-break add path.
    if (type !== 'break' && (genre === 'edm' || genre === 'schlager')) {
      const pluck = builder.ensure(PLUCKED);
      if (pluck) active.add(pluck);
    }
  }

  return [...active];
}

// ===========================================================================
// Entry point
// ===========================================================================

/** Genres that get an optional guitar, and the guitar lanes they may take. */
const EXTRA_GUITAR_SPECS: Readonly<Record<string, readonly LaneSpec[]>> = {
  urban: [ACOUSTIC_GUITAR],
  schlager: [ACOUSTIC_GUITAR, ELECTRIC_GUITAR_CLEAN],
  edm: [ACOUSTIC_GUITAR, ELECTRIC_GUITAR_CLEAN],
};

/**
 * The extra guitar lane for a song, if any. Only once the genre has an approved pattern-lab guitar style
 * (the legacy guitar bank has nothing for these genres); then one song in three. A pattern-lab preview of
 * a guitar style always gets one.
 */
function extraGuitarSpec(rng: Rng, genre: string, params: Readonly<Record<string, unknown>> | undefined): LaneSpec | undefined {
  const specs = EXTRA_GUITAR_SPECS[genre];
  if (!specs) return undefined;
  const preview = params?.lanePreview as { family?: unknown } | undefined;
  if (preview?.family === 'guitar') return rng.pick(specs);
  if (authoredStylesFor('guitar', genre).length === 0) return undefined;
  if (!rng.pick([true, false, false])) return undefined;
  return rng.pick(specs);
}

/** A recipe built on its loops (recorded in four-four: Casperaki Techno) makes no three-four or six-eight song: an error
 *  for one. Checked before anything is written for the song (orchestrate) and again at the loop pick. */
export function refuseLoopRecipeOutOfMetre(ctx: GeneratorContext): void {
  if (ctx.recipe?.loops && ctx.timeSignature !== FOUR_FOUR) {
    throw new Error(`selectInstruments: ${String(ctx.recipeGenre)} is built on its four-four drum and tonal loops and makes no ${ctx.timeSignature} songs`);
  }
}

export function selectInstruments(
  ctx: GeneratorContext,
  structure: SongStructure,
): SelectionResult {
  const genre = ctx.params.genre;
  if (!SUPPORTED_GENRES.has(genre)) {
    throw new Error(
      `selectInstruments: unsupported genre "${genre}" — supported: ${[...SUPPORTED_GENRES].join(', ')}`,
    );
  }

  const rng = ctx.rng.fork('selection');
  const catalog = loadValidatedCatalog();

  // --- Roster roll (Phase 1) ---
  // (the children's listening songs with a chorus always get strings, which make the chorus bigger than the verse)
  const withChorus = structure.some((s) => segmentType(s.name) === 'chorus');
  const plan = ctx.recipe?.partsPlan;
  const roll =
    plan === 'pop'
      ? genre === 'organicVibes'
        ? rollOrganicRoster(rng.fork('roster'))
        : genre === 'children'
          ? rollChildrenRoster(rng.fork('roster'), ctx.recipeGenre ?? genre, withChorus)
          : rollPopRoster(rng.fork('roster'))
      : plan === 'techno'
        ? rollTechnoRoster(rng.fork('roster'))
        : plan !== undefined
          ? rollClubRoster(rng.fork('roster'))
          : rollRoster(rng.fork('roster'), genre, withChorus);
  // A recipe that always plays a guitar takes no other kind of guitar (Casperaki Pop: clean electric only; owner
  // 2026-11-28 "syncopated electric guitars - ideally not distorted"). A second one is a clean electric too.
  const alwaysGuitars = (ctx.recipe?.alwaysPlays ?? []).map((lane) => ALWAYS_PLAYING_SPECS[lane]).filter((s) => s.familyClass === 'guitar');
  // A recipe without guitars (Casperaki Pop – Bubblegum: synths only, as in "Heart to Break") takes none at all.
  const refuses = (spec: LaneSpec) =>
    (ctx.recipe?.refuseFamilies ?? []).includes(spec.familyClass) ||
    (spec.familyClass === 'guitar' && (ctx.recipe?.noGuitars === true || (alwaysGuitars.length > 0 && !alwaysGuitars.includes(spec))));
  // A song with the brass writer mark (arrangement-polish/brass-writer) takes its brass from the writer's style below,
  // never from the genre's roster rolls or a section's "add one".
  const brassWriter = ctx.params.params?.[BRASS_WRITER_PARAM] === true;
  const refusesHere = (spec: LaneSpec) => refuses(spec) || (brassWriter && spec.familyClass === 'popBrass');
  const builder = new RosterBuilder(catalog.entries, genre, rng.fork('resolve'), refusesHere, ctx.recipe?.soundStyle);

  // Essentials first (stable lane names): Drums, Bass, the mandatory pad (all three, but in the children's genre, whose
  // rosters have no pad and whose wind-down songs sometimes have no bass).
  const essentialLaneNames: string[] = [];
  const essentials: EssentialLanes = {};
  // A recipe may narrow the bass to some kinds (Organic Vibes: no 808s, wobbles or distorted basses).
  const bassSpec: LaneSpec = ctx.recipe?.bassSounds ? { ...BASS_SPEC, cfg: { ...BASS_SPEC.cfg, lowLevels: ctx.recipe.bassSounds } } : BASS_SPEC;
  const essentialSpecs: [keyof EssentialLanes, LaneSpec | null][] = [
    ['drums', roll.without?.drums ? null : DRUMS_SPEC],
    ['bass', roll.without?.bass ? null : bassSpec],
    ['pad', roll.padSpec],
  ];
  for (const [role, spec] of essentialSpecs) {
    if (spec === null) continue;
    const name = builder.add(spec, true);
    if (!name) {
      throw new Error(
        `selectInstruments: no candidates for essential lane "${spec.token}" (genre "${genre}")`,
      );
    }
    essentialLaneNames.push(name);
    essentials[role] = name;
  }
  // A genre recipe's lanes that play in every section (Casperaki Pop: a clean electric guitar) are essential too.
  const always = (ctx.recipe?.alwaysPlays ?? []).map((lane) => ALWAYS_PLAYING_SPECS[lane]);
  const alwaysNames = new Map<AlwaysPlayingLane, string>();
  for (const [k, spec] of always.entries()) {
    const name = builder.add(spec, true);
    if (name) alwaysNames.set(ctx.recipe!.alwaysPlays[k]!, name);
    if (!name) throw new Error(`selectInstruments: no candidates for the always-playing lane "${spec.token}" (genre "${genre}")`);
    essentialLaneNames.push(name);
  }

  // Non-essential base roster (roll order). Lanes with zero candidates are
  // skipped (legacy never dropped for genre coverage, so this only fires for a
  // truly absent family — diagnostics-worthy but non-fatal).
  const baseNonEssential: string[] = [];
  for (const spec of roll.nonEssential.filter((s) => !always.includes(s))) {
    const name = builder.add(spec, false);
    if (name) baseNonEssential.push(name);
  }

  // Extra guitar (owner, 2026-11-25): genres whose legacy roster has no guitar get one in about a third of
  // songs, from its own draw so the rest of the roster is unchanged.
  const extra = extraGuitarSpec(rng.fork('roster/extraGuitar'), genre, ctx.params.params);
  if (extra) {
    const name = builder.add(extra, false);
    if (name) baseNonEssential.push(name);
  }

  // The brass writer's brass: with the style's odds, a Staccato and a Legato track of one sound (brass-pair.ts), from
  // their own draws. They play where the writer's style says (brassSections), so they join no section here.
  if (brassWriter && BRASS_WRITER_GENRES.has(genre)) {
    const brassRng = rng.fork('roster/brass');
    const style = brassStyleFor(genre);
    if (brassRng.next() < style.odds) {
      const sounds = brassVariantOf(style, brassSongRng(ctx, 0)).sounds ?? ['popBrassBrightBrassSectionStaccato'];
      builder.addBrassPair(sounds.filter((l) => l.endsWith('Staccato')), brassRng.fork('pick'));
    }
  }

  // --- Loop pick (orthogonal sample lane) ---
  // A recipe's own loops (Casperaki Techno: a drum loop and a tonal loop from its sample pack, docs/74), else the legacy
  // percussion loop.
  // The loops are recorded in four-four: a three-four or six-eight song has no percussion-loop lane, and a recipe built on its loops makes
  // no such song.
  refuseLoopRecipeOutOfMetre(ctx);
  const recipeLoops = ctx.recipe?.loops ? selectRecipeLoops(rng.fork('recipe/loops'), catalog.entries, ctx) : undefined;
  const loop = recipeLoops ? recipeLoops.loop : ctx.timeSignature === FOUR_FOUR ? selectLoop(rng.fork('loop'), catalog.entries, genre, ctx.params.bpm, ctx.timeSignature) : undefined;
  const tonalLoop = recipeLoops?.tonalLoop;

  // --- Per-segment activation (Phase 2), computed once per segment TYPE ---
  const actRng = rng.fork('activate');
  const activeByType = new Map<string, string[]>();
  const segments: SegmentActivity[] = structure.map((segment) => {
    const type = segmentType(segment.name);
    let activeLanes = activeByType.get(type);
    // EDM's club picker decides the parts itself (below): the legacy activation, which adds tracks, does not run.
    if (!activeLanes && ctx.recipe?.partsPlan !== undefined) {
      activeLanes = [...essentialLaneNames];
      activeByType.set(type, activeLanes);
    }
    if (!activeLanes) {
      activeLanes = activateType(
        actRng.fork(type),
        genre,
        type,
        builder,
        essentialLaneNames,
        baseNonEssential,
      );
      activeByType.set(type, activeLanes);
    }
    const loopActive = loop !== undefined && type === 'verse' && LOOP_GENRES.has(genre);
    return { segmentName: segment.name, activeLanes: [...activeLanes], loopActive };
  });

  const instruments = builder.lanes;
  // A finger-picked guitar (the children's quiet kinds) plays in the verse beside the keys.
  const fingerPickedGuitar = ctx.recipe?.guitarPatterns !== undefined && 'fingerPicked' in ctx.recipe.guitarPatterns;
  // EDM's own instrument picker: which parts play in each section (club-parts.ts).
  const planned =
    plan === 'pop'
      ? popParts(rng.fork('recipe/pop-parts'), segments, popLanes(instruments, essentials, baseNonEssential, ctx.recipe?.padUnderGuitar === true, ctx.recipe?.fullBreaks === true, genre === 'children', fingerPickedGuitar))
      : plan === 'techno'
        ? technoParts(rng.fork('recipe/techno-parts'), segments, technoLanes(instruments, essentialLaneNames, alwaysNames, baseNonEssential), loop !== undefined, tonalLoop !== undefined)
      : plan !== undefined
        ? clubParts(rng.fork('recipe/club-parts'), segments, clubLanes(instruments, essentialLaneNames, alwaysNames, baseNonEssential), plan === 'clubExtended')
        : segments;
  // A recipe lesson's pulsing pad (EDM, owner 2026-12-03: "in the verse we need more pulsating pads"): the pad joins
  // those section types; added after the picker, so its draws stay as they were.
  const pulsing = recipeLessons(ctx)?.pulsingPad;
  const withPads = pulsing
    ? planned.map((seg) => (segmentType(seg.segmentName) in pulsing && !seg.activeLanes.includes(essentials.pad!) ? { ...seg, activeLanes: [...seg.activeLanes, essentials.pad!] } : seg))
    : planned;
  // A recipe lesson's simmering pluck (EDM, owner 2026-12-03: "more simmering synths ... The intro is very empty"):
  // the plucked synth joins those section types (club-lines.ts gives it the arpeggio).
  const simmer = recipeLessons(ctx)?.simmer;
  const pluckLane = alwaysNames.get('synthsPlucked');
  if (simmer && !pluckLane) throw new Error('selectInstruments: the recipe simmers a plucked synth but the song has none');
  // Never the pad and the keys holding chords together under the pluck (three chord parts muddy the mids): the keys
  // leave where the pad holds the chords.
  const familyByLane = new Map(instruments.map((l) => [l.lane, l.family]));
  const withPlucks = simmer
    ? withPads.map((seg) => {
        if (!simmer.includes(segmentType(seg.segmentName) as (typeof simmer)[number])) return seg;
        const lanes = seg.activeLanes.includes(pluckLane!) ? [...seg.activeLanes] : [...seg.activeLanes, pluckLane!];
        const hasPad = lanes.includes(essentials.pad!);
        return { ...seg, activeLanes: hasPad ? lanes.filter((l) => familyByLane.get(l) !== 'keys') : lanes };
      })
    : withPads;
  const recipeSegments = recipeSectionParts(ctx, withPlucks, instruments.map((l) => l.lane), essentials, alwaysNames, rng.fork('recipe/sections'));
  // A recipe's bigger last chorus (owner 2026-12-02, "Need For Speed": the last chorus's synths 4-5 dB louder than the
  // earlier ones): a bright lead synth that plays in the last chorus only. Added last, so every other lane and draw
  // stays as it was.
  if (ctx.recipe?.lastChorusLayer) {
    const last = recipeSegments.map((s) => segmentType(s.segmentName)).lastIndexOf('chorus');
    if (last >= 0) {
      const layer = builder.add(LEAD_BRIGHT, false, true);
      if (!layer) throw new Error(`selectInstruments: no candidates for the last chorus's lead synth (genre "${genre}")`);
      recipeSegments[last] = { ...recipeSegments[last]!, activeLanes: [...recipeSegments[last]!.activeLanes, layer] };
    }
  }
  // A recipe lesson's chorus string accents (Casperaki Pop, owner 2026-12-04): in some songs strings join every chorus,
  // whatever the genre's own string coverage (arrangement-polish/string-accents.ts makes their part sparse stabs).
  // Added after everything else, so every other lane and draw stays as it was.
  if (chorusStringAccentsOn(ctx)) {
    const strings = builder.add(STRINGS, false, true, true);
    if (!strings) throw new Error(`selectInstruments: no string sounds for the chorus string accents (genre "${genre}")`);
    recipeSegments.forEach((s, i) => {
      if (segmentType(s.segmentName) === 'chorus') recipeSegments[i] = { ...s, activeLanes: [...s.activeLanes, strings] };
    });
  }
  return { instruments, segments: recipeSegments, ...(loop ? { loop } : {}), ...(tonalLoop ? { tonalLoop } : {}) };
}

/** Whether this song gets the recipe lesson's chorus string accents (its own rng stream; songs made before the
 *  lessons mark never do). */
export function chorusStringAccentsOn(ctx: GeneratorContext): boolean {
  const lesson = recipeLessons(ctx)?.chorusStringAccents;
  return lesson !== undefined && ctx.rng.fork('recipe/chorus-string-accents').next() < lesson.share;
}

/** EDM's roster under the club rules (club-parts.ts): the pad (soft or bright), keys in 60% of songs (house piano or
 *  electric piano), a second lead in 40% (analog or soft) to layer the bright lead in the drops. The pluck and the
 *  bright lead come from the recipe's always-playing lanes; no strings, brass or guitars. */
function rollClubRoster(rng: Rng): RosterRoll {
  const padSpec = rng.pick([SOFT_PAD, BRIGHT_PAD]);
  const nonEssential: LaneSpec[] = [];
  if (rng.next() < 0.6) nonEssential.push(rng.pick([PIANO_ACOUSTIC, PIANO_ELECTRONIC]));
  if (rng.next() < 0.4) nonEssential.push(rng.pick([LEAD_ANALOG, LEAD_SOFT]));
  return { padSpec, nonEssential };
}

/** Casperaki Techno's roster (techno-parts.ts, docs/74): a pad, soft or bright; the stab is the recipe's always-playing
 *  pluck; no keys, leads, strings or guitars (the loops carry the rest). */
function rollTechnoRoster(rng: Rng): RosterRoll {
  return { padSpec: rng.pick([SOFT_PAD, BRIGHT_PAD]), nonEssential: [SEQUENCE] };
}

/** The lanes the techno rules work with. */
function technoLanes(
  instruments: readonly { lane: string; family: string }[],
  essentialLaneNames: readonly string[],
  alwaysNames: ReadonlyMap<AlwaysPlayingLane, string>,
  baseNonEssential: readonly string[],
): TechnoLanes {
  const sequence = baseNonEssential.find((l) => instruments.find((i) => i.lane === l)?.family === 'synths');
  const need = (name: string | undefined, what: string): string => {
    if (!name) throw new Error(`selectInstruments: the techno rules need a ${what} track`);
    return name;
  };
  return {
    drums: need(essentialLaneNames[0], 'drum'),
    bass: need(essentialLaneNames[1], 'bass'),
    pad: need(essentialLaneNames[2], 'pad'),
    pluck: need(alwaysNames.get('synthsPlucked'), 'plucked synth (stab)'),
    sequence: need(sequence, 'sequence synth'),
  };
}

/** Bright Pop's roster under the pop rules (pop-parts.ts): a bright or soft pad; a harmony instrument, a guitar (clean
 *  electric or acoustic) or a piano (acoustic or electric) in 40/35%, both in 25%; a pluck in 60% of songs, a lead
 *  (bright or soft) in 65%, pop strings in 20%. Never two of a kind. */
function rollPopRoster(rng: Rng): RosterRoll {
  const padSpec = rng.pick([BRIGHT_PAD, SOFT_PAD]);
  const nonEssential: LaneSpec[] = [];
  const harmony = rng.next();
  if (harmony < 0.4 || harmony >= 0.75) nonEssential.push(rng.pick([ELECTRIC_GUITAR_CLEAN, ACOUSTIC_GUITAR]));
  if (harmony >= 0.4) nonEssential.push(rng.pick([PIANO_ACOUSTIC, PIANO_ELECTRONIC]));
  if (rng.next() < 0.6) nonEssential.push(PLUCKED);
  if (rng.next() < 0.65) nonEssential.push(rng.pick([LEAD_BRIGHT, LEAD_SOFT]));
  if (rng.next() < 0.2) nonEssential.push(STRINGS);
  return { padSpec, nonEssential };
}

/** Organic Vibes' roster under the pop rules (owner 2026-12-02: "fix organic vibes in the same way as we fixed bright
 *  pop"; docs/75): a soft pad (a bright one now and then); the harmony instruments are acoustic: an acoustic guitar (an
 *  electric clean one in 1 of 4), a piano (acoustic, electric in 1 of 4), or both; strings in 30%, a brass section in
 *  20%. No plucks or leads. Never two of a kind (the legacy rules added second keyboards and guitars per section). */
function rollOrganicRoster(rng: Rng): RosterRoll {
  const padSpec = rng.pick([SOFT_PAD, SOFT_PAD, SOFT_PAD, BRIGHT_PAD]);
  const nonEssential: LaneSpec[] = [];
  const guitar = () => rng.pick([ACOUSTIC_GUITAR, ACOUSTIC_GUITAR, ACOUSTIC_GUITAR, ELECTRIC_GUITAR_CLEAN]);
  const piano = () => rng.pick([PIANO_ACOUSTIC, PIANO_ACOUSTIC, PIANO_ACOUSTIC, PIANO_ELECTRONIC]);
  const harmony = rng.next();
  if (harmony < 0.4 || harmony >= 0.7) nonEssential.push(guitar());
  if (harmony >= 0.4) nonEssential.push(piano());
  if (rng.next() < 0.3) nonEssential.push(STRINGS);
  if (rng.next() < 0.2) nonEssential.push(BRASS);
  return { padSpec, nonEssential };
}

/** The children's kinds' rosters (docs/superpowers/specs/2026-12-18-children-genre-design.md, "Sounds and tracks"),
 *  under the pop rules: no pad (no synths of any kind), the kids keys, an orchestral track (harp, solo woodwinds or
 *  fiddle) for the answers between sung lines.
 *   - action: drums, bass, kids keys, an acoustic guitar, orchestral;
 *   - listening: drums (percussion), bass, kids keys, orchestral, strings in half the songs, a finger-picked acoustic
 *     guitar in half;
 *   - wind-down: soft percussion (shaker and a heartbeat kick; owner 2026-12-19), kids keys, orchestral, strings, a
 *     bass in half the songs, a finger-picked acoustic guitar in half (owner 2026-12-20).
 *  The keys move in every kind (keys.ts, tonal-metre.ts: never plain held chords); the quiet kinds' guitar plays in
 *  the verse beside them (pop-parts.ts).
 *  The keys are the kids keys, or a soft acoustic piano in 1 song of 4. Listening songs with a chorus always get the
 *  strings (the chorus, where they join, must be bigger than the verse, which keeps the orchestral answers).
 *  `kind` is the song's own genre key; the base genre `children` itself (a song made as plain `children`, not one of
 *  its kinds: the all-genre checks, hand-made params) draws one of the three kinds' rosters with equal chance. */
/** The children's quiet kinds (listening, wind-down) get a finger-picked acoustic guitar beside the keys in this share
 *  of songs (owner 2026-12-20: "Quiet liveliness could come from keys or finger-picked acoustic guitars"; the recipes'
 *  guitarPatterns keep it picked). */
const QUIET_KIND_GUITAR_SHARE = 0.5;

function rollChildrenRoster(rng: Rng, kind: string, withChorus: boolean): RosterRoll {
  const own = kind === 'children' ? rng.pick(['childrenAction', 'childrenListening', 'childrenWindDown']) : kind;
  const keys = rng.next() < 0.25 ? KIDS_PIANO : KIDS_KEYS;
  switch (own) {
    case 'childrenAction':
      return { padSpec: null, nonEssential: [keys, ACOUSTIC_GUITAR, ORCHESTRAL_KIDS] };
    case 'childrenListening': {
      const strings = rng.next() < 0.5 || withChorus;
      const guitar = rng.next() < QUIET_KIND_GUITAR_SHARE;
      return { padSpec: null, nonEssential: [keys, ...(guitar ? [ACOUSTIC_GUITAR] : []), ORCHESTRAL_KIDS, ...(strings ? [STRINGS_LEGATO] : [])] };
    }
    case 'childrenWindDown': {
      const without = rng.next() < 0.5 ? { without: { bass: true as const } } : {};
      const guitar = rng.next() < QUIET_KIND_GUITAR_SHARE;
      return { padSpec: null, nonEssential: [keys, ...(guitar ? [ACOUSTIC_GUITAR] : []), ORCHESTRAL_KIDS, STRINGS_LEGATO], ...without };
    }
    default:
      throw new Error(`rollChildrenRoster: "${kind}" is not the children's genre or one of its kinds`);
  }
}

/** A song's essential lanes by role (each absent when the roster goes without it: the children's genre). */
interface EssentialLanes {
  drums?: string;
  bass?: string;
  pad?: string;
}

/** The lanes the pop rules work with, by family. The drums, bass and pad are required but in the children's genre,
 *  whose rosters may go without them; its orchestral track is a colour part, the answers between sung lines. */
function popLanes(instruments: readonly { lane: string; family: string }[], essentials: EssentialLanes, baseNonEssential: readonly string[], padUnderGuitar = false, fullBreaks = false, children = false, verseHarmonies = false): PopLanes {
  const familyOf = new Map(instruments.map((i) => [i.lane, i.family]));
  const of = (f: string) => baseNonEssential.find((l) => familyOf.get(l) === f);
  const need = (name: string | undefined, what: string): string => {
    if (!name) throw new Error(`selectInstruments: the pop rules need a ${what} track`);
    return name;
  };
  // (the children's keys carry the verse: keys first)
  const harmony = (children ? [of('keys'), of('guitar')] : [of('guitar'), of('keys')]).filter((x): x is string => !!x);
  const pluck = of('pluckedSynths');
  const lead = of('synths');
  const strings = of('popStrings');
  const brass = of('popBrass');
  const orchestral = of('orchestral');
  const essential = (role: keyof EssentialLanes, what: string) => {
    if (children) return essentials[role] ? { [role]: essentials[role] } : {};
    return { [role]: need(essentials[role], what) };
  };
  return {
    ...essential('drums', 'drum'),
    ...essential('bass', 'bass'),
    ...essential('pad', 'pad'),
    harmony,
    ...(pluck ? { pluck } : {}),
    ...(lead ? { lead } : {}),
    ...(strings ? { strings } : {}),
    ...(brass ? { brass } : {}),
    ...(orchestral ? { orchestral } : {}),
    ...(padUnderGuitar && of('guitar') ? { padUnder: of('guitar')! } : {}),
    ...(fullBreaks ? { fullBreaks: true } : {}),
    ...(verseHarmonies ? { verseHarmonies: true } : {}),
  };
}

/** The lanes the club rules work with. */
function clubLanes(
  instruments: readonly { lane: string; family: string }[],
  essentialLaneNames: readonly string[],
  alwaysNames: ReadonlyMap<AlwaysPlayingLane, string>,
  baseNonEssential: readonly string[],
): ClubLanes {
  const need = (name: string | undefined, what: string): string => {
    if (!name) throw new Error(`selectInstruments: the club rules need a ${what} track`);
    return name;
  };
  const familyOf = new Map(instruments.map((i) => [i.lane, i.family]));
  const keys = baseNonEssential.find((l) => familyOf.get(l) === 'keys');
  const lead2 = baseNonEssential.find((l) => familyOf.get(l) === 'synths');
  return {
    drums: need(essentialLaneNames[0], 'drum'),
    bass: need(essentialLaneNames[1], 'bass'),
    pad: need(essentialLaneNames[2], 'pad'),
    pluck: need(alwaysNames.get('synthsPlucked'), 'plucked synth'),
    lead: need(alwaysNames.get('leadSynthsBright'), 'bright lead'),
    ...(keys ? { keys } : {}),
    ...(lead2 ? { lead2 } : {}),
  };
}

/** A genre recipe's fixed section parts (Casperaki Pop: a lean verse, a full chorus; owner 2026-11-28 "more instrument
 *  variety between verse and chorus"). The extra part of a section type is drawn once per song. */
function recipeSectionParts(
  ctx: GeneratorContext,
  segments: readonly SegmentActivity[],
  allLanes: readonly string[],
  essentials: EssentialLanes,
  alwaysNames: ReadonlyMap<AlwaysPlayingLane, string>,
  rng: Rng,
): SegmentActivity[] {
  const parts = ctx.recipe?.sectionParts ?? {};
  const busier = ctx.recipe?.busierThan ?? {};
  const nameOf = (k: 'drums' | 'bass' | 'pad' | AlwaysPlayingLane): string => {
    const n = k === 'drums' || k === 'bass' || k === 'pad' ? essentials[k] : alwaysNames.get(k);
    if (!n) throw new Error(`selectInstruments: the recipe keeps "${k}" in a section but the song has no such track`);
    return n;
  };
  // Fixed sections first (one set of parts per section type, its extra part drawn once per song).
  const fixedByType = new Map<string, string[]>();
  for (const [type, rule] of Object.entries(parts)) {
    const keep = rule.keep.map(nameOf);
    // The extra part is never the drums or the bass: a section without them leaves them out on purpose (EDM's sung
    // chorus has no drums).
    const others = allLanes.filter((l) => !keep.includes(l) && ![...alwaysNames.values()].includes(l) && l !== essentials.drums && l !== essentials.bass);
    const extra = rule.plusOne && others.length > 0 ? rng.fork(type).pick(others) : undefined;
    fixedByType.set(type, extra ? [...keep, extra] : keep);
  }
  const fixed = segments.map((seg) => {
    const lanes = fixedByType.get(segmentType(seg.segmentName));
    return lanes ? { ...seg, activeLanes: [...lanes] } : { ...seg };
  });
  // A busier section type keeps its own (rotating) draw; topped up with tracks it lacks, at random, until it has
  // more than the section type it must beat (the most that type has in any of its sections).
  const most = (type: string) => Math.max(0, ...fixed.filter((s) => segmentType(s.segmentName) === type).map((s) => s.activeLanes.length));
  const topUpByType = new Map<string, string[]>();
  return fixed.map((seg) => {
    const type = segmentType(seg.segmentName);
    const than = busier[type];
    if (!than) return seg;
    let added = topUpByType.get(type);
    if (!added) {
      added = [];
      const pool = allLanes.filter((l) => !seg.activeLanes.includes(l));
      const r = rng.fork(`busier/${type}`);
      while (seg.activeLanes.length + added.length <= most(than) && pool.length > 0) added.push(pool.splice(r.int(0, pool.length - 1), 1)[0]!);
      if (seg.activeLanes.length + added.length <= most(than)) throw new Error(`selectInstruments: a ${type} cannot have more tracks than the ${than} (the song has ${allLanes.length})`);
      topUpByType.set(type, added);
    }
    return { ...seg, activeLanes: [...seg.activeLanes, ...added.filter((l) => !seg.activeLanes.includes(l))] };
  });
}

/** Pick a deterministic percussion-loop catalog row at the song bpm, per the
 *  legacy `ArrangementsClass._addInstrument({instrumentGroup:'percussion'})`
 *  rule. Genre-tagged rows preferred; any-genre rows at the bpm as fallback
 *  (catalog/disk drift — docs/54r). Returns undefined when the genre isn't
 *  loop-driven or no row matches the bpm. */
export function selectLoop(
  rng: Rng,
  entries: readonly ValidatedCatalogEntry[],
  genre: string,
  bpm: number,
  timeSignature: TimeSignature,
): SelectedLoop | undefined {
  if (!LOOP_GENRES.has(genre)) return undefined;

  const atBpm = entries.filter(
    (e) =>
      e.family === 'percussionLoops' &&
      isGeneralSound(e) &&
      (e.lowLevel.startsWith('percussionLoopsAcoustic') ||
        e.lowLevel.startsWith('percussionLoopsElectronic')) &&
      e.bpm === bpm,
  );
  if (atBpm.length === 0) return undefined;
  // Only loops recorded in the song's metre (every loop row records one).
  const inFamily = atBpm.filter((e) => metreOfLoop(e) === parseTimeSignature(timeSignature));
  if (inFamily.length === 0) {
    const have = [...new Set(atBpm.map(metreOfLoop))].join(', ');
    throw new Error(`selectLoop: the library has no percussion loop in ${timeSignature} at ${bpm} bpm (its loops there are in ${have})`);
  }

  const inGenre = inFamily.filter(
    (e) =>
      e.mainStyle === (genre as MainStyle) ||
      e.addStyles.includes(genre as AddStyle),
  );
  const pool = inGenre.length > 0 ? sortById(inGenre) : sortById(inFamily);
  const entry = rng.pick(pool);
  return {
    displayName: LOOP_DISPLAY_NAME,
    entry,
    pickSource: inGenre.length > 0 ? 'genre' : 'fallback',
  };
}

/** The metre a loop row was recorded in (every loop row of the catalogue records one: assertLoopTimeSignatures). */
function metreOfLoop(e: ValidatedCatalogEntry): TimeSignature {
  if (e.timeSignature === undefined) throw new Error(`selectInstruments: loop ${e.id} (${e.lowLevel} ${String(e.preset)}) has no time signature`);
  return e.timeSignature;
}

/** The display name of a recipe's tonal loop (its track). */
const TONAL_LOOP_DISPLAY_NAME = 'Tonal Loop';

const PITCH_CLASS: Readonly<Record<string, number>> = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
const NUMERAL_DEGREE: Readonly<Record<string, number>> = { i: 0, ii: 2, iii: 4, iv: 5, v: 7, vi: 9, vii: 11 };

/** The root (pitch class) and mode of the first chord of a recipe's chord loop: numerals read in the major key (a minor
 *  song reads its relative major's), lower case minor. */
function chordLoopTonic(ctx: GeneratorContext): { pc: number; mode: 'minor' | 'major' } {
  // the chord loop's first chord, the same in every loop a recipe may draw (the loop is drawn later, by the chords step)
  const firsts = new Set([ctx.recipe?.chordLoop, ...(ctx.recipe?.chordLoopChoices ?? [])].filter((l) => l !== undefined).map((l) => l!.default[0]));
  if (firsts.size !== 1) throw new Error(`selectInstruments: the ${ctx.params.genre} loops need chord loops that all start on one chord to take their key from (they start on ${[...firsts].join(', ') || 'nothing'})`);
  const numeral = [...firsts][0]!;
  const degree = NUMERAL_DEGREE[numeral.toLowerCase()];
  if (degree === undefined) throw new Error(`selectInstruments: cannot read the chord numeral "${numeral}"`);
  const key = parseKey(ctx.params.key);
  const majorTonic = key.mode === 'minor' ? (key.tonic + 3) % 12 : key.tonic;
  return { pc: (majorTonic + degree) % 12, mode: numeral === numeral.toLowerCase() ? 'minor' : 'major' };
}

/** A recipe's loops (docs/74): the drum loop (a row of the recipe's style at the song's tempo whose `info` names one
 *  of its kinds) and the tonal loop (a row of its `tonalLoops<Kind>` folders at the song's tempo, in the key and mode of
 *  the chord loop's chord). Throws when the library has none: the genre is built on them. */
function selectRecipeLoops(
  rng: Rng,
  entries: readonly ValidatedCatalogEntry[],
  ctx: GeneratorContext,
): { loop: SelectedLoop; tonalLoop: SelectedLoop } {
  const spec = ctx.recipe!.loops!;
  const bpm = ctx.params.bpm;
  const kindOf = (e: ValidatedCatalogEntry) => (e.info ?? '').split(';')[0]!.trim();
  const drums = entries.filter(
    (e) => e.family === 'percussionLoops' && e.mainStyle === spec.style && e.bpm === bpm && spec.percussionKinds.includes(kindOf(e)) && metreOfLoop(e) === ctx.timeSignature,
  );
  if (drums.length === 0) throw new Error(`selectInstruments: the "${spec.style}" packs have no drum loop (${spec.percussionKinds.join(', ')}) in ${ctx.timeSignature} at ${bpm} bpm`);
  const tonic = chordLoopTonic(ctx);
  const lows = spec.tonalKinds.map((k) => `tonalLoops${k}`);
  const tonal = entries.filter(
    (e) =>
      e.family === 'tonalLoops' && e.mainStyle === spec.style && e.bpm === bpm && lows.includes(e.lowLevel) && metreOfLoop(e) === ctx.timeSignature &&
      e.key !== null && PITCH_CLASS[e.key] === tonic.pc && kindOf(e) === tonic.mode,
  );
  if (tonal.length === 0) {
    throw new Error(`selectInstruments: the "${spec.style}" packs have no ${tonic.mode} tonal loop (${spec.tonalKinds.join(', ')}) at ${bpm} bpm in pitch class ${tonic.pc}`);
  }
  return {
    loop: { displayName: LOOP_DISPLAY_NAME, entry: rng.fork('drums').pick(sortById(drums)), pickSource: 'genre' },
    tonalLoop: { displayName: TONAL_LOOP_DISPLAY_NAME, entry: rng.fork('tonal').pick(sortById(tonal)), pickSource: 'genre' },
  };
}

export { LOOP_GENRES, LOOP_DISPLAY_NAME, TONAL_LOOP_DISPLAY_NAME };

function segmentType(name: string): string {
  // Step-4 emits lowercase camelCase: intro, verse[N], preChorus[N],
  // chorus[N], bridge[N], break[N], outro. Order matters — `preChorus`
  // starts with `pre`, must be matched before `chorus`/`verse`.
  if (name === 'intro' || name.startsWith('intro')) return 'intro';
  if (name === 'outro' || name.startsWith('outro')) return 'outro';
  if (name.startsWith('preChorus')) return 'preChorus';
  if (name.startsWith('chorus')) return 'chorus';
  if (name.startsWith('verse')) return 'verse';
  if (name.startsWith('bridge')) return 'bridge';
  if (name.startsWith('break')) return 'break';
  return name;
}

// ===========================================================================
// Track editing support (sequencer: change sound / add track)
// ===========================================================================

const ALL_LANE_SPECS: readonly LaneSpec[] = [
  DRUMS_SPEC, BASS_SPEC, SOFT_PAD, BRIGHT_PAD, ACOUSTIC_GUITAR, ELECTRIC_GUITAR_CLEAN,
  ELECTRIC_GUITAR_DIST, PIANO_ACOUSTIC, PIANO_ELECTRONIC, LEAD_SOFT, LEAD_BRIGHT, LEAD_ANALOG,
  PLUCKED, STRINGS, BRASS, ORCHESTRAL_KIDS,
];

/** A genre's own lane specs, whose sounds its tracks may take besides every genre's (the children's kids keys and
 *  legato strings). */
const GENRE_LANE_SPECS: Readonly<Partial<Record<string, readonly LaneSpec[]>>> = {
  children: [KIDS_KEYS, KIDS_PIANO, STRINGS_LEGATO],
};

/** Lane display-name base per family (`Keys`, `Pad`, …); duplicates add ` 2`, ` 3`. */
export const LANE_BASE_NAMES: Readonly<Record<InstrumentFamily, string>> = LANE_BASE_NAME;

/** The family of a lane by its display name (`Keys 2` → keys), or undefined
 *  for lanes that are not generator families (Vocal, Loop, transitions). */
export function laneFamilyOf(lane: string): InstrumentFamily | undefined {
  const numbered = lane.replace(/\s+\d+$/u, '');
  // The long brass lane ("PopBrass Long", brass-pair.ts) is a brass lane too.
  const base = numbered === BRASS_LONG_LANE ? LANE_BASE_NAME.popBrass : numbered;
  const hit = (Object.entries(LANE_BASE_NAME) as [InstrumentFamily, string][]).find(([, b]) => b === base);
  return hit?.[0];
}

/** Every catalog sound a lane of `family` may use in `genre`: the union of the
 *  pools of all the family's lane specs and the genre's own (the same filters, genre preference and the genre's own
 *  recipe's sound style, the children's kids sounds, as the selection step uses), sorted by id. Empty when the genre
 *  has no pattern coverage for the family (orchestral gate) or the catalog has no candidate. */
export function familySoundPool(family: InstrumentFamily, genre: string): readonly ValidatedCatalogEntry[] {
  if (!SUPPORTED_GENRES.has(genre)) throw new Error(`familySoundPool: unsupported genre "${genre}"`);
  if (!USER_ANY_GENRE.has(family) && !laneSupportedForGenre(family, genre)) return [];
  const entries = loadValidatedCatalog().entries;
  const byId = new Map<string, ValidatedCatalogEntry>();
  const soundStyle = BASE_GENRE_RECIPES[genre as Genre]?.soundStyle;
  for (const spec of [...ALL_LANE_SPECS, ...(GENRE_LANE_SPECS[genre] ?? [])]) {
    if (spec.familyClass !== family) continue;
    for (const e of candidatesFor(entries, spec.cfg, soundGenre(family, genre), soundStyle).candidates) byId.set(e.id, e);
  }
  return sortById([...byId.values()]);
}

/**
 * The track family a library sound can be used on when the user picks it
 * (Use in song, Change sound), regardless of the genre's own pool:
 * keys → keys, basses → bass, pads → pad, plucked synths → pluckedSynths,
 * lead synths → synths, guitars → guitar, pop strings / brass → themselves,
 * every orchestral sound (harp, solo woodwinds, fiddle, strings sections, hits, …) → orchestral.
 * Undefined for sounds no track type plays (wobble-bass tempo
 * loops, drum hits, loops, fx).
 */
export function userSoundFamily(entry: Pick<ValidatedCatalogEntry, 'family' | 'lowLevel'>): InstrumentFamily | undefined {
  switch (entry.family) {
    case 'keys':
      return 'keys';
    case 'basses':
      return entry.lowLevel === 'bassesSynthWobble' ? undefined : 'bass';
    case 'synths':
      return entry.lowLevel === 'synthsPlucked' ? 'pluckedSynths' : 'pad';
    case 'leadSynths':
      return 'synths';
    case 'electricGuitars':
    case 'acousticGuitars':
      return 'guitar';
    case 'popStrings':
      return 'popStrings';
    case 'popBrass':
      return 'popBrass';
    case 'orchestral':
      return 'orchestral';
    default:
      return undefined;
  }
}

/** A sound the user picked for a track of `family`: in the genre's pool, or any library sound of that family. */
export function userSoundFor(family: InstrumentFamily, genre: string, soundId: string): ValidatedCatalogEntry | undefined {
  const pooled = familySoundPool(family, genre).find((e) => e.id === soundId);
  if (pooled) return pooled;
  const entry = loadValidatedCatalog().entries.find((e) => e.id === soundId);
  return entry && userSoundFamily(entry) === family ? entry : undefined;
}

// Genres as users see them, and genre recipes (docs/superpowers/specs/2026-11-28-genre-recipes-design.md): a derived
// genre is one entry here, a base genre and only what differs. The generator runs it as its base (banks, catalogue
// tags, mix tables and the engine know only the base genres, GenreSchema); the song keeps the derived key, and three
// hooks read the recipe: the drum samples (drums/kit.ts), the drum styles per section type (patterns/drums.ts) and the
// tracks that always play (selection). Adding a genre like this is adding an entry.

import { z } from 'zod';

import { GENRE_TEMPO_RANGES, GenreSchema, registerDerivedGenre, type Genre, type GenreTempoRange } from './schemas/common.js';
import { EMPTY_MIX_OVERRIDES, isEmptyMixOverrides, pruneMixOverrides, type MixOverrides } from './schemas/mix-overrides.js';
import { TIME_SIGNATURES, type TimeSignature } from './time-signature.js';
import { isSongSectionType, SONG_SECTION_TYPES, type SongSectionType } from './section-types.js';

/** Lanes a recipe can make play in every section (selection/index.ts maps them to its lane specs). */
export const ALWAYS_PLAYING_LANES = ['electricGuitarClean', 'synthsPlucked', 'leadSynthsBright'] as const;
export type AlwaysPlayingLane = (typeof ALWAYS_PLAYING_LANES)[number];

/** Which Virtual Guitarist patterns a recipe's guitar plays. */
export type GuitarPatternChoice =
  | { readonly families: readonly string[] }
  | {
      readonly strummed: true;
      /** At least this share of the strums short (choppy, not ringing). */
      readonly minShortShare?: number;
      /** Pattern families left out ("Country" → "…-Country-03"). */
      readonly notFamilies?: readonly string[];
    }
  | {
      /** Finger-picked only, never a strum (the children's listening and wind-down kinds, owner 2026-12-20: "Quiet
       *  liveliness could come from keys or finger-picked acoustic guitars"): in common time the picked-string patterns
       *  of these approved pattern-lab guitar styles (arrangement data/patterns/authored), in three-four and six-eight
       *  the metre bank's finger-picked styles. */
      readonly fingerPicked: { readonly styles: readonly string[] };
    };

export interface GenreRecipe {
  /** What users see. */
  readonly label: string;
  /** One line for the genre tiles. */
  readonly blurb: string;
  /** The genre it is generated as. */
  readonly base: Genre;
  /** The metres its fresh songs are drawn from, as chances (a genre without the list makes common-time songs only and
   *  draws nothing). Must include common time and add up to more than 0 (checked where a metre is drawn). */
  readonly metres?: Readonly<Partial<Record<TimeSignature, number>>>;
  /** Drum sounds of these catalogue families come from one sample library (the catalogue's `library` field), or from
   *  every pack of one style (the catalogue's `mainStyle`: Casperaki Techno's packs, docs/74). */
  readonly drumLibrary?: ({ readonly library: string; readonly style?: undefined } | { readonly style: string; readonly library?: undefined }) & {
    readonly families: readonly string[];
  };
  /** Drum styles (drums bank-index.json style names) per section type, instead of the base genre's. */
  readonly drumStyles: Readonly<Record<string, readonly string[]>>;
  /** Lanes that play in every section. */
  readonly alwaysPlays: readonly AlwaysPlayingLane[];
  /** The guitar's patterns: Virtual Guitarist pattern families of these names ("Funk" → "…-Funk-03"), strummed
   *  patterns only (recorded strums, no single-string picking; arrangement virtual-guitarist-bank.ts), or finger-picked
   *  patterns only. */
  readonly guitarPatterns?: GuitarPatternChoice;
  /** The hi-hats of these section types from this drum style (laid over the section's own kick, snare and the rest);
   *  other sections keep their own. */
  readonly hiHats?: { readonly style: string; readonly sectionTypes: readonly string[] };
  /** These section types play their drums' kick, snare and the rest (not the hi-hats) in half time when the song is
   *  faster than aboveBpm: each pattern bar stretched over two. */
  readonly drumHalfTime?: { readonly sectionTypes: readonly string[]; readonly aboveBpm: number };
  /** Section types whose parts are fixed: these tracks (drums, bass, or lanes the recipe always plays) and, with
   *  plusOne, one more of the song's other tracks (drawn once per song; never another always-playing lane). */
  readonly sectionParts?: Readonly<Record<string, { readonly keep: readonly ('drums' | 'bass' | 'pad' | AlwaysPlayingLane)[]; readonly plusOne: boolean }>>;
  /** Section types that play more tracks than another (chorus: 'verse'): their own rotating draw, topped up with the
   *  song's other tracks when it comes out no bigger. */
  readonly busierThan?: Readonly<Record<string, string>>;
  /** The track mastering matches the song to instead of Atemlos: the name of its data file (the brain's
   *  mastering references directory, `<name>.json`, made by casperaki_master_reference). */
  readonly masteringReference?: string;
  /** The mix a new song of the genre starts with (its Pro-mode mix: lane trims by track name, kept only for the
   *  tracks the song has; bus plugin settings). */
  readonly mix?: MixOverrides;
  /** How much more reverb and delay (dB) the sung vocals get per section type than the standard vocal sends (the
   *  wetter chorus), instead of the base genre's; missing types get 0. */
  readonly vocalSendLiftDb?: VocalSendLifts;
  /** Room for vocal effects: every second lyric line (of two bars) ends `restBeats` beats early, so the voice rests at
   *  the end of every 4 bars, and those lines have at most `shortLineMaxSyllables` syllables. Applies to lyrics written
   *  first (the recut) and to the lyric writer's brief. */
  readonly vocalSpace?: { readonly restBeats: number; readonly shortLineMaxSyllables: number };
  /** The most syllables a lyric line (two bars) may have, instead of the standard 11: short lines keep a simple melody
   *  simple when the rhythm is bent to the words. */
  readonly lyricLineMaxSyllables?: number;
  /** Extra instructions for the lyric writer about how the genre's songs are written (plain English, one per line). */
  readonly lyricBrief?: readonly string[];
  /** The last bar of every section before a chorus stops: no kick and no bass (the riser before the chorus plays on);
   *  'last': only the section before the last chorus. */
  readonly chorusStop?: boolean | 'last';
  /** The bass of these section types holds each note from one kick to the next (an 808 line, the hip-hop bass). */
  readonly bass808?: { readonly sectionTypes: readonly string[] };
  /** Lessons from the owner's feedback on songs of the genre (owner 2026-12-03: "work the rest into the automatic, but
   *  keeping it random ... I'm just asking for small adjustments"): each a nudge with a chance, never a fixed rule. Only
   *  songs made since carry the mark that applies them (the arrangement's RECIPE_LESSONS_PARAM); songs made before
   *  regenerate as they were made. Every coin comes from its own stream, so the song's other draws stay as they were. */
  readonly lessons?: {
    /** The bass of these section types holds each bar's root the whole bar (long notes), in this share of songs. */
    readonly bassHeld?: { readonly sectionTypes: readonly string[]; readonly share: number };
    /** Drum styles per section type, in place of drumStyles' (list a style twice to favour it). */
    readonly drumStyles?: Readonly<Record<string, readonly string[]>>;
    /** Each fill of these section types but the one ending the section is left out with this chance. */
    readonly lighterFills?: { readonly sectionTypes: readonly string[]; readonly share: number };
    /** A fill of these section types plays the fill of the same slot in the section type's first section with this
     *  chance (the same fill in every chorus, as the owner chose for Casper Pop). */
    readonly repeatFills?: { readonly sectionTypes: readonly string[]; readonly share: number };
    /** When a section gets rap words: with `share` its drums are drawn again from these styles, and with `fillShare`
     *  its mid fill is this figure of the fill vocabulary (a light one). */
    readonly rap?: { readonly drumStyles: readonly string[]; readonly share: number; readonly fill: { readonly figure: string; readonly beats: number }; readonly fillShare: number };
    /** The melodic parts (keys, plucked synths, synths) of these section types this many dB quieter, under the voice
     *  (volume automation on their tracks, beside the sidechain pump). */
    readonly quieterParts?: Readonly<Partial<Record<SongSectionType, number>>>;
    /** The sung melody: a hook sung whole, only hooks of this style with at most this many notes a bar. */
    readonly simpleHooks?: { readonly style: string; readonly maxNotesPerBar: number };
    /** Section types whose sung melody is sung whole from the first of these melody banks that has one fitting the
     *  section (never remixed onto another rhythm); "hooks@schlager" is the hooks bank's hooks of that style. */
    readonly melodyBanks?: Readonly<Partial<Record<SongSectionType, readonly string[]>>>;
    /** The drop's lead synths play the chorus's sung melody an octave up (instead of their stabs). */
    readonly dropHook?: boolean;
    /** These section types always have the plucked synth, playing a 16th arpeggio of the chords (instead of stabs); in
     *  the intro and outro its filter opens across the section. */
    readonly simmer?: readonly SongSectionType[];
    /** The intro builds: the pad's filter opens with the plucked synth's, and the intro ends with a riser (an uplifter). */
    readonly introRiser?: boolean;
    /** Breaks are sung (a quiet sung bridge before the last chorus, where the recipe's bridge is its drop), to a melody
     *  chosen as for a bridge. */
    readonly sungBreak?: boolean;
    /** Lyrics first lays the words on the rhythm, of the type's own and 12 more from the banks, they fit best. */
    readonly fitLyrics?: boolean;
    /** The highest note (the melody banks' note numbers: MIDI - 12) the sung melody of these section types is placed and
     *  fitted under (the melody is still chosen as usual). */
    readonly melodyMaxNote?: Readonly<Partial<Record<SongSectionType, number>>>;
    /** These section types always have the pad, and it pumps this deep (dB) on every beat. */
    readonly pulsingPad?: Readonly<Partial<Record<SongSectionType, number>>>;
    /** In this share of songs, strings play a few short syncopated chord stabs in every chorus, resting in the last
     *  bar of each 4-bar phrase (a "PopStrings" lane added for the choruses only; arrangement-polish/string-accents.ts). */
    readonly chorusStringAccents?: { readonly share: number };
  };
  /** The song's last chorus gets one more part than the other choruses (a lead synth layer). */
  readonly lastChorusLayer?: boolean;
  /** The song's sections, in order: [name, bars] (instead of a structure drawn from the legacy pool). */
  readonly structure?: readonly (readonly [string, number])[];
  /** One chord a bar, looped through every section, as roman numerals read in the major key (a minor song plays its
   *  relative major's loop); a section type may have its own loop. Sung sections keep these chords and their
   *  melody's held notes move onto them. */
  readonly chordLoop?: { readonly default: readonly string[] } & Readonly<Partial<Record<SongSectionType, readonly string[]>>>;
  /** The bass of these section types: a sub note a bar on the chord's root, pushed in a 16th after beat 4 of the bar
   *  before and held into beat 2. */
  readonly pushedBass?: { readonly sectionTypes: readonly string[] };
  /** Wherever the drums play, the bass and the synths (pad, synths, plucked synths, keys) duck on every beat by this
   *  much (dB), as if a compressor keyed by the kick squeezed them. */
  readonly sidechainPump?: { readonly bassDb: number; readonly synthsDb: number };
  /** No guitar of any kind. */
  readonly noGuitars?: boolean;
  /** How many vocal effects the vocal-effects step suggests and ticks for a song of this genre, instead of the standard
   *  limits (brain vocalFx/moments.ts): suggestions in all, suggestions of one effect, ticked in all, ticked of one
   *  effect. */
  readonly vocalFx?: VocalFxLimits;
  /** The section type that is the song's drop (EDM and Bubblegum: the bridge). The drop hits fully open, with a crash
   *  and a low impact on its first beat; the section before it runs up to it with a riser, an uplifter and a snare roll,
   *  a filter opening on its synths when it has no drums, and a breath (everything but the voice silent) on its last
   *  half beat (arrangement arrangement-polish/drop.ts). */
  readonly drop?: { readonly sectionType: SongSectionType };
  /** 'club': EDM's own instrument picker (arrangement selection/club-parts.ts): its roster and which parts play in each
   *  section, in place of the legacy rules and `sectionParts`; 'clubExtended': the same, with DJ intros and outros
   *  (drums and bass, no chords); 'techno': Casperaki Techno's picker (selection/techno-parts.ts), which also decides
   *  where the loops play. */
  readonly partsPlan?: 'club' | 'clubExtended' | 'pop' | 'techno';
  /** Drum styles per section type, as `drumStyles`, in sets drawn once per song (one groove family for the whole
   *  song: Bright Pop's library grooves, the Casperaki Pop grooves or the Bubblegum ones). Takes `drumStyles`' place. */
  readonly drumStyleChoices?: readonly Readonly<Record<string, readonly string[]>>[];
  /** How a fitted bass (bassLines) must sit with the kick: 'club' (off a four-on-the-floor kick, locked to or clear
   *  of a broken one) or 'pop' (locked with most kicks or clear of them; never a 16th beside a kick). */
  readonly bassFit?: 'club' | 'pop';
  /** Instrument families the genre never takes (EDM: 'popStrings', 'popBrass'). */
  readonly refuseFamilies?: readonly string[];
  /** Song structures to draw one from per song (instead of `structure` or the legacy pool). */
  readonly structureChoices?: readonly (readonly (readonly [string, number])[])[];
  /** Chord loops to draw one from per song (instead of `chordLoop`); each as `chordLoop`. */
  readonly chordLoopChoices?: readonly ({ readonly default: readonly string[] } & Readonly<Partial<Record<SongSectionType, readonly string[]>>>)[];
  /** A song with catchy melodies draws its loop from the labelled progressions (arrangement data/progressions.json)
   *  instead of `chordLoopChoices`. */
  readonly chordLoopFromBank?: true;
  /** The bass of these section types: one line per song and section type, drawn from the genre's library lines and
   *  these club lines together, keeping only lines that sit with the section's kick (bass-fit.ts): 'offbeat' (every &),
   *  'rolling' (16ths on the e, & and a), 'octaves' (the offbeat jumping an octave every second &), 'held' (a note a
   *  bar), 'kickLocked' (a note on every kick, held to the next), 'gaps' (8ths between the kicks). A section without
   *  drums takes only these lines. */
  readonly bassLines?: Readonly<Partial<Record<SongSectionType, readonly ClubBassLine[]>>>;
  /** The rhythm part (pluck or keys) of these section types: one choice per song and section type: chord stabs, 'offbeat'
   *  (every &), 'eighths' (every 8th), 'eAnd' (the e and & of every beat), 'threeThreeTwo' (3+3+2 sixteenths), or
   *  'library' (its own library pattern). In the drop the lead doubles the stabs an octave up, or plays its own sparser
   *  stabs (club-lines.ts). */
  readonly stabs?: Readonly<Partial<Record<SongSectionType, readonly StabRhythm[]>>>;
  /** Wherever the guitar plays, the pad plays too (Organic Vibes, owner 2026-12-02: "if we have a finger picked guitar,
   *  we always need a bit more - like a pad"). Under the pop rules only. */
  readonly padUnderGuitar?: boolean;
  /** Breaks keep a low end: the pad and the bass, sometimes a harmony instrument (Bright Pop, owner 2026-12-02: a break
   *  of the pad alone under the risers was "a thin base sound"). Under the pop rules only. */
  readonly fullBreaks?: boolean;
  /** The bass takes only sounds of these kinds (catalogue lowLevels): Organic Vibes, which has no basses of its own,
   *  would otherwise draw from every style (808s, wobbles, distorted basses). */
  readonly bassSounds?: readonly string[];
  /** The tonal tracks (bass, pluck, pad, keys, leads) take the catalogue's sounds of this style first (a sample pack
   *  made for the genre, docs/74), else the base genre's. */
  readonly soundStyle?: string;
  /** The bass's register: every bass note moved by `transpose` semitones, then any note above `ceiling` (written MIDI)
   *  folded down an octave. (The engine sounds a written bass note an octave lower, as the legacy library's note grid
   *  does: written F2 sounds F1, 44 Hz.) Casperaki Techno: the Berlin references keep the bass between 60 and 150 Hz. */
  readonly bassRegister?: { readonly transpose: number; readonly ceiling: number };
  /** A techno sequence (arrangement-polish/techno-lines.ts): a repeating synth figure on the song's synths track,
   *  following the chords, varied by section. */
  readonly sequence?: boolean;
  /** Loops from one sample library: a drum loop and a tonal loop (RecipeLoops). */
  readonly loops?: RecipeLoops;
  /** The genre's tempo range instead of its base genre's (Casperaki Techno: the tempos its loops were made for). */
  readonly tempoRange?: GenreTempoRange;
}

/** Loops a recipe plays from the packs of one style (docs/74): a drum loop of these kinds (the catalogue `info`'s first
 *  word: 'top', 'hats', 'percussion', 'ride', ...) and a tonal loop of these kinds (the `tonalLoops<Kind>` folders),
 *  each at the song's tempo, the tonal one in the key of the song's chord. */
export interface RecipeLoops {
  readonly style: string;
  readonly percussionKinds: readonly string[];
  readonly tonalKinds: readonly string[];
}

export interface VocalFxLimits {
  readonly maxSuggestions: number;
  readonly maxPerEffect: number;
  readonly maxOn: number;
  readonly maxOnPerEffect: number;
}

/** Owner 2026-12-02: "for casperaki pop, bubblegum pop and EDM we can use a fair amount of vocal fx, no need to hold
 *  back there if it makes sense": twice the standard limits (10 suggested, 3 of one effect, 6 ticked, 2 of one). */
const GENEROUS_VOCAL_FX: VocalFxLimits = { maxSuggestions: 20, maxPerEffect: 6, maxOn: 12, maxOnPerEffect: 4 };

export type ClubBassLine = 'offbeat' | 'rolling' | 'octaves' | 'held' | 'kickLocked' | 'gaps';
export type StabRhythm = 'offbeat' | 'eighths' | 'eAnd' | 'threeThreeTwo' | 'library';

/** dB added to a sung vocal's reverb and delay sends. */
export interface VocalSendLift {
  readonly reverb: number;
  readonly delay: number;
}
export type VocalSendLifts = Readonly<Partial<Record<SongSectionType, VocalSendLift>>>;

/** EDM's own recipe (BASE_GENRE_RECIPES.edm, docs/71-edm-club.md), shared by Casperaki Dance – Extended. */
/** Casperaki Pop's harder drums (owner 2026-11-28): the drums +4 dB, the kick bus's Thunder 0.41 -> 0.65 and its output
 *  0.53 -> 0.62, the drum bus's Pyewacket input 0.83 -> 1.0 and its output 0.5 -> 0.6. Owner 2026-12-05 on "Nobody
 *  knows" (Dance): "Louder drums [are] better", then "Give the louder drums to bright pop as well": new Bright pop songs
 *  start with them too (without Casperaki Pop's pad, synth and keys cuts). Dance then took only the kick (HARDER_KICK). */
const HARDER_DRUMS: { readonly lanes: { readonly Drums: { readonly volumeDb: number } }; readonly buses: Record<string, Record<string, number[]>> } = {
  lanes: { Drums: { volumeDb: 4 } },
  buses: { kicks: { '1': [0.65, 1], '3': [0.62] }, drums: { '1': [1, 0.499824703, 0.455113977], '3': [0.6] } },
};

/** Dance's harder kick (owner 2026-12-05, of the whole kit louder or only the kick: "I like the harder kick"): the kick
 *  as loud as with HARDER_DRUMS, carried by the kick bus alone (Thunder pushed, its output 0.62 -> 0.7805: Console8SubOut
 *  is 40 log10(p / p0) dB, so 4 dB more), the snares, claps and hats at the standard level. Then "the clip light sometimes
 *  goes off now ... turn the kick slightly down - but only slightly still louder than before": 2 dB down (0.6957). Then (2026-12-06) "bass drum should be one decibel down - generally for EDM": 0.6568, 3.7 dB
 *  over the standard kick bus. */
const HARDER_KICK: { readonly buses: Record<string, Record<string, number[]>> } = {
  buses: { kicks: { '1': [0.65, 1], '3': [0.6568] } },
};

/** The EDM build rolls' level (owner 2026-12-06 on "Nobody knows"): the rolls (ours, edm-builds.ts; the legacy app had
 *  only a plain snare roll at full velocity, and none before the drop) were hard to hear, so every one of them starts
 *  4 dB up, in every genre that has them (the EDM family). Each roll plays on its own mixer lane,
 *  "edmSnareDrumRoll__<section>" (engine-adapter transitions.ts), so the lift touches nothing else; the snare type's
 *  level in the mix config is the kit snare's too. Bright Pop, Latin and Schlager keep the legacy roll at its level. */
export const BUILD_ROLL_LANE_PREFIX = 'edmSnareDrumRoll__';
export const BUILD_ROLL_VOLUME_DB = 4;

/** The track the melody plays on, on a piano, until it is sung (arrangement wordlessMelodyAsPiano; owner 2026-12-08:
 *  "Maybe the stand-in vocals should get their own lane"), and its starting level: it stands in for the lead, so it
 *  starts 10 dB up (the piano's own level left it about 10 dB under the mix: "audible now, but barely so"; at +6 dB
 *  "Can we do the piano louder?"). */
export const STAND_IN_PIANO_TRACK = 'Stand-in piano';
export const STAND_IN_PIANO_VOLUME_DB = 10;

/** The mix a new song of a genre starts with, on the lanes it has: its recipe's mix, and in the EDM family every build
 *  roll 4 dB up. Undefined: the standard mix. */
export function startingMix(genre: string, laneNames: readonly string[]): MixOverrides | undefined {
  const recipe = genreRecipe(genre)?.mix;
  const own = recipe ? pruneMixOverrides(recipe, laneNames) : EMPTY_MIX_OVERRIDES;
  const rolls = baseGenre(genre) === 'edm' ? laneNames.filter((n) => n.startsWith(BUILD_ROLL_LANE_PREFIX)) : [];
  const standIn: MixOverrides['lanes'] = laneNames.includes(STAND_IN_PIANO_TRACK) ? { [STAND_IN_PIANO_TRACK]: { volumeDb: STAND_IN_PIANO_VOLUME_DB } } : {};
  const mix: MixOverrides = { ...own, lanes: { ...own.lanes, ...Object.fromEntries(rolls.map((n) => [n, { volumeDb: BUILD_ROLL_VOLUME_DB }])), ...standIn } };
  return isEmptyMixOverrides(mix) ? undefined : mix;
}

const EDM_CLUB: GenreRecipe = {
    label: 'Dance',
    mix: { lanes: {}, buses: HARDER_KICK.buses },
    blurb: 'Club drops and synth leads',
    base: 'edm',
    // Measured: a sung intro over chords with no drums; a verse of kick, clap and offbeat bass under chord stabs; a
    // build whose hats speed up and stop; the sung chorus over chords alone (no drums); the drop (as the bridge) with
    // the drums, rolling bass and lead stabs; an outro without drums. Three forms, one drawn per song.
    structureChoices: [
      [['intro1', 8], ['verse1', 8], ['preChorus1', 8], ['chorus1', 8], ['bridge1', 8], ['verse2', 8], ['preChorus2', 8], ['chorus2', 8], ['bridge2', 16], ['outro1', 8]],
      [['intro1', 8], ['verse1', 16], ['preChorus1', 8], ['chorus1', 8], ['bridge1', 16], ['break1', 8], ['preChorus2', 8], ['chorus2', 8], ['bridge2', 16], ['outro1', 8]],
      [['intro1', 4], ['verse1', 8], ['preChorus1', 8], ['chorus1', 8], ['bridge1', 8], ['verse2', 8], ['preChorus2', 8], ['chorus2', 8], ['bridge2', 16], ['outro1', 4]],
      // a longer radio form (owner 2026-12-02, genre-typical lengths: the short ones ran 2:10 at 150 bpm)
      [['intro1', 8], ['verse1', 16], ['preChorus1', 8], ['chorus1', 8], ['bridge1', 16], ['break1', 8], ['preChorus2', 8], ['chorus2', 8], ['bridge2', 16], ['outro1', 8]],
    ],
    // vi–V–I–IV as measured, or another four-chord club loop.
    chordLoopChoices: [
      { default: ['vi', 'V', 'I', 'IV'] },
      { default: ['vi', 'IV', 'I', 'V'] },
      { default: ['I', 'V', 'vi', 'IV'] },
      { default: ['IV', 'V', 'vi', 'I'] },
      { default: ['vi', 'IV', 'V', 'I'] },
    ],
    chordLoopFromBank: true,
    drumStyles: {
      intro: ['club-verse', 'authored-d2-edm-house'],
      verse: ['club-verse', 'club-verse', 'authored-d2-edm-house', 'authored-d2-edm-breaks-garage'],
      preChorus: ['club-build', 'club-build', 'authored-d2-edm-trance'],
      bridge: ['club-drop', 'club-drop', 'authored-d2-edm-house', 'authored-d2-edm-bigroom', 'authored-d2-edm-trance', 'authored-d2-edm-halftime-dnb'],
      break: ['club-verse'],
      outro: ['club-verse', 'authored-d2-edm-house'],
    },
    // The drum styles mix the club patterns with the library's: each section type draws from those that suit its role.
    // The bass draws from the library's EDM lines and these club lines, whichever sit with the drawn kick.
    bassLines: {
      intro: ['held'],
      verse: ['offbeat', 'octaves', 'gaps', 'kickLocked'],
      preChorus: ['offbeat', 'rolling', 'gaps', 'kickLocked'],
      chorus: ['held'],
      bridge: ['rolling', 'offbeat', 'octaves', 'gaps', 'kickLocked'],
      break: ['held'],
      outro: ['offbeat', 'held', 'gaps', 'kickLocked'],
    },
    stabs: {
      intro: ['library', 'offbeat'],
      verse: ['offbeat', 'eighths', 'library'],
      preChorus: ['eighths', 'offbeat', 'library'],
      chorus: ['library'],
      bridge: ['eAnd', 'threeThreeTwo', 'offbeat', 'library'],
      break: ['library'],
      outro: ['library', 'offbeat'],
    },
    // The bass pumps hard (measured 16 dB, its offbeat line already leaves the beat) and the chords a little (3 dB).
    sidechainPump: { bassDb: 8, synthsDb: 4 },
    drop: { sectionType: 'bridge' },
    vocalFx: GENEROUS_VOCAL_FX,
    chorusStop: true,
    noGuitars: true,
    // Owner 2026-12-03: "The EDM songs need quieter melodies, particularly in the verse": the keys, pluck and synths
    // under the voice, quieter in the verse than in the pre-chorus and chorus; the drop keeps its full level.
    // Owner 2026-12-03: "We need to work on the melodies for EDM. They need to be much simpler - more like the things
    // you created as additional melodies" (the hand-written hooks): the long-note dance hooks, sung whole.
    // Then (owner 2026-12-03 on v7: "We need to make it more like Guetta. There need to be more simmering synths. The
    // intro is very empty. The chorus is not catchy."): a 16th pluck arpeggio under every sung section, the intro and
    // outro (its filter opening there); the chorus sung whole (Schlager, else a chorus hook), never re-cut onto another
    // rhythm; the drop's lead plays the chorus melody.
    // Then: "in the verse we need more pulsating pads. And in the pre-chorus and chorus, I'd like the voice not to go so
    // high", and "in the chorus in particular try to use a Schlager precedent for maximum cheese": the pad in every verse,
    // pumping 10 dB a beat; the chorus from the Schlager bank; pre-chorus and chorus up to B4 (59), the hooks' E5 (64)
    // was too high.
    lessons: {
      quieterParts: { verse: 6, preChorus: 3, chorus: 3 },
      simpleHooks: { style: 'edm', maxNotesPerBar: 2.5 },
      melodyBanks: { chorus: ['schlager', 'hooks@schlager', 'hooks'] },
      dropHook: true,
      simmer: ['intro', 'verse', 'chorus', 'break', 'outro'],
      // Owner 2026-12-03 on v9 ("the best so far"): "Are there more FX to be added to the pads in the beginning?"; "Pre-chorus
      // and particularly the chorus could be catchier": the intro builds into the verse (pad filter and a riser); the
      // chorus lyrics as a chant (lyricBrief). (A lower verse ceiling, D4, flattened the verse melodies: 4 pitches, long
      // repeated-note runs; not kept.)
      introRiser: true,
      // Owner 2026-12-03: "Extend the form" with a sung bridge, a longer final chorus and a sung outro: a break can be
      // sung (the bridge is the drop here).
      sungBreak: true,
      // Owner 2026-12-03: "the way the lyrics are distributed over the notes is not ideal".
      fitLyrics: true,
      melodyMaxNote: { preChorus: 59, chorus: 59, break: 59 },
      pulsingPad: { verse: 10 },
    },
    // Owner 2026-12-03: "Pre-chorus and particularly the chorus could be catchier. Maybe change the lyrics?"
    lyricBrief: [
      'This is a dance song: the chorus is a chant. Its hook phrase (the title) makes up most of the chorus: sing it in at least three of the four lines, as the whole line or the start of it, and answer it with one short line. No story in the chorus, just the feeling.',
      'Chorus words are short and easy to shout along to, with open vowel sounds at the ends of lines (like "go", "night", "high", "know").',
      'The pre-chorus builds up to the chorus: short phrases that repeat or nearly repeat, each a little more urgent, the last one leading straight into the hook.',
    ],
    // (A 6-syllable line limit, 2026-12-03, was taken out the same day: owner, "writing lyrics for the genre is key.
    // We're doing it well for bright pop": Dance lyrics are written as Bright Pop's, and the words' rhythm, bent onto
    // the melody, makes the verse rhythmic as in "I Don't Wanna Wait".)
    refuseFamilies: ['popStrings', 'popBrass'],
    // Every song has a pluck and a bright lead; which parts play where is EDM's own picker (club-parts.ts).
    alwaysPlays: ['synthsPlucked', 'leadSynthsBright'],
    partsPlan: 'club',
    masteringReference: 'i-dont-wanna-wait',
  };

/** Owner 2026-12-04, "Hold Me Now 2": the guitar "edgier" but not louder. Huge driven hard on the electric guitar bus,
 *  then Console8SubOut as a gain stage bringing it back to about its old level +1 dB (Huge alone adds ~13 dB, so a lane
 *  fader cut, which sits before it, cannot compensate). Casperaki Pop and Bright Pop. */
const EDGY_GUITAR_INSERTS = { electricGuitars: [{ factory: 'makeHuge', params: [1, 0.9] }, { factory: 'makeConsole8SubOut', params: [0.156] }] };
/** The chorus string accents' mix (lessons.chorusStringAccents): 3 dB down, a reverb bloom and a faint delay (strings have
 *  no sends by default). */
const CHORUS_STRINGS_MIX = { volumeDb: -3, reverb: -6, delay: -18 };

/** One drum style in every section type of a children's song (each kind its own: the wind-down kind's is a soft shaker
 *  and a heartbeat kick, owner 2026-12-19). */
const childrenDrums = (style: string) =>
  Object.fromEntries(SONG_SECTION_TYPES.map((type) => [type, [style]]));

const [CHILDREN_COMMON, CHILDREN_WALTZ, CHILDREN_LILT] = TIME_SIGNATURES;

/** The finger-picked guitar of the children's quiet kinds (listening, wind-down): in common time the picked-string
 *  patterns of these approved folk and ballad picking styles (travis picking, a broken-chord arpeggio, a forward roll),
 *  in three-four and six-eight the metre bank's fingerpicked waltz and rolling six-eight. */
const CHILDREN_PICKED_GUITAR = {
  fingerPicked: { styles: ['authored-guitar-travis-picking', 'authored-guitar-ballad-arpeggio', 'authored-g2-folk-forward-roll'] },
} as const satisfies GuitarPatternChoice;
/** The wind-down guitar's starting trim: it sits under the keys. */
export const CHILDREN_WIND_DOWN_GUITAR_DB = -4;

/** What every children's song shares, its base recipe and its three kinds alike (docs/superpowers/specs/
 *  2026-12-18-children-genre-design.md, "Sounds and tracks"): the pop picker by role (its roster per kind:
 *  arrangement selection rollChildrenRoster), the kids sounds first, a soft bass (acoustic or electric, never a synth
 *  bass) on simple held or kick-locked lines, and never a synth, a pad or brass. */
const CHILDREN_SHARED = {
  base: 'children',
  soundStyle: 'kids',
  drumStyles: {},
  alwaysPlays: [],
  partsPlan: 'pop',
  bassFit: 'pop',
  bassLines: {
    intro: ['held'],
    verse: ['held', 'kickLocked'],
    preChorus: ['held', 'kickLocked'],
    chorus: ['kickLocked', 'held'],
    bridge: ['held'],
    break: ['held'],
    outro: ['held'],
  },
  bassSounds: ['bassesAcoustic', 'bassesElectric'],
  refuseFamilies: ['synths', 'pluckedSynths', 'pad', 'popBrass'],
  // Half the fresh songs in common time, the waltzes (Rock-a-bye Baby) 3 in 10 and the lilting six-eight songs (Row Row
  // Row Your Boat) 2 in 10 (docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md; a proposal for the
  // owner's listen). Every kind shares them, and the bare children's genre too (its variants list its metres).
  metres: { [CHILDREN_COMMON]: 0.5, [CHILDREN_WALTZ]: 0.3, [CHILDREN_LILT]: 0.2 },
} as const satisfies Omit<GenreRecipe, 'label' | 'blurb'>;

export const GENRE_RECIPES = {
  // Owner 2026-11-28: "like bright pop but only with Dr. Luke drums and an electric guitar on every track and hip-hop
  // drum patterns in the verse. Otherwise like brightPop."
  casperakiPop: {
    label: 'Casperaki Pop',
    blurb: 'Bright pop with hard-hitting drums, funky guitar and hip-hop verses',
    base: 'brightPop',
    drumLibrary: { library: 'drLuke', families: ['kickDrums', 'snareDrums', 'clapsSnaps'] },
    // Owner 2026-12-02: drums measured from two reference songs (docs/69-casperaki-pop-drums.md): the trap flavour
    // ("Would You") in the verses, now and then the pop flavour; the pop flavour ("Need For Speed") in the other full
    // sections. Intros, outros and breaks keep Bright Pop's drums. This replaces the hip-hop verse styles, the verse
    // hip-hop hats and the half-time verses of 2026-11-28 (the trap flavour is half time already, and its hats are its own).
    drumStyles: {
      verse: ['casperaki-pop-verse'],
      preChorus: ['casperaki-pop-section'],
      chorus: ['casperaki-pop-section'],
      bridge: ['casperaki-pop-bridge'],
    },
    // Owner 2026-12-02, "build this all into the casperaki pop style", from the two reference songs' arrangements
    // (docs/69, "Arrangement and production"): the voice rests at the end of every 4 bars ("Would You"), leaving room
    // for vocal effects; a stop bar before every chorus and a stripped-back bridge with no hats ("Need For Speed"); a
    // bigger last chorus; an 808 bass held from kick to kick in the trap verses.
    vocalSpace: { restBeats: 4, shortLineMaxSyllables: 7 },
    vocalFx: GENEROUS_VOCAL_FX,
    chorusStop: true,
    bass808: { sectionTypes: ['verse'] },
    lastChorusLayer: true,
    // Owner 2026-12-02/03 on "Casper Pop – new arrangement" (reference-songs/casper-pop-new-arrangement-12-no-bridge-claps,
    // "Perfect."), as small random nudges: "long bass notes in the bridge"; "The syncopated bass drum in the bridge
    // isn't ideal" (that bridge was four on the floor, hats on every beat); "Remove the clap pattern at 2:24" (the
    // bridge's clap fills); one chorus's fill "in all choruses" (owner 2026-12-03: "Make the choruses consistent": every
    // chorus plays the first chorus's fills, which are drawn at random as before); in the rap "a trap hi-hat ... the one from the verse"
    // and a lighter fill ("Is the clap fill in the rap too busy?", "a very slight stutter for the rap fill").
    lessons: {
      bassHeld: { sectionTypes: ['bridge'], share: 0.5 },
      drumStyles: { bridge: ['casperaki-pop-bridge', 'casperaki-pop-bridge-plain'] },
      lighterFills: { sectionTypes: ['bridge'], share: 0.5 },
      repeatFills: { sectionTypes: ['chorus'], share: 1 },
      rap: { drumStyles: ['casperaki-pop-rap', 'authored-urban-trap-hats'], share: 0.6, fill: { figure: 'stutter', beats: 1 }, fillShare: 0.5 },
      // Owner 2026-12-04 on "Hold Me Now 2" (final): staccato violins as sparse accents in the chorus ("the strings should
      // add accents but not another pattern"), silent at the end of each half of the chorus, with a reverb bloom (mix below).
      chorusStringAccents: { share: 0.3 },
    },
    // Owner 2026-11-28: "make sure the casperaki pop always gets guitar and a bouncy synth" (the plucked synth).
    alwaysPlays: ['electricGuitarClean', 'synthsPlucked'],
    // Owner 2026-11-28: "make sure the guitar is syncopated", then "I wasn't able to get proper strummed guitars": the
    // Funk and R&B families were a strum a bar and single-string picking, so strummed patterns only (both banks).
    // Then "short, choppy guitars, the latest song sounds almost like a rock pattern": 70% or more short strums, and
    // not the Country patterns (written for 160 bpm).
    guitarPatterns: { strummed: true, minShortShare: 0.7, notFamilies: ['Country'] },
    // Owner 2026-11-28: Dr. Luke drums "hit much harder". Of four A/B masters (standard or harder drums, Atemlos or "Your
    // Love Is My Drug" as the mastering reference) he chose harder drums mastered towards "Your Love Is My Drug"
    // ("let's go for harder ylimd for Casperaki pop"). The mix: the drums +4 dB, the pad and synths -2 dB, keys -1 dB, the
    // kick bus's Thunder 0.41 -> 0.65 and its output 0.53 -> 0.62, the drum bus's Pyewacket input 0.83 -> 1.0 and its
    // output 0.5 -> 0.6 (slots of casperaki_engine/config/mix-config.json's rack chains).
    // Owner 2026-11-28: "more instrument variety between verse and chorus" -> lean verse (drums, bass, the guitar and
    // one more part), and a chorus with more parts than the verse, rotating as the patterns do ("as long as we have
    // more in the chorus than in the verse").
    sectionParts: { verse: { keep: ['drums', 'bass', 'electricGuitarClean'], plusOne: true }, bridge: { keep: ['drums', 'bass'], plusOne: true } },
    busierThan: { chorus: 'verse' },
    masteringReference: 'your-love-is-my-drug',
    // Owner 2026-12-04, "Hold Me Now 2": the driven guitar and the chorus strings' mix (EDGY_GUITAR_INSERTS, CHORUS_STRINGS_MIX).
    mix: {
      lanes: {
        Drums: { volumeDb: 4 },
        Pad: { volumeDb: -2 },
        Synths: { volumeDb: -2 },
        PluckedSynths: { volumeDb: -2 },
        Keys: { volumeDb: -1 },
        PopStrings: CHORUS_STRINGS_MIX,
      },
      buses: { kicks: { '1': [0.65, 1], '3': [0.62] }, drums: { '1': [1, 0.499824703, 0.455113977], '3': [0.6] } },
      inserts: EDGY_GUITAR_INSERTS,
    },
  },
  // Owner 2026-12-02: "let's create a blueprint for another style" from Kim Petras' "Heart to Break" (109 bpm, B
  // major), "call it Casperaki pop - bubblegum", "also look at synth pattern, etc." Every choice below is measured
  // from the song (docs/70-casperaki-pop-bubblegum.md).
  casperakiPopBubblegum: {
    label: 'Bright pop – Bubblegum',
    blurb: 'Pumping four-on-the-floor pop with a sub bass and one chord loop',
    base: 'brightPop',
    drumLibrary: { library: 'drLuke', families: ['kickDrums', 'snareDrums', 'clapsSnaps'] },
    // A kick on every beat everywhere, snare and clap on 2 and 4; no hats until the chorus; the drop fills its phrases.
    drumStyles: {
      intro: ['bubblegum-verse'],
      verse: ['bubblegum-verse'],
      preChorus: ['bubblegum-verse'],
      chorus: ['bubblegum-chorus'],
      bridge: ['bubblegum-drop'],
      outro: ['bubblegum-chorus'],
    },
    // The song's own sections: a 2-bar intro, two rounds of verse, pre-chorus and a 16-bar chorus, a post-chorus drop
    // (as the bridge), a 4-bar breakdown with no drums or bass (the break), an 8-bar build that stops before the last
    // chorus (a third pre-chorus) and a short outro.
    structure: [
      ['intro1', 2],
      ['verse1', 8],
      ['preChorus1', 8],
      ['chorus1', 16],
      ['verse2', 8],
      ['preChorus2', 8],
      ['chorus2', 16],
      ['bridge1', 8],
      ['break1', 4],
      ['preChorus3', 8],
      ['chorus3', 16],
      ['outro1', 4],
    ],
    // IV–V–I–vi all song (E–F#–B–G#m in B); the verses sit on the I.
    chordLoop: { default: ['IV', 'V', 'I', 'vi'], verse: ['I'] },
    pushedBass: { sectionTypes: ['intro', 'verse', 'preChorus', 'chorus', 'bridge', 'outro'] },
    sidechainPump: { bassDb: 12, synthsDb: 6 },
    drop: { sectionType: 'bridge' },
    // The voice rests at the end of every 4 bars (measured, as in "Would You").
    vocalSpace: { restBeats: 4, shortLineMaxSyllables: 7 },
    vocalFx: GENEROUS_VOCAL_FX,
    chorusStop: 'last',
    noGuitars: true,
    // The verse: drums, sub bass and the pumping pad. The pre-chorus adds one part, the chorus more (with the 16th
    // pluck, which plays only there and in the drop). The drop: drums, bass and one more part (the song's vocal chops).
    // The breakdown: the pad alone under the voice.
    alwaysPlays: ['synthsPlucked'],
    sectionParts: {
      intro: { keep: ['drums', 'bass'], plusOne: false },
      verse: { keep: ['drums', 'bass', 'pad'], plusOne: false },
      preChorus: { keep: ['drums', 'bass', 'pad'], plusOne: true },
      bridge: { keep: ['drums', 'bass', 'synthsPlucked'], plusOne: true },
      break: { keep: ['pad'], plusOne: false },
      outro: { keep: ['drums', 'pad'], plusOne: false },
    },
    busierThan: { chorus: 'preChorus' },
    masteringReference: 'your-love-is-my-drug',
    // The bass is the loudest part (bass-heavy spectrum, -7 LUFS).
    mix: { lanes: { Bass: { volumeDb: 2 } }, buses: {} },
  },
  // Owner 2026-12-03: "a new casperaki-pop-candidate style ... If we like it, we keep it", from Kim Petras' "Blow It
  // All" (82.5 bpm half time, C# minor; measured from its Demucs stems, 2026-12-03). Casperaki Pop's sound (Dr. Luke
  // kit, choppy strummed guitar, the pluck, its lessons) with what the reference does differently: the half-time groove
  // (16th hats, a busy syncopated two-bar kick), no bass in the verses (the bass coming back is the chorus's lift), a
  // long-held 808 under the choruses, intro and outro on hats and synths only, a breakdown without hats or bass before
  // the last chorus with a stop bar, and the bass as the loudest part.
  casperakiPopCandidate: {
    label: 'Bright pop – Candidate',
    blurb: 'Half-time pop with a held 808, bass-less verses and busy kicks',
    base: 'brightPop',
    tempoRange: { min: 78, max: 90, defaultBpm: 82, legacyStyle: 'popTight' },
    drumLibrary: { library: 'drLuke', families: ['kickDrums', 'snareDrums', 'clapsSnaps'] },
    drumStyles: {
      intro: ['casperaki-pop-halftime-hats'],
      verse: ['casperaki-pop-halftime'],
      preChorus: ['casperaki-pop-halftime'],
      chorus: ['casperaki-pop-halftime'],
      break: ['casperaki-pop-halftime-break'],
      outro: ['casperaki-pop-halftime-hats'],
    },
    // The reference's sections: the chorus straight after a 4-bar intro; after it 4 bars without bass and 4 with; a
    // verse without bass; the chorus; again 4 and 4; a 4-bar breakdown ending in a stop bar; the last chorus; a 4-bar
    // outro. Or the same parts in the usual order (verse first).
    structureChoices: [
      [['intro1', 4], ['chorus1', 8], ['verse1', 4], ['preChorus1', 4], ['verse2', 8], ['chorus2', 8], ['verse3', 4], ['preChorus2', 4], ['break1', 4], ['chorus3', 8], ['outro1', 4]],
      [['intro1', 4], ['verse1', 8], ['preChorus1', 4], ['chorus1', 8], ['verse2', 8], ['preChorus2', 4], ['chorus2', 8], ['break1', 4], ['chorus3', 8], ['outro1', 4]],
    ],
    // The measured root moves between i and VII (C# and B), a bar each or two bars each.
    chordLoopChoices: [{ default: ['vi', 'V'] }, { default: ['vi', 'vi', 'V', 'V'] }],
    vocalSpace: { restBeats: 4, shortLineMaxSyllables: 7 },
    vocalFx: GENEROUS_VOCAL_FX,
    // Owner 2026-12-03, "not sure there's enough of a liftup to the chorus": a stop bar (no kick, no bass) before every
    // chorus, as Casperaki Pop has, instead of the reference's one before the last chorus only.
    chorusStop: true,
    lastChorusLayer: true,
    // The bass: an 808 or sub, held a bar (sometimes) under the choruses and pre-choruses; nothing in the verses.
    bassSounds: ['bassesSynth808', 'bassesSynthSub'],
    lessons: {
      bassHeld: { sectionTypes: ['chorus', 'preChorus'], share: 0.7 },
      repeatFills: { sectionTypes: ['chorus'], share: 1 },
      rap: { drumStyles: ['casperaki-pop-halftime'], share: 0.6, fill: { figure: 'stutter', beats: 1 }, fillShare: 0.5 },
    },
    alwaysPlays: ['electricGuitarClean', 'synthsPlucked'],
    guitarPatterns: { strummed: true, minShortShare: 0.7, notFamilies: ['Country'] },
    sectionParts: {
      intro: { keep: ['drums', 'synthsPlucked'], plusOne: false },
      verse: { keep: ['drums', 'electricGuitarClean'], plusOne: true },
      break: { keep: ['drums', 'pad'], plusOne: false },
      outro: { keep: ['drums', 'synthsPlucked'], plusOne: false },
    },
    busierThan: { chorus: 'verse' },
    masteringReference: 'your-love-is-my-drug',
    // Casperaki Pop's harder drums; the bass the loudest part (measured: bass -4.4 dB of the mix, drums -5.2).
    mix: {
      lanes: { Drums: { volumeDb: 4 }, Bass: { volumeDb: 2 }, Pad: { volumeDb: -2 }, Synths: { volumeDb: -2 }, PluckedSynths: { volumeDb: -2 }, Keys: { volumeDb: -1 } },
      buses: { kicks: { '1': [0.65, 1], '3': [0.62] }, drums: { '1': [1, 0.499824703, 0.455113977], '3': [0.6] } },
    },
  },
  // Owner 2026-12-02: "add a new casperaki-dance-extended genre for longer club songs ... I'm not familiar with
  // form/structure style conventions there" -> "Do Dance Extended". The club mix of EDM's club rules (docs/72): DJ
  // intros and outros of drums and bass to mix in and out of, 8/16/32-bar phrases, a long breakdown, a second drop of
  // 32 bars; 7-8 minutes. Everything else as EDM (drums, fitted bass, instrument picker, stabs, drop run-up, chops).
  // Owner 2026-12-02: "We started to work on a new casperaki techno genre", with the Riemann Techno Starter pack in the
  // library (docs/74): its drums, its basses and synth stabs, its drum loops and its tonal loops (chord, synth, drone,
  // pad, atmosphere; rendered in every key at 125-145 bpm). One minor chord the whole song (the loops hold the
  // harmony), four on the floor, long phrases; EDM's club pieces (drum styles, fitted bass, stabs, drop) otherwise.
  casperakiTechno: {
    label: 'Techno',
    blurb: 'Driving four-on-the-floor techno built on loops',
    base: 'edm',
    // Measured on a Berlin deep-techno mix (owner's reference, 2026-12-02): 123 bpm; peak-time techno runs faster. The
    // texture loops are rendered from 125 bpm up.
    tempoRange: { min: 125, max: 138, defaultBpm: 127, legacyStyle: 'edm' },
    structureChoices: [
      [['intro1', 16], ['verse1', 16], ['preChorus1', 8], ['bridge1', 32], ['break1', 16], ['preChorus2', 8], ['bridge2', 32], ['outro1', 16]],
      [['intro1', 32], ['verse1', 16], ['preChorus1', 8], ['bridge1', 32], ['break1', 16], ['verse2', 16], ['preChorus2', 8], ['bridge2', 32], ['outro1', 16]],
      [['intro1', 16], ['verse1', 16], ['break1', 16], ['preChorus1', 8], ['bridge1', 32], ['outro1', 16]],
      // longer club forms (5-7 minutes at 125-145 bpm; owner 2026-12-02, genre-typical lengths)
      [['intro1', 32], ['verse1', 16], ['preChorus1', 8], ['bridge1', 32], ['break1', 16], ['preChorus2', 8], ['bridge2', 32], ['outro1', 32]],
      [['intro1', 16], ['verse1', 16], ['preChorus1', 8], ['bridge1', 32], ['verse2', 16], ['break1', 16], ['preChorus2', 8], ['bridge2', 32], ['outro1', 32]],
      [['intro1', 32], ['verse1', 16], ['preChorus1', 16], ['bridge1', 32], ['break1', 16], ['verse2', 16], ['preChorus2', 8], ['bridge2', 32], ['outro1', 32]],
    ],
    // Short minor progressions, one chord a bar, numerals read in the major key (vi = the minor tonic i, IV = VI,
    // V = VII, ii = iv): i alone, i-VI, i-VII, i-VI-i-VII, i-iv. Every one starts on i, the key of the texture loop.
    chordLoopChoices: [
      { default: ['vi'] },
      { default: ['vi', 'vi', 'IV', 'IV'] },
      { default: ['vi', 'vi', 'V', 'V'] },
      { default: ['vi', 'IV', 'vi', 'V'] },
      { default: ['vi', 'vi', 'ii', 'ii'] },
    ],
    // The techno packs' drums (Riemann, Loopmasters Deep Trance Techno), their crashes and rides too (picked by role).
    drumLibrary: { style: 'techno', families: ['kickDrums', 'snareDrums', 'clapsSnaps', 'hiHatsClosed', 'hiHatsOpen', 'cymbals'] },
    // Techno's own drums (drums-authored.ts technoIntro/Groove/Build/Drop; owner 2026-12-02: "busier drums").
    drumStyles: {
      intro: ['techno-intro'],
      verse: ['techno-groove'],
      preChorus: ['techno-build'],
      bridge: ['techno-drop'],
      break: ['techno-groove'],
      outro: ['techno-groove', 'techno-intro'],
    },
    bassLines: {
      intro: ['rolling', 'offbeat'],
      verse: ['rolling', 'offbeat', 'gaps'],
      preChorus: ['rolling', 'offbeat'],
      bridge: ['rolling', 'offbeat', 'gaps'],
      break: ['held'],
      outro: ['rolling', 'offbeat'],
    },
    // The Berlin bass sits at 60-150 Hz (its brightness 69-94 Hz, nothing above 500 Hz); ours sounded at 45-58 Hz
    // (written F2 sounds F1): an octave up, never above B2 as heard (written B3).
    bassRegister: { transpose: 12, ceiling: 59 },
    stabs: {
      verse: ['offbeat', 'threeThreeTwo'],
      preChorus: ['eighths', 'offbeat'],
      bridge: ['offbeat', 'threeThreeTwo', 'eAnd'],
      break: ['offbeat'],
    },
    // The synths duck hard on every beat (the Berlin, melodic and remix references swing 12-31 dB a beat).
    sidechainPump: { bassDb: 6, synthsDb: 12 },
    drop: { sectionType: 'bridge' },
    vocalFx: GENEROUS_VOCAL_FX,
    noGuitars: true,
    refuseFamilies: ['popStrings', 'popBrass'],
    alwaysPlays: ['synthsPlucked'],
    partsPlan: 'techno',
    soundStyle: 'techno',
    // The texture loop (a drone or atmosphere) sits under the parts: +6 dB over the engine's soft-pad level (the chord
    // loops it replaced needed +12, measured 18 dB under the mix on 2026-12-02).
    // Drum-led (owner 2026-12-02: "ours is very synth heavy and just bass and a very soft loop"): the drum loop +6 dB.
    // Against the Berlin references (synths -9 to -15 dB of the mix; ours measured -18 to -20): the sequence +8, the
    // stab +4, the pad 0. The bass bus's Huge saturation (slot 2, 0.8 elsewhere) at 0.35: the Berlin bass is round.
    mix: {
      lanes: { 'Tonal Loop': { volumeDb: 6 }, Synths: { volumeDb: 8 }, PluckedSynths: { volumeDb: 4 }, Loop: { volumeDb: 6 } },
      buses: { bass: { '2': [0.35, 0.208162114] } },
    },
    // The texture loop: a drone or an atmosphere in the song's key (the chord, synth, bass and pad loops were taken out,
    // owner 2026-12-02: "Take out the tonal parts then and build a pattern generator"; techno-lines.ts writes the
    // sequence).
    loops: { style: 'techno', percussionKinds: ['top', 'hats', 'percussion', 'ride'], tonalKinds: ['Drone', 'Atmo'] },
    sequence: true,
    masteringReference: 'i-dont-wanna-wait',
  },
  casperakiDanceExtended: {
    ...EDM_CLUB,
    label: 'Casperaki Dance – Extended',
    blurb: 'Long club mixes with DJ intros, breakdowns and two drops',
    base: 'edm',
    structureChoices: [
      [['intro1', 32], ['verse1', 16], ['preChorus1', 8], ['chorus1', 8], ['bridge1', 32], ['break1', 16], ['preChorus2', 8], ['chorus2', 8], ['bridge2', 32], ['outro1', 32]],
      [['intro1', 32], ['verse1', 16], ['preChorus1', 16], ['chorus1', 8], ['bridge1', 32], ['break1', 32], ['preChorus2', 16], ['chorus2', 8], ['bridge2', 32], ['outro1', 32]],
      [['intro1', 16], ['verse1', 16], ['preChorus1', 8], ['chorus1', 8], ['bridge1', 16], ['verse2', 16], ['preChorus2', 8], ['chorus2', 8], ['bridge2', 32], ['break1', 16], ['bridge3', 16], ['outro1', 32]],
    ],
    partsPlan: 'clubExtended',
    // the DJ intro and outro groove: a club bass that fits their beat
    bassLines: { ...EDM_CLUB.bassLines, intro: ['offbeat', 'rolling', 'gaps', 'kickLocked'], outro: ['offbeat', 'rolling', 'gaps', 'kickLocked'] },
  },
  childrenAction: {
    label: "Children's – Action",
    blurb: 'Clap, stamp and jump along',
    ...CHILDREN_SHARED,
    // Gentle drums (arrangement data/patterns/drums/authored/children-bounce.json): kick on 1 and 3, a soft snare or a
    // clap on 2 and 4, shaker eighths, sometimes a closed hat on the beats.
    drumStyles: childrenDrums('childrenBounce'),
    tempoRange: { min: 100, max: 126, defaultBpm: 112, legacyStyle: 'popLoose' },
  },
  childrenListening: {
    label: "Children's – Listening",
    blurb: 'Gentle songs to listen to',
    ...CHILDREN_SHARED,
    // Shaker eighths and a clap on 2 and 4, nothing else (children-shaker.json).
    drumStyles: childrenDrums('childrenShaker'),
    // The acoustic guitar of half the songs is finger-picked, never strummed (owner 2026-12-20).
    guitarPatterns: CHILDREN_PICKED_GUITAR,
    // No kick to lock to: the bass holds the chords' roots.
    bassLines: Object.fromEntries(SONG_SECTION_TYPES.map((type) => [type, ['held']])),
    tempoRange: { min: 84, max: 108, defaultBpm: 96, legacyStyle: 'popLoose' },
  },
  childrenWindDown: {
    label: "Children's – Wind-down",
    blurb: 'Soft songs for winding down',
    ...CHILDREN_SHARED,
    // Owner 2026-12-19 ("no drums or percussion ... overall no movement in the accompaniment"): a soft shaker in
    // eighths and a heartbeat kick on 1 (sometimes 1 and 3), nothing else (children-lullaby.json).
    drumStyles: childrenDrums('childrenLullaby'),
    // The acoustic guitar of half the songs is finger-picked, never strummed, and quiet under the keys (owner
    // 2026-12-20: "Quiet liveliness could come from keys or finger-picked acoustic guitars").
    guitarPatterns: CHILDREN_PICKED_GUITAR,
    mix: { lanes: { Guitar: { volumeDb: CHILDREN_WIND_DOWN_GUITAR_DB } }, buses: {} },
    tempoRange: { min: 60, max: 76, defaultBpm: 68, legacyStyle: 'popLoose' },
  },
} as const satisfies Record<string, GenreRecipe>;

/** The kinds of the children's genre: one is drawn per fresh song (GENRE_VARIANTS), each with its own tempo range. */
export const CHILDREN_KINDS = ['childrenAction', 'childrenListening', 'childrenWindDown'] as const;

export type RecipeGenre = keyof typeof GENRE_RECIPES;

/** Styles a genre picks by chance, one whole style per fresh song (weights). Owner 2026-12-07: Casperaki Pop, Bubblegum
 *  and Candidate are variations of Bright pop; plain Bright pop in half the songs. Casperaki Pop can still be picked by
 *  name. */
export const GENRE_VARIANTS: Readonly<Partial<Record<string, readonly { readonly genre: string; readonly weight: number }[]>>> = {
  brightPop: [
    { genre: 'brightPop', weight: 3 },
    { genre: 'casperakiPop', weight: 1 },
    { genre: 'casperakiPopBubblegum', weight: 1 },
    { genre: 'casperakiPopCandidate', weight: 1 },
  ],
  // The base genre itself is never drawn: every fresh children's song is one of its three kinds.
  children: CHILDREN_KINDS.map((genre) => ({ genre, weight: 1 })),
};

/** A base genre's own recipe: generated as itself, with the recipe's differences (no new genre). Owner 2026-12-02,
 *  "make EDM more varied, more club-like both from a fills perspective and from a patterns/instrumental perspective",
 *  with David Guetta & OneRepublic's "I Don't Wanna Wait" for inspiration (docs/71-edm-club.md). */
export const BASE_GENRE_RECIPES: Readonly<Partial<Record<Genre, GenreRecipe>>> = {
  edm: EDM_CLUB,
  // Owner 2026-12-02: "look at the brightPop genre ... review the instrument picker and pattern generator as we did for
  // EDM ... the instruments talk to each other. You can also allow Casperaki pop and bubblegum pop generations as part
  // of this but bright pop will be wider/more generic" (docs/73-bright-pop.md).
  brightPop: {
    label: 'Bright pop',
    blurb: 'Upbeat radio pop',
    base: 'brightPop',
    drumStyles: {},
    // One groove family per song: Bright Pop's library grooves (an empty set: the genre's own drum styles) in 3 of 5,
    // the Casperaki Pop grooves (trap verses, pop elsewhere, a stripped bridge) or the Bubblegum ones (four on the
    // floor, chorus hats, a fill-led drop) in 1 of 5 each.
    drumStyleChoices: [
      {},
      {},
      {},
      { verse: ['casperaki-pop-verse'], preChorus: ['casperaki-pop-section'], chorus: ['casperaki-pop-section'], bridge: ['casperaki-pop-bridge'] },
      { intro: ['bubblegum-verse'], verse: ['bubblegum-verse'], preChorus: ['bubblegum-verse'], chorus: ['bubblegum-chorus'], bridge: ['bubblegum-drop'], outro: ['bubblegum-chorus'] },
    ],
    // The bass: Bright Pop's library lines and these, whichever sit with the drawn kick (pop fit).
    bassFit: 'pop',
    bassLines: {
      intro: ['held'],
      verse: ['offbeat', 'kickLocked', 'held'],
      preChorus: ['offbeat', 'kickLocked', 'held'],
      chorus: ['offbeat', 'kickLocked'],
      bridge: ['held', 'kickLocked'],
      break: ['held'],
      outro: ['held', 'kickLocked'],
    },
    // The rhythm part (the pluck, or the piano when there is no pluck): mostly its own library patterns, now and then
    // chord stabs.
    stabs: {
      verse: ['library', 'library', 'offbeat'],
      preChorus: ['library', 'eighths'],
      chorus: ['library', 'library', 'offbeat', 'threeThreeTwo'],
    },
    alwaysPlays: [],
    partsPlan: 'pop',
    fullBreaks: true,
    refuseFamilies: ['popBrass'],
    // Owner 2026-12-04: Casperaki Pop's lessons from "Hold Me Now 2" in Bright Pop too: chorus string accents in fewer
    // songs, the driven guitar in all (new songs start with this mix).
    lessons: { chorusStringAccents: { share: 0.2 } },
    mix: { lanes: { ...HARDER_DRUMS.lanes, PopStrings: CHORUS_STRINGS_MIX }, buses: HARDER_DRUMS.buses, inserts: EDGY_GUITAR_INSERTS },
  },
  // Owner 2026-12-02: "fix organic vibes in the same way as we fixed bright pop" (docs/75). Measured on 40 legacy songs:
  // the bass met the kick badly in 18% of sections, 30 songs had two keyboards and 16 two guitars at once, and the verse
  // was as full as the chorus (3.1 against 3.2 melodic parts). Bright Pop's picker by role with an acoustic roster
  // (selection/index.ts rollOrganicRoster), its own library grooves, and a relaxed bass fitted to the kick.
  organicVibes: {
    label: 'Organic',
    blurb: 'Acoustic, relaxed, natural',
    base: 'organicVibes',
    drumStyles: {},
    bassFit: 'pop',
    bassLines: {
      intro: ['held'],
      verse: ['held', 'kickLocked'],
      preChorus: ['kickLocked', 'held', 'offbeat'],
      chorus: ['kickLocked', 'offbeat', 'held'],
      bridge: ['held'],
      break: ['held'],
      outro: ['held', 'kickLocked'],
    },
    // An acoustic genre's bass: electric, upright or a soft synth bass (the library has none tagged Organic Vibes).
    bassSounds: ['bassesElectric', 'bassesAcoustic', 'bassesSynthSoft'],
    padUnderGuitar: true,
    // The pads move with the beat (owner 2026-12-02: "gently pulsate in line with the beat ... a stereo flanging
    // effect in line with the beat - like the pads in Cher's Believe"). The synths bus (Organic Vibes' pads; it has
    // no plucks or leads) pumps gently on every beat (its SimpleSide at slot 4: mix 0.3, a one-beat cycle, instead of
    // 0.52 every two beats) and a stereo flanger sweeps once a bar (BeatFlanger: mix 0.45, 4-beat cycle, 3.3 ms
    // sweep, feedback 0.5, the right channel a quarter cycle behind).
    mix: {
      lanes: {},
      buses: { synths: { '4': [0.3, 0, 0, 0, 5.7, 0.287625432, 0.997907937, 0, 0.998327732, 1, 0] } },
      inserts: { synths: [{ factory: 'makeBeatFlanger', params: [0.45, 0.5, 0.5, 0.55, 0.25] }] },
    },
    alwaysPlays: [],
    partsPlan: 'pop',
  },
  // Simple nursery songs for toddlers (docs/superpowers/specs/2026-12-18-children-genre-design.md). Every fresh song is
  // one of its three kinds (CHILDREN_KINDS); later tasks add selection, patterns, forms, melody and lyrics.
  children: {
    label: "Children's",
    blurb: 'Simple songs for little ones',
    ...CHILDREN_SHARED,
  },
};

for (const [genre, recipe] of Object.entries(GENRE_RECIPES) as [RecipeGenre, GenreRecipe][]) registerDerivedGenre(genre, recipe.base, recipe.tempoRange);

/** Every genre a song can have: the base genres, then the recipes. */
export const SongGenreSchema = z.enum([...GenreSchema.options, ...(Object.keys(GENRE_RECIPES) as RecipeGenre[])] as [Genre | RecipeGenre, ...(Genre | RecipeGenre)[]]);
export type SongGenre = z.infer<typeof SongGenreSchema>;

/** The generator param that marks a song generated under its base genre's recipe (EDM's club rules, 2026-12-02): set
 *  on every fresh song of such a genre (the brain's generateProject, freshGenerateParams), absent on songs made before,
 *  which regenerate (edits, Sing's checks) exactly as they were made. */
export const BASE_RECIPE_PARAM = 'baseRecipe';

/** The recipe a song is generated with: a derived genre's always; a base genre's own only when the song's generator
 *  params carry BASE_RECIPE_PARAM. Throws for an unknown genre. */
export function generationRecipe(genre: string, params: Readonly<Record<string, unknown>> | undefined): GenreRecipe | undefined {
  if (Object.prototype.hasOwnProperty.call(GENRE_RECIPES, genre)) return GENRE_RECIPES[genre as RecipeGenre];
  if (!GenreSchema.safeParse(genre).success) throw new Error(`unknown genre "${genre}" (genres: ${SongGenreSchema.options.join(', ')})`);
  return params?.[BASE_RECIPE_PARAM] === true ? BASE_GENRE_RECIPES[genre as Genre] : undefined;
}

/** The recipe of a derived genre, or a base genre's own recipe (BASE_GENRE_RECIPES), else undefined: what every song of
 *  the genre shares (mastering, mix, vocal-effect limits). What a song is generated with is generationRecipe. Throws
 *  for an unknown genre. */
export function genreRecipe(genre: string): GenreRecipe | undefined {
  if (Object.prototype.hasOwnProperty.call(GENRE_RECIPES, genre)) return GENRE_RECIPES[genre as RecipeGenre];
  if (GenreSchema.safeParse(genre).success) return BASE_GENRE_RECIPES[genre as Genre];
  throw new Error(`unknown genre "${genre}" (genres: ${SongGenreSchema.options.join(', ')})`);
}

/** The base genre a genre is generated as (itself for a base genre). Throws for an unknown genre. */
export function baseGenre(genre: string): Genre {
  return genreRecipe(genre)?.base ?? (genre as Genre);
}

/** The base genres whose vocals are produced (owner 2026-12-05; Schlager since 2026-12-11): SoulX's takes tightened
 *  onto the beat, and vocal effects added at once after Sing. Their derived genres too (Casperaki Pop, Techno, ...).
 *  Add vocal FX itself works on every genre (owner 2026-12-11: "allow it on all genres but not always auto-apply"). */
export const PRODUCED_VOCAL_GENRES: readonly Genre[] = ['edm', 'brightPop', 'latin', 'schlager'];

/** Whether a song's vocals are produced (PRODUCED_VOCAL_GENRES); a song with no genre is not. Throws for an unknown
 *  genre. */
export function producedVocals(genre: string | undefined): boolean {
  return genre !== undefined && PRODUCED_VOCAL_GENRES.includes(baseGenre(genre));
}

/** The base genres whose sung takes are tightened onto the beat (with the Tightening switch): the produced-vocal ones
 *  (Schlager among them: owner 2026-12-11, "Schlager needs the tighten option as well"). Their derived genres too. */
export const TIGHTENED_VOCAL_GENRES: readonly Genre[] = PRODUCED_VOCAL_GENRES;

/** Whether a song's sung takes are tightened onto the beat (TIGHTENED_VOCAL_GENRES); a song with no genre's are not.
 *  Throws for an unknown genre. */
export function tightenedVocals(genre: string | undefined): boolean {
  return genre !== undefined && TIGHTENED_VOCAL_GENRES.includes(baseGenre(genre));
}

// The wetter chorus (docs/superpowers/specs/2026-11-29-vocal-fx-addon-design.md) is turned off by the owner
// (2026-11-29): no genre lifts any section type, so every sung take plays on the plain wet lane. The lift machinery
// stays (a recipe's vocalSendLiftDb still works); a type a genre does not list gets 0.
const BASE_VOCAL_SEND_LIFTS: Readonly<Record<Genre, VocalSendLifts>> = {
  ballad: {},
  brightPop: {},
  edm: {},
  latin: {},
  organicVibes: {},
  rock: {},
  schlager: {},
  urban: {},
  children: {},
};

const NO_LIFT: VocalSendLift = { reverb: 0, delay: 0 };

/** The lift (dB) of the sung vocals' reverb and delay sends in a section of type `sectionType`: the recipe's, else its
 *  base genre's; 0 for a type the genre does not lift. Throws for an unknown genre or section type. */
export function vocalSendLiftDb(genre: string, sectionType: string): VocalSendLift {
  if (!isSongSectionType(sectionType)) throw new Error(`vocalSendLiftDb: unknown section type "${sectionType}"`);
  const lifts = genreRecipe(genre)?.vocalSendLiftDb ?? BASE_VOCAL_SEND_LIFTS[baseGenre(genre)];
  return lifts[sectionType] ?? NO_LIFT;
}

const BASE_LABELS: Readonly<Record<Genre, string>> = {
  ballad: 'Ballad',
  brightPop: 'Bright pop',
  // Owner 2026-11-28: "let's rename EDM globally to Dance" (the key stays edm: catalogue tags, banks, saved songs).
  edm: 'Dance',
  latin: 'Latin',
  organicVibes: 'Organic',
  rock: 'Rock',
  schlager: 'Schlager',
  urban: 'Urban',
  children: "Children's",
};

const BASE_BLURBS: Readonly<Record<Genre, string>> = {
  ballad: 'Slow, warm, piano and strings',
  brightPop: 'Upbeat radio pop',
  edm: 'Club drops and synth leads',
  latin: 'Syncopated grooves and guitars',
  organicVibes: 'Acoustic, relaxed, natural',
  rock: 'Guitars, live drums, energy',
  schlager: 'Sing-along four-to-the-floor',
  urban: 'Hip-hop and R&B beats',
  children: 'Simple songs for little ones',
};

const recipeField = (k: 'label' | 'blurb'): Record<RecipeGenre, string> =>
  Object.fromEntries((Object.entries(GENRE_RECIPES) as [RecipeGenre, GenreRecipe][]).map(([g, r]) => [g, r[k]])) as Record<RecipeGenre, string>;

/** What users see for each genre. */
export const GENRE_LABELS: Readonly<Record<SongGenre, string>> = { ...BASE_LABELS, ...recipeField('label') };
/** One-line description for the genre tiles. */
export const GENRE_BLURBS: Readonly<Record<SongGenre, string>> = { ...BASE_BLURBS, ...recipeField('blurb') };

/** The label of a genre; throws for one this build does not know (so it shows up, not as a raw id). */
export function genreLabel(genre: string): string {
  const label = (GENRE_LABELS as Record<string, string>)[genre];
  if (label === undefined) throw new Error(`unknown genre "${genre}" (genres: ${SongGenreSchema.options.join(', ')})`);
  return label;
}

/** The tempo range of a genre (a recipe's own tempoRange, else its base genre's). */
export function genreTempoRange(genre: string): GenreTempoRange {
  const own = Object.prototype.hasOwnProperty.call(GENRE_RECIPES, genre) ? (GENRE_RECIPES[genre as RecipeGenre] as GenreRecipe).tempoRange : undefined;
  return own ?? GENRE_TEMPO_RANGES[baseGenre(genre)];
}

/** The section types a song of the genre can be given (the Studio's Add a section): a children's song sings only its
 *  tune and its refrain (verse and chorus; there is no children's pre-chorus or bridge melody), with an intro and an
 *  ending; every other genre, and a song with no genre (not a children's song), every type. */
export function sectionTypesForGenre(genre: string | undefined): readonly SongSectionType[] {
  return genre !== undefined && baseGenre(genre) === 'children' ? CHILDREN_SECTION_TYPES : SONG_SECTION_TYPES;
}
const CHILDREN_SECTION_TYPES: readonly SongSectionType[] = ['intro', 'verse', 'chorus', 'outro'];

/** Whether the New song dialog's AI creativity (lyrics first, then the AI writes the form, chords and melody) is offered
 *  for the genre: not for a children's song, whose words are written to a tune that must exist first (controller ruling,
 *  children Task 7). */
export function aiSongOffered(genre: string): boolean {
  return baseGenre(genre) !== 'children';
}

/** Whether the New song dialog's Hum creativity (a hummed melody becomes the chorus) is offered for the genre: not for a
 *  children's song, whose forms are mostly verses with no chorus to put the hum in and whose tempo is the kind's own
 *  (controller ruling, children final review). */
export function humSongOffered(genre: string): boolean {
  return baseGenre(genre) !== 'children';
}

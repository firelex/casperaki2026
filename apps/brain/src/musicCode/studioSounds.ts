// The studio's sounds for music programs (docs/music-code-studio.md): which library sounds a program can name
// ("studio.Round Walrus"), the drum kits ("studio.kit.Techno"), and the library sound behind each common name
// ("bass", "keys", ...). The list goes to the page (GET /api/music-code/sounds), which hands it to the program's
// Web Worker so a name the studio does not have stops the program at its line; the song maker finds each name's
// catalogue entry here again.
import { drumKits, loadValidatedCatalog, previewPiano, publicNameOf, userSoundFamily, type InstrumentFamily, type StyleDrumKit, type ValidatedCatalogEntry } from '@casperaki/arrangement';
import { SongGenreSchema } from '@casperaki/song-schema';
import type { StudioSounds } from '@casperaki/song-script';

/**
 * The track families a program's notes can play on: every tonal family of the library whose tracks play plain notes
 * (docs/music-code-studio.md, "Plain notes on tracks"). Guitars are left out: the engine plays a guitar track's chords
 * and strums, and plain notes there were not checked.
 */
export const STUDIO_FAMILIES: ReadonlySet<InstrumentFamily> = new Set(['bass', 'keys', 'pad', 'synths', 'pluckedSynths', 'popStrings', 'popBrass', 'orchestral']);

/** The library sound behind each common name: the first sound (by catalogue id) of that kind; keys is the piano
 *  school's concert grand. The same for every song, so a program sounds the same whatever style it is made in. */
const COMMON_KINDS: Readonly<Record<string, string>> = {
  bass: 'bassesElectric',
  lead: 'leadSynthsBright',
  pad: 'synthsSoftPad',
  pluck: 'synthsPlucked',
  strings: 'popHighStringsLegato',
  brass: 'popBrassBrightBrassSectionStaccato',
  organ: 'keysOrgan',
};

export interface StudioLibrary {
  readonly sounds: StudioSounds;
  /** Library sound name -> its catalogue entry and the track family it plays on. */
  readonly byName: ReadonlyMap<string, { readonly entry: ValidatedCatalogEntry; readonly family: InstrumentFamily }>;
  /** Kit name -> the kit (a style's drum sounds). */
  readonly kits: ReadonlyMap<string, StyleDrumKit>;
}

let cached: StudioLibrary | undefined;

/** The studio's library, built once per process from the validated catalogue. */
export function studioLibrary(): StudioLibrary {
  if (cached) return cached;
  const byName = new Map<string, { entry: ValidatedCatalogEntry; family: InstrumentFamily }>();
  const sorted = [...loadValidatedCatalog().entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const entry of sorted) {
    const family = userSoundFamily(entry);
    if (family === undefined || !STUDIO_FAMILIES.has(family)) continue;
    const name = publicNameOf(entry);
    // A name some sounds share (the same sound in two libraries): the one with the lowest catalogue id.
    if (!byName.has(name)) byName.set(name, { entry, family });
  }
  const common: Record<string, string> = {};
  for (const [c, lowLevel] of Object.entries(COMMON_KINDS)) {
    const hit = [...byName.entries()].find(([, v]) => v.entry.lowLevel === lowLevel);
    if (!hit) throw new Error(`the studio has no ${lowLevel} sound for the common name "${c}"`);
    common[c] = hit[0];
  }
  const piano = publicNameOf(previewPiano());
  if (!byName.has(piano)) throw new Error(`the piano school's piano "${piano}" is not one of the studio's sounds`);
  common.keys = piano;
  const kits = new Map<string, StyleDrumKit>();
  for (const kit of drumKits(SongGenreSchema.options[0]!)) kits.set(kit.label, kit);
  cached = {
    sounds: { instruments: [...byName.keys()].sort((a, b) => a.localeCompare(b)), kits: [...kits.keys()], common },
    byName,
    kits,
  };
  return cached;
}

// Adds rows for sample packs imported after the workbook (docs/74) to the effective catalog
// (data/instrument-catalog.union.json, the catalog "DB"). Each row comes from an import manifest written by the
// pack's import script (scripts/techno-sounds/import-*.py). Pure: same catalog + rows → same output.
//
// A row's id is the same deriveId the workbook and the union builder use; its sourceRow is synthetic, offset by
// IMPORT_SOURCE_ROW_BASE, so on a sort tie imported rows order after workbook and disk rows. Every row must
// reproduce its own file path under the audit's naming rule, so the audit can match it to the file on disk.

import { deriveId, buildVocabulary, recomputeContentHash, sortCatalogEntries } from './build-snapshot.js';
import { preferredExpectedPath } from './audit-sample-library.js';
import type { TimeSignature } from '@casperaki/song-schema';

import {
  isLoopFamily,
  InstrumentEntrySchema,
  InstrumentSheetFamilySchema,
  MainStyleSchema,
  type InstrumentCatalogSnapshot,
  type InstrumentEntry,
} from './types.js';

export const IMPORT_SOURCE_ROW_BASE = 2_000_000;

/** One sound from an import manifest. `catalogPath` is the file's library-relative path as the catalog names it
 *  (the audit's preferred path; it may differ from the folder on disk by a known alias, e.g. loop bpm bins). */
export interface ImportedSound {
  readonly family: string;
  readonly lowLevel: string;
  readonly mainStyle: string;
  readonly library: string;
  readonly preset: string;
  readonly bpm: number | null;
  readonly key: string | null;
  readonly info: string | null;
  readonly normalisation: string | null;
  /** The metre the loop was recorded in: required for a loop (LOOP_FAMILIES), null for every other sound. */
  readonly timeSignature: TimeSignature | null;
  readonly catalogPath: string;
}

export interface AddImportsResult {
  readonly snapshot: InstrumentCatalogSnapshot;
  readonly added: number;
  /** Rows already in the catalog (same id): an import run twice adds nothing twice. */
  readonly alreadyPresent: number;
  /** Rows already present whose `info` was replaced (with `updateInfo`). */
  readonly infoUpdated: number;
}

/** `updateInfo`: a row already present takes the manifest's `info` (a pack re-annotated after measuring, docs/74). */
/** Takes imported rows out of the catalog (a pack's sounds no genre should use any more, docs/74): every row imported
 *  by add-library-sounds matching one of `targets`, a lowLevel ("tonalLoopsBass") or one sound of it
 *  ("synthsPlucked:DT_Synpatch_abyss_C"). Throws when a target matches no imported row (a typo would otherwise remove
 *  nothing, silently). */
export function removeImportedSounds(
  catalog: InstrumentCatalogSnapshot,
  targets: readonly string[],
): { readonly snapshot: InstrumentCatalogSnapshot; readonly removed: number } {
  const matchers = targets.map((t) => {
    const [low, preset] = t.split(/:(.*)/su) as [string, string | undefined];
    return { t, hit: (e: InstrumentEntry) => e.source === 'import' && e.lowLevel === low && (preset === undefined || preset === '' || e.preset === preset) };
  });
  for (const m of matchers) {
    if (!catalog.entries.some(m.hit)) throw new Error(`no imported rows of "${m.t}" to remove`);
  }
  const entries = catalog.entries.filter((e) => !matchers.some((m) => m.hit(e)));
  return {
    snapshot: {
      ...catalog,
      LEGACY_PROVENANCE: { ...catalog.LEGACY_PROVENANCE, rowsImported: entries.length },
      contentHash: recomputeContentHash(entries),
      vocabulary: buildVocabulary(entries),
      entries,
    },
    removed: catalog.entries.length - entries.length,
  };
}

export function addImportedSounds(
  catalog: InstrumentCatalogSnapshot,
  sounds: readonly ImportedSound[],
  options: { readonly updateInfo?: boolean } = {},
): AddImportsResult {
  const entries = [...catalog.entries];
  const indexById = new Map(entries.map((e, i) => [e.id, i]));
  let infoUpdated = 0;
  const ids = new Set(entries.map((e) => e.id));
  let nextRow = Math.max(IMPORT_SOURCE_ROW_BASE, ...entries.filter((e) => e.source === 'import').map((e) => e.sourceRow + 1));
  let added = 0;
  let alreadyPresent = 0;
  for (const s of sounds) {
    const family = InstrumentSheetFamilySchema.parse(s.family);
    const mainStyle = MainStyleSchema.parse(s.mainStyle);
    // (== null: a manifest written without the field has it undefined)
    if (isLoopFamily(family) && s.timeSignature == null) {
      throw new Error(`imported sound ${s.preset}: a ${family} row is a loop and needs its time signature (the metre it was recorded in)`);
    }
    if (!isLoopFamily(family) && s.timeSignature != null) {
      throw new Error(`imported sound ${s.preset}: a ${family} row is no loop and takes no time signature (it has ${s.timeSignature})`);
    }
    const id = deriveId(s.family, s.lowLevel, s.library, s.preset, s.key, s.bpm, s.mainStyle, []);
    if (ids.has(id)) {
      alreadyPresent++;
      const i = indexById.get(id);
      if (options.updateInfo && i !== undefined && entries[i]!.info !== s.info) {
        if (entries[i]!.source !== 'import') throw new Error(`imported sound ${s.preset}: row ${id} is not an imported row; its info is not the import's to change`);
        entries[i] = { ...entries[i]!, info: s.info };
        infoUpdated++;
      }
      continue;
    }
    const entry = InstrumentEntrySchema.parse({
      id,
      family,
      lowLevel: s.lowLevel,
      mainStyle,
      addStyles: [],
      library: s.library,
      preset: s.preset,
      info: s.info,
      addPlugins: null,
      bpm: s.bpm,
      key: s.key,
      ...(s.timeSignature != null ? { timeSignature: s.timeSignature } : {}),
      normalisation: s.normalisation,
      status: null,
      legacyReplacement: null,
      sourceSheet: family,
      sourceRow: nextRow++,
      source: 'import',
    } satisfies InstrumentEntry);
    const path = preferredExpectedPath(entry);
    if (path !== s.catalogPath) {
      throw new Error(`imported sound ${s.preset}: the catalog would look for "${path}", but the import wrote "${s.catalogPath}"`);
    }
    ids.add(id);
    entries.push(entry);
    added++;
  }
  sortCatalogEntries(entries);
  const snapshot: InstrumentCatalogSnapshot = {
    ...catalog,
    LEGACY_PROVENANCE: { ...catalog.LEGACY_PROVENANCE, rowsImported: entries.length },
    contentHash: recomputeContentHash(entries),
    vocabulary: buildVocabulary(entries),
    entries,
  };
  return { snapshot, added, alreadyPresent, infoUpdated };
}

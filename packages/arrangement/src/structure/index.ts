// Step 4 — per-style song-structure generator.
//
// Picks a structure precedent from the genre-appropriate pool, then applies
// the legacy `SongStructureClass.getSongStructure` rules:
//   - schlager genres draw from `schlagerSongStructures.json`;
//     every other canonical genre draws from `songStructures.json`.
//   - If the precedent has no `intro`, prepend one (4 bars). For non-
//     schlager genres this is unconditional; for schlager it's a coin
//     flip.
//   - For every `break*` segment, the legacy code collapses its bar count
//     to either 1 or 2 (a uniform pick).
//   - For genre === 'edm', segment lengths greater than 4 are snapped
//     down to the nearest multiple of 4; greater than 8 to the nearest
//     multiple of 8.
//   - If the precedent has no `outro`, a 50% coin flip appends one of
//     length 4 or 8 (uniform pick when added).
//
// Determinism: every RNG draw comes from `ctx.rng.fork('structure')` in a
// fixed call order — precedent pick → (schlager only: intro flip) →
// per-break collapses (in segment iteration order) → outro flip →
// (outro length pick if added). Same seed → byte-identical structure.
//
// Output segment names match the legacy lowercase camelCase convention
// (`intro`, `verse1`, `preChorus1`, `chorus1`, `break1`, `bridge1`,
// `outro`, etc.). The chord generator's precedent file must use the same
// keys.

import { GenreSchema, type Genre } from '@casperaki/song-schema';
import type { Segment, SongStructure } from '@casperaki/song-schema';
import type { Rng } from '@casperaki/music-theory';

import type { GeneratorContext } from '../context.js';
import { loadStructurePools, type StructurePrecedent } from './data.js';
import { drawGenreForm, eightBarSung, fittingRecipeForms, genreFormsOf, RECIPE_WINDOWS, REAL_FORMS_MARK, STRUCTURE_PARAM } from './genre-forms.js';

export { REAL_FORMS_MARK, STRUCTURE_PARAM };

/** Section types the structure generator writes. */
export const SECTION_TYPES = ['intro', 'verse', 'preChorus', 'chorus', 'bridge', 'break', 'outro'] as const;

/**
 * `params.structure`: an explicit section list ({ name, bars }) instead of a
 * picked precedent (e.g. a song's current sections plus one to add). Every
 * name must start with a known section type.
 */
function explicitStructure(ctx: GeneratorContext): SongStructure | undefined {
  const raw = ctx.params.params?.structure;
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('params.structure must be a non-empty array of { name, bars }');
  const seen = new Set<string>();
  return raw.map((entry, i) => {
    const e = entry as { name?: unknown; bars?: unknown };
    if (typeof e.name !== 'string' || !e.name) throw new Error(`params.structure[${i}]: name must be a string`);
    if (!Number.isInteger(e.bars) || (e.bars as number) < 1 || (e.bars as number) > 64) throw new Error(`params.structure[${i}]: bars must be 1..64`);
    if (!(SECTION_TYPES as readonly string[]).includes(baseType(e.name))) throw new Error(`params.structure[${i}]: unknown section type in "${e.name}"`);
    if (seen.has(e.name)) throw new Error(`params.structure: duplicate section "${e.name}"`);
    seen.add(e.name);
    return buildSegment(e.name, e.bars as number);
  });
}

export function generateSongStructure(ctx: GeneratorContext): SongStructure {
  const explicit = explicitStructure(ctx);
  if (explicit) return explicit;
  const mark = ctx.params.params?.[STRUCTURE_PARAM];
  // true: the hand-written genre forms; REAL_FORMS_MARK: the real songs' forms (structure/genre-forms.ts)
  if (mark !== undefined && mark !== false && mark !== true && mark !== REAL_FORMS_MARK) throw new Error(`generateSongStructure: unknown ${STRUCTURE_PARAM} value ${JSON.stringify(mark)}`);
  const forms = mark === true || mark === REAL_FORMS_MARK;
  // A recipe's own structure (Casperaki Pop – Bubblegum: the reference song's sections and lengths, docs/70); with the
  // genre forms, its choices narrowed to those of a length that suits it at the song's tempo.
  const choices = ctx.recipe?.structureChoices && forms
    ? fittingRecipeForms(ctx.recipe.structureChoices, RECIPE_WINDOWS[ctx.recipeGenre ?? ctx.params.genre], ctx.params.bpm)
    : ctx.recipe?.structureChoices;
  const own = ctx.recipe?.structure ?? (choices ? ctx.rng.fork('structure/recipe').pick(choices) : undefined);
  if (own) return own.map(([name, bars]) => buildSegment(name, bars));
  if (forms) {
    const spec = genreFormsOf(ctx.params.genre, mark);
    if (!spec) throw new Error(`generateSongStructure: no genre forms for "${ctx.params.genre}"`);
    const drawn = drawGenreForm(ctx.rng.fork('structure/genre-forms'), spec, ctx.params.bpm, mark === REAL_FORMS_MARK);
    // real forms: 12-bar sung sections become 8 or 16 (a melody pattern's length; genre-forms.ts eightBarSung)
    const form = mark === REAL_FORMS_MARK ? eightBarSung(drawn, spec, ctx.params.bpm, ctx.rng.fork('structure/real-forms-eights')) : drawn;
    return form.map(([name, bars]) => buildSegment(name, bars));
  }
  const genre = parseGenre(ctx.params.genre);
  const rng = ctx.rng.fork('structure');
  const pools = loadStructurePools();
  const pool: readonly StructurePrecedent[] =
    genre === 'schlager' ? pools.schlager : pools.default;

  // 1. Pick a precedent.
  const precedent = rng.pick(pool);
  const segments = precedent.segments;

  const out: Segment[] = [];

  // 2. Optional intro prepend.
  const hasIntro = Object.prototype.hasOwnProperty.call(segments, 'intro');
  if (!hasIntro) {
    const shouldPrepend = genre === 'schlager' ? rng.bool() : true;
    if (shouldPrepend) out.push(buildSegment('intro', 4));
  }

  // 3. Walk the precedent in insertion order, applying break + edm rules.
  for (const [name, lengthInBars] of Object.entries(segments)) {
    let bars = lengthInBars;
    const segmentType = baseType(name);
    if (segmentType === 'break') {
      // Legacy: only the 2/4/8 cases were rewritten — preserve.
      if (bars === 2 || bars === 4 || bars === 8) {
        bars = rng.pick([1, 2]);
      }
    }
    if (genre === 'edm') bars = snapEdmBars(bars);
    out.push(buildSegment(name, bars));
  }

  // 4. Optional outro append.
  const hasOutro = Object.prototype.hasOwnProperty.call(segments, 'outro');
  if (!hasOutro) {
    const shouldAppend = rng.bool();
    if (shouldAppend) {
      const outroBars = rng.pick([4, 8]);
      out.push(buildSegment('outro', outroBars));
    }
  }

  return out;
}

function parseGenre(raw: string): Genre {
  const r = GenreSchema.safeParse(raw);
  if (!r.success) {
    throw new Error(
      `generateSongStructure: unsupported genre "${raw}" — canonical genres are: ` +
      GenreSchema.options.join(', '),
    );
  }
  return r.data;
}

/** First contiguous letter run of a segment name. `verse1` → `verse`,
 *  `preChorus2` → `preChorus`, `break3` → `break`. Mirrors the legacy
 *  `segment.match(/[^0-9]+/)[0]` idiom. */
function baseType(name: string): string {
  const m = /^[^0-9]+/u.exec(name);
  return m ? m[0]! : name;
}

/** Legacy edm rule (`SongStructureClass.js` lines 129-141). */
function snapEdmBars(bars: number): number {
  if (bars > 8) return bars - (bars % 8);
  if (bars > 4) return bars - (bars % 4);
  return bars;
}

function buildSegment(name: string, barCount: number): Segment {
  return {
    name,
    bars: Array.from({ length: barCount }, () => ({ chords: [] })),
  };
}

// Re-export the loader so callers (e.g. test helpers) can introspect the
// pool sizes without re-implementing the loader.
export { loadStructurePools } from './data.js';
export type { StructurePools, StructurePrecedent } from './data.js';

// `Rng` is part of the public type surface (a future-step caller may want
// to pre-fork and replay) so we re-export the underlying alias too.
export type { Rng };

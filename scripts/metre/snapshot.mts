// The 4/4 gate (docs/superpowers/plans/2026-12-19-three-four-six-eight): writes, for every base genre and every genre
// recipe x seeds snap-1..3, the fresh song, its engine fixture and the C++ engine's resolved events, so a later change
// can be compared byte for byte against the baseline.
//
//   pnpm -C packages/arrangement exec tsx ../../scripts/metre/snapshot.mts <absolute dir>
//   node scripts/metre/snapshot.mts --compare <dirA> <dirB>      (exit 1, naming each differing file)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SEEDS = ['snap-1', 'snap-2', 'snap-3'];

function listFiles(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(dir, prefix)).sort()) {
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(join(dir, rel)).isDirectory()) out.push(...listFiles(dir, rel));
    else out.push(rel);
  }
  return out;
}

if (process.argv[2] === '--compare') {
  const [a, b] = [process.argv[3], process.argv[4]];
  if (!a || !b) throw new Error('usage: snapshot.mts --compare <dirA> <dirB>');
  const fa = listFiles(a);
  const fb = listFiles(b);
  const all = [...new Set([...fa, ...fb])].sort();
  const differing: string[] = [];
  for (const f of all) {
    if (!fa.includes(f)) differing.push(`${f} (only in ${b})`);
    else if (!fb.includes(f)) differing.push(`${f} (only in ${a})`);
    else if (!readFileSync(join(a, f)).equals(readFileSync(join(b, f)))) differing.push(f);
  }
  if (differing.length > 0) {
    console.error(`${differing.length} of ${all.length} files differ:\n${differing.join('\n')}`);
    process.exit(1);
  }
  console.log(`identical: ${all.length} files`);
  process.exit(0);
}

const outDir = process.argv[2];
if (!outDir || !outDir.startsWith('/')) throw new Error('usage: snapshot.mts <absolute output dir>');
const RESOLVE_BIN = join(ROOT, 'apps/web/wasm/engine/build/casperaki_resolve');
if (!existsSync(RESOLVE_BIN)) throw new Error(`missing ${RESOLVE_BIN}; build it: cmake --build apps/web/wasm/engine/build`);

const { orchestrate } = await import(join(ROOT, 'packages/arrangement/src/orchestrate/index.ts'));
const { freshParamsOfGenre } = await import(join(ROOT, 'packages/arrangement/src/context.ts'));
const { GenreSchema, GENRE_RECIPES, tempoRangeForGenre, canonicalStringifySong, contentHash } = await import(join(ROOT, 'packages/song-schema/src/index.ts'));
const { toEngineFixture } = await import(join(ROOT, 'packages/engine-adapter/src/index.ts'));

// The bare 'children' base genre is never made on its own (its song kinds are the three children's recipes below; bare,
// seed snap-2 fails in select808BassPattern), so it is left out.
const genres: string[] = [...GenreSchema.options.filter((g: string) => g !== 'children'), ...Object.keys(GENRE_RECIPES)];
let count = 0;
for (const genre of genres) {
  const range = tempoRangeForGenre(genre);
  if (!range) throw new Error(`no tempo range for genre ${genre}`);
  for (const seed of SEEDS) {
    const params = freshParamsOfGenre({ genre, key: 'C', bpm: range.defaultBpm, seed });
    // The baseline is common time. A genre that lists metres (the children's kinds) draws one per song on its own seed
    // stream; every snapshot seed draws 4/4, which must make the song it made before the metres were listed. A seed
    // that draws another metre has no baseline song: an error, not a song to compare.
    if (params.timeSignature !== undefined) throw new Error(`snapshot: ${genre} seed ${seed} draws ${params.timeSignature}; the baseline songs are 4/4`);
    const song = orchestrate(params);
    const dir = join(outDir, `${genre}-${seed}`);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'song.json'), `${canonicalStringifySong(song, 2)}\n`);
    const fixture = toEngineFixture(song, { brainHash: contentHash(song), generatorParams: params });
    const fx = join(dir, 'fixture');
    mkdirSync(fx);
    writeFileSync(join(fx, 'song.json'), JSON.stringify(fixture.songJson, null, 2));
    for (const inst of fixture.instruments) writeFileSync(join(fx, inst.filename), JSON.stringify(inst.json, null, 2));
    writeFileSync(join(dir, 'diagnostics.json'), JSON.stringify(fixture.diagnostics, null, 2));
    const events = execFileSync(RESOLVE_BIN, [fx], { encoding: 'utf8', maxBuffer: 1e9 });
    writeFileSync(join(dir, 'resolved-events.json'), events);
    count++;
  }
}
console.log(`snapshot: ${count} songs (${genres.length} genres x ${SEEDS.length} seeds) in ${outDir}`);

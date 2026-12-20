// The 3/4 and 6/8 sweep (task 21 of docs/superpowers/plans/2026-12-19-three-four-six-eight): many fresh songs in each
// new metre, each checked, then edited as the Studio edits a song, each edit's song checked again, and the fresh and the
// last edited song lowered for the engine and resolved by the C++ engine.
//
//   pnpm -C packages/arrangement exec tsx ../../scripts/metre/sweep.mts children <songs per metre> <scratch dir>
//   pnpm -C packages/arrangement exec tsx ../../scripts/metre/sweep.mts others <songs per metre and genre> <scratch dir> [genre,…]
//
// children: fresh songs of the three children's kinds, the songs of a metre shared out among them (their recipes list
// 3/4 and 6/8). others: every other genre, its song asked for in the metre with allowAnyMetre (as empty songs, hums and
// tests may), and its empty song in the metre with a section added. A check that fails, or an edit or lowering that
// throws, is an error. Counted apart, not errors: an edit the Studio refuses with its typed answer (a TrackEditError,
// e.g. 409 no other melody); a recipe built on loops (Casperaki Techno) refusing the metre, as it must; and an empty
// song's edit that fails the same way in 4/4 (not a metre failure; named in the output).
// Prints one line per genre and metre and a total; exits 1 on any error.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { TrackEditError as TrackEditErrorType } from '../../packages/arrangement/src/edits/track-edits.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const [mode, countArg, scratch, only] = process.argv.slice(2);
if ((mode !== 'children' && mode !== 'others') || !countArg || !scratch?.startsWith('/')) {
  throw new Error('usage: sweep.mts children|others <songs per metre> <absolute scratch dir> [genre,…]');
}
const N = Number(countArg);
if (!Number.isInteger(N) || N < 1) throw new Error(`songs per metre must be a whole number above 0, not ${countArg}`);
const RESOLVE_BIN = join(ROOT, 'apps/web/wasm/engine/build/casperaki_resolve');
if (!existsSync(RESOLVE_BIN)) throw new Error(`missing ${RESOLVE_BIN}; build it: cmake --build apps/web/wasm/engine/build`);

const A = (p: string) => import(join(ROOT, 'packages/arrangement/src', p));
const { orchestrate } = await A('orchestrate/index.ts');
const { freshParamsOfGenre } = await A('context.ts');
const { emptySong } = await A('edits/empty-song.ts');
const { addSection } = await A('edits/add-section.ts');
const { editTrack, trackOptions, TrackEditError } = await A('edits/track-edits.ts');
const { newMelody, writeMelody } = await A('edits/vocal-edits.ts');
const { setDrumPattern } = await A('edits/drum-sections.ts');
const { setSectionChords } = await A('edits/section-chords.ts');
const { DRUM_PATTERN_CHOICES } = await A('arrangement-polish/overrides.ts');
const S = await import(join(ROOT, 'packages/song-schema/src/index.ts'));
const { createRng } = await import(join(ROOT, 'packages/music-theory/src/index.ts'));
const { toEngineFixture } = await import(join(ROOT, 'packages/engine-adapter/src/index.ts'));

type Song = ReturnType<typeof S.parseSong>;
const METRES = ['3/4', '6/8'] as const;
const KEYS = ['C', 'G', 'D', 'A', 'E', 'F', 'Bb', 'Eb', 'Am', 'Em', 'Dm'];
const CHORDS = ['C', 'F', 'G', 'Am', 'Dm', 'Em'];
const EPS = 1e-6;
const kinds = S.CHILDREN_KINDS as readonly string[];
const allGenres: string[] = [...S.GenreSchema.options.filter((g: string) => g !== 'children'), ...Object.keys(S.GENRE_RECIPES)];
const genres = mode === 'children' ? kinds : only ? only.split(',') : allGenres.filter((g) => !kinds.includes(g));
if (mode === 'children' && N % kinds.length !== 0) throw new Error(`children: songs per metre must be a multiple of ${kinds.length} (the kinds share them)`);
const perGenre = mode === 'children' ? N / kinds.length : N;
for (const g of genres) if (!allGenres.includes(g)) throw new Error(`unknown genre ${g}`);

/** What is wrong with a song in metre `ts`, or an empty list. */
function problems(song: Song, ts: string): string[] {
  const out: string[] = [];
  S.parseSong(song);
  if (song.timeSignature !== ts) out.push(`timeSignature ${String(song.timeSignature)}, not ${ts}`);
  const per = S.beatsPerBar(S.timeSignatureOf(song));
  const pulses = S.pulsesPerBar(S.timeSignatureOf(song));
  for (const seg of song.songStructure) {
    seg.bars.forEach((bar: { chords: unknown[] }, i: number) => {
      if (bar.chords.length !== pulses) out.push(`${seg.name} bar ${i}: ${bar.chords.length} chords, not ${pulses}`);
    });
    const a = song.arrangement[seg.name];
    if (!a) {
      out.push(`${seg.name}: no arrangement`);
      continue;
    }
    for (const [track, o] of Object.entries(a.overrides ?? {}) as [string, { bars?: { notes?: Record<string, unknown[]> }[] }][]) {
      const bars = o?.bars ?? [];
      if (bars.length > seg.bars.length) out.push(`${seg.name} ${track}: ${bars.length} bars in a ${seg.bars.length}-bar section`);
      bars.forEach((b, i) => {
        for (const k of Object.keys(b?.notes ?? {})) {
          const beat = Number.parseFloat(k);
          if (!Number.isFinite(beat)) out.push(`${seg.name} ${track} bar ${i}: beat key "${k}"`);
          else if (beat > per - EPS) out.push(`${seg.name} ${track} bar ${i}: beat ${k} past a ${per}-beat bar`);
          else if (beat < -EPS && i > 0) out.push(`${seg.name} ${track} bar ${i}: pickup beat ${k} after the first bar`);
        }
      });
    }
  }
  return out;
}

/** The song lowered for the engine and resolved by the C++ engine (throws when either fails). */
function resolveInEngine(song: Song, dir: string): void {
  const fixture = toEngineFixture(song, { brainHash: S.contentHash(song) });
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'song.json'), JSON.stringify(fixture.songJson));
  for (const inst of fixture.instruments) writeFileSync(join(dir, inst.filename), JSON.stringify(inst.json));
  const events = JSON.parse(execFileSync(RESOLVE_BIN, [dir], { encoding: 'utf8', maxBuffer: 1e9, stdio: ['ignore', 'pipe', 'pipe'] }));
  if (!events || typeof events !== 'object') throw new Error('the engine resolved nothing');
}

const total = { songs: 0, edits: 0, refusals: 0, loopRecipe: 0, alsoIn44: 0, errors: 0 };
const alsoIn44: Record<string, number> = {};
const firstErrors: string[] = [];
for (const genre of genres) {
  for (const ts of METRES) {
    const row = { songs: 0, edits: 0, refusals: 0, loopRecipe: 0, alsoIn44: 0, errors: 0 };
    const loopRecipe = S.genreRecipe(genre)?.loops !== undefined;
    const refusals: Record<string, number> = {};
    const fail = (what: string, e: unknown) => {
      row.errors++;
      const msg = `${genre} ${ts} ${what}: ${e instanceof Error ? e.message.slice(0, 300) : String(e)}`;
      if (firstErrors.length < 40) firstErrors.push(msg);
    };
    const range = S.tempoRangeForGenre(genre);
    if (!range) throw new Error(`no tempo range for genre ${genre}`);
    for (let i = 0; i < perGenre; i++) {
      const rng = createRng(`metre-sweep:${genre}:${ts}:${i}`);
      const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rng.next() * xs.length)]!;
      const bpm = range.min + Math.floor(rng.next() * (range.max - range.min + 1));
      const key = pick(KEYS);
      const seed = `metre-sweep-${genre}-${ts}-${i}`;
      const label = `#${i} ${key} ${bpm}`;
      const dir = join(scratch, `${genre}-${ts.replace('/', '-')}`);
      let song: Song;
      // A recipe built on its loops makes no song in the metre: exactly its refusal, nothing written.
      if (loopRecipe) {
        try {
          orchestrate(freshParamsOfGenre({ genre, key, bpm, seed, timeSignature: ts, allowAnyMetre: true }));
          fail(`${label} fresh`, new Error('a loop recipe made a song in the metre'));
        } catch (e) {
          if (e instanceof Error && e.message === `selectInstruments: ${genre} is built on its four-four drum and tonal loops and makes no ${ts} songs`) row.loopRecipe++;
          else fail(`${label} fresh`, e);
        }
      }
      if (!loopRecipe) try {
        song = orchestrate(freshParamsOfGenre({ genre, key, bpm, seed, timeSignature: ts, ...(mode === 'others' ? { allowAnyMetre: true } : {}) }));
        row.songs++;
        const p = problems(song, ts);
        if (p.length > 0) fail(`${label} fresh`, new Error(p.slice(0, 3).join('; ')));
        resolveInEngine(song, dir);
      } catch (e) {
        fail(`${label} fresh`, e);
        continue;
      }
      if (!loopRecipe) {
      // The Studio's edits, one after another on the song.
      const sections = song.songStructure.map((s: { name: string }) => s.name);
      const withDrums = sections.filter((s: string) => song.arrangement[s]?.overrides?.['Drums'] !== undefined);
      const sung = song.songStructure.filter((s: { type: string }) => ['chorus', 'verse'].includes(s.type)).map((s: { type: string }) => s.type);
      const edits: [string, (s: Song) => Song][] = [
        ['write melody', (s) => writeMelody(s)],
        ...(sung.length > 0 ? [[`new melody ${sung[0]}`, (s: Song) => newMelody(s, pick(sung)).song] as [string, (s: Song) => Song]] : []),
        ...(withDrums.length > 0
          ? [[`drum pattern`, (s: Song) => setDrumPattern(s, { sections: [pick(withDrums)], pattern: pick(DRUM_PATTERN_CHOICES) })] as [string, (s: Song) => Song]]
          : []),
        [
          'set chords',
          (s) => {
            const sec = pick(sections);
            const bars = s.songStructure.find((x: { name: string }) => x.name === sec)!.bars.map((_: unknown, b: number) => [CHORDS[(b + i) % CHORDS.length]!]);
            return setSectionChords(s, [sec], bars);
          },
        ],
        [
          'new pattern',
          (s) => {
            const editable = Object.entries(trackOptions(s).tracks).filter(([, t]) => (t as { editable: boolean }).editable).map(([n]) => n);
            if (editable.length === 0) throw new Error('no editable track');
            return editTrack(s, { kind: 'newPattern', track: pick(editable) }).song;
          },
        ],
        ['add section', (s) => addSection(s, 'chorus', s.songStructure.length).song],
      ];
      for (const [what, edit] of edits) {
        try {
          const next = edit(song);
          row.edits++;
          const p = problems(next, ts);
          if (p.length > 0) fail(`${label} ${what}`, new Error(p.slice(0, 3).join('; ')));
          song = next;
        } catch (e) {
          if (e instanceof TrackEditError) {
            row.refusals++;
            const k = `${what}: ${(e as TrackEditErrorType).code}`;
            refusals[k] = (refusals[k] ?? 0) + 1;
          } else fail(`${label} ${what}`, e);
        }
      }
      try {
        resolveInEngine(song, dir);
      } catch (e) {
        fail(`${label} edited, in the engine`, e);
      }
      }
      // The empty song in the metre, then a section added (others only: the children's kinds are not offered empty).
      if (mode === 'others') {
        const emptyIn = (metre: string) => emptySong({ genre, key, bpm, seed: `${seed}-empty`, timeSignature: metre });
        try {
          const empty = emptyIn(ts);
          const p = problems(empty, ts);
          if (p.length > 0) fail(`${label} empty song`, new Error(p.join('; ')));
          const added = addSection(empty, 'verse', empty.songStructure.length).song;
          const q = problems(added, ts);
          if (q.length > 0) fail(`${label} empty song + section`, new Error(q.join('; ')));
          row.edits++;
        } catch (e) {
          const in44 = (() => {
            try {
              addSection(emptyIn('4/4'), 'verse', 1);
              return undefined;
            } catch (f) {
              return f instanceof Error ? f.message : String(f);
            }
          })();
          if (e instanceof Error && !(e instanceof TrackEditError) && in44 === e.message) {
            row.alsoIn44++;
            alsoIn44[`${genre}: empty song + section: ${e.message}`] = (alsoIn44[`${genre}: empty song + section: ${e.message}`] ?? 0) + 1;
          } else if (e instanceof TrackEditError) {
            row.refusals++;
            const k = `empty song + section: ${(e as TrackEditErrorType).code}`;
            refusals[k] = (refusals[k] ?? 0) + 1;
          } else fail(`${label} empty song`, e);
        }
      }
    }
    for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += row[k];
    console.log(`${genre} ${ts}: songs ${row.songs}, edits ${row.edits}, refusals ${row.refusals}${Object.keys(refusals).length ? ` (${Object.entries(refusals).map(([k, v]) => `${k} x${v}`).join('; ')})` : ''}${row.loopRecipe ? `, loop recipe refused ${row.loopRecipe}` : ''}${row.alsoIn44 ? `, failing in 4/4 too ${row.alsoIn44}` : ''}, errors ${row.errors}`);
  }
}
rmSync(scratch, { recursive: true, force: true });
console.log(`TOTAL ${mode}: ${JSON.stringify(total)}`);
if (Object.keys(alsoIn44).length > 0) console.log(`failing in 4/4 too (not metre failures):\n${Object.entries(alsoIn44).map(([k, v]) => `${k} x${v}`).join('\n')}`);
if (firstErrors.length > 0) console.log(`errors:\n${firstErrors.join('\n')}`);
process.exit(total.errors > 0 ? 1 : 0);

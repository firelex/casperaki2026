// Fresh songs of the genres with brass get it from the brass writer (docs/superpowers/specs/2026-12-09-brass-writer-
// design.md): Latin always, Schlager 3 songs in 4, Organic Vibes 1 in 5; a Staccato and a Legato track of one sound;
// never over the singer.
import type { Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { underHeldNote } from './helpers.js';

import { BRASS_WRITER_PARAM } from '../../src/arrangement-polish/brass-writer/index.js';
import { freshParamsOfGenre } from '../../src/context.js';
import { orchestrate } from '../../src/index.js';

const SEEDS = 40;
const songs = new Map<string, Song[]>();
const songsOf = (genre: string, bpm: number) => {
  if (!songs.has(genre)) songs.set(genre, Array.from({ length: SEEDS }, (_, i) => orchestrate(freshParamsOfGenre({ genre, key: 'C', bpm, seed: `bw-${i}` }))));
  return songs.get(genre)!;
};
const brassOf = (song: Song) => song.instrumentDefinitions.filter((d) => d.instrumentGroup === 'popBrass');
const hasBrass = (song: Song) => brassOf(song).length > 0;

/** Every brass note that sounds while a Vocal note does, as "section: brass s-e vs vocal s-e". */
function overlaps(song: Song): string[] {
  const out: string[] = [];
  for (const seg of song.songStructure) {
    const arr = song.arrangement[seg.name]!;
    const spans = (bars: readonly { notes?: Record<string, unknown[]> }[]) =>
      bars.flatMap((b, i) => Object.entries(b.notes ?? {}).flatMap(([k, evs]) => (evs as { duration?: number }[]).map((e) => [i * 4 + Number(k), i * 4 + Number(k) + (e.duration ?? 0)] as const)));
    const vocal = spans(arr.overrides['Vocal']?.bars ?? []);
    for (const d of brassOf(song)) {
      if (!arr.instruments[d.name]) continue;
      for (const [s, e] of spans(arr.overrides[d.name]?.bars ?? [])) for (const [vs, ve] of vocal) if (vs < e - 1e-9 && ve > s + 1e-9 && !underHeldNote(d.name, s, vs, ve)) out.push(`${seg.name}: ${d.name} ${s}-${e} vs vocal ${vs}-${ve}`);
    }
  }
  return out;
}

describe('fresh songs and the brass writer', () => {
  it('fresh Schlager, Latin and Organic Vibes songs carry the mark; Schlager no longer the brass answers one', () => {
    for (const genre of ['schlager', 'latin', 'organicVibes']) {
      const p = freshParamsOfGenre({ genre, key: 'C', bpm: 110, seed: 's' }).params;
      expect(p?.[BRASS_WRITER_PARAM], genre).toBe(true);
      expect(p?.['brassAnswers'], genre).toBeUndefined();
    }
    expect(freshParamsOfGenre({ genre: 'brightPop', key: 'C', bpm: 110, seed: 's' }).params?.[BRASS_WRITER_PARAM]).toBeUndefined();
  });

  it('every Latin song has brass', () => {
    expect(songsOf('latin', 100).every(hasBrass)).toBe(true);
  }, 120_000);

  it('about 3 Schlager songs in 4 have brass, about 1 Organic Vibes song in 5', () => {
    const schlager = songsOf('schlager', 120).filter(hasBrass).length / SEEDS;
    const organic = songsOf('organicVibes', 96).filter(hasBrass).length / SEEDS;
    expect(schlager).toBeGreaterThanOrEqual(0.6);
    expect(schlager).toBeLessThanOrEqual(0.9);
    expect(organic).toBeGreaterThanOrEqual(0.05);
    expect(organic).toBeLessThanOrEqual(0.4);
  }, 240_000);

  it("a song's brass is a Staccato PopBrass and the same sound's Legato PopBrass Long", () => {
    for (const song of [...songsOf('latin', 100), ...songsOf('schlager', 120)].filter(hasBrass)) {
      const [stabs, long] = [brassOf(song).find((d) => d.name === 'PopBrass'), brassOf(song).find((d) => d.name === 'PopBrass Long')];
      expect(stabs && long, song.instrumentDefinitions.map((d) => d.name).join(',')).toBeTruthy();
      expect(brassOf(song)).toHaveLength(2);
    }
  }, 240_000);

  it('every brass track plays somewhere', () => {
    for (const [genre, bpm] of [['latin', 100], ['schlager', 120], ['organicVibes', 96]] as const) {
      for (const song of songsOf(genre, bpm).filter(hasBrass)) {
        for (const d of brassOf(song)) expect(song.songStructure.some((s) => song.arrangement[s.name]!.instruments[d.name]), `${genre} ${d.name}`).toBe(true);
      }
    }
  }, 240_000);

  it('a song moved onto the brass writer ignores the brass its thin sections once switched on (the writer places brass)', () => {
    const song = songsOf('schlager', 120).find(hasBrass)!;
    const g = song.generator!.params as Record<string, unknown>;
    const inner = g['params'] as Record<string, unknown>;
    const recorded = [{ family: 'popBrass', fork: 'lane/PopBrass', kind: 'motion', lane: 'PopBrass', sectionType: 'outro', soundId: '0c1f362a009f624b' }];
    const params = { genre: String(g['genre']), key: String(g['key']), bpm: Number(g['bpm']), seed: String(song.generator!.seed), params: { ...inner, thinPartners: [...((inner['thinPartners'] as unknown[]) ?? []), ...recorded] } };
    const again = orchestrate(params);
    for (const seg of song.songStructure) for (const t of ['PopBrass', 'PopBrass Long']) expect(again.arrangement[seg.name]!.overrides[t]).toEqual(song.arrangement[seg.name]!.overrides[t]);
  }, 240_000);

  it('the brass never sounds while the singer sings (but a long figure under a held note\'s tail)', () => {
    for (const genre of ['latin', 'schlager', 'organicVibes'] as const) {
      for (const song of songsOf(genre, genre === 'latin' ? 100 : genre === 'schlager' ? 120 : 96).filter(hasBrass)) expect(overlaps(song)).toEqual([]);
    }
  }, 240_000);

  it('every section of a type plays the brass of its first one, without the notes its singer sings over', () => {
    let compared = 0;
    for (const genre of ['schlager', 'latin'] as const) {
      for (const song of songsOf(genre, genre === 'latin' ? 100 : 120).filter(hasBrass)) {
        const byType = new Map<string, string[]>();
        for (const seg of song.songStructure) byType.set(seg.name.replace(/\d+$/u, ''), [...(byType.get(seg.name.replace(/\d+$/u, '')) ?? []), seg.name]);
        for (const names of byType.values()) {
          const playing = names.filter((n) => song.arrangement[n]!.instruments['PopBrass']);
          if (playing.length < 2) continue;
          const [first, ...rest] = playing;
          for (const track of ['PopBrass', 'PopBrass Long']) {
            const hits = (name: string) => (song.arrangement[name]!.overrides[track]?.bars ?? []).flatMap((b, i) => Object.entries(b.notes ?? {}).map(([k, evs]) => `${i * 4 + Number(k)}x${(evs as unknown[]).length}`));
            const source = new Set(hits(first!));
            for (const name of rest) {
              if (song.songStructure.find((s) => s.name === name)!.bars.length !== song.songStructure.find((s) => s.name === first)!.bars.length) continue;
              compared++;
              for (const h of hits(name)) expect(source.has(h), `${genre} ${name} ${track} ${h} not in ${first}`).toBe(true);
            }
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(10);
  }, 240_000);

  it('the brass sits 2 dB lower in verses, pre-choruses, bridges and breaks than in choruses, intros and outros, set in every section it plays', () => {
    let checked = 0;
    for (const song of songsOf('schlager', 120).filter(hasBrass)) {
      for (const seg of song.songStructure) {
        const arr = song.arrangement[seg.name]!;
        for (const lane of ['PopBrass', 'PopBrass Long']) {
          if (!arr.instruments[lane]) continue;
          const volume = (arr.signalProcessors[lane] as { volume?: { value: number }[] } | undefined)?.volume;
          expect(volume, `${seg.name} ${lane}`).toBeDefined();
          const want = /^(verse|preChorus|bridge|break)/u.test(seg.name) ? -2 : 0;
          for (const p of volume!) expect(p.value, `${seg.name} ${lane}`).toBe(want);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
  }, 120_000);

  it('the brass plays: at least 3 Latin songs in 5 have brass notes in their choruses (a chorus sung without a breath gets none)', () => {
    const withNotes = songsOf('latin', 100).filter((song) => {
      const chorus = song.songStructure.find((s) => s.name.startsWith('chorus'))!;
      const arr = song.arrangement[chorus.name]!;
      expect(arr.instruments['PopBrass']).toBe(true);
      return [...(arr.overrides['PopBrass']?.bars ?? []), ...(arr.overrides['PopBrass Long']?.bars ?? [])].some((b) => Object.keys(b.notes ?? {}).length > 0);
    });
    expect(withNotes.length / SEEDS).toBeGreaterThanOrEqual(0.6);
  }, 120_000);
});


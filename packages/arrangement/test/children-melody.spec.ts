// The children's melody (docs/superpowers/specs/2026-12-18-children-genre-design.md, "Melody" and "Form"): a range of
// at most a ninth (14 semitones), at least 70% of the moves steps (up to 2 semitones) or repeated notes; every verse
// sings the verse tune; in action songs every 2-bar line of the repeated tune leaves its last 2 beats empty (the gap the
// accompaniment answers in).
import { describe, expect, it } from 'vitest';
import { CHILDREN_KINDS } from '@casperaki/song-schema';

import { freshGenerateParams, orchestrate, writeMelody } from '../src/index.js';
import { childrenMelodyOk, actionGapsOk } from '../src/vocals/catchy/children-rules.js';
import { precedentNotes } from '../src/vocals/catchy/measure.js';
import { loadPrecedentBank } from '../src/vocals/precedents.js';

const KEYS = ['C', 'G', 'F', 'D'];
const typeOf = (name: string) => name.replace(/[0-9]+$/u, '');
type Song = ReturnType<typeof orchestrate>;

const songs = CHILDREN_KINDS.flatMap((kind) => {
  const out: Song[] = [];
  for (let i = 0; out.length < 30; i++) {
    const song = orchestrate(freshGenerateParams({ genre: 'children', timeSignature: '4/4', key: KEYS[i % 4]!, bpm: 100, seed: `cm-${kind}-${i}` }));
    if (song.genre === kind) out.push(song);
    if (i > 600) throw new Error(`children melody: ${kind} not drawn 30 times in 600 seeds`);
  }
  return out;
});

const notesOf = (song: Song, name: string) =>
  (song.arrangement[name]?.overrides['Vocal']?.bars ?? [])
    .flatMap((b, i) => Object.entries(b.notes ?? {}).map(([at, n]) => ({ start: i * 4 + Number(at), ...(n![0] as { note: number; duration: number }) })))
    .sort((a, c) => a.start - c.start)
    .map((n) => ({ start: n.start, duration: n.duration, midi: n.note }));
const sung = (song: Song) => song.songStructure.filter((s) => typeOf(s.name) === 'verse' || typeOf(s.name) === 'chorus');
/** The repeated tune: the verse, or the chorus in a song of choruses only. */
const tuneType = (song: Song) => (sung(song).some((s) => typeOf(s.name) === 'verse') ? 'verse' : 'chorus');

/** The pitches of each 2-bar line with repeated notes run together (a split note is a note repeated, a merge the reverse). */
const linePitches = (notes: readonly { start: number; midi: number }[], bars: number) =>
  Array.from({ length: Math.ceil(bars / 2) }, (_, k) => notes.filter((n) => Math.max(0, n.start) >= k * 8 && Math.max(0, n.start) < (k + 1) * 8).map((n) => n.midi));
const runs = (xs: readonly number[]) => xs.filter((x, i) => i === 0 || x !== xs[i - 1]);

describe("children's melody rules", () => {
  it('rejects a range of 15 semitones', () => {
    const r = childrenMelodyOk([60, 62, 64, 65, 67, 69, 71, 72, 74, 75].map((midi) => ({ midi })).concat([{ midi: 60 }, { midi: 62 }, { midi: 64 }, { midi: 75 }]));
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/range/u);
  });

  it('rejects a line with 40% leaps', () => {
    // 10 moves: 4 leaps (a third or more), 6 steps or repeats
    const r = childrenMelodyOk([60, 64, 65, 69, 67, 64, 64, 65, 67, 64, 62].map((midi) => ({ midi })));
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/steps/u);
  });

  it("accepts Twinkle's first 8 bars (from the bank)", () => {
    const twinkle = loadPrecedentBank('real-children').find((p) => /Twinkle/u.test(String(p.properties.source.title ?? p.properties.name)));
    expect(twinkle).toBeDefined();
    const { notes } = precedentNotes(twinkle!);
    const first = notes.filter((n) => n.start < 32);
    expect(first.length).toBeGreaterThan(20);
    expect(childrenMelodyOk(first)).toEqual({ ok: true });
  });

  it('every sung section of 30 fresh songs of each kind passes the rules', () => {
    let checked = 0;
    for (const song of songs) {
      for (const s of sung(song)) {
        const r = childrenMelodyOk(notesOf(song, s.name));
        expect(r, `${song.genre} ${song.generator.params.seed} ${s.name}: ${r.why ?? ''}`).toEqual({ ok: true });
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(200);
  });

  it('every repeat of the tune sings the pitches of the first, up to two split or merged notes per line', () => {
    for (const song of songs) {
      const type = tuneType(song);
      const ofType = sung(song).filter((s) => typeOf(s.name) === type);
      const first = linePitches(notesOf(song, ofType[0]!.name), ofType[0]!.bars.length);
      for (const s of ofType.slice(1)) {
        const lines = linePitches(notesOf(song, s.name), s.bars.length);
        lines.forEach((line, k) => {
          const own = first[k % first.length]!;
          expect(runs(line), `${song.genre} ${song.generator.params.seed} ${s.name} line ${k + 1}`).toEqual(runs(own));
          expect(Math.abs(line.length - own.length), `${song.genre} ${song.generator.params.seed} ${s.name} line ${k + 1}`).toBeLessThanOrEqual(2);
        });
      }
    }
  });

  it('action songs: every 2-bar line of the tune ends at least 2 beats before the next line starts', () => {
    let lines = 0;
    for (const song of songs.filter((s) => s.genre === 'childrenAction')) {
      const type = tuneType(song);
      for (const s of sung(song).filter((x) => typeOf(x.name) === type)) {
        const notes = notesOf(song, s.name);
        const r = actionGapsOk(notes, s.bars.length);
        expect(r, `${song.generator.params.seed} ${s.name}: ${r.why ?? ''}`).toEqual({ ok: true });
        lines += Math.ceil(s.bars.length / 2);
      }
    }
    expect(lines).toBeGreaterThan(60);
  });

  it('a new melody for the tune of an action song keeps the rules and the gaps', () => {
    for (const song of songs.filter((s) => s.genre === 'childrenAction').slice(0, 4)) {
      const type = tuneType(song);
      const shown = writeMelody(song);
      const again = writeMelody(shown, [type]);
      expect(again.genre).toBe('childrenAction');
      const first = sung(again).find((s) => typeOf(s.name) === type)!;
      expect(notesOf(again, first.name)).not.toEqual(notesOf(shown, first.name));
      for (const s of sung(again)) {
        expect(childrenMelodyOk(notesOf(again, s.name)), s.name).toEqual({ ok: true });
        if (typeOf(s.name) === type) expect(actionGapsOk(notesOf(again, s.name), s.bars.length), s.name).toEqual({ ok: true });
      }
    }
  });
});

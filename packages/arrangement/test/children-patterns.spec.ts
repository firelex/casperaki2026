// The children's genre's own patterns (docs/superpowers/specs/2026-12-18-children-genre-design.md, "Action gaps",
// "Sounds and tracks"): gentle drums (action: kick, snare or clap, shaker, a closed hat at most; listening: shaker and
// clap only; wind-down: none) and the Orchestral track answering the singer in the gaps between sung lines, never
// under a sung note. In action songs every gap of 2 beats or more between sung notes is filled (never silence).
import { describe, expect, it } from 'vitest';
import { parseChord } from '@casperaki/music-theory';

import { freshGenerateParams, generatorContext, newMelody, orchestrate, setLyricLines, sungSections } from '../src/index.js';
import { generateAnsweringLine } from '../src/patterns/answering-lines.js';

const KEYS = ['C', 'G', 'F', 'D'];
const PER_KIND = 20;
const byKind = new Map<string, ReturnType<typeof orchestrate>[]>();
for (let i = 0; byKind.size < 3 || [...byKind.values()].some((s) => s.length < PER_KIND); i++) {
  const song = orchestrate(freshGenerateParams({ genre: 'children', key: KEYS[i % 4]!, bpm: 100, seed: `chp-${i}` }));
  const list = byKind.get(song.genre) ?? [];
  if (list.length < PER_KIND) list.push(song);
  byKind.set(song.genre, list);
  if (i > 300) throw new Error(`children songs: a kind was not drawn ${PER_KIND} times in 300 seeds`);
}
type Song = ReturnType<typeof orchestrate>;
type Ev = { type?: string; note?: unknown; duration?: number; chord?: string; distanceFromMiddleC?: number };

const KICK = 36, SNARE = 38, CLAP = 39, HAT = 42, SHAKER = 70;

/** Every event of a track in the song, at its beat from the song's start. */
function events(song: Song, track: string): { at: number; e: Ev }[] {
  const out: { at: number; e: Ev }[] = [];
  let start = 0;
  for (const s of song.songStructure) {
    const bars = (song.arrangement[s.name]!.overrides[track] as { bars?: { notes?: Record<string, Ev[]> }[] } | undefined)?.bars ?? [];
    bars.forEach((bar, b) => {
      for (const [key, evs] of Object.entries(bar.notes ?? {})) for (const e of evs ?? []) out.push({ at: start + b * 4 + Number.parseFloat(key), e });
    });
    start += s.bars.length * 4;
  }
  return out.sort((x, y) => x.at - y.at);
}

const VOCAL_TRACKS = ['Vocal', 'Backing vocals 1', 'Backing vocals 2'];
const sung = (song: Song) => VOCAL_TRACKS.flatMap((t) => events(song, t)).map(({ at, e }) => [at, at + (e.duration ?? 0)] as const).sort((x, y) => x[0] - y[0]);
const drumMidis = (song: Song) => new Set(events(song, 'Drums').map(({ e }) => e.note as number));
const fillCount = (song: Song) => song.songStructure.reduce((n, s) => n + Object.keys(song.arrangement[s.name]!.fills ?? {}).length, 0);
const EPS = 1e-6;

describe("children's patterns", () => {
  it('action songs: drums play only kick, snare, clap, shaker and closed hat, no fills', () => {
    for (const song of byKind.get('childrenAction')!) {
      const midis = drumMidis(song);
      expect(midis.size, String(song.generator?.seed)).toBeGreaterThan(0);
      expect([...midis].filter((m) => ![KICK, SNARE, CLAP, SHAKER, HAT].includes(m)), String(song.generator?.seed)).toEqual([]);
      expect(fillCount(song), String(song.generator?.seed)).toBe(0);
    }
  });

  it('listening songs: drums play only shaker and clap, no fills', () => {
    for (const song of byKind.get('childrenListening')!) {
      const midis = drumMidis(song);
      expect(midis.size, String(song.generator?.seed)).toBeGreaterThan(0);
      expect([...midis].filter((m) => ![CLAP, SHAKER].includes(m)), String(song.generator?.seed)).toEqual([]);
      expect(fillCount(song), String(song.generator?.seed)).toBe(0);
    }
  });

  it('wind-down songs: no drums at all', () => {
    for (const song of byKind.get('childrenWindDown')!) {
      expect(drumMidis(song).size, String(song.generator?.seed)).toBe(0);
      expect(fillCount(song), String(song.generator?.seed)).toBe(0);
    }
  });

  it('action songs: every gap of 2 beats or more between sung notes has an orchestral answer or a clap or shaker', () => {
    let gaps = 0;
    for (const song of byKind.get('childrenAction')!) {
      const spans = sung(song);
      const fillers = [
        ...events(song, 'Orchestral').map(({ at }) => at),
        ...events(song, 'Drums').filter(({ e }) => e.note === CLAP || e.note === SHAKER).map(({ at }) => at),
      ];
      let end = spans[0]![1];
      for (const [s, e] of spans.slice(1)) {
        if (s - end >= 2 - EPS) {
          gaps++;
          const from = end;
          expect(fillers.some((at) => at >= from - EPS && at < s - EPS), `${String(song.generator?.seed)}: silent gap at beats ${from}-${s}`).toBe(true);
        }
        end = Math.max(end, e);
      }
    }
    expect(gaps).toBeGreaterThan(PER_KIND * 4);
  });

  it('the orchestral track answers: it never plays under a sung note, and it plays in every kind', () => {
    for (const [kind, songs] of byKind) {
      let notes = 0;
      for (const song of songs) {
        const spans = sung(song);
        for (const { at, e } of events(song, 'Orchestral')) {
          notes++;
          const end = at + (e.duration ?? 0);
          const under = spans.find(([s, z]) => at < z - EPS && end > s + EPS);
          expect(under, `${String(song.generator?.seed)} (${kind}): orchestral note at beat ${at}-${end} under a sung note at ${under?.[0]}-${under?.[1]}`).toBeUndefined();
        }
      }
      expect(notes, kind).toBeGreaterThan(songs.length * 8);
    }
  });

  it('a new melody moves the answers with it: still never under a sung note', () => {
    let edited = 0;
    for (const song of [...byKind.values()].flatMap((songs) => songs.slice(0, 3))) {
      const type = song.songStructure.some((s) => s.name.startsWith('verse')) ? 'verse' : 'chorus';
      const next = newMelody(song, type).song;
      edited++;
      const spans = sung(next);
      for (const { at, e } of events(next, 'Orchestral')) {
        const end = at + (e.duration ?? 0);
        expect(spans.find(([s, z]) => at < z - EPS && end > s + EPS), `${String(song.generator?.seed)} after a new ${type} melody: orchestral note at ${at}`).toBeUndefined();
      }
    }
    expect(edited).toBe(9);
  });

  it('new words that recut the rhythm move the answers with them', () => {
    let edited = 0;
    for (const song of byKind.get('childrenAction')!.slice(0, 4)) {
      const section = sungSections(song).find((s) => s.lines.length >= 2);
      if (!section) continue;
      // Lines of other lengths than the notes': the rhythm is recut under the words.
      const next = setLyricLines(song, section.name, section.lines.map((_, i) => (i % 2 === 0 ? 'clap your hands and stamp your feet and turn around' : 'jump')));
      edited++;
      const spans = sung(next);
      for (const { at, e } of events(next, 'Orchestral')) {
        const end = at + (e.duration ?? 0);
        expect(spans.find(([s, z]) => at < z - EPS && end > s + EPS), `${String(song.generator?.seed)} after new words in ${section.name}: orchestral note at ${at}`).toBeUndefined();
      }
    }
    expect(edited).toBeGreaterThan(2);
  });
});

describe('generateAnsweringLine', () => {
  const ctx = generatorContext(freshGenerateParams({ genre: 'children', key: 'C', bpm: 100, seed: 'answer-1' }));
  const bars = (n: number) => Array.from({ length: n }, () => ({ chords: ['C', 'C', 'G', 'G'] }));
  const segment = { name: 'verse1', bars: bars(8) };

  it('2 or 3 chord tones in each gap of 2 beats or more, none in shorter gaps', () => {
    // Sung: beats 0-6 (a 2-beat gap to 8), 8-15 (a 1-beat gap), 16-30 (a 2-beat gap to the end at 32).
    const pattern = generateAnsweringLine(ctx, segment, [[0, 6], [8, 15], [16, 30]]);
    const notes = pattern.bars.flatMap((bar, b) => Object.entries(bar.notes).flatMap(([k, evs]) => (evs ?? []).map((e) => ({ at: b * 4 + Number.parseFloat(k), e: e as Ev }))));
    const inGap = (a: number, z: number) => notes.filter((n) => n.at >= a && n.at + (n.e.duration ?? 0) <= z + EPS);
    expect(inGap(6, 8).length).toBeGreaterThanOrEqual(2);
    expect(inGap(6, 8).length).toBeLessThanOrEqual(3);
    expect(inGap(30, 32).length).toBeGreaterThanOrEqual(2);
    expect(inGap(30, 32).length).toBeLessThanOrEqual(3);
    expect(inGap(6, 8).length + inGap(30, 32).length).toBe(notes.length);
    for (const { at, e } of notes) {
      expect(e.type).toBe('noteRelative');
      const chord = parseChord(e.chord!);
      const pc = ((60 + e.distanceFromMiddleC! - chord.root) % 12 + 12) % 12;
      expect(chord.intervals.map((i) => i % 12), `beat ${at}`).toContain(pc);
    }
  });

  it('a section nobody sings in answers in every bar', () => {
    const pattern = generateAnsweringLine(ctx, { name: 'intro1', bars: bars(2) }, []);
    for (const bar of pattern.bars) {
      const n = Object.values(bar.notes).flat().length;
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThanOrEqual(3);
    }
  });

  it('throws for any genre but the children’s', () => {
    const pop = generatorContext(freshGenerateParams({ genre: 'organicVibes', key: 'C', bpm: 100, seed: 'answer-2' }));
    expect(() => generateAnsweringLine(pop, segment, [])).toThrow(/children/u);
  });
});

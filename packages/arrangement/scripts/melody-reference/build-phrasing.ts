// Writes data/vocals/phrasing.json (src/vocals/catchy/phrasing-habits.ts): how the precedents' notes sit on their
// chords, how they leap and how their rhythms go, with each precedent's tempo. From the sections hooktheory.py wrote to
// <work> (Dr. Luke's for Catchy hook, each style's own), the Schlager bank and the genres' rhythm banks. Numbers only:
// songs are numbered, never named.
//   pnpm -C packages/arrangement exec tsx scripts/melody-reference/build-phrasing.ts <work>
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SUNG_TYPES, type SungType } from '../../src/vocals/catchy/habits.js';
import { ENDING_DEGREES, lineEndings, measureRhythm, NOTE_KINDS, noteKind, pitchMoves, precedentNotes, type ChordShape, type EndingDegree, type NoteKind } from '../../src/vocals/catchy/measure.js';
import { PITCH_SOURCES, type PitchSource } from '../../src/vocals/catchy/phrasing-habits.js';
import { loadPrecedentBank } from '../../src/vocals/precedents.js';
import { schlagerSections, type StyleSection } from './schlager.js';

/** With fewer notes, a section type learns from all the source's sections. */
const MIN_NOTES = 40;
const RHYTHM_BANKS = ['drLuke', 'schlager', 'limitedRange', 'rhythmic-ballad', 'rhythmic-dance', 'rhythmic-latin', 'rhythmic-organicVibes', 'rhythmic-urban', 'real-children'] as const;

const work = process.argv[2];
if (!work) throw new Error('build-phrasing needs the folder hooktheory.py wrote to');
const read = (file: string) => JSON.parse(readFileSync(join(work, file), 'utf8')) as StyleSection[];
const sections: StyleSection[] = [...read('luke-notes.json').map((s) => ({ ...s, style: 'catchyHook' })), ...read('style-notes.json'), ...schlagerSections()];

interface Kinded { readonly kind: NoteKind; readonly degree: EndingDegree }
let unchorded = 0;
/** The chords of a section by beat; undefined between annotated chords. */
const chordsOf = (s: StyleSection) => (beat: number): ChordShape | undefined => s.chords.find((c) => c.start <= beat && beat < c.end);
function kinded(s: StyleSection, pick: (sorted: StyleSection['notes']) => { index: number; last?: boolean }[]): (Kinded & { last: boolean })[] {
  const sorted = [...s.notes].sort((a, b) => a.start - b.start);
  const at = chordsOf(s);
  const majorTonic = s.minor ? (s.tonic + 3) % 12 : s.tonic;
  return pick(sorted).flatMap(({ index, last }) => {
    const n = sorted[index]!;
    // Every beat the kind reads must have a chord: the note's, those while it sounds, and the next note's.
    const beats = [...Array.from({ length: Math.ceil(Math.max(n.duration, 1) / 0.5) + 1 }, (_, k) => n.start + 0.5 * k), sorted[index + 1]?.start ?? n.start];
    for (const b of beats) {
      if (!at(Math.min(b, s.bars * 4 - 0.01))) {
        unchorded++;
        return [];
      }
    }
    return [{ ...noteKind(sorted, index, (b) => at(Math.min(b, s.bars * 4 - 0.01))!, majorTonic), last: last ?? false }];
  });
}
const endingsOf = (s: StyleSection) => kinded(s, (sorted) => {
  const ends = lineEndings(sorted, s.bars);
  return ends.map((e, i) => ({ index: e.index, last: i === ends.length - 1 }));
});
// Held notes inside lines: the line endings are counted apart (endingsOf), and drawn apart.
const heldOf = (s: StyleSection) => kinded(s, (sorted) => {
  const ends = new Set(lineEndings(sorted, s.bars).map((e) => e.index));
  return sorted.flatMap((n, index) => (n.duration >= 1 && !ends.has(index) ? [{ index }] : []));
});

const round = (x: number) => Math.round(x * 10000) / 10000;
/** Shares rounded, the largest taking the rounding so they sum to 1. */
function shares<K extends string>(keys: readonly K[], values: readonly K[]): Record<K, number> {
  if (values.length === 0) throw new Error('build-phrasing: nothing to share');
  const out = Object.fromEntries(keys.map((k) => [k, round(values.filter((v) => v === k).length / values.length)])) as Record<K, number>;
  const top = keys.reduce((a, k) => (out[k] > out[a] ? k : a));
  out[top] = round(out[top] + 1 - keys.reduce((a, k) => a + out[k], 0));
  return out;
}
const sharesOf = (xs: readonly Kinded[]) => ({ kind: shares(NOTE_KINDS, xs.map((x) => x.kind)), degree: shares(ENDING_DEGREES, xs.map((x) => x.degree)) });

function byType<T extends Kinded>(own: readonly StyleSection[], of: (s: StyleSection) => T[], make: (xs: T[], from: 'own' | 'all') => object) {
  return Object.fromEntries(
    SUNG_TYPES.map((type: SungType) => {
      const ofType = own.filter((s) => s.type === type).flatMap(of);
      const enough = type !== 'bridge' && ofType.length >= MIN_NOTES;
      const xs = enough ? ofType : own.flatMap(of);
      return [type, { ...make(xs, enough ? 'own' : 'all'), n: xs.length }];
    }),
  );
}

const pitch = Object.fromEntries(
  PITCH_SOURCES.map((source: PitchSource) => {
    const own = sections.filter((s) => s.style === source);
    if (own.length === 0) throw new Error(`build-phrasing: no sections for ${source}`);
    const moves = own.map((s) => pitchMoves(s.notes));
    const steps = moves.reduce((a, m) => a.map((x, i) => x + m.steps[i]!), Array.from({ length: 14 }, () => 0));
    const total = steps.reduce((a, x) => a + x, 0);
    const leaps = moves.reduce((a, m) => a + m.leaps, 0);
    const sum = (k: 'offBeat' | 'turnBack' | 'jumpBack') => round(moves.reduce((a, m) => a + m[k], 0) / leaps);
    return [
      source,
      {
        endings: byType(own, endingsOf, (xs, from) => ({ last: sharesOf(xs.filter((x) => x.last)), other: sharesOf(xs.filter((x) => !x.last)), from })),
        held: byType(own, heldOf, (xs, from) => ({ kind: shares(NOTE_KINDS, xs.map((x) => x.kind)), from })),
        steps: steps.map((x) => round(x / total)),
        leaps: { offBeat: sum('offBeat'), turnBack: sum('turnBack'), jumpBack: sum('jumpBack'), n: leaps },
      },
    ];
  }),
);

// Rhythm: one row per precedent section, its song numbered within its source.
const rows = (list: { song: string; bpm: number; notes: StyleSection['notes']; bars: number }[]) => {
  const ids = [...new Set(list.map((x) => x.song))];
  return list.map((x) => ({ song: ids.indexOf(x.song), bpm: round(x.bpm), measures: Object.fromEntries(Object.entries(measureRhythm(x.notes, x.bars)).map(([k, v]) => [k, round(v)])) }));
};
const rhythm: Record<string, unknown> = {};
for (const source of PITCH_SOURCES.filter((s) => s !== 'catchyHook' && s !== 'schlager')) rhythm[source] = rows(sections.filter((s) => s.style === source));
for (const bank of RHYTHM_BANKS) {
  rhythm[bank] = rows(loadPrecedentBank(bank).map((p) => {
    const bpm = Number(p.properties.tempo);
    if (!Number.isFinite(bpm) || bpm <= 0) throw new Error(`build-phrasing: ${bank}/${p.id} has no tempo`);
    return { song: String(p.properties.name), bpm, ...precedentNotes(p) };
  }));
}
// The Schlager style's rhythm source is the Schlager bank itself (the same id).

writeFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'vocals', 'phrasing.json'), `${JSON.stringify({ pitch, rhythm })}\n`);

// A summary for the docs.
const pct = (x: number) => `${Math.round(x * 100)}%`.padStart(4);
console.log(`(${unchorded} notes without a chord under them left out)`);
for (const [source, p] of Object.entries(pitch) as [string, { endings: Record<string, { last: { kind: Record<string, number> }; from: string; n: number }>; held: Record<string, { kind: Record<string, number> }>; steps: number[]; leaps: Record<string, number> }][]) {
  const row = (k: Record<string, number>) => NOTE_KINDS.map((x) => `${x} ${pct(k[x]!)}`).join(' ');
  console.log(`${source}\n  chorus, last line: ${row(p.endings['chorus']!.last.kind)} (${p.endings['chorus']!.from})\n  held notes, verse:  ${row(p.held['verse']!.kind)}\n  leaps ${pct(p.steps.slice(6).reduce((a, x) => a + x, 0))} of steps: off the beat ${pct(p.leaps['offBeat']!)}, turning back by step ${pct(p.leaps['turnBack']!)}, jumping back ${pct(p.leaps['jumpBack']!)}`);
}
for (const [source, r] of Object.entries(rhythm) as [string, { bpm: number; measures: Record<string, number> }[]][]) {
  const m = (k: string) => r.reduce((a, x) => a + x.measures[k]!, 0) / r.length;
  console.log(`rhythm ${source.padEnd(22)} ${String(r.length).padStart(3)} sections, ${Math.round(Math.min(...r.map((x) => x.bpm)))}-${Math.round(Math.max(...r.map((x) => x.bpm)))} bpm: eighths ${pct(m('eighths'))}, runs ${pct(m('eighthRuns'))}, dotted ${pct(m('dotted'))}, held ${pct(m('held'))}, sixteenths ${pct(m('sixteenths'))}, notes/bar ${m('notesPerBar').toFixed(1)}`);
}

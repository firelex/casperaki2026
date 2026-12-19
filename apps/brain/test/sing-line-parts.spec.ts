// A lines re-sing keeps one lyric line of a sung line and sings the other (owner 2026-12-13: re-singing "If I was
// boss we'd have more fun" re-sang "I'd bring my teddy to the office" too, sung with it as one line).
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { currentLines, currentParts, LEAD_REST_SEC, lineCanonical, lyricLineStartsOf, partStates, sectionCanonicalForLines, staleLineSilences, withLineParts, type AIArtifact, type Song } from '@casperaki/song-schema';
import { applyLyricsFirst, orchestrate } from '@casperaki/arrangement';

import { planLines, LinesRefusal } from '../src/sing/plan.js';
import { sungLinesOf } from '../src/sing/singTask.js';

const PARAMS = { genre: 'schlager', key: 'C', bpm: 120, seed: 'lines', params: { catchyMelodies: true } } as const;
const LYRICS = {
  verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
  chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
};
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const SEG = 'verse1';

type Ev = { type?: string; note: number; duration: number };
function edited(song: Song, edit: (events: { start: number; e: Ev }[]) => { start: number; e: Ev }[]): Song {
  const copy = structuredClone(song);
  const lane = copy.arrangement[SEG]!.overrides['Vocal']! as unknown as { bars: { notes?: Record<string, Ev[]> }[] };
  const events = lane.bars.flatMap((b, bi) => Object.entries(b.notes ?? {}).flatMap(([k, evs]) => evs.filter((e) => e.type === 'vocalNote').map((e) => ({ start: bi * 4 + Number.parseFloat(k), e }))));
  lane.bars.forEach((b) => {
    for (const k of Object.keys(b.notes ?? {})) b.notes![k] = b.notes![k]!.filter((e) => e.type !== 'vocalNote');
  });
  for (const { start, e } of edit(events.sort((a, b) => a.start - b.start))) {
    const bar = lane.bars[Math.floor(start / 4)]!;
    bar.notes ??= {};
    (bar.notes[String(start % 4)] ??= []).push(e);
  }
  return copy;
}

// The verse's second lyric line follows the first after half a beat (its last note held on): sung as one line of two parts.
const written = applyLyricsFirst(orchestrate(PARAMS), LYRICS);
const lyric2 = lyricLineStartsOf(written, SEG).find((b) => b > 4 && b < 16)!;
const held = currentLines(written, SEG).filter((l) => l.endBeat < lyric2).at(-1)!.notes.at(-1)!;
const base = edited(written, (evs) => evs.map((x) => (x.start === held.start ? { ...x, e: { ...x.e, duration: lyric2 - 0.5 - x.start } } : x)));

/** The take as sung on `song`, its lines' parts recorded (`parts` false: sung before parts were recorded). */
function takeOf(song: Song, parts = true): AIArtifact {
  const own = currentParts(song, SEG);
  const lines = currentLines(song, SEG).map((l, index) => ({
    index, startBeat: l.startBeat, endBeat: l.endBeat, fingerprint: sha(lineCanonical(l.notes)), fitTo: l.fitTo,
    uri: `vocal-take:${'a'.repeat(64)}.wav`, sha256: 'a'.repeat(64), startSample: 1000 * index, sampleRate: 24000,
    ...(parts ? { parts: own.filter((p) => p.line === index).map((p) => ({ startBeat: p.startBeat, endBeat: p.endBeat, fingerprint: sha(lineCanonical(p.notes)), fitTo: p.fitTo })) } : {}),
  }));
  const take = {
    id: 't', kind: 'soulx-vocal', modelId: 'm', modelVersion: '1', output: { uri: 'x', sha256: 'b'.repeat(64) },
    attachedTo: { scope: 'segment', segment: SEG, instrument: 'Vocal' },
    conditioning: { hashes: [sha(sectionCanonicalForLines(song, SEG, 'Vocal'))] }, lines, gainDb: 0, singerId: 's1',
  } as unknown as AIArtifact;
  return take;
}
const withTake = (song: Song, take: AIArtifact): Song => ({ ...song, aiArtifacts: [...song.aiArtifacts.filter((a) => !(a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === SEG)), take] });
const raise = (song: Song, at: number) => edited(song, (evs) => evs.map((x) => (x.start === at ? { ...x, e: { ...x.e, note: x.e.note + 2 } } : x)));

describe('re-singing a lyric line of a sung line', () => {
  const parts = currentParts(base, SEG);
  const k = parts.findIndex((p) => p.startBeat === lyric2);
  const line = parts[k]!.line;
  const first = parts[k - 1]!;

  it('the line has two parts, the second starting the lyric line', () => {
    expect(first.line).toBe(line);
    expect(parts[k]!.startBeat - first.endBeat).toBeCloseTo(0.5);
  });

  it('sings the whole line and keeps the first part between the line start and a cut in the rest', () => {
    const take = takeOf(base);
    const song = withTake(raise(base, lyric2), take);
    const plan = planLines(song, [{ section: SEG, indexes: [k] }], 's1');
    const lines = plan.sections.find((s) => s.segment === SEG)!.lines!;
    expect(lines.sing).toEqual([line]);
    expect(lines.kept.map((x) => x.index)).not.toContain(line);
    expect(lines.parts).toEqual([
      { index: line, startBeat: first.startBeat, endBeat: first.endBeat, from: take.lines![line], fitTo: first.fitTo, cutBefore: null, cutAfter: [first.endBeat, lyric2] },
    ]);
    expect(plan.resung.filter((r) => r.segment === SEG)).toEqual([{ segment: SEG, startBeat: lyric2, endBeat: parts[k]!.endBeat }]);
    // what the take records: the line with both parts, the kept one with the room it was sung with
    const recorded = sungLinesOf('4/4', plan.sections.find((s) => s.segment === SEG)!, lyricLineStartsOf(song, SEG))[line]!;
    expect(recorded.parts.map((p) => [p.startBeat, p.endBeat])).toEqual([[first.startBeat, first.endBeat], [lyric2, parts[k]!.endBeat]]);
  });

  it('a changed part left out is refused; a take sung before parts were recorded sings the whole line', () => {
    const changedBoth = withTake(raise(raise(base, lyric2), first.notes[0]!.start), takeOf(base));
    expect(() => planLines(changedBoth, [{ section: SEG, indexes: [k] }], 's1')).toThrow(LinesRefusal);
    const old = withTake(raise(base, lyric2), takeOf(base, false));
    expect(() => planLines(old, [{ section: SEG, indexes: [k] }], 's1')).toThrow(LinesRefusal);
    const plan = planLines(old, [{ section: SEG, indexes: [k - 1, k] }], 's1');
    expect(plan.sections.find((s) => s.segment === SEG)!.lines!.parts).toEqual([]);
  });
});

// Owner 2026-12-13: on a take sung before parts were recorded, shortening a note of "I said please relax" put "He walked
// in frowning", sung with it as one line, out of date too.
describe('a take sung before parts were recorded', () => {
  const parts = currentParts(base, SEG);
  const k = parts.findIndex((p) => p.startBeat === lyric2);
  const first = parts[k - 1]!;
  const takeOfSong = (song: Song) => song.aiArtifacts.find((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === SEG)!;

  it('gets its parts while its lines still match, as a take sung now records them', () => {
    const song = withLineParts(withTake(base, takeOf(base, false)));
    expect(takeOfSong(song).lines).toEqual(takeOf(base).lines);
  });

  it('leaves a line that no longer matches, and a song with nothing to add, as they are', () => {
    const old = withTake(raise(base, lyric2), takeOf(base, false));
    const line = parts[k]!.line;
    expect(takeOfSong(withLineParts(old)).lines![line]!.parts).toBeUndefined();
    const done = withTake(base, takeOf(base));
    expect(withLineParts(done)).toBe(done);
  });

  it('after it, an edit to one lyric line keeps the other: it is not out of date and keeps playing', () => {
    const song = raise(withLineParts(withTake(base, takeOf(base, false))), lyric2);
    const take = takeOfSong(song);
    const states = partStates(song, take);
    expect(states.find((p) => p.startBeat === first.startBeat)!.from).toBeDefined();
    expect(states.find((p) => p.startBeat === lyric2)!.from).toBeUndefined();
    // silent from where the kept part's room ends (the next lyric line's first note), not from the line's start
    const beat = 60 / song.bpm;
    const silent = staleLineSilences(song, take);
    expect(silent).toHaveLength(1);
    expect(silent[0]!.startSec).toBeCloseTo(lyric2 * beat);
    // without parts the whole line is silent, from its first note (or the rest before it)
    const old = withTake(raise(base, lyric2), takeOf(base, false));
    expect(staleLineSilences(old, takeOfSong(old))[0]!.startSec).toBeGreaterThanOrEqual(first.startBeat * beat - LEAD_REST_SEC - 1e-9);
    expect(staleLineSilences(old, takeOfSong(old))[0]!.startSec).toBeLessThanOrEqual(first.startBeat * beat + 1e-9);
  });
});

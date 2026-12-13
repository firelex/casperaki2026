// Which lines of a sung take are out of date (song-schema line-takes.ts); here because the test song needs orchestrate.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { currentLines, currentParts, isTakeFresh, lyricLineStartsOf, partStates, leadSungNotes, lineCanonical, lineFingerprint, sectionCanonicalForLines, sectionFingerprintForLines, restAfterOf, staleLines, takeSections, vocalTakeFingerprint, type AIArtifact, type Song } from '@casperaki/song-schema';

import { applyLyricsFirst, applySungVocals, orchestrate, type SungTake } from '../src/index.js';

const PARAMS = { genre: 'schlager', key: 'C', bpm: 120, seed: 'lines', params: { catchyMelodies: true } } as const;
const LYRICS = {
  verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
  chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
};
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const written = applyLyricsFirst(orchestrate(PARAMS), LYRICS);
const SEG = written.songStructure.find((s) => s.name.startsWith('verse'))!.name;

function takeOf(song: Song): AIArtifact {
  const lines = currentLines(song, SEG).map((l, index) => ({
    index, startBeat: l.startBeat, endBeat: l.endBeat, fingerprint: sha(lineCanonical(l.notes)), fitTo: l.fitTo,
    uri: `vocal-take:${'a'.repeat(64)}.flac`, sha256: 'a'.repeat(64), startSample: 0, sampleRate: 24000,
  }));
  return {
    id: 't', kind: 'soulx-vocal', modelId: 'm', modelVersion: '1', output: { uri: 'x', sha256: 'b'.repeat(64) },
    attachedTo: { scope: 'segment', segment: SEG, instrument: 'Vocal' },
    conditioning: { hashes: [sha(sectionCanonicalForLines(song, SEG, 'Vocal'))] }, lines, gainDb: 0, singerId: 's1',
  } as unknown as AIArtifact;
}

type Ev = { type?: string; note: number; duration: number; fullWord?: string };
/** A copy of the song with the lead's vocal events of SEG changed by `edit` (events with their beat from the section start). */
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

describe('staleLines', () => {
  const take = takeOf(written);
  const lines = currentLines(written, SEG);
  it('has several lines to work with', () => {
    expect(lines.length).toBeGreaterThanOrEqual(3);
    expect(staleLines(written, take).stale).toEqual([]);
    expect(isTakeFresh(written, take)).toBe(true);
  });

  it('a pitch change greys only its line', () => {
    const l1 = lines[1]!;
    const song = edited(written, (evs) => evs.map((x) => (x.start === l1.notes[0]!.start ? { ...x, e: { ...x.e, note: x.e.note + 2 } } : x)));
    const r = staleLines(song, take);
    expect(r.stale).toEqual([{ startBeat: l1.startBeat, endBeat: l1.endBeat }]);
    expect(r.fresh.length).toBe(lines.length - 1);
    expect(isTakeFresh(song, take)).toBe(true);
  });

  it("moving the next line's first note later leaves the line before fresh (more room)", () => {
    const first = lines[2]!.notes[0]!;
    const song = edited(written, (evs) => evs.map((x) => (x.start === first.start ? { start: x.start + 0.5, e: { ...x.e, duration: x.e.duration - 0.5 } } : x)));
    const r = staleLines(song, take);
    expect(r.stale.map((s) => s.startBeat)).toEqual([first.start + 0.5]);
  });

  it("moving the next line's first note earlier, into the room the line before was sung in, greys that line too", () => {
    // a line starting after a rest of at least 1.5 beats, moved to 1.25 beats after the line before: still a line of
    // its own (a rest of a beat or more), but inside the coda and breath the line before was sung with (roomStillFits)
    const k = lines.findIndex((l, i) => i > 0 && l.notes[0]!.start - lines[i - 1]!.endBeat >= 1.5);
    expect(k).toBeGreaterThan(0);
    const first = lines[k]!.notes[0]!;
    const to = lines[k - 1]!.endBeat + 1.25;
    const song = edited(written, (evs) => evs.map((x) => (x.start === first.start ? { start: to, e: { ...x.e, duration: x.e.duration + first.start - to } } : x)));
    const r = staleLines(song, take);
    expect(r.stale.map((s) => s.startBeat)).toEqual([lines[k - 1]!.startBeat, to]);
  });

  it("a recorded line with less room than now, or no limit, stays fresh; one recorded with no limit greys when a limit comes", () => {
    const last = lines.length - 1;
    const room = (fitTo: number | null) => ({ ...take, lines: take.lines!.map((l, i) => (i === last ? { ...l, fitTo } : l)) }) as AIArtifact;
    const cur = lines[last]!.fitTo;
    if (cur === null) {
      expect(staleLines(written, room(lines[last]!.endBeat)).stale).toEqual([]);
    } else {
      expect(staleLines(written, room(cur - 1)).stale).toEqual([]);
      // more room recorded than now: out of date only when the singer used the room it no longer has (roomStillFits)
      const used = lines[last]!.endBeat + 1 + 0.5 + (0.3 * written.bpm) / 60;
      expect(staleLines(written, room(cur + 1)).stale).toEqual(cur < used ? [{ startBeat: lines[last]!.startBeat, endBeat: lines[last]!.endBeat }] : []);
      expect(staleLines(written, room(null)).stale).toEqual([{ startBeat: lines[last]!.startBeat, endBeat: lines[last]!.endBeat }]);
    }
  });

  it('a split greys only the lines involved', () => {
    // a rest of at least a beat inside a line: shorten a note so it ends a beat before the next one
    const room = (l: (typeof lines)[number], j: number) => j + 1 < l.notes.length && l.notes[j + 1]!.start - l.notes[j]!.start > 1.25;
    const at = lines.findIndex((l) => l.notes.some((_, j) => room(l, j)));
    expect(at).toBeGreaterThanOrEqual(0);
    const l = lines[at]!;
    const k = l.notes.findIndex((_, j) => room(l, j));
    const song = edited(written, (evs) => evs.map((x) => (x.start === l.notes[k]!.start ? { ...x, e: { ...x.e, duration: l.notes[k + 1]!.start - l.notes[k]!.start - 1 } } : x)));
    const r = staleLines(song, take);
    expect(r.stale.length).toBe(2);
    expect(r.stale[0]!.startBeat).toBe(l.startBeat);
    expect(r.fresh.map((f) => f.index)).toEqual(lines.map((_, i) => i).filter((i) => i !== at));
  });

  const others = (at: number[]) => lines.map((_, i) => i).filter((i) => !at.includes(i));
  const sung = (start: number, duration: number, note: number): { start: number; e: Ev } => ({
    start, e: { type: 'vocalNote', note, duration, fullWord: 'la', vocaloidPhonemes: ['l', 'aa'] } as Ev,
  });

  it("deleting a lead note greys only its line; the take stays fresh", () => {
    const at = lines.findIndex((l) => l.notes.length >= 2);
    expect(at).toBeGreaterThanOrEqual(0);
    const gone = lines[at]!.notes.at(-1)!.start;
    const song = edited(written, (evs) => evs.filter((x) => x.start !== gone));
    expect(isTakeFresh(song, take)).toBe(true);
    const r = staleLines(song, take);
    expect(r.stale.map((s) => s.startBeat)).toEqual([lines[at]!.startBeat]);
    expect(r.fresh.map((f) => f.index)).toEqual(others([at]));
  });

  it('adding a note inside a line greys only that line; the take stays fresh', () => {
    // a note cut in two: its second half a new note at another pitch, the line's span unchanged
    const at = lines.findIndex((l) => l.notes.some((n) => n.duration >= 0.5));
    expect(at).toBeGreaterThanOrEqual(0);
    const n = lines[at]!.notes.find((x) => x.duration >= 0.5)!;
    const half = n.duration / 2;
    const song = edited(written, (evs) => [
      ...evs.map((x) => (x.start === n.start ? { ...x, e: { ...x.e, duration: half } } : x)),
      sung(n.start + half, half, n.midi + 1),
    ]);
    expect(isTakeFresh(song, take)).toBe(true);
    const r = staleLines(song, take);
    expect(r.stale).toEqual([{ startBeat: lines[at]!.startBeat, endBeat: lines[at]!.endBeat }]);
    expect(r.fresh.map((f) => f.index)).toEqual(others([at]));
  });

  it('adding a note that splits a line (a rest of a beat or more appears) greys only the lines involved', () => {
    // a note shortened to a quarter beat with a new quarter-beat note straight after: a rest of at least a beat before the next note
    const room = (l: (typeof lines)[number], j: number) => j + 1 < l.notes.length && l.notes[j + 1]!.start - l.notes[j]!.start >= 1.5;
    const at = lines.findIndex((l) => l.notes.some((_, j) => room(l, j)));
    expect(at).toBeGreaterThanOrEqual(0);
    const l = lines[at]!;
    const n = l.notes[l.notes.findIndex((_, j) => room(l, j))]!;
    const song = edited(written, (evs) => [
      ...evs.map((x) => (x.start === n.start ? { ...x, e: { ...x.e, duration: 0.25 } } : x)),
      sung(n.start + 0.25, 0.25, n.midi + 2),
    ]);
    expect(isTakeFresh(song, take)).toBe(true);
    const r = staleLines(song, take);
    expect(r.stale.length).toBe(2);
    expect(r.stale[0]!.startBeat).toBe(l.startBeat);
    expect(r.stale[0]!.endBeat).toBe(n.start + 0.5);
    expect(r.stale[1]!.endBeat).toBe(l.endBeat);
    expect(r.fresh.map((f) => f.index)).toEqual(others([at]));
  });

  it('adding a note in the rest between two lines makes a new line: it and the line before (less room) grey, the rest stay', () => {
    const at = lines.findIndex((l, i) => i + 1 < lines.length && lines[i + 1]!.startBeat - l.endBeat >= 2.5);
    expect(at).toBeGreaterThanOrEqual(0);
    const start = lines[at]!.endBeat + 1;
    const song = edited(written, (evs) => [...evs, sung(start, 0.5, lines[at]!.notes[0]!.midi)]);
    expect(isTakeFresh(song, take)).toBe(true);
    const r = staleLines(song, take);
    expect(r.stale).toEqual([{ startBeat: lines[at]!.startBeat, endBeat: lines[at]!.endBeat }, { startBeat: start, endBeat: start + 0.5 }]);
    expect(r.fresh.map((f) => f.index)).toEqual(others([at]));
  });

  it("a lead note's display-only property (endOfPhrase) changes nothing", () => {
    const song = edited(written, (evs) => evs.map((x) => ({ ...x, e: { ...x.e, endOfPhrase: !(x.e as { endOfPhrase?: boolean }).endOfPhrase } as Ev })));
    expect(isTakeFresh(song, take)).toBe(true);
    expect(staleLines(song, take).stale).toEqual([]);
  });

  it('a change to a non-lead event of the Vocal lane still makes the whole take stale', () => {
    const song = structuredClone(written);
    const lane = song.arrangement[SEG]!.overrides['Vocal']! as unknown as { bars: { notes?: Record<string, unknown[]> }[] };
    (lane.bars[0]!.notes ??= {})['0'] = [...(lane.bars[0]!.notes!['0'] ?? []), { type: 'note', note: 60, duration: 1 }];
    expect(isTakeFresh(song, take)).toBe(false);
  });

  it('a tempo or chord change makes the whole take stale', () => {
    expect(isTakeFresh({ ...written, bpm: written.bpm + 5 }, take)).toBe(false);
    const chords = structuredClone(written);
    chords.songStructure.find((s) => s.name === SEG)!.bars[0]!.chords = ['Dm'];
    expect(isTakeFresh(chords, take)).toBe(false);
  });

  it('a section that cannot be sung makes the whole take stale, nothing throws: every lead note deleted beside a backing line, or a backing line out of range', () => {
    // the backing sings the lead's own line (a copy of the Vocal lane)
    const backed = structuredClone(written);
    backed.arrangement[SEG]!.overrides['Backing vocals 1'] = structuredClone(backed.arrangement[SEG]!.overrides['Vocal']!);
    const backedTake = takeOf(backed);
    expect(isTakeFresh(backed, backedTake)).toBe(true);
    expect(staleLines(backed, backedTake).stale).toEqual([]);
    const leadless = edited(backed, () => []);
    expect(isTakeFresh(leadless, backedTake)).toBe(false);
    const wide = structuredClone(backed);
    const bars = (wide.arrangement[SEG]!.overrides['Backing vocals 1']! as unknown as { bars: { notes?: Record<string, Ev[]> }[] }).bars;
    const first = Object.values(bars.find((b) => Object.values(b.notes ?? {}).some((evs) => evs.some((e) => e.type === 'vocalNote')))!.notes!).flat().find((e) => e.type === 'vocalNote')!;
    first.note -= 36;
    expect(isTakeFresh(wide, backedTake)).toBe(false);
  });

  it('an old take keeps whole-section staleness', () => {
    const { lines: _l, gainDb: _g, singerId: _s, ...old } = take as AIArtifact & { lines?: unknown; gainDb?: unknown; singerId?: unknown };
    const oldTake = { ...old, conditioning: { hashes: [vocalTakeFingerprint(written, SEG, 'Vocal')] } } as unknown as AIArtifact;
    expect(isTakeFresh(written, oldTake)).toBe(true);
    const l1 = lines[1]!;
    const song = edited(written, (evs) => evs.map((x) => (x.start === l1.notes[0]!.start ? { ...x, e: { ...x.e, note: x.e.note + 2 } } : x)));
    expect(isTakeFresh(song, oldTake)).toBe(false);
  });
});

describe('a take shared by sections sung the same', () => {
  it('fits the last line against the least rest after any of them: no line is stale without an edit', () => {
    const names = written.songStructure.map((s) => s.name);
    const choruses = names.filter((n) => n.replace(/[0-9]+$/u, '') === 'chorus');
    expect(choruses.length).toBeGreaterThan(1);
    const [c1, c2] = choruses as [string, string];
    expect(takeSections(written, c1)).toContain(c2);
    // c1 is followed by a sung section; c2 by nothing sung: strip every melody after c2
    const song = structuredClone(written);
    const last = names.indexOf(c2);
    for (const n of names.slice(last + 1)) delete song.arrangement[n]!.overrides['Vocal'];
    const rest = (n: string) => restAfterOf(song, n);
    expect(rest(c2)).toBeNull();
    expect(rest(c1)).not.toBeNull();
    for (const c of [c1, c2]) {
      const own = {
        ...takeOf(song),
        attachedTo: { scope: 'segment', segment: c, instrument: 'Vocal' },
      } as unknown as AIArtifact;
      const lines = currentLines(song, c).map((l, index) => ({
        index, startBeat: l.startBeat, endBeat: l.endBeat, fingerprint: sha(lineCanonical(l.notes)), fitTo: l.fitTo,
        uri: `vocal-take:${'a'.repeat(64)}.flac`, sha256: 'a'.repeat(64), startSample: 0, sampleRate: 24000,
      }));
      (own as unknown as { lines: unknown }).lines = lines;
      expect(staleLines(song, own).stale).toEqual([]);
    }
    // both sections get the same last-line fitting, the one the singer got
    expect(currentLines(song, c1).at(-1)!.fitTo).toBe(currentLines(song, c2).at(-1)!.fitTo);
  });
});

describe('applySungVocals with line takes (the brain stores each sung line on its own)', () => {
  const names = written.songStructure.map((s) => s.name);
  const [c1, c2] = names.filter((n) => n.replace(/[0-9]+$/u, '') === 'chorus') as [string, string];
  // What the brain's Sing records: the lines as sung, fingerprinted with the shared lineFingerprint.
  const recorded = currentLines(written, c1).map((l, index) => ({
    index, startBeat: l.startBeat, endBeat: l.endBeat, fingerprint: lineFingerprint(l.notes), fitTo: l.fitTo,
    uri: `vocal-take:${String(index).repeat(64)}.wav`, sha256: String(index).repeat(64), startSample: index * 24000, sampleRate: 24000,
  }));
  const take = (segment: string): SungTake => ({
    segment, track: 'Vocal', kind: 'soulx-vocal', sha256: 'c'.repeat(64), durationSeconds: 30, modelId: 'm', modelVersion: '1', lines: recorded, gainDb: -3.25, singerId: 's1',
  });
  const melody = Object.fromEntries([c1, c2].map((c) => [c, leadSungNotes(written, c).notes.map((n) => ({ ...n, phonemes: [...n.phonemes] }))]));
  const song = applySungVocals(written, { melody, takes: [take(c1), take(c2)] }, { partial: true, keepWritten: true });
  const art = (c: string) => song.aiArtifacts.find((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === c && a.attachedTo.instrument === 'Vocal')!;

  it('writes the lines, the gain and the singer onto the take, with the section fingerprint without the lead notes', () => {
    expect(art(c1).lines).toEqual(recorded);
    expect(art(c1).gainDb).toBe(-3.25);
    expect(art(c1).singerId).toBe('s1');
    expect(art(c1).conditioning!.hashes![0]).toBe(sectionFingerprintForLines(song, c1, 'Vocal'));
    expect(art(c1).conditioning!.hashes![0]).toBe(sha(sectionCanonicalForLines(song, c1, 'Vocal')));
    expect(isTakeFresh(song, art(c1))).toBe(true);
    expect(staleLines(song, art(c1)).stale).toEqual([]);
  });

  it('a reused section (chorus sung once) carries the same lines and gain, and none of its lines is stale', () => {
    expect(art(c2).lines).toEqual(recorded);
    expect(art(c2).gainDb).toBe(-3.25);
    expect(art(c2).singerId).toBe('s1');
    expect(isTakeFresh(song, art(c2))).toBe(true);
    expect(staleLines(song, art(c2)).stale).toEqual([]);
  });

  it('a take without lines keeps the whole-section fingerprint', () => {
    const { lines: _l, gainDb: _g, singerId: _s, ...plain } = take(c1);
    const out = applySungVocals(written, { melody: { [c1]: melody[c1]! }, takes: [plain] }, { partial: true, keepWritten: true });
    const a = out.aiArtifacts.find((x) => x.attachedTo.scope === 'segment' && x.attachedTo.segment === c1)!;
    expect(a.lines).toBeUndefined();
    expect(a.gainDb).toBeUndefined();
    expect(a.singerId).toBeUndefined();
    expect(a.conditioning!.hashes![0]).toBe(vocalTakeFingerprint(out, c1, 'Vocal'));
  });

  it('refuses lines without their gain or singer, a singer without lines, and lines on a backing take', () => {
    const { gainDb: _g, ...noGain } = take(c1);
    expect(() => applySungVocals(written, { melody: { [c1]: melody[c1]! }, takes: [noGain] }, { partial: true, keepWritten: true })).toThrow(/gainDb/u);
    const { singerId: _s, ...noSinger } = take(c1);
    expect(() => applySungVocals(written, { melody: { [c1]: melody[c1]! }, takes: [noSinger] }, { partial: true, keepWritten: true })).toThrow(/singerId/u);
    const { lines: _l, gainDb: _g2, ...singerOnly } = take(c1);
    expect(() => applySungVocals(written, { melody: { [c1]: melody[c1]! }, takes: [singerOnly] }, { partial: true, keepWritten: true })).toThrow(/singerId but no lines/u);
    const backing = { ...take(c1), track: 'Backing vocals 1' };
    expect(() => applySungVocals(written, { melody: { [c1]: melody[c1]! }, takes: [backing] }, { partial: true, keepWritten: true })).toThrow(/lines/u);
  });
});

describe('partStates: a re-sing keeps a lyric line of a sung line and sings the other (owner 2026-12-13)', () => {
  // the line before the second lyric line held on to half a beat before it: the two lyric lines are sung as one line
  const lyric2 = { startBeat: lyricLineStartsOf(written, SEG).find((b) => b > 4 && b < 16)! };
  const before = currentLines(written, SEG).filter((l) => l.endBeat < lyric2.startBeat).at(-1)!.notes.at(-1)!;
  const base = edited(written, (evs) => evs.map((x) => (x.start === before.start ? { ...x, e: { ...x.e, duration: lyric2.startBeat - 0.5 - x.start } } : x)));
  const parts = currentParts(base, SEG);
  const line = parts.find((p, i) => parts[i + 1]?.line === p.line)!.line;
  const [first, second] = parts.filter((p) => p.line === line);
  /** The take as sung now, its lines with their parts recorded (or without: sung before parts were recorded). */
  const withParts = (song: Song, recorded: boolean): AIArtifact => {
    const take = takeOf(song);
    if (!recorded) return take;
    const own = currentParts(song, SEG);
    take.lines!.forEach((l) => {
      l.parts = own.filter((p) => p.line === l.index).map((p) => ({ startBeat: p.startBeat, endBeat: p.endBeat, fingerprint: sha(lineCanonical(p.notes)), fitTo: p.fitTo }));
    });
    return take;
  };
  const changeIn = (part: { notes: { start: number }[] }) => edited(base, (evs) => evs.map((x) => (x.start === part.notes[0]!.start ? { ...x, e: { ...x.e, note: x.e.note + 2 } } : x)));

  it('a line of two lyric lines with a rest between them has two parts, cut in the rest', () => {
    expect(first).toBeDefined();
    expect(second!.startBeat - first!.endBeat).toBeGreaterThanOrEqual(0.25);
    expect(partStates(base, withParts(base, true)).every((p) => p.from !== undefined)).toBe(true);
  });

  it('a change in one part leaves the other keepable when the take recorded its parts', () => {
    const take = withParts(base, true);
    const states = partStates(changeIn(second!), take);
    const own = states.filter((p) => p.line === line);
    expect(own.map((p) => p.from !== undefined)).toEqual([true, false]);
    expect(own[0]!.from!.index).toBe(line);
    // the line as a whole is out of date
    expect(staleLines(changeIn(second!), take).stale.map((l) => l.startBeat)).toEqual([first!.startBeat]);
  });

  it('a take sung before parts were recorded: the whole line is out of date', () => {
    const own = partStates(changeIn(first!), withParts(base, false)).filter((p) => p.line === line);
    expect(own.map((p) => p.from)).toEqual([undefined, undefined]);
  });
});

// Line takes in playback (docs/superpowers/specs/2026-12-11-line-takes-design.md, Playback): a take whose lines are
// partly out of date plays only its fresh lines; the section's backings are silent with it; effects on a stale line stop.
import { currentLines, isTakeFresh, isVocalFxPlaying, LEAD_REST_SEC, leadSungNotes, lineFingerprint, sectionFingerprintForLines, sectionStartSec, vocalFxOf, vocalTakeFingerprint, type AIArtifact, type Sha256, type Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { applyLyricsFirst, applyVocalFx, orchestrate, setLyricLines, wordlessMelodyAsPiano } from '@casperaki/arrangement';
import { STAND_IN_PIANO_TRACK } from '@casperaki/song-schema';
import { toEngineFixture } from '../src/index.js';

const X = 0.01;
const PARAMS = { genre: 'schlager', key: 'C', bpm: 120, seed: 'lines', params: { catchyMelodies: true } } as const;
const LYRICS = {
  verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
  chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
};
const lyricsFirst = applyLyricsFirst(orchestrate(PARAMS), LYRICS);
const SEG = lyricsFirst.songStructure.find((s) => s.name.startsWith('verse'))!.name;
/** The song as Sing leaves it: what the section was sung as recorded (sungAs), which effects are placed on. */
const sungAs = (song: Song): Song => {
  const copy = structuredClone(song);
  const gp = copy.generator!.params as { params?: Record<string, unknown> };
  gp.params = { ...(gp.params ?? {}), sungAs: { [SEG]: leadSungNotes(song, SEG).notes } };
  return copy;
};
const written = sungAs(lyricsFirst);
const BEAT = 60 / written.bpm;
const LEAD_SHA = 'c'.repeat(64);
const DUR = (written.songStructure.find((s) => s.name === SEG)!.bars.length * 4) * BEAT + 1;
const LINES = currentLines(written, SEG);

const leadTake = (base: Song = written): AIArtifact =>
  ({
    id: 'lead', kind: 'soulx-vocal', modelId: 'soulx-singer', modelVersion: '1',
    conditioning: { hashes: [sectionFingerprintForLines(base, SEG, 'Vocal')] },
    output: { uri: `vocal-take:${LEAD_SHA}.ogg`, sha256: LEAD_SHA, durationSeconds: DUR },
    attachedTo: { scope: 'segment', segment: SEG, instrument: 'Vocal' },
    lines: currentLines(base, SEG).map((l, index) => ({
      index, startBeat: l.startBeat, endBeat: l.endBeat, fingerprint: lineFingerprint(l.notes), fitTo: l.fitTo,
      uri: `vocal-take:${String(index % 10).repeat(64)}.wav`, sha256: String(index % 10).repeat(64), startSample: 0, sampleRate: 24000,
    })),
    gainDb: 0,
    singerId: 's1',
  }) as unknown as AIArtifact;
const backingTake = (track: string): AIArtifact => {
  const fp = vocalTakeFingerprint(written, SEG, track);
  return {
    id: `b-${track}`, kind: 'soulx-vocal', modelId: 'soulx-singer', modelVersion: '1', conditioning: { hashes: [fp] },
    output: { uri: `vocal-take:${fp}.ogg`, sha256: fp, durationSeconds: DUR }, attachedTo: { scope: 'segment', segment: SEG, instrument: track },
  } as unknown as AIArtifact;
};

type Ev = { type?: string; note: number; duration: number; fullWord?: string; vocaloidPhonemes?: string[] };
/** The lead's vocal event of SEG starting at `start` (beats from the section start) in `song` (changed in place). */
function eventAt(song: Song, start: number): Ev {
  const lane = song.arrangement[SEG]!.overrides['Vocal']! as unknown as { bars: { notes?: Record<string, Ev[]> }[] };
  const bar = lane.bars[Math.floor(start / 4)]!;
  const key = Object.keys(bar.notes ?? {}).find((x) => Math.abs(Number.parseFloat(x) - (start - Math.floor(start / 4) * 4)) < 1e-9)!;
  return bar.notes![key]!.find((e) => e.type === 'vocalNote')!;
}
/** The song with the pitch of line `k`'s first note raised a tone (only that line goes out of date). */
function lineEdited(song: Song, k: number, lines = LINES): Song {
  const copy = structuredClone(song);
  eventAt(copy, lines[k]!.notes[0]!.start).note += 2;
  return copy;
}

const lanes = (song: Song) =>
  toEngineFixture(song, { brainHash: 'x', generatorParams: {}, vocalTakesDir: '/t' }).instruments
    .map((i) => i.json as Record<string, any>)
    .filter((j) => j.type === 'audioClips');
const laneClips = (song: Song, name: string) => {
  const l = lanes(song).find((j) => j.name === name);
  if (!l) throw new Error(`no lane ${name}`);
  return l.clips as Record<string, any>[];
};
const close = (got: Record<string, any>, want: Record<string, any>) => {
  expect(Object.keys(got).sort()).toEqual(Object.keys(want).sort());
  for (const k of Object.keys(want)) typeof want[k] === 'number' ? expect(got[k]).toBeCloseTo(want[k], 9) : expect(got[k]).toEqual(want[k]);
};

describe('a take with an out-of-date line plays with a gap over that line', () => {
  const S = sectionStartSec(written, SEG);
  const BACK = 'Backing vocals 1';
  const fresh = { ...written, aiArtifacts: [leadTake(), backingTake(BACK)] } as Song;
  const changed = lineEdited(fresh, 1);
  // Line 1's gap: from its first note minus the lead rest, not before line 0's room ends (its fitTo: line 1's first
  // note), to line 2's first note minus the lead rest.
  const gapStart = Math.max(LINES[1]!.startBeat * BEAT - LEAD_REST_SEC, LINES[0]!.fitTo! * BEAT);
  const gapEnd = LINES[2]!.startBeat * BEAT - LEAD_REST_SEC;

  it('has several lines, and the edit leaves the take fresh but line 1 out of date', () => {
    expect(LINES.length).toBeGreaterThanOrEqual(3);
    expect(gapStart).toBeCloseTo(LINES[1]!.startBeat * BEAT, 9);
    expect(gapEnd).toBeGreaterThan(gapStart);
  });

  it('nothing out of date: the lead and the backing play whole', () => {
    expect(laneClips(fresh, 'Vocal wet')).toEqual([{ segment: SEG, key: `take-${LEAD_SHA}.ogg`, sourcePath: `/t/${LEAD_SHA}.ogg`, durationSec: DUR }]);
    expect(laneClips(fresh, `${BACK} wet`)).toHaveLength(1);
  });

  it('the lead stops at the gap (10 ms fade) and starts again after it, from the same point of the file', () => {
    const c = laneClips(changed, 'Vocal wet');
    const src = { key: `take-${LEAD_SHA}.ogg`, sourcePath: `/t/${LEAD_SHA}.ogg` };
    expect(c).toHaveLength(2);
    close(c[0]!, { startSec: S, durationSec: gapStart, fadeOutSec: X, ...src });
    close(c[1]!, { startSec: S + gapEnd, offsetSec: gapEnd, durationSec: DUR - gapEnd, fadeInSec: X, ...src });
  });

  it('the backing of the section has the same gap', () => {
    const fp = vocalTakeFingerprint(written, SEG, BACK);
    const src = { key: `take-${fp}.ogg`, sourcePath: `/t/${fp}.ogg` };
    const c = laneClips(changed, `${BACK} wet`);
    expect(c).toHaveLength(2);
    close(c[0]!, { startSec: S, durationSec: gapStart, fadeOutSec: X, ...src });
    close(c[1]!, { startSec: S + gapEnd, offsetSec: gapEnd, durationSec: DUR - gapEnd, fadeInSec: X, ...src });
  });

  it('the last line out of date: silent from its start to the take end', () => {
    const last = LINES.length - 1;
    const c = laneClips(lineEdited(fresh, last), 'Vocal wet');
    expect(c).toHaveLength(1);
    const end = Math.max(LINES[last]!.startBeat * BEAT - LEAD_REST_SEC, LINES[last - 1]!.fitTo! * BEAT);
    close(c[0]!, { startSec: S, durationSec: end, fadeOutSec: X, key: `take-${LEAD_SHA}.ogg`, sourcePath: `/t/${LEAD_SHA}.ogg` });
  });

  it('a tempo change makes the whole take stale: nothing plays, as before', () => {
    expect(lanes({ ...changed, bpm: changed.bpm + 5 }).find((j) => j.name === 'Vocal wet')).toBeUndefined();
  });

  it('an effect on the out-of-date line does not play; one on a fresh line does', () => {
    // hard tunes on each line's second note (an effect's line comes from its own patch)
    const at = (k: number) => {
      const n = LINES[k]!.notes[1]!;
      return { startSec: n.start * BEAT, endSec: (n.start + n.duration) * BEAT };
    };
    const patch = (k: number, c: string) => ({
      segment: SEG, sha256: c.repeat(64) as Sha256, durationSeconds: at(k).endSec - at(k).startSec, takeSha256: LEAD_SHA as Sha256, on: true,
      fx: { effect: 'hardTune' as const, mode: 'replace' as const, ...at(k), words: 'w', reason: 'r' },
    });
    const withFx = applyVocalFx(fresh, { patches: [patch(0, 'a'), patch(1, 'b')], dropped: [] });
    const fxOf = (song: Song, c: string) => vocalFxOf(song).find((f) => f.output.sha256 === c.repeat(64))!;
    expect(isVocalFxPlaying(withFx, fxOf(withFx, 'a'))).toBe(true);
    expect(isVocalFxPlaying(withFx, fxOf(withFx, 'b'))).toBe(true);
    const edited = lineEdited(withFx, 1);
    expect(isVocalFxPlaying(edited, fxOf(edited, 'a'))).toBe(true);
    expect(isVocalFxPlaying(edited, fxOf(edited, 'b'))).toBe(false);
    // The lead plays line 0's patch and nothing of line 1's.
    const keys = laneClips(edited, 'Vocal wet').map((c) => c.key);
    expect(keys).toContain(`take-${'a'.repeat(64)}.ogg`);
    expect(keys).not.toContain(`take-${'b'.repeat(64)}.ogg`);
  });

  it('a lead-in on a fresh line\'s first word whose patch reaches back into the out-of-date line before it still plays', () => {
    // line 1 ("Up A- gain") starts 1 beat after line 0 ends; a reverse swell rises SWELL_BEATS (2) into its first word
    const word = LINES[1]!.notes[0]!;
    expect(LINES[0]!.endBeat).toBeGreaterThan(word.start - 2);
    const swell = {
      segment: SEG, sha256: 'e'.repeat(64) as Sha256, durationSeconds: 1, takeSha256: LEAD_SHA as Sha256, on: true,
      fx: { effect: 'reverseSwell' as const, mode: 'add' as const, startSec: (word.start - 2) * BEAT + 0.006, endSec: word.start * BEAT + 0.006, words: 'Up', reason: 'r', previewEndSec: word.start * BEAT + 0.5 },
    };
    const song = lineEdited(applyVocalFx(fresh, { patches: [swell], dropped: [] }), 0);
    const fx = vocalFxOf(song).find((f) => f.output.sha256 === 'e'.repeat(64))!;
    expect(isVocalFxPlaying(song, fx)).toBe(true);
    // its own line out of date: off
    const own = lineEdited(applyVocalFx(fresh, { patches: [swell], dropped: [] }), 1);
    expect(isVocalFxPlaying(own, vocalFxOf(own).find((f) => f.output.sha256 === 'e'.repeat(64))!)).toBe(false);
  });

  it('a word edit through the Lyrics window (which drops what the section was sung as): the hard tune on the edited line is off, the one on a fresh line plays, nothing throws', () => {
    // "Know" (line 3, one note at beat 14) becomes "see"; line 0 is untouched
    expect(LINES[3]!.notes.map((n) => n.word)).toEqual(['Know']);
    const onset = (n: { start: number; duration: number }) => ({ startSec: n.start * BEAT - 0.03 + 0.006, endSec: (n.start + n.duration) * BEAT });
    const patch = (n: { start: number; duration: number }, c: string) => ({
      segment: SEG, sha256: c.repeat(64) as Sha256, durationSeconds: 0.3, takeSha256: LEAD_SHA as Sha256, on: true,
      fx: { effect: 'hardTune' as const, mode: 'replace' as const, ...onset(n), words: 'w', reason: 'r' },
    });
    const withFx = applyVocalFx(fresh, { patches: [patch(LINES[0]!.notes[1]!, 'a'), patch(LINES[3]!.notes[0]!, 'b')], dropped: [] });
    const edited = setLyricLines(withFx, SEG, ['Saw your phone light up again', 'A name I do not see', 'You said it was nothing', 'But I could see it show']);
    const take = edited.aiArtifacts.find((a) => a.id === 'lead')!;
    expect(isTakeFresh(edited, take)).toBe(true);
    const fxOf = (song: Song, c: string) => vocalFxOf(song).find((f) => f.output.sha256 === c.repeat(64))!;
    expect(isVocalFxPlaying(edited, fxOf(edited, 'a'))).toBe(true);
    expect(isVocalFxPlaying(edited, fxOf(edited, 'b'))).toBe(false);
    const keys = laneClips(edited, 'Vocal wet').map((c) => c.key);
    expect(keys).toContain(`take-${'a'.repeat(64)}.ogg`);
    expect(keys).not.toContain(`take-${'b'.repeat(64)}.ogg`);
    // the edited line's note deleted as well: no throw. Only that line goes out of date (its recording is silenced,
    // its effect stays off); the take stays fresh and line 0's effect keeps playing.
    const deleted = structuredClone(edited);
    const lane = deleted.arrangement[SEG]!.overrides['Vocal']! as unknown as { bars: { notes?: Record<string, Ev[]> }[] };
    const bar = lane.bars[3]!;
    for (const k of Object.keys(bar.notes ?? {})) if (Number.parseFloat(k) === 2) bar.notes![k] = bar.notes![k]!.filter((e) => e.type !== 'vocalNote');
    expect(isTakeFresh(deleted, take)).toBe(true);
    expect(isVocalFxPlaying(deleted, fxOf(deleted, 'b'))).toBe(false);
    expect(isVocalFxPlaying(deleted, fxOf(deleted, 'a'))).toBe(true);
    const left = laneClips(deleted, 'Vocal wet');
    expect(left.map((c) => c.key)).toContain(`take-${'a'.repeat(64)}.ogg`);
    expect(left.map((c) => c.key)).not.toContain(`take-${'b'.repeat(64)}.ogg`);
    // the lead is silent over the deleted line's recording: from line 2's room (its fitTo) to line 4's recording start
    const leadParts = left.filter((c) => c.key === `take-${LEAD_SHA}.ogg`);
    const [before, after] = leadParts.slice(-2) as [Record<string, any>, Record<string, any>];
    expect(before.startSec + before.durationSec - S).toBeCloseTo(LINES[2]!.fitTo! * BEAT, 9);
    expect(after.startSec - S).toBeCloseTo(LINES[4]!.startBeat * BEAT - LEAD_REST_SEC, 9);
  });

  it('a word taken off a note makes the section wholly out of date: no lead clip, the whole section on the piano, effects off, nothing throws', () => {
    const at = { startSec: LINES[0]!.notes[1]!.start * BEAT, endSec: (LINES[0]!.notes[1]!.start + LINES[0]!.notes[1]!.duration) * BEAT };
    const withFx = applyVocalFx(fresh, {
      patches: [{ segment: SEG, sha256: 'a'.repeat(64) as Sha256, durationSeconds: at.endSec - at.startSec, takeSha256: LEAD_SHA as Sha256, on: true, fx: { effect: 'hardTune', mode: 'replace', ...at, words: 'w', reason: 'r' } }],
      dropped: [],
    });
    const song = structuredClone(withFx);
    const ev = eventAt(song, LINES[1]!.notes[0]!.start);
    delete ev.fullWord;
    delete ev.vocaloidPhonemes;
    expect(isTakeFresh(song, leadTake())).toBe(false);
    expect(lanes(song).find((j) => j.name === 'Vocal wet')).toBeUndefined();
    expect(isVocalFxPlaying(song, vocalFxOf(song)[0]!)).toBe(false);
    const piano = wordlessMelodyAsPiano(song);
    const played = (piano.arrangement[SEG]!.overrides[STAND_IN_PIANO_TRACK]!.bars as unknown as { notes?: Record<string, unknown[]> }[]).flatMap((b) => Object.values(b.notes ?? {}).flat());
    expect(played).toHaveLength(LINES.flatMap((l) => l.notes).length);
    // the backing is not cut (no gaps): it plays whole
    expect(laneClips(song, `${BACK} wet`)).toHaveLength(1);
  });

  it('a line split at a 4-bar block with no rest: the old line\'s last note is silenced to the next line\'s first note', () => {
    // "Know" (beat 14) held to the block at beat 16, and "You" moved from 17.5 to 16: two lines that touch at 16
    const blocked = structuredClone(written);
    eventAt(blocked, 14).duration = 2;
    const you = eventAt(blocked, 17.5);
    const bar = (blocked.arrangement[SEG]!.overrides['Vocal']! as unknown as { bars: { notes: Record<string, Ev[]> }[] }).bars[4]!;
    const key = Object.keys(bar.notes).find((k) => Number.parseFloat(k) === 1.5)!;
    bar.notes[key] = bar.notes[key]!.filter((e) => e !== you);
    const zero = Object.keys(bar.notes).find((k) => Number.parseFloat(k) === 0) ?? '0.0';
    (bar.notes[zero] ??= []).push({ ...you, duration: 2 });
    const base = sungAs(blocked);
    const lines = currentLines(base, SEG);
    const k = lines.findIndex((l) => l.endBeat === 16);
    expect(k).toBeGreaterThan(0);
    expect(lines[k + 1]!.startBeat).toBe(16);
    const song = lineEdited({ ...base, aiArtifacts: [leadTake(base)] } as Song, k, lines);
    const c = laneClips(song, 'Vocal wet');
    expect(c).toHaveLength(2);
    // from line k's first note (the line before has room to it) to beat 16 itself: nothing of the old "Know" plays
    close(c[0]!, { startSec: S, durationSec: lines[k]!.startBeat * BEAT, fadeOutSec: X, key: `take-${LEAD_SHA}.ogg`, sourcePath: `/t/${LEAD_SHA}.ogg` });
    expect(c[1]!.startSec - S).toBeCloseTo(16 * BEAT, 9);
    expect(c[1]!.offsetSec).toBeCloseTo(16 * BEAT, 9);
  });
});

describe('a line take whose section cannot be sung any more is wholly out of date, and the song still renders', () => {
  const CH = written.songStructure.find((s) => s.name.startsWith('chorus'))!.name;
  const BACK = 'Backing vocals 1';
  const CH_SHA = 'd'.repeat(64);
  /** A lead line take on `seg` as `base` sings it. */
  const lineTake = (base: Song, seg: string, sha: string): AIArtifact =>
    ({
      id: `lead-${seg}`, kind: 'soulx-vocal', modelId: 'soulx-singer', modelVersion: '1',
      conditioning: { hashes: [sectionFingerprintForLines(base, seg, 'Vocal')] },
      output: { uri: `vocal-take:${sha}.ogg`, sha256: sha, durationSeconds: DUR },
      attachedTo: { scope: 'segment', segment: seg, instrument: 'Vocal' },
      lines: currentLines(base, seg).map((l, index) => ({
        index, startBeat: l.startBeat, endBeat: l.endBeat, fingerprint: lineFingerprint(l.notes), fitTo: l.fitTo,
        uri: `vocal-take:${String(index % 10).repeat(64)}.wav`, sha256: String(index % 10).repeat(64), startSample: 0, sampleRate: 24000,
      })),
      gainDb: 0,
      singerId: 's1',
    }) as unknown as AIArtifact;
  // the verse's backing sings the lead's own line (a copy of the Vocal lane)
  const backed = structuredClone(written);
  backed.arrangement[SEG]!.overrides[BACK] = structuredClone(backed.arrangement[SEG]!.overrides['Vocal']!);
  const song = { ...backed, aiArtifacts: [lineTake(backed, SEG, LEAD_SHA), lineTake(backed, CH, CH_SHA)] } as Song;
  const vocalNotes = (s: Song, track: string) =>
    (s.arrangement[SEG]!.overrides[track]! as unknown as { bars: { notes?: Record<string, Ev[]> }[] }).bars.flatMap((b) => Object.values(b.notes ?? {}).flat()).filter((e) => e.type === 'vocalNote');
  const segmentsPlayed = (s: Song) => laneClips(s, 'Vocal wet').map((c) => c.segment);

  it('as sung: both sections play', () => {
    expect(segmentsPlayed(song)).toEqual(expect.arrayContaining([SEG, CH]));
  });

  it('every lead note of the verse deleted, its backing line still there: the verse is wholly stale, the chorus plays, nothing throws', () => {
    const leadless = structuredClone(song);
    for (const bar of (leadless.arrangement[SEG]!.overrides['Vocal']! as unknown as { bars: { notes?: Record<string, Ev[]> }[] }).bars) {
      for (const k of Object.keys(bar.notes ?? {})) bar.notes![k] = bar.notes![k]!.filter((e) => e.type !== 'vocalNote');
    }
    expect(vocalNotes(leadless, BACK).length).toBeGreaterThan(0);
    expect(isTakeFresh(leadless, song.aiArtifacts[0]!)).toBe(false);
    const played = segmentsPlayed(leadless);
    expect(played).not.toContain(SEG);
    expect(played).toContain(CH);
  });

  it('the verse backing line moved out of the singable range: the verse is wholly stale, the chorus plays, nothing throws', () => {
    const wide = structuredClone(song);
    vocalNotes(wide, BACK)[0]!.note -= 36;
    expect(isTakeFresh(wide, song.aiArtifacts[0]!)).toBe(false);
    const played = segmentsPlayed(wide);
    expect(played).not.toContain(SEG);
    expect(played).toContain(CH);
  });
});

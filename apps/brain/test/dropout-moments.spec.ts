// The dropout (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R4): suggested under the last word before each chorus
// (of the section's sung and rapped lines, the one ending latest), only when that word ends at least half a beat before
// the chorus, ranked high and offered at that line end with its other effects, at most one per song (never copied),
// planned with its span and never sent to the vocals service; the language model is told of it in plain English.
import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import type { ChatMessage, ChatModel } from '../src/llm/chatModel.js';
import { lyricCues } from '../src/vocalFx/cues.js';
import { chooseMoments, copyMoments, DROPOUT_STRENGTH, melodyCandidates, ONE_DROPOUT, type Candidate, type Line } from '../src/vocalFx/moments.js';
import { planMoment, serviceMoment } from '../src/vocalFx/vocalFxTask.js';

const BPM = 120; // a beat is 0.5 s
const bars = (n: number) => Array.from({ length: n }, () => ({}));
const song = {
  bpm: BPM,
  songStructure: [
    { name: 'verse1', bars: bars(4) },
    { name: 'chorus1', bars: bars(2) },
    { name: 'verse2', bars: bars(4) },
    { name: 'chorus2', bars: bars(2) },
  ],
} as unknown as Song;

type Next = Line['nextSection'];
const NEXT: Record<string, Next> = {
  verse1: { segment: 'chorus1', type: 'chorus' },
  chorus1: { segment: 'verse2', type: 'verse' },
  verse2: { segment: 'chorus2', type: 'chorus' },
  chorus2: null,
};
const START: Record<string, number> = { verse1: 0, chorus1: 16, verse2: 24, chorus2: 40 };
const LEN: Record<string, number> = { verse1: 16, chorus1: 8, verse2: 16, chorus2: 8 };
/** A sung line of two words, each a beat long, sung on to `end` beats for the second. */
const lead = (segment: string, index: number, at: number, a: string, b: string, end = at + 2): Line => ({
  segment, index,
  notes: [{ start: at, duration: 1, midi: 60, word: a }, { start: at + 1, duration: 1, midi: 62, word: b }],
  sungEnds: [at + 1, end], text: `${a} ${b}`, sectionBeats: LEN[segment]!, sectionStart: START[segment]!, nextSection: NEXT[segment]!,
});
const LINES: Line[] = [
  lead('verse1', 0, 0, 'Hold', 'on'),
  lead('verse1', 1, 8, 'come', 'home'), // ends at beat 10: 6 beats before the chorus
  lead('chorus1', 0, 0, 'Oh', 'yeah'),
  lead('verse2', 0, 0, 'Hold', 'on'),
  lead('verse2', 1, 8, 'come', 'home'),
  lead('chorus2', 0, 0, 'Oh', 'yeah'),
];
const dropouts = (cs: readonly Candidate[]) => cs.filter((c) => c.effect === 'dropout');

describe('dropout candidates', () => {
  it('one under the last word of each section before a chorus, ranked high; none before a verse or in the last section', () => {
    const cands = dropouts(melodyCandidates(song, LINES, 'Zebra Quartz'));
    expect(cands.map((c) => [c.segment, c.line, c.firstNote, c.lastNote, c.strength])).toEqual([
      ['verse1', 1, 1, 1, DROPOUT_STRENGTH],
      ['verse2', 1, 1, 1, DROPOUT_STRENGTH],
    ]);
    expect(DROPOUT_STRENGTH).toBeGreaterThan(2.1); // above the title's reverb bloom and every line end
  });

  it('on the rap line when it ends later than the sung one', () => {
    const rap: Line = { segment: 'verse1', index: 0, notes: [{ start: 13, duration: 0.5, word: 'yo' }, { start: 14, duration: 0.6, word: 'go' }], sungEnds: [13.6, 14.9], text: 'yo go', sectionBeats: 16, sectionStart: 0, rap: { takeId: 'r', takeSec: 9, rollsIntoChorus: true }, nextSection: NEXT['verse1']! };
    const cands = dropouts(melodyCandidates(song, [...LINES.slice(0, 2), rap, ...LINES.slice(2)], 'Zebra Quartz'));
    expect(cands[0]).toMatchObject({ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, rap: true });
  });
});

describe('choosing the dropout', () => {
  it('at most one per song, at a position of its own: the line end\'s effect on the same word is chosen beside it', () => {
    const { chosen, dropped } = chooseMoments(melodyCandidates(song, LINES, 'Zebra Quartz'), LINES, BPM);
    const all = chosen.flatMap((c) => [c, ...c.alternatives]);
    expect(dropouts(all)).toHaveLength(1);
    const top = chosen.find((c) => c.effect === 'dropout')!;
    // ticked, though the chorus's entry effect on the next line is ticked too (a dropout is on the band: the
    // adjacent-lines rule leaves it out)
    expect(top).toMatchObject({ segment: 'verse1', line: 1, firstNote: 1, lastNote: 1, on: true, alternatives: [] });
    expect(chosen.find((c) => c.segment === 'chorus1' && c.line === 0)!.on).toBe(true);
    // the band and the voice never clash: "home" keeps a line-end effect of its own, with its own alternatives
    const voice = chosen.find((c) => c.segment === 'verse1' && c.line === 1 && c.effect !== 'dropout')!;
    expect(['delayThrow', 'echo', 'reverbThrow', 'tapeStop', 'syllableDelay']).toContain(voice.effect);
    expect(voice.alternatives.map((a) => a.effect)).not.toContain('dropout');
    expect(dropped.filter((d) => d.c.effect === 'dropout').map((d) => [d.c.segment, d.why])).toEqual([['verse2', ONE_DROPOUT]]);
  });

  it('a kept dropout counts: no new one is suggested', () => {
    const kept = { ...dropouts(melodyCandidates(song, LINES, 'Zebra Quartz'))[1]!, id: 'kept-dropout' };
    const { chosen } = chooseMoments(melodyCandidates(song, LINES, 'Zebra Quartz'), LINES, BPM, { fixed: [kept] });
    expect(dropouts(chosen.flatMap((c) => [c, ...c.alternatives]))).toEqual([]);
  });

  it('not when the word ends less than half a beat before the chorus', () => {
    const late = LINES.map((l) => (l.segment === 'verse1' && l.index === 1 ? { ...l, sungEnds: [9, 15.7] } : l));
    const { dropped, chosen } = chooseMoments(melodyCandidates(song, late, 'Zebra Quartz'), late, BPM);
    expect(dropped.find((d) => d.c.effect === 'dropout' && d.c.segment === 'verse1')!.why).toMatch(/half a beat before chorus1/u);
    // the other verse's dropout takes its place
    expect(chosen.find((c) => c.effect === 'dropout')!.segment).toBe('verse2');
  });

  it('is never copied into the other sections of its type', () => {
    const { chosen } = chooseMoments(melodyCandidates(song, LINES, 'Zebra Quartz'), LINES, BPM);
    const { copies, skipped } = copyMoments(song, LINES, BPM, chosen);
    expect(dropouts(copies.flatMap((c) => [c, ...c.alternatives]))).toEqual([]);
    expect(skipped.filter((x) => x.c.effect === 'dropout').map((x) => [x.segment, x.why])).toEqual([['verse2', ONE_DROPOUT]]);
  });
});

describe('planning the dropout', () => {
  it('its span runs from the word\'s sung onset (take delay in) to the next section, and it is never sent to the service', () => {
    const c = dropouts(melodyCandidates(song, LINES, 'Zebra Quartz'))[0]!;
    const m = planMoment({ ...c, on: true, rank: 0, position: 1 }, 0, LINES, BPM, 'a'.repeat(64));
    expect(m.wordStartSec).toBeCloseTo(4.5 + 0.006, 9);
    expect(m.wordEndSec).toBeCloseTo(8, 9);
    expect(() => serviceMoment(m)).toThrow(/never sent to the vocals service/u);
  });
});

describe('the language model and the dropout', () => {
  const answering = (cues: unknown[]) => {
    const seen: string[] = [];
    const model: ChatModel = {
      complete: (messages: readonly ChatMessage[]) => {
        seen.push(messages.map((x) => x.content).join('\n'));
        return Promise.resolve(JSON.stringify({ cues }));
      },
    };
    return { model, seen };
  };

  it('is told in plain English what a dropout does, and may suggest one', async () => {
    const { model, seen } = answering([{ section: 'Verse 1', line: 2, word: 'home', effect: 'dropout', reason: 'The chorus lands.' }]);
    const cues = await lyricCues(model, LINES, 'Zebra Quartz', BPM);
    expect(seen[0]).toContain('"dropout": a dropout: the whole band drops out under the last word before the chorus, so the chorus hits harder.');
    expect(cues).toEqual([expect.objectContaining({ segment: 'verse1', line: 1, firstNote: 1, lastNote: 1, effect: 'dropout', source: 'lyrics' })]);
  });

  it('an answer with two dropouts goes back to the model', async () => {
    const two = [
      { section: 'Verse 1', line: 2, word: 'home', effect: 'dropout', reason: 'a' },
      { section: 'Verse 2', line: 2, word: 'home', effect: 'dropout', reason: 'b' },
    ];
    const { model, seen } = answering(two);
    await expect(lyricCues(model, LINES, 'Zebra Quartz', BPM)).rejects.toThrow(/at most 1/u);
    expect(seen.length).toBe(3);
  });
});

describe('the dropout ranks high (the well-placed moment)', () => {
  it('after the chorus entry effects (and the model\'s cues), ahead of the round robin of the other melody moments (stronger hard tunes too)', () => {
    const names = [...Array.from({ length: 11 }, (_, i) => `verse${i + 1}`), 'chorus1'];
    const many = { bpm: BPM, songStructure: names.map((name) => ({ name, bars: bars(name === 'chorus1' ? 2 : 4) })) } as unknown as Song;
    const lines: Line[] = names.map((segment, i) => ({
      segment, index: 0,
      // six words jumping between two notes: a hard tune on every line (5 changes, strength 2.5, above the dropout's)
      notes: ['we', 'go', 'up', 'and', 'come', 'home'].map((word, k) => ({ start: 4 + k, duration: 1, midi: k % 2 ? 64 : 60, word })),
      sungEnds: [5, 6, 7, 8, 9, 10], text: 'we go up and come home', sectionBeats: segment === 'chorus1' ? 8 : 16, sectionStart: i * 16,
      nextSection: i + 1 < names.length ? { segment: names[i + 1]!, type: names[i + 1] === 'chorus1' ? 'chorus' : 'verse' } : null,
    }));
    const cands = melodyCandidates(many, lines, 'Zebra Quartz');
    expect(dropouts(cands).map((c) => c.segment)).toEqual(['verse11']);
    expect(cands.filter((c) => c.effect === 'hardTune' && c.strength > DROPOUT_STRENGTH)).toHaveLength(12);
    const { chosen } = chooseMoments(cands, lines, BPM);
    expect(chosen.length).toBe(10);
    // ranked right after the chorus's entry effect (rank 0), ahead of every hard tune and line end
    expect(chosen.find((c) => c.effect === 'dropout')).toMatchObject({ segment: 'verse11', on: true, rank: 1 });
    expect(chosen.find((c) => c.segment === 'chorus1')).toMatchObject({ effect: 'reverseSwell', rank: 0 });
  });
});

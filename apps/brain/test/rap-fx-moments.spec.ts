// Add vocal FX on rap (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R2): the melody's moments on rap lines, the
// choice among lead and rap moments, and the language model's cues on rap lines.
import { describe, expect, it } from 'vitest';

import type { ChatMessage, ChatModel } from '../src/llm/chatModel.js';
import { lyricCues } from '../src/vocalFx/cues.js';
import { BEAT_REPEAT_STRENGTH, chooseMoments, LOW_DOUBLE_STRENGTH, melodyCandidates, RAP_EFFECTS, RAP_ONLY_EFFECTS, RHYME_STACK_FIRST_LINE_STRENGTH, RHYME_STACK_STRENGTH, type Line } from '../src/vocalFx/moments.js';
import { planMoment, serviceMoment } from '../src/vocalFx/vocalFxTask.js';
import type { Song } from '@casperaki/song-schema';

const BPM = 120; // a beat is 0.5 s
/** What follows verse1 (Line.nextSection: a dropout runs to it, Task R4). */
const V1_NEXT = { segment: 'chorus1', type: 'chorus' as const };
const song = { bpm: BPM, songStructure: [{ name: 'verse1', bars: [{}, {}, {}, {}] }, { name: 'chorus1', bars: [{}, {}] }] } as unknown as Song;

/** A rap word: start and aligned end in seconds; its sung end is given in seconds too. */
const w = (text: string, start: number, end: number) => ({ word: text, start: (start * BPM) / 60, duration: ((end - start) * BPM) / 60 });
const beats = (sec: number) => (sec * BPM) / 60;

// verse1 rap: line 0 "Saw you first" ending at 1.35 s (sung end), the next rap word at 4 s (5.3 beats of gap);
// line 1 "Got weak" ending 4.75 s, then line 2 "So deep" right after it (no gap).
const RAP: Line[] = [
  { segment: 'verse1', index: 0, notes: [w('Saw', 0.2, 0.3), w('you', 0.36, 0.44), w('first', 1.0, 1.2)], sungEnds: [beats(0.36), beats(0.59), beats(1.35)], text: 'Saw you first', sectionBeats: 16, sectionStart: 0, nextSection: V1_NEXT, rap: { takeId: 'rap-take', takeSec: 9.5, rollsIntoChorus: true } },
  { segment: 'verse1', index: 1, notes: [w('Got', 4.0, 4.1), w('weak', 4.2, 4.6)], sungEnds: [beats(4.2), beats(4.75)], text: 'Got weak', sectionBeats: 16, sectionStart: 0, nextSection: V1_NEXT, rap: { takeId: 'rap-take', takeSec: 9.5, rollsIntoChorus: true } },
  { segment: 'verse1', index: 2, notes: [w('So', 4.8, 4.9), w('deep', 4.95, 5.2)], sungEnds: [beats(4.95), beats(5.35)], text: 'So deep', sectionBeats: 16, sectionStart: 0, nextSection: V1_NEXT, rap: { takeId: 'rap-take', takeSec: 9.5, rollsIntoChorus: true } },
];
// a sung lead line in chorus1
const LEAD: Line = { segment: 'chorus1', index: 0, notes: [{ start: 0, duration: 1, midi: 60, word: 'Oh' }, { start: 2, duration: 1, midi: 64, word: 'Yeah' }, { start: 4, duration: 1, midi: 67, word: 'Now' }], sungEnds: [1, 3, 5], text: 'Oh Yeah Now', sectionBeats: 8, sectionStart: 16, nextSection: null };
const LINES = [...RAP, LEAD];

describe('melodyCandidates on rap lines', () => {
  const cands = melodyCandidates(song, LINES, 'Zebra Quartz');
  const rapCands = cands.filter((c) => c.segment === 'verse1');

  it('every moment on a rap line is marked rap; the lead line\'s are not', () => {
    expect(rapCands.length).toBeGreaterThan(0);
    expect(rapCands.every((c) => c.rap === true)).toBe(true);
    expect(cands.filter((c) => c.segment === 'chorus1').every((c) => c.rap === undefined)).toBe(true);
  });

  it('offers no hard tune, syllable delay or reverb bloom on rap, only effects of RAP_EFFECTS', () => {
    expect(rapCands.every((c) => RAP_EFFECTS.includes(c.effect))).toBe(true);
    // the lead line with 2 pitch changes does get a hard tune
    expect(cands.some((c) => c.segment === 'chorus1' && c.effect === 'hardTune')).toBe(true);
  });

  it('offers the line-end effects on a rap line end with a gap after it, and none where the next line follows at once', () => {
    // and the rhyme stack (Task R3) on every rap line's last word, gap or not
    expect(rapCands.filter((c) => c.line === 0 && c.firstNote === 2).map((c) => c.effect).sort()).toEqual(['delayThrow', 'echo', 'reverbThrow', 'tapeStop', 'rhymeStack'].sort());
    expect(rapCands.filter((c) => c.line === 1 && c.firstNote === 1).map((c) => c.effect)).toEqual(['rhymeStack']);
  });

  it('chooseMoments takes rap moments with lead ones, one per rap line, and names the track in nothing else', () => {
    const { chosen } = chooseMoments(cands, LINES, BPM);
    // one vocal effect per rap line; a dropout (Task R4: on the band) may sit beside one
    const rapChosen = chosen.filter((c) => c.rap === true && c.effect !== 'dropout');
    expect(rapChosen.length).toBeGreaterThan(0);
    expect(new Set(rapChosen.map((c) => c.line)).size).toBe(rapChosen.length);
  });
});

describe('lyricCues on rap lines', () => {
  const answers = (cues: unknown[][]) => {
    const sent: ChatMessage[][] = [];
    const m: ChatModel = {
      complete: async (messages) => {
        sent.push([...messages]);
        const a = cues.shift();
        if (a === undefined) throw new Error('no more answers');
        return JSON.stringify({ cues: a });
      },
    };
    return { m, sent };
  };

  it('shows the rap lines marked (rap), says which effects they take, and parses a cue on one as a rap moment', async () => {
    const { m, sent } = answers([[{ section: 'Verse 1 (rap)', line: 2, word: 'weak', effect: 'telephone', reason: 'A weak, thin voice.' }]]);
    const cues = await lyricCues(m, LINES, 'Night Call', BPM);
    expect(cues).toEqual([{ segment: 'verse1', line: 1, firstNote: 0, lastNote: 1, effect: 'telephone', reason: 'A weak, thin voice.', source: 'lyrics', strength: 0, rap: true }]);
    const prompt = sent[0]!.map((x) => x.content).join('\n');
    expect(prompt).toContain('- Verse 1 (rap), line 1: Saw you first');
    expect(prompt).toContain('- Chorus 1, line 1: Oh Yeah Now');
    expect(prompt).toContain(`The lines marked (rap) are rapped, not sung, and can take only these effects: ${RAP_EFFECTS.map((e) => `"${e}"`).join(', ')}.`);
    // fix round 1: the intro names both kinds of line, and the effects that do not apply to rap are named plainly
    expect(prompt).toContain('Here are the sung and rapped lines of a pop song called "Night Call", in order.');
    expect(prompt).toContain('These effects do not apply to the rap lines: "hardTune", "syllableDelay", "reverbBloom".');
  });

  it('sends a cue with an effect a rap line cannot take back to the model, saying why', async () => {
    const { m, sent } = answers([
      [{ section: 'Verse 1 (rap)', line: 1, word: 'first', effect: 'hardTune', reason: 'r' }],
      [{ section: 'Verse 1 (rap)', line: 1, word: 'first', effect: 'delayThrow', reason: 'r' }],
    ]);
    const cues = await lyricCues(m, LINES, 'Night Call', BPM);
    expect(cues.map((c) => [c.effect, c.rap])).toEqual([['delayThrow', true]]);
    expect(sent[1]!.at(-1)!.content).toContain('"hardTune" cannot go on a rapped line (Verse 1 (rap), line 1)');
  });
});

describe('rulings round (Task R2)', () => {
  it('a rap line end with half a beat of gap (but under a beat) is offered the delay and reverb throws, and they are chosen', () => {
    // "Saw you first" ends 1.35 s; the next rap line at 1.70 s: 0.7 beats
    const near: Line[] = [
      { ...RAP[0]! },
      { segment: 'verse1', index: 1, notes: [w('Got', 1.7, 1.8), w('weak', 1.9, 2.3)], sungEnds: [beats(1.9), beats(2.45)], text: 'Got weak', sectionBeats: 16, sectionStart: 0, nextSection: V1_NEXT, rap: { takeId: 'rap-take', takeSec: 9.5, rollsIntoChorus: true } },
    ];
    const cands = melodyCandidates(song, near, 'Zebra Quartz').filter((c) => c.line === 0 && c.firstNote === 2);
    expect(cands.map((c) => c.effect)).toEqual(expect.arrayContaining(['delayThrow', 'reverbThrow']));
    const { chosen } = chooseMoments(cands, near, BPM);
    // since Task R3 the rhyme stack leads there, the two throws its alternatives
    expect(chosen.map((c) => [c.effect, c.rap, c.alternatives.map((a) => a.effect)])).toEqual([['rhymeStack', true, ['delayThrow', 'reverbThrow']]]);
  });

  it('a rejection matches its own track only: the lead\'s (no track) leaves the rap\'s moment, the rap\'s drops it', () => {
    const cands = melodyCandidates(song, LINES, 'Zebra Quartz').filter((c) => c.segment === 'verse1' && c.line === 0 && c.effect === 'delayThrow');
    expect(cands).toHaveLength(1);
    const leadRejected = chooseMoments(cands, LINES, BPM, { rejected: [{ segment: 'verse1', effect: 'delayThrow', words: 'first' }] });
    expect(leadRejected.chosen.map((c) => c.effect)).toEqual(['delayThrow']);
    const rapRejected = chooseMoments(cands, LINES, BPM, { rejected: [{ segment: 'verse1', effect: 'delayThrow', words: 'first', track: 'Rap' }] });
    expect(rapRejected.chosen).toEqual([]);
    expect(rapRejected.dropped.map((d) => d.why)).toEqual(['you rejected this before']);
    // and a rap record leaves a lead moment on the same words
    const leadCands = melodyCandidates(song, [LEAD], 'Zebra Quartz').filter((c) => c.effect === 'delayThrow');
    const kept = chooseMoments(leadCands, [LEAD], BPM, { rejected: [{ segment: 'chorus1', effect: 'delayThrow', words: 'Now', track: 'Rap' }] });
    expect(kept.chosen).toHaveLength(1);
    expect(chooseMoments(leadCands, [LEAD], BPM, { rejected: [{ segment: 'chorus1', effect: 'delayThrow', words: 'Now' }] }).chosen).toHaveLength(0);
  });
});

describe('fix round 1 (Task R2)', () => {
  it('rap line ends do not move the lead\'s turn of line-end effects: the lead\'s candidates are the same with or without rap lines', () => {
    // chorus1: three lead lines; the first two end with exactly a beat of gap after a one-beat word (no echo fits:
    // the line-end effects take turns)
    const leadLines: Line[] = [
      { segment: 'chorus1', index: 0, notes: [{ start: 0, duration: 1, midi: 60, word: 'Oh' }], sungEnds: [1], text: 'Oh', sectionBeats: 8, sectionStart: 16, nextSection: null },
      { segment: 'chorus1', index: 1, notes: [{ start: 2, duration: 1, midi: 62, word: 'Yeah' }], sungEnds: [3], text: 'Yeah', sectionBeats: 8, sectionStart: 16, nextSection: null },
      { segment: 'chorus1', index: 2, notes: [{ start: 4, duration: 1, midi: 64, word: 'Now' }], sungEnds: [5], text: 'Now', sectionBeats: 8, sectionStart: 16, nextSection: null },
    ];
    // verse1 rap: a line end with 0.7 beats of gap (the throws only), before the chorus
    const rap: Line[] = [
      { ...RAP[0]! },
      { segment: 'verse1', index: 1, notes: [w('Got', 1.7, 1.8), w('weak', 1.9, 2.3)], sungEnds: [beats(1.9), beats(2.45)], text: 'Got weak', sectionBeats: 16, sectionStart: 0, nextSection: V1_NEXT, rap: { takeId: 'rap-take', takeSec: 9.5, rollsIntoChorus: true } },
    ];
    const alone = melodyCandidates(song, leadLines, 'Zebra Quartz');
    const withRap = melodyCandidates(song, [...rap, ...leadLines], 'Zebra Quartz').filter((c) => c.rap === undefined);
    expect(withRap).toEqual(alone);
    expect(chooseMoments(withRap, [...rap, ...leadLines], BPM).chosen.map((c) => [c.line, c.effect])).toEqual(chooseMoments(alone, leadLines, BPM).chosen.map((c) => [c.line, c.effect]));
  });
});

describe('the rap effects (Task R3): rhyme stack, low double, beat repeat', () => {
  // verse1 (16 beats, 8 s) as above, with a fourth line "Keep it real" whose "it" (7.1 s, beat 14.2) and "real" start in
  // the last half bar (beats 14-16); then chorus1
  const KEEP: Line = { segment: 'verse1', index: 3, notes: [w('Keep', 6.0, 6.2), w('it', 7.1, 7.2), w('real', 7.5, 7.8)], sungEnds: [beats(6.35), beats(7.35), beats(7.95)], text: 'Keep it real', sectionBeats: 16, sectionStart: 0, nextSection: V1_NEXT, rap: { takeId: 'rap-take', takeSec: 9.5, rollsIntoChorus: true } };
  const VERSE = [...RAP, KEEP];
  // the chorus's lead starting on its second bar: no entry effect of the chorus reaches back into the verse's last
  // half bar
  const LATE: Line = { ...LEAD, notes: LEAD.notes.map((x) => ({ ...x, start: x.start + 4 })), sungEnds: LEAD.sungEnds.map((e) => e + 4) };
  const ALL = [...VERSE, LATE];
  const cands = melodyCandidates(song, ALL, 'Zebra Quartz');
  const of = (effect: string) => cands.filter((c) => c.effect === effect).map((c) => [c.line, c.firstNote, c.lastNote, c.strength]);

  it('a rhyme stack on every rap line\'s last word, ranked higher on a couplet\'s second line; none on the lead', () => {
    expect(RHYME_STACK_STRENGTH).toBeGreaterThan(RHYME_STACK_FIRST_LINE_STRENGTH);
    expect(of('rhymeStack')).toEqual([
      [0, 2, 2, RHYME_STACK_FIRST_LINE_STRENGTH],
      [1, 1, 1, RHYME_STACK_STRENGTH],
      [2, 1, 1, RHYME_STACK_FIRST_LINE_STRENGTH],
      [3, 2, 2, RHYME_STACK_STRENGTH],
    ]);
    expect(cands.filter((c) => c.rap === undefined && RAP_ONLY_EFFECTS.includes(c.effect))).toEqual([]);
  });

  it('a low double on the last word of the section\'s last rap line', () => {
    expect(of('lowDouble')).toEqual([[3, 2, 2, LOW_DOUBLE_STRENGTH]]);
  });

  it('a beat repeat on a verse\'s rap followed by a chorus: from the first word starting in its last half bar to the last one starting there', () => {
    expect(of('beatRepeat')).toEqual([[3, 1, 2, BEAT_REPEAT_STRENGTH]]);
    // not before another verse, not on a chorus's rap, not where no word starts in the last half bar
    // a rap section that does not roll into a pre-chorus or chorus (before another verse, or a chorus's rap): the
    // lines tell (Line.rap.rollsIntoChorus, the rule of taste the suggestion keeps to)
    const elsewhere = VERSE.map((l) => ({ ...l, rap: { ...l.rap!, rollsIntoChorus: false } }));
    expect(melodyCandidates(song, elsewhere, 'Zebra Quartz').some((c) => c.effect === 'beatRepeat')).toBe(false);
    expect(melodyCandidates(song, [...RAP, LEAD], 'Zebra Quartz').some((c) => c.effect === 'beatRepeat')).toBe(false);
  });

  it('chooses the beat repeat at the verse\'s last line end, the low double and the rhyme stack its alternatives', () => {
    const { chosen } = chooseMoments(cands, ALL, BPM);
    const last = chosen.find((c) => c.rap === true && c.line === 3)!;
    expect([last.effect, ...last.alternatives.map((a) => a.effect)]).toEqual(['beatRepeat', 'lowDouble', 'rhymeStack']);
  });

  it('stands beside a chorus entry effect on the chorus\'s first beat (rulings round: a lead-in before its own section does not clash with a rap effect)', () => {
    const onBeat: Line = { ...LATE, notes: LATE.notes.map((x) => ({ ...x, start: x.start - 4 })), sungEnds: LATE.sungEnds.map((e) => e - 4) };
    const lines = [...VERSE, onBeat];
    const { chosen } = chooseMoments(melodyCandidates(song, lines, 'Zebra Quartz'), lines, BPM);
    expect(chosen.some((c) => c.effect === 'beatRepeat')).toBe(true);
    expect(chosen.some((c) => c.segment === 'chorus1' && c.line === 0 && c.firstNote === 0 && ['reverseSwell', 'stutter', 'pingPongStutter'].includes(c.effect))).toBe(true);
  });

  it('names only the words starting in its half bar, and still groups with the line end\'s low double and rhyme stack (fix round 1)', () => {
    // "Keep it real yo": "yo" (8.2 s) is past the section end, on the same line
    const on: Line = { ...KEEP, notes: [...KEEP.notes, w('yo', 8.2, 8.4)], sungEnds: [KEEP.sungEnds[0]!, KEEP.sungEnds[1]!, KEEP.sungEnds[2]!, beats(8.55)], text: 'Keep it real yo' };
    const ls = [...RAP, on, LATE];
    const cs = melodyCandidates(song, ls, 'Zebra Quartz');
    expect(cs.filter((c) => c.effect === 'beatRepeat').map((c) => [c.line, c.firstNote, c.lastNote])).toEqual([[3, 1, 2]]);
    const last = chooseMoments(cs, ls, BPM).chosen.find((c) => c.rap === true && c.line === 3)!;
    expect([last.effect, ...last.alternatives.map((a) => a.effect)]).toEqual(['beatRepeat', 'lowDouble', 'rhymeStack']);
  });

  it('plans a beat repeat to the padded end of its last word when that runs past the section end (rulings round)', () => {
    const late: Line = { ...KEEP, notes: [KEEP.notes[0]!, KEEP.notes[1]!, w('real', 7.5, 8.3)], sungEnds: [KEEP.sungEnds[0]!, KEEP.sungEnds[1]!, beats(8.45)] };
    const ls = [...RAP, late];
    const c = melodyCandidates(song, ls, 'Zebra Quartz').find((x) => x.effect === 'beatRepeat')!;
    const m = serviceMoment(planMoment({ ...c, on: true, rank: 0, position: 0 }, 0, ls, BPM, 'c'.repeat(64), { rapTrack: 'Rap' }));
    expect(m['word_start_s']).toBe(7);
    expect(m['word_end_s']).toBeCloseTo(8.45, 9);
  });

  it('plans them for the service: rhyme_stack and low_double on their word, beat_repeat on the half bar to the section end', () => {
    const sha = 'c'.repeat(64);
    const plan = (c: (typeof cands)[number]) => serviceMoment(planMoment({ ...c, on: true, rank: 0, position: 0 }, 0, ALL, BPM, sha, { rapTrack: 'Rap' }));
    const stack = plan(cands.find((c) => c.effect === 'rhymeStack' && c.line === 3)!);
    expect(stack).toMatchObject({ effect: 'rhyme_stack', word_start_s: 7.5, notes: [] });
    expect(stack['word_end_s']).toBeCloseTo(7.95, 9);
    const low = plan(cands.find((c) => c.effect === 'lowDouble')!);
    expect(low).toMatchObject({ effect: 'low_double', word_start_s: 7.5, notes: [] });
    const roll = plan(cands.find((c) => c.effect === 'beatRepeat')!);
    expect(roll).toMatchObject({ effect: 'beat_repeat', words: 'it real', word_start_s: 7, word_end_s: 8, notes: [] });
    for (const m of [stack, low, roll]) expect(Object.keys(m).filter((k) => k.startsWith('gap') || k === 'words_start_s')).toEqual([]);
  });
});

describe('lyricCues and the rap effects (Task R3)', () => {
  const answers = (cues: unknown[][]) => {
    const sent: ChatMessage[][] = [];
    const m: ChatModel = {
      complete: async (messages) => {
        sent.push([...messages]);
        const a = cues.shift();
        if (a === undefined) throw new Error('no more answers');
        return JSON.stringify({ cues: a });
      },
    };
    return { m, sent };
  };

  it('describes them in plain English, says they go on rap lines only, and names the punch words for the low double', async () => {
    const { m, sent } = answers([[]]);
    await lyricCues(m, LINES, 'Night Call', BPM);
    const prompt = sent[0]!.map((x) => x.content).join('\n');
    for (const e of RAP_ONLY_EFFECTS) expect(prompt).toContain(`- "${e}":`);
    expect(prompt).toContain('These effects go only on the rap lines: "rhymeStack", "lowDouble", "beatRepeat".');
    expect(prompt).toMatch(/"lowDouble": [^\n]*a punchline or hook word/u);
  });

  it('leaves them out of a song with no rap lines', async () => {
    const { m, sent } = answers([[]]);
    await lyricCues(m, [LEAD], 'Night Call', BPM);
    const prompt = sent[0]!.map((x) => x.content).join('\n');
    for (const e of RAP_ONLY_EFFECTS) expect(prompt).not.toContain(`"${e}"`);
  });

  it('parses a low double on any rapped word; sends back a rap effect on a sung line and a rhyme stack off the line\'s end', async () => {
    const { m, sent } = answers([
      [
        { section: 'Chorus 1', line: 1, word: 'Now', effect: 'lowDouble', reason: 'r' },
        { section: 'Verse 1 (rap)', line: 2, word: 'Got', effect: 'rhymeStack', reason: 'r' },
      ],
      [
        { section: 'Verse 1 (rap)', line: 2, word: 'Got', effect: 'lowDouble', reason: 'The punchline.' },
        { section: 'Verse 1 (rap)', line: 2, word: 'weak', effect: 'rhymeStack', reason: 'The rhyme.' },
      ],
    ]);
    const cues = await lyricCues(m, LINES, 'Night Call', BPM);
    expect(cues.map((c) => [c.effect, c.line, c.firstNote, c.lastNote, c.rap])).toEqual([
      ['lowDouble', 1, 0, 0, true],
      ['rhymeStack', 1, 1, 1, true],
    ]);
    const back = sent[1]!.at(-1)!.content;
    expect(back).toContain('"lowDouble" goes only on a rapped line, and Chorus 1, line 1 is sung');
    expect(back).toContain('A "rhymeStack" goes on the last word of its line only: "Got" is not the last word of Verse 1 (rap), line 2');
  });

  it('a beat repeat named on a section\'s rap is the section\'s last half bar (from its first word there to the line\'s end)', async () => {
    const KEEP: Line = { segment: 'verse1', index: 3, notes: [w('Keep', 6.0, 6.2), w('it', 7.1, 7.2), w('real', 7.5, 7.8)], sungEnds: [beats(6.35), beats(7.35), beats(7.95)], text: 'Keep it real', sectionBeats: 16, sectionStart: 0, nextSection: V1_NEXT, rap: { takeId: 'rap-take', takeSec: 9.5, rollsIntoChorus: true } };
    const { m } = answers([[{ section: 'Verse 1 (rap)', line: 4, word: 'real', effect: 'beatRepeat', reason: 'Roll into the chorus.' }]]);
    const cues = await lyricCues(m, [...RAP, KEEP, LEAD], 'Night Call', BPM);
    expect(cues.map((c) => [c.effect, c.line, c.firstNote, c.lastNote, c.rap])).toEqual([['beatRepeat', 3, 1, 2, true]]);
  });
});

describe('fix round 1 (Task R3): the beat repeat in the prompt', () => {
  it('says it belongs at the end of a verse\'s rap just before a pre-chorus or chorus', async () => {
    const sent: ChatMessage[][] = [];
    const m: ChatModel = { complete: async (messages) => (sent.push([...messages]), JSON.stringify({ cues: [] })) };
    await lyricCues(m, LINES, 'Night Call', BPM);
    expect(sent[0]!.map((x) => x.content).join('\n')).toMatch(/"beatRepeat": [^\n]*at the end of a verse's rap that comes just before a pre-chorus or chorus/u);
  });
});

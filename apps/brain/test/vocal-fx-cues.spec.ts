// Add vocal FX: effect cues from the language model reading the lyrics (src/vocalFx/cues.ts).
import type { SungNote } from '@casperaki/arrangement';
import { describe, expect, it } from 'vitest';

import type { ChatMessage, ChatModel } from '../src/llm/chatModel.js';
import { lyricCues, MAX_ROUNDS } from '../src/vocalFx/cues.js';
import type { Line } from '../src/vocalFx/moments.js';

const n = (start: number, duration: number, word: string): SungNote => ({ start, duration, midi: 64, word, phonemes: ['ah'] });
/** The lines' sung ends (the cue tests do not depend on them): the written ends. */
const ends = (ns: SungNote[]) => ns.map((x) => x.start + x.duration);

const LINES: Line[] = [
  { segment: 'verse1', index: 0, notes: [n(0, 1, 'Call'), n(1, 1, 'Me'), n(2, 1, 'On'), n(3, 0.5, 'The'), n(3.5, 0.5, 'Phone')], sungEnds: ends([n(0, 1, 'Call'), n(1, 1, 'Me'), n(2, 1, 'On'), n(3, 0.5, 'The'), n(3.5, 0.5, 'Phone')]), text: 'Call Me On The Phone', sectionBeats: 16, sectionStart: 0 },
  { segment: 'verse1', index: 1, notes: [n(6, 1, 'Fall-'), n(7, 1, 'Ing'), n(8, 1, 'Down')], sungEnds: ends([n(6, 1, 'Fall-'), n(7, 1, 'Ing'), n(8, 1, 'Down')]), text: 'Falling Down', sectionBeats: 16, sectionStart: 0 },
  { segment: 'chorus1', index: 0, notes: [n(0, 2, 'E-'), n(2, 1, 'Cho')], sungEnds: ends([n(0, 2, 'E-'), n(2, 1, 'Cho')]), text: 'Echo', sectionBeats: 16, sectionStart: 0 },
];

/** A model that answers from a list, recording what it was sent. */
function model(answers: string[]) {
  const sent: ChatMessage[][] = [];
  const m: ChatModel = {
    complete: async (messages) => {
      sent.push([...messages]);
      const a = answers.shift();
      if (a === undefined) throw new Error('no more answers');
      return a;
    },
  };
  return { m, sent };
}

const answer = (cues: unknown[]) => JSON.stringify({ cues });

describe('lyricCues', () => {
  it('parses a good answer into candidates (a line effect covers the line, a word effect its notes)', async () => {
    const { m, sent } = model([
      answer([
        { section: 'Verse 1', line: 1, word: 'phone', effect: 'telephone', reason: 'The singer is on the phone.' },
        { section: 'Verse 1', line: 2, word: 'Falling', effect: 'tapeStop', reason: 'The voice falls like the words.' },
        { section: 'Chorus 1', line: 1, word: 'echo,', effect: 'delayThrow', reason: 'An echo on the word echo.' },
      ]),
    ]);
    const cues = await lyricCues(m, LINES, 'Night Call', 120);
    expect(cues).toEqual([
      { segment: 'verse1', line: 0, firstNote: 0, lastNote: 4, effect: 'telephone', reason: 'The singer is on the phone.', source: 'lyrics', strength: 0 },
      { segment: 'verse1', line: 1, firstNote: 0, lastNote: 1, effect: 'tapeStop', reason: 'The voice falls like the words.', source: 'lyrics', strength: 0 },
      { segment: 'chorus1', line: 0, firstNote: 0, lastNote: 1, effect: 'delayThrow', reason: 'An echo on the word echo.', source: 'lyrics', strength: 0 },
    ]);
    const prompt = sent[0]!.map((x) => x.content).join('\n');
    expect(prompt).toContain('"Night Call"');
    expect(prompt).toContain('Verse 1, line 1: Call Me On The Phone');
    expect(prompt).toContain('Chorus 1, line 1: Echo');
    expect(prompt).toMatch(/at most 6/u);
    expect(prompt).toMatch(/most lines should get no effect/iu);
    expect(prompt).toMatch(/one short sentence/u);
    for (const effect of ['delayThrow', 'stutter', 'telephone', 'underwater', 'reverseSwell', 'tapeStop', 'hardTune']) expect(prompt).toContain(`"${effect}"`);
    // hard tune is back (rebuilt on WORLD), described as it now sounds; the in-word stutter stays retired
    expect(prompt).toContain('every sung moment snapped to the melody\'s notes with instant jumps between them: the robotic Cher / T-Pain sound');
    expect(prompt).not.toMatch(/key|scale|scoop|vibrato/iu);
    expect(prompt).not.toContain('wordStutter');
  });

  it('puts a cue on a repeated word where its effect fits the melody', async () => {
    // "Again and again": only the second "again" has the gap after it a delay throw needs
    const lines: Line[] = [
      { segment: 'verse1', index: 0, notes: [n(1, 0.5, 'A-'), n(1.5, 0.5, 'Gain'), n(2, 0.5, 'And'), n(2.5, 0.5, 'A-'), n(3, 1, 'Gain')], sungEnds: ends([n(1, 0.5, 'A-'), n(1.5, 0.5, 'Gain'), n(2, 0.5, 'And'), n(2.5, 0.5, 'A-'), n(3, 1, 'Gain')]), text: 'Again And Again', sectionBeats: 16, sectionStart: 0 },
    ];
    const { m } = model([answer([{ section: 'Verse 1', line: 1, word: 'again', effect: 'delayThrow', reason: 'Again and again.' }])]);
    expect(await lyricCues(m, lines, 'Again', 120)).toMatchObject([{ firstNote: 3, lastNote: 4 }]);
    // a stutter fits neither "again" (no beat free before either): the first is taken, and chooseMoments drops it
    const { m: m2 } = model([answer([{ section: 'Verse 1', line: 1, word: 'again', effect: 'stutter', reason: 'Again.' }])]);
    expect(await lyricCues(m2, lines, 'Again', 120)).toMatchObject([{ firstNote: 0, lastNote: 1 }]);
  });

  it('matches words with digits', async () => {
    const lines: Line[] = [{ segment: 'verse1', index: 0, notes: [n(1, 1, 'Take'), n(2, 1, '2')], sungEnds: ends([n(1, 1, 'Take'), n(2, 1, '2')]), text: 'Take 2', sectionBeats: 16, sectionStart: 0 }];
    const { m } = model([answer([{ section: 'Verse 1', line: 1, word: '2', effect: 'stutter', reason: 'Take two.' }])]);
    expect(await lyricCues(m, lines, 'Two', 120)).toMatchObject([{ firstNote: 1, lastNote: 1 }]);
  });

  it('accepts an empty list of cues', async () => {
    const { m } = model([answer([])]);
    expect(await lyricCues(m, LINES, 'Night Call', 120)).toEqual([]);
  });

  it('re-asks once on an unknown word, then succeeds', async () => {
    const { m, sent } = model([
      answer([{ section: 'Verse 1', line: 1, word: 'radio', effect: 'telephone', reason: 'Phones.' }]),
      answer([{ section: 'Verse 1', line: 1, word: 'Phone', effect: 'telephone', reason: 'Phones.' }]),
    ]);
    const cues = await lyricCues(m, LINES, 'Night Call', 120);
    expect(cues).toHaveLength(1);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.at(-1)!.content).toMatch(/"radio" is not a word of Verse 1, line 1/u);
  });

  it('names unknown sections, lines, effects and too many cues', async () => {
    const seven = Array.from({ length: 7 }, () => ({ section: 'Verse 1', line: 1, word: 'Call', effect: 'stutter', reason: 'x' }));
    const { m, sent } = model([
      answer([{ section: 'Bridge', line: 1, word: 'Call', effect: 'stutter', reason: 'x' }]),
      answer([{ section: 'Verse 1', line: 9, word: 'Call', effect: 'stutter', reason: 'x' }]),
      answer([{ section: 'Verse 1', line: 1, word: 'Call', effect: 'autotune', reason: 'x' }]),
    ]);
    await expect(lyricCues(m, LINES, 'Night Call', 120)).rejects.toThrow(/^Add vocal FX: the language model gave no usable answer: /u);
    expect(sent[1]!.at(-1)!.content).toMatch(/no section "Bridge"/u);
    expect(sent[2]!.at(-1)!.content).toMatch(/Verse 1 has no line 9/u);
    const { m: m2, sent: sent2 } = model([answer(seven), answer([])]);
    expect(await lyricCues(m2, LINES, 'Night Call', 120)).toEqual([]);
    expect(sent2[1]!.at(-1)!.content).toMatch(/7 cues.*at most 6/u);
  });

  it('throws after 3 bad answers, with the last error', async () => {
    expect(MAX_ROUNDS).toBe(3);
    const { m, sent } = model(['not json', 'still not', answer([{ section: 'Verse 1', line: 1, word: 'Call', effect: 'stutter' }])]);
    await expect(lyricCues(m, LINES, 'Night Call', 120)).rejects.toThrow(/Add vocal FX: the language model gave no usable answer: .*"reason"/u);
    expect(sent).toHaveLength(3);
  });

  it('throws when there are no lines to read', async () => {
    const { m } = model([]);
    await expect(lyricCues(m, [], 'Night Call', 120)).rejects.toThrow(/no sung lines/u);
  });
});

describe('lyricCues: the add-on effects', () => {
  it('offers the new effects but not band stop, and asks for echoWords on an echo only', async () => {
    const { m, sent } = model([answer([])]);
    await lyricCues(m, LINES, 'Night Call', 120);
    const prompt = sent[0]!.map((x) => x.content).join('\n');
    for (const effect of ['echo', 'reverbThrow', 'tapeStop', 'stutter']) expect(prompt).toContain(`"${effect}":`);
    expect(prompt).not.toContain('bandStop');
    expect(prompt).toMatch(/"echoWords": only for an "echo"/u);
    expect(prompt).toMatch(/C-C-C-Casper/u);
    expect(prompt).not.toMatch(/n-n-notice/u);
    expect(prompt).toMatch(/speed and pitch of the voice wind down to a stop/u);
  });

  it('parses an echo cue with its echoWords as the most it may copy', async () => {
    const { m } = model([answer([{ section: 'Verse 1', line: 2, word: 'Down', effect: 'echo', reason: 'An answer.', echoWords: 2 }])]);
    expect(await lyricCues(m, LINES, 'Night Call', 120)).toEqual([
      { segment: 'verse1', line: 1, firstNote: 2, lastNote: 2, effect: 'echo', reason: 'An answer.', source: 'lyrics', strength: 0, echoWords: 2 },
    ]);
  });

  it('re-asks on an echo without echoWords, with echoWords out of 1 to 3, and on another effect with echoWords', async () => {
    const { m, sent } = model([
      answer([{ section: 'Verse 1', line: 2, word: 'Down', effect: 'echo', reason: 'x' }]),
      answer([{ section: 'Verse 1', line: 2, word: 'Down', effect: 'echo', reason: 'x', echoWords: 4 }]),
      answer([{ section: 'Verse 1', line: 2, word: 'Down', effect: 'reverbThrow', reason: 'x', echoWords: 1 }]),
    ]);
    await expect(lyricCues(m, LINES, 'Night Call', 120)).rejects.toThrow(/only an "echo" has/u);
    expect(sent[1]!.at(-1)!.content).toMatch(/echo on Verse 1, line 2 needs "echoWords", a whole number from 1 to 3\./u);
    expect(sent[2]!.at(-1)!.content).toMatch(/a whole number from 1 to 3, not 4/u);
  });

  it('refuses band stop as an effect name', async () => {
    const { m, sent } = model([answer([{ section: 'Verse 1', line: 2, word: 'Down', effect: 'bandStop', reason: 'x' }]), answer([])]);
    expect(await lyricCues(m, LINES, 'Night Call', 120)).toEqual([]);
    expect(sent[1]!.at(-1)!.content).toMatch(/"bandStop" is not one of the effects/u);
  });

  it('refuses the in-word stutter, which is no longer suggested (owner 2026-11-29)', async () => {
    for (const effect of ['wordStutter']) {
      const { m, sent } = model([answer([{ section: 'Verse 1', line: 2, word: 'Down', effect, reason: 'x' }]), answer([])]);
      expect(await lyricCues(m, LINES, 'Night Call', 120)).toEqual([]);
      expect(sent[1]!.at(-1)!.content).toMatch(new RegExp(`"${effect}" is not one of the effects`, 'u'));
    }
  });
});

describe('lyricCues: the alternatives plan\'s effects (docs/superpowers/plans/2026-11-30-vocal-fx-alternatives.md)', () => {
  it('names the syllable delay and the reverb bloom in plain English', async () => {
    const { m, sent } = model([answer([])]);
    await lyricCues(m, LINES, 'Night Call', 120);
    const prompt = sent[0]!.map((x) => x.content).join('\n');
    expect(prompt).toContain('"syllableDelay":');
    expect(prompt).toContain('"reverbBloom":');
    expect(prompt).toMatch(/only the last syllable of the line's last word repeats/u);
    expect(prompt).toMatch(/for a "syllableDelay", the last word of the line/u);
  });

  it('puts a syllable delay on the last note of the line\'s last word', async () => {
    const { m } = model([answer([{ section: 'Chorus 1', line: 1, word: 'Echo', effect: 'syllableDelay', reason: 'The end of the word echoes.' }])]);
    expect(await lyricCues(m, LINES, 'Night Call', 120)).toEqual([
      { segment: 'chorus1', line: 0, firstNote: 1, lastNote: 1, effect: 'syllableDelay', reason: 'The end of the word echoes.', source: 'lyrics', strength: 0 },
    ]);
  });

  it('re-asks on a syllable delay on a word that is not the line\'s last', async () => {
    const { m, sent } = model([answer([{ section: 'Verse 1', line: 2, word: 'Falling', effect: 'syllableDelay', reason: 'x' }]), answer([])]);
    expect(await lyricCues(m, LINES, 'Night Call', 120)).toEqual([]);
    expect(sent[1]!.at(-1)!.content).toMatch(/A "syllableDelay" goes on the last word of its line only: "Falling" is not the last word of Verse 1, line 2/u);
  });

  it('puts a reverb bloom on the word named', async () => {
    const { m } = model([answer([{ section: 'Verse 1', line: 2, word: 'Falling', effect: 'reverbBloom', reason: 'Huge.' }])]);
    expect(await lyricCues(m, LINES, 'Night Call', 120)).toMatchObject([{ segment: 'verse1', line: 1, firstNote: 0, lastNote: 1, effect: 'reverbBloom' }]);
  });
});

describe('lyricCues: the ping-pong stutter (Task P)', () => {
  it('describes it to the model in plain English', async () => {
    const { m, sent } = model([answer([])]);
    await lyricCues(m, LINES, 'Night Call', 120);
    const prompt = sent[0]!.map((x) => x.content).join('\n');
    expect(prompt).toContain('"pingPongStutter":');
    expect(prompt).toMatch(/the start of a word bounced quickly between the left and right speakers, for a word worth punching/u);
  });

  it('puts a ping-pong stutter on the word named', async () => {
    const { m } = model([answer([{ section: 'Verse 1', line: 2, word: 'Falling', effect: 'pingPongStutter', reason: 'Punch it.' }])]);
    expect(await lyricCues(m, LINES, 'Night Call', 120)).toMatchObject([{ segment: 'verse1', line: 1, firstNote: 0, lastNote: 1, effect: 'pingPongStutter' }]);
  });
});

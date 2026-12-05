// The song assistant's reading tools: chords, melody, sections, parts, levels and the mix, explained in plain text.

import { parseSong, type Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { romanNumeral } from '../src/assistant/explain.js';
import { runTool, toolSpecs, type ToolContext } from '../src/assistant/tools.js';

const bar = (...chords: string[]) => ({ chords: chords.length === 1 ? Array<string>(4).fill(chords[0]!) : chords });
const sing = (notes: [beat: string, midi: number, length: number, word: string][]) => ({
  notes: Object.fromEntries(notes.map(([beat, note, duration, fullWord]) => [beat, [{ type: 'vocalNote', note, duration, fullWord }]])),
});

/** C major: a verse of C | F (no voice but two notes), a chorus of C | Fm | C | Fm with the voice, bass and a filter sweep. */
const song: Song = parseSong({
  key: 'C',
  bpm: 120,
  genre: 'organicVibes',
  songStructure: [
    { name: 'verse1', bars: [bar('C'), bar('F')] },
    { name: 'chorus1', bars: [bar('C'), bar('Fm'), bar('C'), bar('Fm')] },
  ],
  arrangement: {
    verse1: { instruments: { Pad: true } },
    chorus1: {
      instruments: { Pad: true, Bass: true, Vocal: true },
      overrides: {
        Vocal: {
          bars: [
            sing([['0.0', 67, 1, 'Hold'], ['1.0', 67, 1, 'me'], ['2.0', 69, 2, 'now']]),
            { notes: {} },
            sing([['0.0', 67, 1, 'Hold'], ['1.0', 67, 1, 'me'], ['2.0', 69, 2, 'close']]),
            { notes: {} },
          ],
        },
      },
      signalProcessors: { Pad: { type: 'lowPassFilter700SweepUp' } },
      transitions: { fxNoiseRise: { type: 'fxNoiseRise', placement: 'endOfSegment' } },
    },
  },
  instrumentDefinitions: ['Pad', 'Bass', 'Vocal', 'Drums'].map((name) => ({ id: name, name, type: name.toLowerCase() })),
});

const plugin = (slot: number, name: string, role: string) => ({ slot, name, role, params: [{ index: 0, name: 'Mix', value: 0.45, shown: '0.45', standard: 0.45 }] });
const mix = () => ({
  tracks: [
    { track: 'Pad', types: ['synthsSoftPad'], bus: 'synths', standardBus: 'synths', levelDb: -12, trimDb: 0, sends: { reverb: -14, delay: null, chorus: null }, linkedWith: [] },
  ],
  buses: [{ bus: 'synths', kind: 'group' as const, plugins: [plugin(0, 'EQ', 'Tone shaping.'), { ...plugin(1, 'Beat Flanger', 'Movement.'), addedByStyle: true as const }] }],
});
const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({ song, title: 'Test', pro: false, ...over });
const ask = async (name: string, args: unknown, c = ctx()) => (await runTool(name, args, c)).summary;

describe('romanNumeral', () => {
  it.each([
    ['C', 'C', 'I'], ['Am7', 'C', 'vi7'], ['Fm', 'C', 'iv'], ['Bb', 'C', 'bVII'], ['Gsus', 'C', 'Vsus'], ['C/E', 'C', 'I (E in the bass)'],
    ['Am', 'Am', 'i'], ['F', 'Am', 'VI'], ['E', 'Am', 'V'], ['G', 'Am', 'VII'], ['Dmaj7', 'A', 'IVmaj7'],
  ])('%s in %s is %s', (chord, key, numeral) => expect(romanNumeral(chord, key)).toBe(numeral));
});

describe('explain_chords', () => {
  it('names each chord by its place in the key and the notes from outside it', async () => {
    const text = await ask('explain_chords', { section: 'chorus1' });
    expect(text).toContain('I | iv | I | iv');
    expect(text).toMatch(/Fm.*outside.*G#/u);
    expect(text).toMatch(/2-bar loop/u);
  });
  it('refuses an unknown section', async () => {
    await expect(ask('explain_chords', { section: 'nope' })).rejects.toThrow(/no section "nope"/u);
  });
});

describe('explain_melody', () => {
  it('sets the notes against the key and the chords, and finds the line that comes back', async () => {
    const text = await ask('explain_melody', { section: 'chorus1' });
    expect(text).toContain('Hold G4 (5 of the key, in the chord)');
    expect(text).toContain('now A4 (6 of the key, not in the chord)');
    expect(text).toMatch(/line 2, .*same notes as line 1/iu);
  });
  it('says when a section has no voice', async () => {
    expect(await ask('explain_melody', { section: 'verse1' })).toMatch(/no sung melody/u);
  });
  it('compares the sections when none is given', async () => {
    const text = await ask('explain_melody', {});
    expect(text).toContain('chorus1: G4 to A4');
    expect(text).toMatch(/verse1: no sung melody/u);
  });
});

describe('explain_section', () => {
  it('says what plays, what joined since the section before, and how the sound moves', async () => {
    const text = await ask('explain_section', { section: 'chorus1' });
    expect(text).toMatch(/joining.*Bass, Vocal/iu);
    expect(text).toMatch(/Pad.*filter.*opens/iu);
    expect(text).toContain('fxNoiseRise at the end');
  });
});

describe('get_part', () => {
  const parts = [
    { track: 'Bass', notes: [[8, 2, 36], [12, 2, 41]] as [number, number, number][], hits: [] },
    { track: 'Drums', notes: [], hits: [['bassDrum1', 8], ['snareDrum1', 9], ['bassDrum1', 10.5]] as [string, number][] },
  ];
  it('lists the notes by bar and beat of the section', async () => {
    expect(await ask('get_part', { track: 'Bass', section: 'chorus1' }, ctx({ parts }))).toContain('bar 1: beat 1 C2 (2 beats)\nbar 2: beat 1 F2 (2 beats)');
  });
  it('lists drum hits per drum', async () => {
    expect(await ask('get_part', { track: 'Drums', section: 'chorus1' }, ctx({ parts }))).toContain('bar 1: bassDrum1 on 1, 3.5; snareDrum1 on 2');
  });
  it('says when the notes are not read yet, and when the track is silent there', async () => {
    await expect(ask('get_part', { track: 'Bass', section: 'chorus1' })).rejects.toThrow(/still being read/u);
    expect(await ask('get_part', { track: 'Bass', section: 'verse1' }, ctx({ parts }))).toMatch(/plays nothing/u);
  });
});

describe('get_levels', () => {
  const levels = [
    { track: 'Pad', sections: [{ section: 'verse1', rmsDb: -20, peakDb: -10 }, { section: 'chorus1', rmsDb: -18, peakDb: -9 }] },
    { track: 'Bass', sections: [{ section: 'verse1', rmsDb: null, peakDb: null }, { section: 'chorus1', rmsDb: -12, peakDb: -4 }] },
  ];
  it('orders the tracks of a section by how loud they are', async () => {
    expect(await ask('get_levels', { section: 'chorus1' }, ctx({ levels }))).toMatch(/Bass −12 dB.*\n.*Pad −18 dB.*6 dB under/u);
  });
  it('points out a track too quiet to be heard', async () => {
    const quiet = [...levels, { track: 'Keys', sections: [{ section: 'chorus1', rmsDb: -50, peakDb: -35 }] }];
    const text = await ask('get_levels', { section: 'chorus1' }, ctx({ levels: quiet }));
    expect(text).toMatch(/Keys −50 dB.*hardly be heard/u);
    expect(text).not.toMatch(/Pad.*hardly/u);
  });
  it('says when the levels are still being measured', async () => {
    await expect(ask('get_levels', {})).rejects.toThrow(/still being measured/u);
  });
  it('says when the song was edited since', async () => {
    const c = ctx({ levels, song: structuredClone(song) });
    await runTool('rename_section', { name: 'verse1', newName: 'verseA' }, c);
    expect(await ask('get_levels', { section: 'chorus1' }, c)).toMatch(/before the changes made in this reply/u);
  });
});

describe('the mix without Pro mode', () => {
  it('can be read, with what each plugin does and what the style added', async () => {
    const c = ctx({ mix: mix() });
    expect(await ask('get_mix', {}, c)).toContain('Pad');
    expect(await ask('get_bus', { bus: 'synths' }, c)).toMatch(/EQ: Tone shaping\.[\s\S]*Beat Flanger.*added by this song's style/u);
  });
  it("does not chain the buses of a track whose parts are split", async () => {
    const m = mix();
    m.tracks[0] = { ...m.tracks[0]!, track: 'Drums', bus: 'kicks + drums', standardBus: 'kicks + drums' };
    expect(await ask('get_mix', {}, ctx({ mix: m }))).toContain('→ kicks and drums buses (its parts are split between them, side by side)');
  });
  it('cannot be changed', async () => {
    await expect(ask('set_track_mix', { track: 'Pad', changeLevelDb: -2 }, ctx({ mix: mix() }))).rejects.toThrow(/Pro mode is off/u);
    expect(toolSpecs(false).map((t) => t.function.name)).toContain('get_mix');
    expect(toolSpecs(false).map((t) => t.function.name)).not.toContain('set_track_mix');
  });
});

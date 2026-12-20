// The song assistant's reading tools: chords, melody, sections, parts, levels and the mix, explained in plain text.

import { freshGenerateParams, orchestrate } from '@casperaki/arrangement';
import { parseSong, type Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { romanNumeral } from '../src/assistant/explain.js';
import { songSummary } from '../src/assistant/summary.js';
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
    expect(text).toMatch(/Fm.*outside.*Ab/u);
    expect(text).toMatch(/2-bar loop/u);
  });
  it('refuses an unknown section', async () => {
    await expect(ask('explain_chords', { section: 'nope' })).rejects.toThrow(/no section "nope"/u);
  });
});

describe('note names', () => {
  const inKey = (key: string, chords: string[]) => ctx({ song: parseSong({ ...song, key, songStructure: [{ name: 'verse1', bars: chords.map((c) => bar(c)) }], arrangement: { verse1: {} } }) });
  it('are spelled by the key, whatever the song stores', async () => {
    expect(await ask('explain_chords', { section: 'verse1' }, inKey('F', ['F', 'A#']))).toMatch(/F \| Bb\n.*I \| IV/u);
    expect(await ask('explain_chords', { section: 'verse1' }, inKey('G', ['G', 'D#']))).toMatch(/Eb \(bVI\).*outside the key: Eb, Bb/u);
    expect(await ask('explain_chords', { section: 'verse1' }, inKey('C', ['E']))).toMatch(/outside the key: G#/u);
  });
});

describe('explain_melody', () => {
  it('leaves out what is sung past the end of a shortened section', async () => {
    const c = ctx({ song: structuredClone(song) });
    await runTool('set_section_bars', { name: 'chorus1', bars: 2 }, c);
    const text = await ask('explain_melody', { section: 'chorus1' }, c);
    expect(text).toContain('now A4');
    expect(text).not.toContain('close');
  });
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

describe('what plays in a section', () => {
  const take = (id: string, instrument: string, more: object = {}) => ({
    id, kind: 'ace-step-conditioned', model: { name: 'm' }, output: { uri: 'x', durationSeconds: 8 }, attachedTo: { scope: 'segment', segment: 'verse1', instrument }, ...more,
  });
  const withTracks = () => {
    const s = structuredClone(song) as unknown as { arrangement: Record<string, { instruments: Record<string, boolean>; overrides: Record<string, unknown> }>; aiArtifacts: unknown[] };
    s.arrangement.verse1!.instruments = { Pad: true, Drums: true };
    s.arrangement.verse1!.overrides = { Drums: { bars: [{ notes: {} }, { notes: {} }] } };
    s.aiArtifacts = [take('a', 'Rap'), take('b', 'Ad-libs', { muted: true })];
    return s as unknown as Song;
  };
  it('leaves out a track that is on but has nothing written, and has the recorded ones', async () => {
    expect(await ask('explain_section', { section: 'verse1' }, ctx({ song: withTracks() }))).toContain('Playing: Pad, Rap.');
  });
  it('says that a recorded track has no notes', async () => {
    expect(await ask('get_part', { track: 'Rap', section: 'verse1' }, ctx({ song: withTracks(), parts: [] }))).toMatch(/recording/u);
  });
});

describe('get_part', () => {
  it('puts humanly played notes back on the beat, in their bar and section', async () => {
    const human = [{ track: 'Pad', notes: [[7.985, 1, 60], [8.012, 1, 64], [9.33, 0.5, 67], [11.99, 1, 60]] as [number, number, number][], hits: [] }];
    expect(await ask('get_part', { track: 'Pad', section: 'chorus1' }, ctx({ parts: human }))).toContain('bar 1: beat 1 C4+E4 (1 beat); beat 2.33 G4 (0.5 beats)\nbar 2: beat 1 C4 (1 beat)');
    expect(await ask('get_part', { track: 'Pad', section: 'verse1' }, ctx({ parts: human }))).toMatch(/plays nothing/u);
  });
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
  it('says when the fader was moved since', async () => {
    const c = ctx({ levels, pro: true, mix: mix() });
    await runTool('set_track_mix', { track: 'Pad', changeLevelDb: 5 }, c);
    expect(await ask('get_levels', { section: 'chorus1' }, c)).toMatch(/before the changes made in this reply/u);
    expect(await ask('get_mix', {}, c)).not.toMatch(/before the changes/u);
    await runTool('undo', {}, c);
    expect(await ask('get_mix', {}, c)).toMatch(/before the changes/u);
  });
  it('says why the levels could not be measured', async () => {
    await expect(ask('get_levels', {}, ctx({ problems: { levels: 'out of memory' } }))).rejects.toThrow(/out of memory/u);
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

// Metre (task 14 of docs/superpowers/plans/2026-12-19-three-four-six-eight): the assistant counts the waltz's bars of
// three beats and says the song's metre in plain words.
describe('the assistant on a waltz and a jig', () => {
  const waltz: Song = parseSong({
    key: 'C',
    bpm: 96,
    timeSignature: '3/4',
    genre: 'ballad',
    songStructure: [{ name: 'chorus1', bars: [{ chords: ['C', 'C', 'C'] }, { chords: ['F', 'F', 'G'] }] }],
    arrangement: {
      chorus1: {
        instruments: { Vocal: true },
        overrides: { Vocal: { bars: [sing([['0.0', 67, 1, 'Hold'], ['1.0', 67, 1, 'me']]), sing([['0.0', 69, 1, 'now'], ['2.0', 67, 1, 'close']])] } },
      },
    },
    instrumentDefinitions: ['Vocal'].map((name) => ({ id: name, name, type: name.toLowerCase() })),
  });

  // task 19: a pickup (a note at a negative beat) was looked up in bar -1 and threw, in every metre
  it('a pickup is in bar 0, before the section, set against the last chord of the section before it (common time too)', async () => {
    const withPickup = (ts?: '3/4'): Song => parseSong({
      key: 'C', bpm: 96, genre: 'ballad', ...(ts ? { timeSignature: ts } : {}),
      songStructure: [
        { name: 'verse1', bars: [{ chords: Array<string>(ts ? 3 : 4).fill('G') }] },
        { name: 'chorus1', bars: [{ chords: Array<string>(ts ? 3 : 4).fill('F') }] },
      ],
      arrangement: { chorus1: { instruments: { Vocal: true }, overrides: { Vocal: { bars: [sing([['-1.0', 71, 1, 'Oh'], ['0.0', 72, 2, 'round']])] } } } },
      instrumentDefinitions: ['Vocal'].map((name) => ({ id: name, name, type: name.toLowerCase() })),
    });
    expect(await ask('explain_melody', { section: 'chorus1' }, ctx({ song: withPickup('3/4') }))).toContain('Line 1, from bar 0 beat 3: Oh B4 (7 of the key, in the chord), round C5 (1 of the key, in the chord)');
    expect(await ask('explain_melody', { section: 'chorus1' }, ctx({ song: withPickup() }))).toContain('Line 1, from bar 0 beat 4: Oh B4 (7 of the key, in the chord), round C5 (1 of the key, in the chord)');
  });

  it('places a note of the second bar in bar 2 and sets it against that beat\'s chord', async () => {
    const text = await ask('explain_melody', { section: 'chorus1' }, ctx({ song: waltz }));
    expect(text).toContain('now A4 (6 of the key, in the chord)');
    expect(text).toContain('close G4 (5 of the key, in the chord)');
    expect(text).toContain('the highest note first comes at bar 2 beat 1 on "now"');
  });

  it('the summary says 3/4 with three beats a bar for the waltz, 6/8 for the jig, 4 beats per bar in common time', () => {
    const made = (ts: '3/4' | '6/8', bpm: number) => orchestrate(freshGenerateParams({ genre: 'ballad', key: 'C', bpm, seed: `summary-${ts}`, timeSignature: ts, allowAnyMetre: true }));
    expect(songSummary(made('3/4', 96), 'Waltz')).toContain('Tempo: 96 BPM. Time signature 3/4: 3 beats per bar, a waltz feel.');
    const jig = made('6/8', 120);
    expect(songSummary(jig, 'Jig')).toContain('Sections in order (name, bars, chords per bar, a chord a dotted quarter):');
    expect(songSummary(jig, 'Jig')).toContain('Tempo: 120 BPM. Time signature 6/8: two dotted-quarter pulses per bar (six eighth notes, 3 beats of the tempo), a lilting jig feel; counted in dotted quarters the tempo is 80 a minute.');
    const common = orchestrate(freshGenerateParams({ genre: 'ballad', key: 'C', bpm: 96, seed: 'summary-4-4' }));
    expect(songSummary(common, 'Ballad')).toContain('Tempo: 96 BPM. 4 beats per bar.\nSections in order (name, bars, chords per bar):');
  });
});

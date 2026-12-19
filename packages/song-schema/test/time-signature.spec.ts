import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';

import {
  beatsPerBar,
  beatsPerPulse,
  beatStrength,
  canonicalStringifySong,
  generateSongJsonSchema,
  chordAtBeat,
  drumStepsPerBar,
  lineBeats,
  lyricLines,
  parseSong,
  parseTimeSignature,
  pulsesPerBar,
  secondsPerBar,
  shownTempo,
  splitBeat,
  SongSchema,
  timeSignatureOf,
  TIME_SIGNATURES,
  withTimeSignature,
  type VocalBarsLike,
} from '../src/index.js';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'metre');
const raw = (name: string) => readFileSync(join(FIXTURES, name), 'utf8');
const fixture = (name: string) => JSON.parse(raw(name)) as Record<string, unknown>;

describe('the metre module', () => {
  it('knows the three metres', () => {
    expect(TIME_SIGNATURES).toEqual(['4/4', '3/4', '6/8']);
  });
  it('beats, pulses and beats per pulse', () => {
    expect(beatsPerBar('4/4')).toBe(4);
    expect(beatsPerBar('3/4')).toBe(3);
    expect(beatsPerBar('6/8')).toBe(3);
    expect(pulsesPerBar('4/4')).toBe(4);
    expect(pulsesPerBar('3/4')).toBe(3);
    expect(pulsesPerBar('6/8')).toBe(2);
    expect(beatsPerPulse('6/8')).toBe(1.5);
    expect(beatsPerPulse('3/4')).toBe(1);
  });
  it('throws on a missing or unknown metre', () => {
    expect(() => parseTimeSignature('2/4')).toThrow('unknown time signature "2/4"');
    expect(() => parseTimeSignature(undefined)).toThrow('unknown time signature "undefined"');
    expect(parseTimeSignature('6/8')).toBe('6/8');
    expect(() => beatsPerBar(undefined as never)).toThrow(/unknown time signature/u);
    expect(() => beatsPerBar('12/8' as never)).toThrow(/unknown time signature "12\/8"/u);
  });
  it('6/8 chord changes at beat 1.5', () => {
    expect(chordAtBeat('6/8', ['C', 'G'], 1.4)).toBe('C');
    expect(chordAtBeat('6/8', ['C', 'G'], 1.5)).toBe('G');
    expect(chordAtBeat('3/4', ['C', 'F', 'G'], 2.5)).toBe('G');
  });
  it('a 3/4 bar needs three chords', () => {
    expect(() => chordAtBeat('3/4', ['C', 'G'], 0)).toThrow();
    expect(() => chordAtBeat('3/4', ['C', 'F', 'G'], 3)).toThrow();
  });
  it('4/4 keeps the clamp of today', () => {
    expect(chordAtBeat('4/4', ['C', 'F', 'G', 'Am'], 3.9)).toBe('Am');
    expect(chordAtBeat('4/4', ['C', 'F'], 3)).toBe('F');
  });
  it('strong, medium and weak beats', () => {
    expect(beatStrength('4/4', 0)).toBe('strong');
    expect(beatStrength('4/4', 2)).toBe('medium');
    expect(beatStrength('4/4', 1)).toBe('weak');
    expect(beatStrength('3/4', 0)).toBe('strong');
    expect(beatStrength('3/4', 1)).toBe('weak');
    expect(beatStrength('3/4', 2)).toBe('weak');
    expect(beatStrength('6/8', 0)).toBe('strong');
    expect(beatStrength('6/8', 1.5)).toBe('medium');
    expect(beatStrength('6/8', 0.5)).toBe('weak');
    expect(beatStrength('6/8', 2)).toBe('weak');
  });
  it('drum steps, seconds, line beats and the shown tempo', () => {
    expect(drumStepsPerBar('4/4', 'legacy')).toBe(32);
    expect(drumStepsPerBar('4/4', 'fine')).toBe(192);
    expect(drumStepsPerBar('3/4', 'legacy')).toBe(24);
    expect(drumStepsPerBar('3/4', 'fine')).toBe(144);
    expect(drumStepsPerBar('6/8', 'fine')).toBe(144);
    expect(secondsPerBar('6/8', 120)).toBe(1.5);
    expect(secondsPerBar('4/4', 120)).toBe(2);
    expect(lineBeats('4/4')).toBe(8);
    expect(lineBeats('3/4')).toBe(12);
    expect(lineBeats('6/8')).toBe(6);
    expect(shownTempo('6/8', 120)).toEqual({ value: 80, unit: 'dotted quarter' });
    expect(shownTempo('3/4', 96)).toEqual({ value: 96, unit: 'quarter' });
  });
  it('3/4 pickup splits at 3 beats', () => {
    expect(splitBeat('3/4', 4)).toEqual({ bar: 1, beat: 1 });
    expect(splitBeat('4/4', 4)).toEqual({ bar: 1, beat: 0 });
    expect(splitBeat('6/8', 4.5)).toEqual({ bar: 1, beat: 1.5 });
  });
  it('reads and writes the song field (absent is 4/4, never written for 4/4)', () => {
    expect(timeSignatureOf({})).toBe('4/4');
    expect(timeSignatureOf({ timeSignature: '6/8' })).toBe('6/8');
    expect(() => timeSignatureOf({ timeSignature: '4/4' as never })).toThrow(/unknown stored time signature/u);
    const waltz = withTimeSignature({ key: 'C' }, '3/4');
    expect(waltz).toEqual({ key: 'C', timeSignature: '3/4' });
    expect(withTimeSignature(waltz, '4/4')).toEqual({ key: 'C' });
    expect('timeSignature' in withTimeSignature(waltz, '4/4')).toBe(false);
  });
});

describe('metre test songs', () => {
  it('both fixtures parse', () => {
    const waltz = parseSong(fixture('waltz-3-4.json'));
    const jig = parseSong(fixture('jig-6-8.json'));
    expect(timeSignatureOf(waltz)).toBe('3/4');
    expect(timeSignatureOf(jig)).toBe('6/8');
    expect(waltz.genre).toBe('ballad');
    expect(jig.genre).toBe('brightPop');
  });
  it('the JSON Schema knows the field', () => {
    const validate = new Ajv({ strict: false }).compile(generateSongJsonSchema());
    expect(validate(fixture('waltz-3-4.json'))).toBe(true);
    expect(validate({ ...fixture('waltz-3-4.json'), timeSignature: '4/4' })).toBe(false);
  });
  it('the fixtures are stored canonical', () => {
    for (const name of ['waltz-3-4.json', 'jig-6-8.json']) expect(`${canonicalStringifySong(parseSong(fixture(name)), 2)}\n`).toBe(raw(name));
  });
  it('a 3/4 bar with 4 chords is rejected', () => {
    const song = fixture('waltz-3-4.json') as { songStructure: { bars: { chords: string[] }[] }[] };
    song.songStructure[0]!.bars[1]!.chords = ['C', 'C', 'C', 'C'];
    const r = SongSchema.safeParse(song);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toMatch(/3\/4 bar needs 3 chords/u);
  });
  it('a 6/8 note at beat 3 is rejected', () => {
    const song = fixture('jig-6-8.json') as { arrangement: Record<string, { overrides: Record<string, { bars: { notes: Record<string, unknown[]> }[] }> }> };
    song.arrangement.verse1!.overrides.Bass!.bars[1]!.notes['3.0'] = [{ type: 'note', note: 43, duration: 0.5 }];
    const r = SongSchema.safeParse(song);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toMatch(/a 6\/8 bar has 3 beats/u);
  });
  it('a pickup is allowed in bar 0 only', () => {
    const song = fixture('waltz-3-4.json') as { arrangement: Record<string, { overrides: Record<string, { bars: { notes: Record<string, unknown[]> }[] }> }> };
    song.arrangement.chorus1!.overrides.Vocal!.bars[1]!.notes['-1.0'] = [{ type: 'vocalNote', note: 60, duration: 0.5 }];
    expect(SongSchema.safeParse(song).success).toBe(false);
  });
  it('4/4 song round-trips byte-identical', () => {
    const input = raw('ballad-4-4.json');
    const song = parseSong(JSON.parse(input));
    const out = `${canonicalStringifySong(song, 2)}\n`;
    expect(out).toBe(input);
    expect(out).not.toContain('timeSignature');
    expect(timeSignatureOf(song)).toBe('4/4');
  });
  it('lyric-lines of the waltz fixture split into 12-beat lines', () => {
    const song = parseSong(fixture('waltz-3-4.json'));
    const ts = timeSignatureOf(song);
    const bars = (s: string) => song.arrangement[s]!.overrides.Vocal!.bars as unknown as VocalBarsLike;
    const verse = lyricLines(bars('verse1'), ts);
    expect(verse).toHaveLength(1);
    expect(verse[0]!.map((n) => n.start)).toEqual([0, 1, 2, 3, 4, 5, 6, 8, 9]);
    const chorus = lyricLines(bars('chorus1'), ts);
    expect(chorus).toHaveLength(1);
    expect(chorus[0]![0]!.start).toBe(-1);
    // eight bars of 3/4: two lines of 12 beats (in 4/4 they would be cut every 8 beats)
    const eight = Array.from({ length: 8 }, () => ({ notes: { '0.0': [{ type: 'vocalNote', duration: 2 }] } }));
    expect(lyricLines(eight as never, '3/4').map((l) => l.map((s) => s.start))).toEqual([[0, 3, 6, 9], [12, 15, 18, 21]]);
  });
});

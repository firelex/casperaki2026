// The drop chops as "It Ain't Me" does them (owner 2026-12-03): a riff of neighbouring scale notes and a beat gate.
import { describe, expect, it } from 'vitest';

import { createRng } from '@casperaki/music-theory';
import { leadSungNotes, sectionStartSec } from '@casperaki/song-schema';
import { applyLyricsFirst, orchestrate, SUNG_MELODY_PARAM } from '@casperaki/arrangement';

import { chopSyllables, gate, renderChops, riffNotes } from '../src/sing/dropChops.js';

describe('drop chops', () => {
  it('the riff takes four neighbouring notes of the song\'s scale around the sung pitch', () => {
    expect(riffNotes('Am', 62)).toEqual([60, 62, 64, 65]); // C4 D4 E4 F4, the reference's riff
    expect(riffNotes('A', 61)).toEqual([59, 61, 62, 64]); // B3 C#4 D4 E4
  });

  it('the gate cuts the first 16th of every beat by about 18 dB and leaves the rest', () => {
    const spb = 0.5;
    const out = new Float32Array(44100).fill(1);
    gate(out, spb, 0);
    const at = (sec: number) => out[Math.round(sec * 44100)]!;
    expect(20 * Math.log10(at(0.06))).toBeCloseTo(-18, 0);
    expect(at(0.3)).toBe(1);
    expect(20 * Math.log10(at(0.56))).toBeCloseTo(-18, 0);
  });
});

// Owner 2026-12-13: a chorus turned into vocal chops (Turn into vocal chops): its own chops over it alone.
describe('a section turned into vocal chops', () => {
  const written = applyLyricsFirst(orchestrate({ genre: 'schlager', key: 'C', bpm: 120, seed: 'lines', params: { catchyMelodies: true } }), {
    verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
    chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
  });
  const chorus = written.songStructure.find((s) => s.name.startsWith('chorus'))!;
  // as sung: its written notes recorded as the sung melody (what Sing records)
  const gen = written.generator as unknown as { params: { params: Record<string, unknown> } };
  const song = { ...written, generator: { ...gen, params: { ...gen.params, params: { ...gen.params.params, [SUNG_MELODY_PARAM]: { [chorus.name]: leadSungNotes(written, chorus.name).notes } } } } } as unknown as typeof written;
  // a stand-in take: a tone over the whole song
  const take = new Float32Array(44100 * 240).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / 44100));

  it('plays over the section alone, from its start to its end, and is not silent', () => {
    const r = renderChops(song, take, chorus.name, [chorus], createRng('t'), 'line');
    if (typeof r === 'string') throw new Error(r);
    expect(r.startSec).toBeCloseTo(sectionStartSec(song, chorus.name), 6);
    expect(r.frames / 44100).toBeCloseTo((chorus.bars.length * 4 * 60) / song.bpm, 3);
    expect(r.wav.length).toBeGreaterThan(44 + r.frames * 4 - 1);
  });

  it("'line': one line's held syllables in the order sung, the line with the title's words; 'pair': two held words", () => {
    const line = chopSyllables(song, chorus.name, 'line');
    expect(line.length).toBeGreaterThan(1);
    // in order, every one held (half a beat or longer: shorter ones made clipped blips, owner 2026-12-13)
    expect(line.map((x) => x.fromSec)).toEqual([...line.map((x) => x.fromSec)].sort((a, b) => a - b));
    expect(Math.min(...line.map((x) => (x.lengthSec * song.bpm) / 60))).toBeGreaterThanOrEqual(0.4);
    // titled after a held word of another line: that line
    const other = chopSyllables({ ...song, title: 'zzz' }, chorus.name, 'pair');
    const pair = chopSyllables(song, chorus.name, 'pair');
    expect(pair).toHaveLength(2);
    expect(new Set(pair.map((x) => x.word.toLowerCase())).size).toBe(2);
    expect(other).toEqual(pair);
    const lastWord = chopSyllables(song, chorus.name, 'pair')[0]!.word;
    expect(chopSyllables({ ...song, title: lastWord }, chorus.name, 'line').some((x) => x.word === lastWord)).toBe(true);
  });

  it('says why when the section has no held syllable to chop (not sung)', () => {
    const intro = song.songStructure.find((s) => s.name.startsWith('verse'))!;
    expect(renderChops(song, take, intro.name, [intro], createRng('t'), 'line')).toMatch(/no held syllable/u);
  });
});


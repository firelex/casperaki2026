import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { barCount, fmtBar, pulseTicks, tempoText } from '../src/editor/metre';
import { buildSequencerModel } from '../src/editor/sequencerModel';
import { songBeatInSection, detailPlan } from '../src/editor/sequencer/soloPlay';
import { makeFixtureSong } from './fixture';

/** The fixture song in another metre: every bar with one chord a pulse. */
function inMetre(ts: '3/4' | '6/8'): Song {
  const { song } = makeFixtureSong();
  const pulses = ts === '3/4' ? ['C', 'G', 'F'] : ['C', 'G'];
  return {
    ...song,
    timeSignature: ts,
    songStructure: song.songStructure.map((s) => ({ ...s, bars: s.bars.map((b) => ({ ...b, chords: pulses as never })) })),
  } as Song;
}

describe('the timeline in the song’s metre', () => {
  it('the model names the metre and its beats a bar: 4/4 when the song has none', () => {
    const plain = buildSequencerModel(makeFixtureSong().song);
    expect(plain.timeSignature).toBe('4/4');
    expect(plain.beatsPerBar).toBe(4);
    const waltz = buildSequencerModel(inMetre('3/4'));
    expect(waltz.timeSignature).toBe('3/4');
    expect(waltz.beatsPerBar).toBe(3);
    expect(buildSequencerModel(inMetre('6/8')).beatsPerBar).toBe(3);
  });

  it('places the waltz’s notes 3 beats a bar: the verse’s first note (bar 4) at beat 12', () => {
    const m = buildSequencerModel(inMetre('3/4'));
    const vocal = m.tracks.find((t) => t.name === 'Vocal')!;
    expect(vocal.clips[0]!.startBar).toBe(4);
    expect(vocal.clips[0]!.notes.map((n) => n.start)).toEqual([12, 13]);
  });

  it('ruler bar lines of the waltz every 3 beats', () => {
    const m = buildSequencerModel(inMetre('3/4'));
    const ticks = pulseTicks(m.timeSignature, 3);
    expect(ticks.map((t) => t.beat)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(ticks.filter((t) => t.barLine).map((t) => t.beat)).toEqual([0, 3, 6]);
    // 4/4 as before: a bar line every 4 beats; 6/8 ticks on the dotted quarter
    expect(pulseTicks('4/4', 2).filter((t) => t.barLine).map((t) => t.beat)).toEqual([0, 4]);
    expect(pulseTicks('6/8', 2).map((t) => t.beat)).toEqual([0, 1.5, 3, 4.5]);
  });

  it('transport at beat 7 of the jig shows 3.3 (bar 3, eighth 3)', () => {
    const p = barCount('6/8', 7);
    expect(`${p.bar}.${p.count}`).toBe('3.3');
    expect(p.ticks).toBe(0);
    // 6/8 counts eighths: bar.1 to bar.6
    expect(barCount('6/8', 2.75)).toEqual({ bar: 1, count: 6, ticks: 240 });
    // the waltz counts quarters, 3 a bar; 4/4 as before
    expect(barCount('3/4', 7)).toEqual({ bar: 3, count: 2, ticks: 0 });
    expect(barCount('4/4', 7.5)).toEqual({ bar: 2, count: 4, ticks: 480 });
  });

  it('a bar position as bar|count, in the metre', () => {
    expect(fmtBar('4/4', 8.25)).toBe('9|2');
    expect(fmtBar('3/4', 1 + 2 / 3)).toBe('2|3');
    expect(fmtBar('6/8', 2.5)).toBe('3|4');
  });

  it('the tempo shown: the dotted quarter in 6/8', () => {
    expect(tempoText('6/8', 120)).toBe('80 ♩.');
    expect(tempoText('3/4', 120)).toBe('120');
    expect(tempoText('4/4', 96)).toBe('96');
  });

  it('plays a section of the waltz at 3 beats a bar', () => {
    // 120 bpm 3/4: a bar is 1.5 s; the section from bar 4 starts at 6 s
    expect(detailPlan({ alone: false, fromBeat: 0, toBeat: 3, sectionStartBar: 4, patternSecondsPerBar: 1.5, songSecondsPerBar: 1.5, beatsPerBar: 3 })).toEqual({ player: 'song', from: 6, to: 7.5 });
    expect(songBeatInSection(7.5, 4, 8, 1.5, 3)).toBe(3);
    expect(songBeatInSection(6 + 8 * 1.5, 4, 8, 1.5, 3)).toBeUndefined();
  });
});

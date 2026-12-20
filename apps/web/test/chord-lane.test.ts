import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { buildSequencerModel } from '../src/editor/sequencerModel';
import { CHORD_CHAR_W, CHORD_PAD, chordCellAt, chordCells, chordLabel } from '../src/editor/sequencer/chordCells';
import { makeFixtureSong } from './fixture';

const sec = (startBar: number, chordsByBar: string[][], bars = chordsByBar.length) => ({ startBar, bars, chordsByBar });

describe('chord lane cells', () => {
  it('gives a bar held on one chord one cell on its bar lines', () => {
    expect(chordCells([sec(0, [['C', 'C', 'C', 'C'], ['G', 'G', 'G', 'G']])])).toEqual([
      { chord: 'C', start: 0, end: 1, section: 0 },
      { chord: 'G', start: 1, end: 2, section: 0 },
    ]);
  });

  it('splits a bar with two chords into halves (one entry per beat, as the engine reads them)', () => {
    expect(chordCells([sec(0, [['C', 'C', 'G', 'G']])])).toEqual([
      { chord: 'C', start: 0, end: 0.5, section: 0 },
      { chord: 'G', start: 0.5, end: 1, section: 0 },
    ]);
    // A chord on every beat: quarters.
    expect(chordCells([sec(0, [['C', 'G', 'Am', 'F']])]).map((c) => [c.start, c.end])).toEqual([
      [0, 0.25],
      [0.25, 0.5],
      [0.5, 0.75],
      [0.75, 1],
    ]);
    // Two entries: equal halves as well.
    expect(chordCells([sec(0, [['C', 'G']])]).map((c) => c.end)).toEqual([0.5, 1]);
  });

  it('merges repeated chords across bars but not across sections', () => {
    const cells = chordCells([
      sec(0, [['Am', 'Am', 'Am', 'Am'], ['Am', 'Am', 'F', 'F'], ['F', 'F', 'F', 'F']]),
      sec(3, [['F', 'F', 'F', 'F']]),
    ]);
    expect(cells).toEqual([
      { chord: 'Am', start: 0, end: 1.5, section: 0 },
      { chord: 'F', start: 1.5, end: 3, section: 0 },
      { chord: 'F', start: 3, end: 4, section: 1 },
    ]);
  });

  it('leaves a gap for bars without chords and does not merge over it', () => {
    const cells = chordCells([sec(0, [['C'], [], ['C']])]);
    expect(cells.map((c) => [c.start, c.end])).toEqual([
      [0, 1],
      [2, 3],
    ]);
    expect(chordCellAt(cells, 1.5)).toBe(-1);
  });

  it('ignores chord rows beyond the section length', () => {
    expect(chordCells([sec(0, [['C'], ['G']], 1)])).toHaveLength(1);
  });

  it('finds the cell under a position', () => {
    const cells = chordCells([sec(0, [['C', 'C', 'G', 'G'], ['F', 'F', 'F', 'F']])]);
    expect(chordCellAt(cells, 0)).toBe(0);
    expect(chordCellAt(cells, 0.49)).toBe(0);
    expect(chordCellAt(cells, 0.5)).toBe(1);
    expect(chordCellAt(cells, 1.99)).toBe(2);
    expect(chordCellAt(cells, 2)).toBe(-1);
    expect(chordCellAt(cells, -0.1)).toBe(-1);
  });

  it('builds cells from the song the sequencer shows', () => {
    const { song } = makeFixtureSong();
    const m = buildSequencerModel(song);
    const cells = chordCells(m.sections);
    expect(cells.length).toBeGreaterThan(0);
    for (let i = 1; i < cells.length; i++) expect(cells[i]!.start).toBeGreaterThanOrEqual(cells[i - 1]!.end - 1e-9);
    expect(cells[cells.length - 1]!.end).toBeLessThanOrEqual(m.totalBars);
  });
});

describe('chord labels at narrow zoom', () => {
  const room = (chars: number) => CHORD_PAD + chars * CHORD_CHAR_W;

  it('shows the full symbol when it fits', () => {
    expect(chordLabel('F#m7', room(4))).toBe('F#m7');
    expect(chordLabel('C', 200)).toBe('C');
  });

  it('cuts a symbol that does not fit with an ellipsis', () => {
    expect(chordLabel('F#m7', room(3))).toBe('F#…');
    expect(chordLabel('Gsus4', room(2))).toBe('G…');
  });

  it('shows nothing when not even a letter and an ellipsis fit', () => {
    expect(chordLabel('Am', room(1))).toBe('');
    expect(chordLabel('C', room(1))).toBe('C');
    expect(chordLabel('C', 3)).toBe('');
  });
});

describe('the section chords over the detail view score (owner 2026-12-11)', () => {
  it('puts each chord at its 16th, written again only where it changes', async () => {
    const { sectionChordMarks } = await import('../src/editor/sequencer/ChordLane');
    expect([...sectionChordMarks('4/4', [['D'], ['D', 'G'], ['G'], ['A', 'Bm']])]).toEqual([
      [0, 'D'],
      [24, 'G'],
      [48, 'A'],
      [56, 'Bm'],
    ]);
  });
});

describe('the chord lane in 3/4 and 6/8: one chord box a pulse', () => {
  /** The fixture song in 6/8 (a jig): every bar one chord a dotted quarter, C then G. */
  function jig() {
    const { song } = makeFixtureSong();
    return {
      ...song,
      timeSignature: '6/8',
      songStructure: song.songStructure.map((s) => ({ ...s, bars: s.bars.map((b) => ({ ...b, chords: ['C', 'G'] as never })) })),
    } as typeof song;
  }

  it('chord lane of the jig shows 2 boxes a bar', async () => {
    const { ChordLane } = await import('../src/editor/sequencer/ChordLane');
    const m = buildSequencerModel(jig());
    const px = 120;
    const html = renderToStaticMarkup(createElement(ChordLane, { model: m, px, playheadBar: undefined, onSeekBar: () => {}, onRangeChange: () => {} }));
    const boxes = [...html.matchAll(/<span class="absolute top-0[^"]*" style="left:([\d.]+)(?:px)?;width:([\d.]+)px[^"]*" title="([^"]+)"/gu)];
    expect(boxes).toHaveLength(2 * m.totalBars);
    // Each box half a bar wide (a dotted quarter of 6/8), C on the bar line and G on the 1.5 pulse.
    expect(boxes.slice(0, 4).map((b) => [Number(b[1]), Number(b[2]), b[3]])).toEqual([
      [0, 60, 'C'],
      [60, 60, 'G'],
      [120, 60, 'C'],
      [180, 60, 'G'],
    ]);
  });

  it('the score’s chord symbols of a waltz and a jig sit on their pulses (12 and 12 16ths a bar)', async () => {
    const { sectionChordMarks } = await import('../src/editor/sequencer/ChordLane');
    expect([...sectionChordMarks('3/4', [['C', 'F', 'G'], ['G', 'G', 'C']])]).toEqual([
      [0, 'C'],
      [4, 'F'],
      [8, 'G'],
      [20, 'C'],
    ]);
    expect([...sectionChordMarks('6/8', [['C', 'G'], ['Am', 'G']])]).toEqual([
      [0, 'C'],
      [6, 'G'],
      [12, 'Am'],
      [18, 'G'],
    ]);
    // a 3/4 bar holds its 3 chords: a bar of 4 is refused
    expect(() => sectionChordMarks('3/4', [['C', 'C', 'G', 'G']])).toThrow('a 3/4 bar has 3 chords, one a pulse; this one has 4');
  });
});

// The pattern lab's grids in the pattern's metre (Task 18): a 3/4 or 6/8 pattern (from the three-four and six-eight
// banks) is drawn in bars of 3 beats, the 6/8 inner line on the dotted quarter; a common-time pattern as before.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { BassGrid } from '../src/patterns/BassGrid';
import { ChordToneGrid } from '../src/patterns/ChordToneGrid';
import { DrumGrid } from '../src/patterns/DrumGrid';

/** The step columns' line classes, in order: 'bar', 'pulse' or ''. */
const lines = (html: string) =>
  [...html.matchAll(/<span class="(?:absolute top-0 h-full |flex-1 )([^"]*)"/gu)].map((m) => (m[1]!.includes('white/40') ? 'bar' : m[1]!.includes('white/15') ? 'pulse' : ''));

describe('pattern lab grids in the pattern’s metre', () => {
  it('a 3/4 chord-tone pattern of 2 bars is 6 beats: bar lines every 3 beats, a line on every beat', () => {
    const html = renderToStaticMarkup(createElement(ChordToneGrid, { pattern: { bars: 2, notes: [[0, 0, 3], [3, 4, 3]] }, timeSignature: '3/4' }));
    const row = lines(html).slice(0, 24); // one row: 6 beats of 16ths
    expect(row.flatMap((l, i) => (l ? [[i, l]] : []))).toEqual([[0, 'bar'], [4, 'pulse'], [8, 'pulse'], [12, 'bar'], [16, 'pulse'], [20, 'pulse']]);
  });

  it('a 6/8 drum pattern: two bars of 3 beats in 32nds, the inner line on the dotted quarter (slot 12)', () => {
    const html = renderToStaticMarkup(createElement(DrumGrid, { blueprint: { bassDrum1: [0, 1.5] }, timeSignature: '6/8' }));
    const row = lines(html);
    expect(row).toHaveLength(48);
    expect(row.flatMap((l, i) => (l ? [[i, l]] : []))).toEqual([[0, 'bar'], [12, 'pulse'], [24, 'bar'], [36, 'pulse']]);
  });

  it('a common-time bass pattern as before: 8 beats at least, bar lines every 4', () => {
    const html = renderToStaticMarkup(createElement(BassGrid, { pattern: [[0, 1, 0]], timeSignature: '4/4' }));
    const row = lines(html);
    expect(row).toHaveLength(32);
    expect(row.flatMap((l, i) => (l === 'bar' ? [i] : []))).toEqual([0, 16]);
  });
});

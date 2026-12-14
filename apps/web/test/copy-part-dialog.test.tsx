// Copy part to… (Plan 2 Task 3): the source clip's menu opens a dialog listing the other sections to tick, how many bars
// to copy, and what each ticked section gets (the brain's copyPart: the source's first n bars, n the bars chosen or the
// shorter of the two sections). The web tests run in node without a DOM: the dialog's body is tested through its markup.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { CopyPartBody, copyPartPreview } from '../src/editor/sequencer/CopyPartDialog';

const sections = [
  { name: 'verse1', bars: 8 },
  { name: 'bridge1', bars: 8 },
  { name: 'bridge2', bars: 16 },
  { name: 'outro', bars: 4 },
];

describe('Copy part to…', () => {
  it('says what each ticked section gets: the first bars of the source, the rest of a longer target as it was', () => {
    expect(copyPartPreview(sections, 'bridge2', ['bridge1'], undefined)).toEqual({ lines: ['bridge1 gets the first 8 of the 16 bars of bridge2.'] });
    expect(copyPartPreview(sections, 'bridge1', ['bridge2'], undefined)).toEqual({ lines: ['bridge2 gets the 8 bars of bridge1 in its first 8 bars; its other 8 bars stay as they were.'] });
    expect(copyPartPreview(sections, 'bridge2', ['outro', 'verse1'], 2)).toEqual({
      lines: ['outro gets the first 2 of the 16 bars of bridge2; its other 2 bars stay as they were.', 'verse1 gets the first 2 of the 16 bars of bridge2; its other 6 bars stay as they were.'],
    });
    expect(copyPartPreview(sections, 'bridge2', ['outro'], 8)).toEqual({ lines: [], problem: 'outro has 4 bars: it cannot take 8.' });
    expect(copyPartPreview(sections, 'bridge2', [], undefined)).toEqual({ lines: [], problem: 'Tick the sections to copy into.' });
  });

  it('lists every other section to tick, the bars to copy (as many as fit, or 1 to the source\'s length) and Copy, disabled with nothing ticked', () => {
    const html = (ticked: string[]) =>
      renderToStaticMarkup(createElement(CopyPartBody, { track: 'Synths 2', sections, from: 'bridge2', ticked, bars: undefined, onTick: () => {}, onBars: () => {}, onCopy: () => {}, onClose: () => {} }));
    const none = html([]);
    expect([...none.matchAll(/data-producer="copy-part-section" data-producer-key="([^"]+)"/gu)].map((m) => m[1])).toEqual(['verse1', 'bridge1', 'outro']);
    expect(none).toMatch(/<select[^>]*data-producer="copy-part-bars"/u);
    expect([...none.matchAll(/<option value="([^"]*)"/gu)].map((m) => m[1])).toEqual(['', ...Array.from({ length: 16 }, (_, i) => String(i + 1))]);
    expect(/<button[^>]*data-producer="copy-part-confirm"[^>]*>/u.exec(none)?.[0]).toMatch(/\sdisabled=""/u);
    const one = html(['bridge1']);
    expect(/<button[^>]*data-producer="copy-part-confirm"[^>]*>/u.exec(one)?.[0]).not.toMatch(/\sdisabled=""/u);
    expect(one).toContain('bridge1 gets the first 8 of the 16 bars of bridge2.');
  });
});

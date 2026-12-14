// Plan 2 Task 6b: the drum window's Fill view (the fill that ends a section, cell by cell) and a Pro setting's
// "Back to standard". The web tests run in node without a DOM: the markup is checked, and what a click does through the
// small decision the view makes.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { FillGrid, fillClickCell } from '../src/editor/sequencer/ClipDetail';
import { ProParams } from '../src/editor/devices/ProParams';

describe('the Fill view', () => {
  it('shows every cell of the fill as a labelled button (key fill:<note>/<step>) with what it does there', () => {
    const html = renderToStaticMarkup(
      createElement(FillGrid, {
        lanes: { clap: `${'-'.repeat(24)}000000a0`, bassDrum1: `${'-'.repeat(24)}00000000` },
        under: [],
        pxPerBeat: 120,
        color: '#f00',
        rowH: 26,
        busy: false,
        onCell: () => undefined,
      }),
    );
    expect(html).toContain('data-producer-key="fill:39/30"');
    expect(html).toContain('data-producer-key="fill:36/0"');
    expect(html).toMatch(/aria-label="Clap, beat 4 \+ 6\/32: Accent \(a loud hit\)"/u);
    expect(html).toMatch(/aria-label="Kick, beat 4: Silence \(mutes the drum(&#x27;|')s own pattern\)"/u);
    expect(html).toMatch(/aria-label="Kick, beat 1: Clear \(the drum(&#x27;|')s own pattern plays\)"/u);
    expect((html.match(/data-producer="drum-cell"/gu) ?? []).length % 32).toBe(0);
  });

  it('a click paints the cell with the chosen kind, or clears it when it has that kind already', () => {
    expect(fillClickCell('none', 'accent')).toBe('accent');
    expect(fillClickCell('hit', 'silent')).toBe('silent');
    expect(fillClickCell('silent', 'silent')).toBe('none');
  });
});

describe('Back to standard on a Pro setting', () => {
  it('shows only on a setting changed from the standard mix', () => {
    const html = renderToStaticMarkup(createElement(ProParams, { factory: 'makeLogical4', params: [0.6, 0.5, 0.5, 0.5, 1], standard: [0.405742705, 0.5, 0.5, 0.5, 1], onChange: () => undefined }));
    expect(html.match(/data-producer="pro-param-standard"/gu)?.length).toBe(1);
    expect(html).toContain('data-producer-key="0"');
    expect(html).toContain('Back to standard');
  });
});

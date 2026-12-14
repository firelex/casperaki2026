// The piano roll of a melodic part (Plan 2 Task 2): the AI producer finds it by its label and waits while an edit is on
// its way (it is marked disabled then, as a person would not draw over a note still being added).
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { PianoRoll } from '../src/editor/sequencer/ClipDetail';

const roll = (busy: boolean) =>
  renderToStaticMarkup(
    createElement(PianoRoll, {
      notes: [{ pitch: 86, start: 0.5, length: 0.25, kind: 'note' as const }],
      beats: 8,
      grid: 16,
      pxPerBeat: 40,
      color: '#123456',
      head: undefined,
      keyH: 12,
      sel: undefined,
      onSel: () => {},
      looping: false,
      busy,
      onAdd: () => {},
      onDelete: () => {},
      aimOffset: 12,
    }),
  );
const area = (html: string) => /<div[^>]*data-producer="piano-roll"[^>]*>/u.exec(html)?.[0];

describe('the piano roll of a melodic part', () => {
  it('is labelled for the producer and can take the keyboard (Delete)', () => {
    const tag = area(roll(false));
    expect(tag).toBeDefined();
    expect(tag).toContain('tabindex="-1"');
    expect(tag).not.toContain('aria-disabled');
  });

  it('is marked disabled while an edit is on its way', () => {
    expect(area(roll(true))).toContain('aria-disabled="true"');
  });
});

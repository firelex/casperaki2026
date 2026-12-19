// The vocal chops window (owner 2026-12-13: "Double-click needs to open a modal like for vocals but with the chops
// visualization"): the chops of a section's clip drawn large on a beat grid; click one, or Shift/Ctrl-click several,
// then Mute, Unmute or Delete them.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ChopsTimeline, chopBlocks, chopEchoes, chopsActions, secAtX, selectChop } from '../src/editor/sequencer/ChopsWindow';

const chops = [
  { key: 'c:0:0', atSec: 1, lengthSec: 0.5, word: 'home', muted: false, overlap: true },
  { key: 'c:0:1', atSec: 2, lengthSec: 0.25, word: 'night', muted: true, overlap: false },
  { key: 'c:1:0', atSec: 9, lengthSec: 0.5, word: 'gone', muted: false, overlap: false },
];

describe('the vocal chops window', () => {
  it('places each chop of the clip window by its time; chops outside the trimmed window are left out', () => {
    // the clip plays the file from 0.5 s for 8 s, drawn 800 px wide
    expect(chopBlocks(chops, { offsetSec: 0.5, lengthSec: 8 }, 800)).toEqual([
      { ...chops[0], x: 50, w: 50 },
      { ...chops[1], x: 150, w: 25 },
    ]);
  });

  it("draws the echo's first two repeats after each sounding chop (owner 2026-12-13: 'shots' heard high, then low)", () => {
    // Echo 1/8 at 120 bpm: every 0.25 s; 100 px a second
    const echoes = chopEchoes(chops, { offsetSec: 0, lengthSec: 8 }, 800, 0.25);
    expect(echoes.map((e) => [e.key, e.repeat, e.x])).toEqual([
      ['c:0:0', 1, 125],
      ['c:0:0', 2, 150],
    ]);
    expect(chopEchoes(chops, { offsetSec: 0, lengthSec: 8 }, 800, undefined)).toEqual([]);
  });

  it('draws the playhead where the section plays (owner 2026-12-13: "a playhead showing where we are")', () => {
    const html = renderToStaticMarkup(
      createElement(ChopsTimeline, { chops, window: { offsetSec: 0, lengthSec: 8 }, secondsPerBar: 2, beatsPerBar: 4, width: 800, selected: [], playheadSec: 2.5, onSelect: () => {} }),
    );
    expect(html).toMatch(/data-playhead[^>]*left:250px/);
  });

  it('a click on empty space puts the playhead there (owner 2026-12-13: "move the playhead ... like in the vocal modal")', () => {
    // 800 px across an 8 s clip window
    expect(secAtX(250, 800, 8)).toBeCloseTo(2.5, 9);
    expect(secAtX(-5, 800, 8)).toBe(0);
    expect(secAtX(900, 800, 8)).toBe(8);
  });

  it('chops running into the next word are shaded apart from clean ones (owner 2026-12-13)', () => {
    const html = renderToStaticMarkup(
      createElement(ChopsTimeline, { chops, window: { offsetSec: 0, lengthSec: 10 }, secondsPerBar: 2, beatsPerBar: 4, width: 1000, selected: [], onSelect: () => {} }),
    );
    const block = (key: string) => html.match(new RegExp(`<button[^>]*data-key="${key}"[^>]*>`))![0];
    expect(block('c:0:0')).toContain('bg-amber');
    expect(block('c:1:0')).not.toContain('bg-amber');
  });

  it('a click selects one chop; Shift or Ctrl adds or takes one away', () => {
    expect(selectChop(['a'], 'b', false)).toEqual(['b']);
    expect(selectChop(['a'], 'b', true)).toEqual(['a', 'b']);
    expect(selectChop(['a', 'b'], 'a', true)).toEqual(['b']);
  });

  it('offers Mute while any chosen chop sounds, Unmute while any is muted, always Delete', () => {
    expect(chopsActions(chops, ['c:0:0'])).toEqual(['mute', 'clean', 'delete']);
    expect(chopsActions(chops, ['c:0:1'])).toEqual(['unmute', 'overlap', 'delete']);
    expect(chopsActions(chops, ['c:0:0', 'c:0:1'])).toEqual(['mute', 'unmute', 'overlap', 'clean', 'delete']);
    expect(chopsActions(chops, [])).toEqual([]);
  });

  it('draws each chop with its word, muted ones marked, the chosen ones highlighted', () => {
    const html = renderToStaticMarkup(
      createElement(ChopsTimeline, { chops, window: { offsetSec: 0, lengthSec: 8 }, secondsPerBar: 2, beatsPerBar: 4, width: 800, selected: ['c:0:0'], echoSec: 0.25, onSelect: () => {} }),
    );
    expect(html).toContain('home');
    expect(html).toContain('night');
    expect(html).toContain('data-muted="true"');
    expect(html).toContain('data-selected="true"');
    // four bars, one line a beat
    expect(html.match(/data-beat=/g)).toHaveLength(16);
    expect(html.match(/data-echo=/g)).toHaveLength(2);
    // no playhead while the section is not playing
    expect(html).not.toContain('data-playhead');
    // a chop running into the next word is marked
    expect(html.match(/data-overlap="true"/g)).toHaveLength(1);
  });
});

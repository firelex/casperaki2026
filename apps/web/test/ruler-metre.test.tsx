// The ruler and the piano roll drawn in the song's metre (docs/superpowers/plans/2026-12-19-three-four-six-eight, Task
// 18): rendered to markup, so the wiring is covered and not only the helpers. The section menus (@teamsuzie/ui context
// menus) are drawn as plain wrappers: the web tests run in node without a DOM.
import { describe, expect, it, vi } from 'vitest';
import { createElement, Fragment, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import type { Song } from '@casperaki/song-schema';

vi.mock('@teamsuzie/ui', () => {
  const pass = ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children);
  const none = () => null;
  return { ContextMenu: pass, ContextMenuTrigger: pass, ContextMenuContent: none, ContextMenuItem: none, ContextMenuLabel: none, ContextMenuSeparator: none, ContextMenuSub: none, ContextMenuSubContent: none, ContextMenuSubTrigger: none, Dialog: pass, DialogContent: pass, DialogDescription: pass, DialogTitle: pass, DropdownMenu: pass, DropdownMenuContent: none, DropdownMenuItem: none, DropdownMenuLabel: none, DropdownMenuTrigger: pass };
});

const { buildSequencerModel } = await import('../src/editor/sequencerModel');
const { Ruler } = await import('../src/editor/sequencer/Ruler');
const { PianoRoll } = await import('../src/editor/sequencer/ClipDetail');
const { makeFixtureSong } = await import('./fixture');

/** The fixture song as a waltz: every bar one chord a beat. */
function waltz(): Song {
  const { song } = makeFixtureSong();
  return { ...song, timeSignature: '3/4', songStructure: song.songStructure.map((s) => ({ ...s, bars: s.bars.map((b) => ({ ...b, chords: ['C', 'G', 'F'] as never })) })) } as Song;
}

describe('the rendered ruler and piano roll in the song’s metre', () => {
  /** The left edges (px) of the spans drawn with `cls` in the markup. */
  const lefts = (html: string, cls: string) =>
    [...html.matchAll(new RegExp(`<span[^>]*class="[^"]*${cls}[^"]*"[^>]*style="left:([\\d.]+)(?:px)?`, 'gu'))].map((m) => Number(m[1]));

  it('the waltz’s ruler, rendered: a beat tick on beats 2 and 3 of every bar, the bar lines every 3 beats', () => {
    const m = buildSequencerModel(waltz());
    const px = 120; // a bar: 120 px, a beat 40 px
    const html = renderToStaticMarkup(
      createElement(Ruler, {
        model: m, px, secondsPerBar: 1.5, activeSegment: undefined, range: undefined, looping: false,
        onSeekBar: () => {}, onSelectSection: () => {}, onRangeChange: () => {}, onMoveSection: () => {}, onSectionAction: () => {},
        sectionEffects: {}, onSectionEffect: () => {},
      }),
    );
    const ticks = lefts(html, 'h-\\[5px\\]');
    expect(ticks.slice(0, 4)).toEqual([40, 80, 160, 200]);
    expect(ticks).toHaveLength(m.totalBars * 2);
  });

  it('the 6/8 piano roll’s inner line and label fall on the 1.5 pulse like the ruler', () => {
    const roll = (ts: '6/8' | '4/4', beats: number) =>
      renderToStaticMarkup(
        createElement(PianoRoll, {
          notes: [{ pitch: 60, start: 0, length: 1, kind: 'note' as const }],
          beats, timeSignature: ts, grid: 8, pxPerBeat: 40, color: '#fff', head: undefined, keyH: 12,
          sel: undefined, onSel: () => {}, looping: false,
        }),
      );
    const jig = roll('6/8', 6);
    // The ruler's marks: bar 1, the pulse ".4" (the fourth eighth) at beat 1.5 (60 px), bar 2, ".4".
    const marks = [...jig.matchAll(/font-mono text-\[10px\] leading-\[20px\][^"]*" style="left:([\d.]+)(?:px)?">([^<]+)</gu)].map((x) => [Number(x[1]), x[2]]);
    expect(marks).toEqual([[0, '1'], [60, '.4'], [120, '2'], [180, '.4']]);
    // The grid: bar lines at 0 and 120 px, the pulse lines at 60 and 180, the eighth lines faint (not at beats 1 or 2).
    expect(lefts(jig, 'bg-white/35')).toEqual([0, 120]);
    expect(lefts(jig, 'bg-white/15')).toEqual([60, 180]);
    // 4/4 as before: a mark on every beat, ".2" to ".4".
    const plain = roll('4/4', 4);
    expect([...plain.matchAll(/leading-\[20px\][^"]*" style="left:[\d.]+(?:px)?">([^<]+)</gu)].map((x) => x[1])).toEqual(['1', '.2', '.3', '.4']);
    expect(lefts(plain, 'bg-white/15')).toEqual([40, 80, 120]);
  });
});


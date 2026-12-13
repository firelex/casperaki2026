// Check loudness (docs/superpowers/specs/2026-12-06-loudness-check-design.md): the request, and the table with the
// changes since the last check ("No audible difference" when the audio is the same).

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '@casperaki/song-schema';

import { defaultBrainClient } from '../src/api/client';
import { loudnessApi, sectionBadge, verseOf, type LoudnessCheckResult } from '../src/api/loudness';
import { LoudnessTable } from '../src/editor/sequencer/LoudnessWindow';

const section = (name: string, lufs: number | null, vocals: number | null) => ({ section: name, startSec: 0, endSec: 8, mix: { lufs, peakDb: lufs === null ? null : -1 }, unmasteredLufs: lufs === null ? null : lufs - 3, groups: { vocals }, bands: lufs === null ? null : { sub: -18, bass: -4, lowMid: -7, mid: -11, high: -19, air: -33 } });
const check = {
  checkedAt: '2026-12-06T18:00:00Z',
  groups: ['vocals'] as const,
  sections: [section('intro', null, null), section('chorus1', -7.2, -14.5)],
  againstVerse: [{ section: 'intro', levelDb: null, brightDb: null }, { section: 'chorus1', levelDb: 2.4, brightDb: 3.1 }],
};
const html = (r: LoudnessCheckResult) => renderToStaticMarkup(createElement(LoudnessTable, { result: r }));

describe('Check loudness', () => {
  afterEach(() => vi.restoreAllMocks());

  it('posts the working song, the Pro mix and the groups', async () => {
    const post = vi.spyOn(defaultBrainClient, 'post').mockResolvedValue({} as never);
    const song = { title: 'x' } as unknown as Song;
    await loudnessApi.check('abc', song, undefined, ['vocals']);
    await loudnessApi.check('abc', song, { lanes: {}, buses: {} }, []);
    expect(post.mock.calls[0]).toEqual(['/api/songs/abc/loudness-check', { song, groups: ['vocals'] }]);
    expect(post.mock.calls[1]![1]).toEqual({ song, groups: [], mixOverrides: { lanes: {}, buses: {} } });
  });

  it('shows each section, silent ones as silent, and says when it is the first check', () => {
    const out = html({ check });
    expect(out).toContain('The first check of this song');
    expect(out).toContain('chorus1');
    expect(out).toContain('-7.2');
    expect(out).toContain('-14.5');
    expect(out).toContain('silent');
    expect(out).toContain('Vocals');
  });

  it('shows the changes since the last check, or no audible difference', () => {
    const changed = html({ check, comparison: { previousAt: 'x', identical: false, sections: [{ section: 'chorus1', mixDb: 1.5, unmasteredDb: 2, groups: { vocals: 0 } }] } });
    expect(changed).toContain('+1.5');
    expect(changed).toContain('+2.0');
    expect(changed).toContain('±0');
    const same = html({ check, comparison: { previousAt: 'x', identical: true, sections: [] } });
    expect(same).toContain('No audible difference');
    expect(same).not.toContain('+1.5');
  });

  it('shows each section against the verse and its bands (owner 2026-12-13)', () => {
    const out = html({ check });
    expect(out).toContain('Vs verse');
    expect(out).toContain('+2.4');
    expect(out).toContain('+3.1');
    expect(out).toContain('Air');
    expect(out).toContain('-33');
  });

  it('the section badges: level and brightness against the verse', () => {
    expect(sectionBadge({ section: 'chorus1', levelDb: 2.4, brightDb: 3.1 }, false)).toBe('+2.4 dB · brighter +3.1');
    expect(sectionBadge({ section: 'bridge1', levelDb: -1, brightDb: -0.4 }, false)).toBe('-1.0 dB');
    expect(sectionBadge({ section: 'outro1', levelDb: -3, brightDb: -2 }, false)).toBe('-3.0 dB · darker -2.0');
    expect(sectionBadge({ section: 'verse1', levelDb: 0, brightDb: 0 }, true)).toBe('the verse (0 dB)');
    expect(sectionBadge({ section: 'intro', levelDb: null, brightDb: null }, false)).toBe('silent');
    expect(verseOf([{ section: 'intro1' }, { section: 'verse1' }])).toBe('verse1');
    expect(verseOf([{ section: 'intro1' }, { section: 'drop1' }])).toBe('intro1');
  });
});

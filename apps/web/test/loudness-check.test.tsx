// Check loudness (docs/superpowers/specs/2026-12-06-loudness-check-design.md): the request, and the table with the
// changes since the last check ("No audible difference" when the audio is the same).

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '@casperaki/song-schema';

import { defaultBrainClient } from '../src/api/client';
import { loudnessApi, type LoudnessCheckResult } from '../src/api/loudness';
import { LoudnessTable } from '../src/editor/sequencer/LoudnessWindow';

const section = (name: string, lufs: number | null, vocals: number | null) => ({ section: name, startSec: 0, endSec: 8, mix: { lufs, peakDb: lufs === null ? null : -1 }, unmasteredLufs: lufs === null ? null : lufs - 3, groups: { vocals } });
const check = { checkedAt: '2026-12-06T18:00:00Z', groups: ['vocals'] as const, sections: [section('intro', null, null), section('chorus1', -7.2, -14.5)] };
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
});

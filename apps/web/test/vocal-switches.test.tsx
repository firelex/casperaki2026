// The Tightening and Dry buttons (docs/superpowers/specs/2026-12-05-vocal-render-design.md): the buttons on the Vocal
// strip, the Dry switch in the playback requests, and the live player loading the dry song and switching the
// engine's vocal group dry.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { LivePlayer } from '../src/audio/livePlayer';
import { playbackApi } from '../src/api/playback';
import { defaultBrainClient } from '../src/api/client';
import { VocalSwitches, SING_AGAIN, firstVocalTrack } from '../src/editor/sequencer/VocalSwitches';
import { makeFixtureSong } from './fixture';

const SR = 44100;

class FakePort {
  sent: Record<string, unknown>[] = [];
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  postMessage(m: Record<string, unknown>) {
    this.sent.push(m);
  }
}
class FakeNode {
  static made: FakeNode[] = [];
  port = new FakePort();
  onprocessorerror: (() => void) | null = null;
  constructor() {
    FakeNode.made.push(this);
    setTimeout(() => this.port.onmessage?.({ data: { type: 'ready', totalFrames: 10 * SR, sampleRate: SR, laneNames: ['Vocal'] } }), 0);
  }
  connect() {}
  disconnect() {}
}
class FakeContext {
  state: 'running' | 'suspended' | 'closed' = 'suspended';
  currentTime = 0;
  sampleRate = SR;
  destination = {};
  baseLatency = 0;
  outputLatency = 0;
  async resume() {
    this.state = 'running';
  }
  async suspend() {
    this.state = 'suspended';
  }
  createAnalyser() {
    return { fftSize: 0, connect() {} };
  }
  createGain() {
    return { gain: { value: 1 }, connect() {}, disconnect() {} };
  }
}
const g = globalThis as Record<string, unknown>;
const MIX = JSON.stringify({ typeToFxGroup: { vocalsLaSinger: 'vocals' } });

/** A player with no samples, engine or worklet to load. */
function player(): LivePlayer {
  const p = new LivePlayer({ matchedMastering: false });
  const inner = p as unknown as Record<string, unknown>;
  inner.loadSamples = async () => [];
  inner.wasm = async () => new ArrayBuffer(8);
  inner.stubs = async () => [];
  inner.worklet = async () => undefined;
  return p;
}
/** A song fetch that answers as the brain does (the dry song when asked for it) and records what it was asked. */
function fetcher() {
  const asked: (boolean | undefined)[] = [];
  const fetch = async (_signal: AbortSignal, o?: { dry?: boolean }) => {
    asked.push(o?.dry);
    return { mixConfig: MIX, song: '{}', insts: [], samples: [], dryVocals: o?.dry === true, vocalSwitches: { tightening: true, dry: true } } as never;
  };
  return { asked, fetch };
}
const fetchSong = fetcher().fetch;
const dryMessages = (n: FakeNode) => n.port.sent.filter((m) => m.type === 'dryGroup');

beforeEach(() => {
  g.AudioContext = FakeContext;
  g.AudioWorkletNode = FakeNode;
  FakeNode.made = [];
});
afterEach(() => {
  delete g.AudioContext;
  delete g.AudioWorkletNode;
  vi.restoreAllMocks();
});

describe('the live player and the Dry switch', () => {
  it('Dry while playing swaps in the dry song and switches the vocal group dry; off swaps back', async () => {
    const p = player();
    await p.play('song-1', fetchSong);
    expect(dryMessages(FakeNode.made[0]!)).toEqual([]);
    await p.setDryVocals(true);
    expect(p.getState().dryVocals).toBe(true);
    const dry = FakeNode.made.at(-1)!;
    expect(dry).not.toBe(FakeNode.made[0]);
    expect(dryMessages(dry)).toEqual([{ type: 'dryGroup', bus: new TextEncoder().encode('vocals'), on: true }]);
    expect(p.getState().status).toBe('playing');
    await p.setDryVocals(false);
    expect(dryMessages(FakeNode.made.at(-1)!)).toEqual([]);
    expect(p.getState().dryVocals).toBe(false);
  });

  it('the switches the song offers come from its payload', async () => {
    const p = player();
    await p.play('song-1', fetchSong);
    expect(p.getState().vocalSwitches).toEqual({ tightening: true, dry: true });
  });

  it('an edit of the song (a new content key) keeps Dry on', async () => {
    const p = player();
    const f = fetcher();
    await p.play('song-1', f.fetch);
    await p.setDryVocals(true);
    await p.play('song-1-edited', f.fetch, { seamless: true });
    expect(p.getState().dryVocals).toBe(true);
    expect(f.asked.at(-1)).toBe(true);
    expect(dryMessages(FakeNode.made.at(-1)!)).toHaveLength(1);
  });

  it('exports and mixes never get the dry song, even while Dry plays', async () => {
    const p = player();
    const f = fetcher();
    await p.play('song-1', f.fetch);
    await p.setDryVocals(true);
    expect(f.asked).toEqual([undefined, true]);
    const payload = await p.payloadOf('song-1', f.fetch);
    expect((payload as { dryVocals: boolean }).dryVocals).toBe(false);
    expect(await p.payloadOf('song-2', f.fetch)).toMatchObject({ dryVocals: false });
    expect(f.asked).toEqual([undefined, true, undefined]);
  });
});

describe('the Dry switch in the playback requests', () => {
  it('asks for the dry song only when the caller asks for it', async () => {
    const get = vi.spyOn(defaultBrainClient, 'get').mockResolvedValue({} as never);
    const post = vi.spyOn(defaultBrainClient, 'post').mockResolvedValue({} as never);
    const song = makeFixtureSong().song;
    await playbackApi.forSaved('abc');
    await playbackApi.forSong(song);
    await playbackApi.forSaved('abc', undefined, { dry: true });
    await playbackApi.forSong(song, undefined, undefined, { dry: true });
    expect(get.mock.calls.map((c) => c[0])).toEqual(['/api/songs/abc/playback', '/api/songs/abc/playback?dry=1']);
    expect(post.mock.calls.map((c) => (c[1] as { dry?: boolean }).dry)).toEqual([undefined, true]);
  });
});

describe('the Tightening and Dry buttons', () => {
  const html = (p: Partial<Parameters<typeof VocalSwitches>[0]>) =>
    renderToStaticMarkup(
      createElement(VocalSwitches, { available: { tightening: true, dry: true }, tightening: true, dry: false, onTightening: () => {}, onDry: () => {}, ...p }),
    );

  it('shows both, lit when on', () => {
    const h = html({ tightening: true, dry: true });
    expect(h).toMatch(/aria-label="Tightening"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="Tightening"/u);
    expect(h).toMatch(/aria-label="Dry"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="Dry"/u);
    expect(html({ tightening: false, dry: false }).match(/aria-pressed="false"/gu)).toHaveLength(2);
  });

  it('both greyed with the tooltip on old takes', () => {
    const h = html({ available: { tightening: false, dry: false } });
    expect(h.match(/disabled=""/gu)).toHaveLength(2);
    expect(h.match(new RegExp(`title="${SING_AGAIN}"`, 'gu'))).toHaveLength(2);
    expect(SING_AGAIN).toBe('Sing again to use this');
  });

  it('the tightening button says what plays: Tight or Loose', () => {
    expect(html({ tightening: true })).toMatch(/aria-label="Tightening"[^>]*>Tight</u);
    expect(html({ tightening: false })).toMatch(/aria-label="Tightening"[^>]*>Loose</u);
  });

  it('a song that is never tightened shows only Dry', () => {
    const h = html({ available: { tightening: false, dry: true }, showTightening: false });
    expect(h).not.toContain('Tightening');
    expect(h).toContain('Dry');
  });
});

describe('where the buttons show', () => {
  const t = (name: string, isVocal: boolean) => ({ name, isVocal });
  it('on the first vocal track only (they act on every vocal track)', () => {
    expect(firstVocalTrack([t('Vocal', true), t('Backing vocals 1', true), t('Drums', false)])).toBe('Vocal');
    expect(firstVocalTrack([t('Backing vocals 1', true), t('Drums', false)])).toBe('Backing vocals 1');
    expect(firstVocalTrack([t('Drums', false)])).toBeUndefined();
  });
});

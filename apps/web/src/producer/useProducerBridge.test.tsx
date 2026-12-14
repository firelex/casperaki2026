// The React side of the producer bridge: the hook installs the bridge from what the editor renders it with, so the
// snapshot shows the open song, its title and the pro flag. Effects do not run in a server render, so they run at once.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '@casperaki/song-schema/schemas';

vi.mock('react', async (orig) => ({ ...(await orig<typeof import('react')>()), useEffect: (fn: () => void) => void fn() }));

import type { ProducerEditState, SongFacts } from './bridge';
import { useProducerBridge } from './useProducerBridge';

const song = { title: 'Night Drive' } as unknown as Song;
const facts: SongFacts = { songId: 's1', song, title: 'Night Drive', pro: true, mix: undefined, levels: undefined, parts: undefined, problems: { mix: undefined, levels: undefined } };
const idle: ProducerEditState = { playing: false, ended: false, editing: false, saveState: 'saved', applying: false, loading: false, unsaved: false, muted: [], soloed: [] };

function Probe(p: { state: ProducerEditState }) {
  useProducerBridge(facts, p.state, [{ id: 't', kind: 'sing', title: 'Night Drive', state: 'running' }]);
  return null;
}

describe('useProducerBridge', () => {
  const g = globalThis as unknown as { window?: unknown };
  afterEach(() => {
    delete g.window;
  });

  it("snapshot reflects the open song, its title and the pro flag, the settling state and the song's jobs", () => {
    g.window = { sessionStorage: { getItem: (k: string) => (k === 'casperakiProducer' ? '1' : null) } };
    renderToStaticMarkup(createElement(Probe, { state: { ...idle, editing: true } }));
    const bridge = (g.window as Window).__casperakiProducer!;
    expect(bridge.snapshot()).toMatchObject({ songId: 's1', song, title: 'Night Drive', pro: true, settling: true, jobs: [{ id: 't', label: 'sing: Night Drive', state: 'running' }] });
  });

  it('installs nothing without the flag', () => {
    g.window = { sessionStorage: { getItem: () => null } };
    renderToStaticMarkup(createElement(Probe, { state: idle }));
    expect((g.window as Window).__casperakiProducer).toBeUndefined();
  });
});

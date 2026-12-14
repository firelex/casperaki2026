// The player's list-box and key steps (clickPaths.ts `select` and `press`), on a stand-in page: the in-page parts run
// against a small stand-in document, the mouse and keyboard are recorded.
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Step } from '../../web/src/producer/clickPaths';
import { perform, PlayerError } from './player.js';
import type { Studio } from './studio.js';

/** A stand-in for one labelled element: a list box with options, or any focusable control. */
function element(options?: readonly string[]) {
  const el = {
    tagName: options ? 'SELECT' : 'INPUT',
    options: (options ?? []).map((value) => ({ value })),
    value: options?.[0] ?? '',
    events: [] as string[],
    seenOnChange: undefined as string | undefined,
    getBoundingClientRect: () => ({ width: 20, height: 10, left: 0, top: 0 }),
    dispatchEvent(e: Event) {
      el.events.push(e.type);
      // The page's change handler reads the list box's value, as React's onChange does.
      if (e.type === 'change') el.seenOnChange = el.value;
      return true;
    },
    focus() {
      doc.activeElement = el;
    },
  };
  const doc = { activeElement: undefined as unknown, querySelectorAll: () => [el] };
  (globalThis as unknown as { document: unknown }).document = doc;
  (globalThis as unknown as { getComputedStyle: unknown }).getComputedStyle = () => ({ visibility: 'visible', display: 'block' });
  return el;
}

function fakeStudio() {
  const keys: string[] = [];
  const page = {
    // The target is always shown at one place; every other in-page function runs on the stand-in document.
    evaluate: vi.fn(async (fn: (...a: unknown[]) => unknown, ...args: unknown[]) =>
      fn.name === 'probeTarget' ? { state: 'ready', x: 10, y: 10, w: 20, h: 10 } : fn(...args),
    ),
    viewport: () => ({ width: 800, height: 600 }),
    mouse: { move: vi.fn(async () => {}), click: vi.fn(async () => {}) },
    keyboard: { press: vi.fn(async (k: string) => void keys.push(k)), down: vi.fn(), up: vi.fn(), type: vi.fn() },
  };
  return { studio: { page } as unknown as Studio, page, keys };
}

afterEach(() => {
  delete (globalThis as { document?: unknown }).document;
  delete (globalThis as { getComputedStyle?: unknown }).getComputedStyle;
});

describe('the player', () => {
  it('select sets the list box and its change handler sees the value', async () => {
    const el = element(['C', 'Eb', 'Am']);
    const { studio, page } = fakeStudio();
    const steps: Step[] = [{ do: 'select', target: { label: 'new-song-key' }, value: 'Eb' }];
    await perform(studio, steps, () => {}, 'new_song');
    expect(el.value).toBe('Eb');
    expect(el.seenOnChange).toBe('Eb');
    expect(el.events).toEqual(['input', 'change']);
    // The list box is not clicked open: the cursor goes to it, then the option is picked.
    expect(page.mouse.click).not.toHaveBeenCalled();
  });

  it('a select value that is not among the options throws naming the options', async () => {
    element(['C', 'Eb']);
    const { studio } = fakeStudio();
    const steps: Step[] = [{ do: 'select', target: { label: 'new-song-key' }, value: 'H' }];
    const err = await perform(studio, steps, () => {}, 'new_song').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PlayerError);
    expect(String((err as Error).message)).toMatch(/"H" is not one of its options: C, Eb/u);
  });

  it('press focuses the control and presses the key the given number of times', async () => {
    const el = element();
    const { studio, keys } = fakeStudio();
    await perform(studio, [{ do: 'press', target: { label: 'new-song-tempo' }, key: 'ArrowRight', times: 3 }], () => {}, 'new_song');
    expect(keys).toEqual(['ArrowRight', 'ArrowRight', 'ArrowRight']);
    expect((globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement).toBe(el);
  });

  it('press without times presses once', async () => {
    element();
    const { studio, keys } = fakeStudio();
    await perform(studio, [{ do: 'press', target: { label: 'clip-detail' }, key: 'Escape' }], () => {}, 'set_drum_hits');
    expect(keys).toEqual(['Escape']);
  });
});

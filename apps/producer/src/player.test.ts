// The player's list-box and key steps (clickPaths.ts `select` and `press`), on a stand-in page: the in-page parts run
// against a small stand-in document, the mouse and keyboard are recorded.
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Step } from '../../web/src/producer/clickPaths';
import { perform, PlayerError } from './player.js';
import type { Studio } from './studio.js';

/** A stand-in for one labelled element: a list box with options, a slider (`range`), or any focusable control. */
function element(options?: readonly string[], range?: { value: string; step: string; min: string; max: string }) {
  const el = {
    tagName: options ? 'SELECT' : 'INPUT',
    type: range ? 'range' : 'text',
    step: range?.step ?? '',
    min: range?.min ?? '',
    max: range?.max ?? '',
    options: (options ?? []).map((value) => ({ value })),
    value: range?.value ?? options?.[0] ?? '',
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

function fakeStudio(onKey?: (key: string) => void) {
  const keys: string[] = [];
  const page = {
    // The target is always shown at one place; every other in-page function runs on the stand-in document.
    evaluate: vi.fn(async (fn: (...a: unknown[]) => unknown, ...args: unknown[]) =>
      fn.name === 'probeTarget' ? { state: 'ready', x: 10, y: 10, w: 20, h: 10 } : fn(...args),
    ),
    viewport: () => ({ width: 800, height: 600 }),
    mouse: { move: vi.fn(async (_x: number, _y: number) => {}), click: vi.fn(async (_x: number, _y: number, _o?: unknown) => {}), down: vi.fn(async () => {}), up: vi.fn(async () => {}) },
    keyboard: {
      press: vi.fn(async (k: string) => {
        keys.push(k);
        onKey?.(k);
      }),
      down: vi.fn(),
      up: vi.fn(),
      type: vi.fn(),
    },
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

  it('slideTo counts the presses from the value the slider has when it runs, and checks where it lands', async () => {
    // The page's slider stands at 130 (not the genre's 128): two presses left reach 128.
    const el = element(undefined, { value: '130', step: '1', min: '115', max: '150' });
    const { studio, keys } = fakeStudio((k) => {
      el.value = String(Number(el.value) + (k === 'ArrowRight' ? 1 : -1));
    });
    await perform(studio, [{ do: 'slideTo', target: { label: 'new-song-tempo' }, value: 128 }], () => {}, 'new_song');
    expect(keys).toEqual(['ArrowLeft', 'ArrowLeft']);
    expect(el.value).toBe('128');
  });

  it('slideTo between steps starts from the nearest step, and refuses a value off the slider', async () => {
    const el = element(undefined, { value: '0.3333', step: '0.005', min: '0', max: '1' });
    const { studio, keys } = fakeStudio((k) => {
      const at = Math.round(Number(el.value) / 0.005);
      el.value = String((at + (k === 'ArrowRight' ? 1 : -1)) * 0.005);
    });
    await perform(studio, [{ do: 'slideTo', target: { label: 'pro-param', key: '0' }, value: 0.345 }], () => {}, 'set_bus_setting');
    expect(keys).toEqual(['ArrowRight', 'ArrowRight']);
    element(undefined, { value: '128', step: '1', min: '115', max: '150' });
    const off = fakeStudio();
    await expect(perform(off.studio, [{ do: 'slideTo', target: { label: 'new-song-tempo' }, value: 160 }], () => {}, 'new_song')).rejects.toThrow(/115 to 150/u);
  });

  it('slideTo throws when the slider does not land on the value', async () => {
    // A slider that ignores the keys.
    element(undefined, { value: '128', step: '1', min: '115', max: '150' });
    const { studio } = fakeStudio();
    await expect(perform(studio, [{ do: 'slideTo', target: { label: 'new-song-tempo' }, value: 130 }], () => {}, 'new_song')).rejects.toThrow(/stands at 128, not 130/u);
  });

  it('after hovering a submenu trigger, the move into the submenu keeps to the trigger\'s row, then goes down to the item', async () => {
    element();
    const { studio, page } = fakeStudio();
    // The trigger at (300, 680), the submenu item at (520, 720).
    const at: Record<string, { x: number; y: number }> = { trigger: { x: 290, y: 675 }, item: { x: 510, y: 715 } };
    page.evaluate.mockImplementation(async (fn: (...a: unknown[]) => unknown, ...args: unknown[]) => {
      if (fn.name !== 'probeTarget') return fn(...args);
      const label = /data-producer="([^"]+)"/u.exec(String(args[0]))![1]!;
      return { state: 'ready', ...at[label]!, w: 20, h: 10 };
    });
    await perform(studio, [{ do: 'hover', target: { label: 'trigger' }, ms: 1 }, { do: 'click', target: { label: 'item' } }], () => {}, 'add_track');
    const moves = page.mouse.move.mock.calls.map(([x, y]) => ({ x, y }));
    const start = moves.findIndex((p) => p.x === 300 && p.y === 680);
    const into = moves.slice(start + 1);
    const turn = into.findIndex((p) => p.y !== 680);
    expect(into.slice(0, turn).every((p) => p.y === 680)).toBe(true);
    expect(into.slice(turn).every((p) => p.x === 520)).toBe(true);
    expect(into[into.length - 1]).toEqual({ x: 520, y: 720 });
  });
});

describe('the player in the piano roll (Plan 2 Task 2)', () => {
  /** The producer bridge's aim: beat b, note m at (100 + 40 b, 500 - 10 m); the places asked, in order. */
  function withRoll() {
    const asked: unknown[] = [];
    (globalThis as unknown as { window: unknown }).window = {
      __casperakiProducer: {
        pianoRollPoints: (points: { beat: number; midi: number }[]) => {
          asked.push(points);
          return points.map((p) => ({ x: 100 + 40 * p.beat, y: 500 - 10 * p.midi }));
        },
      },
    };
    return asked;
  }
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it('dragInRoll asks the bridge where both places are, presses at the first, moves and lets go at the second', async () => {
    element();
    const asked = withRoll();
    noteDrawn(null);
    const { studio, page } = fakeStudio();
    const order: string[] = [];
    page.mouse.down.mockImplementation(async () => void order.push('down'));
    page.mouse.up.mockImplementation(async () => void order.push('up'));
    page.mouse.move.mockImplementation(async (x: number, y: number) => void order.push(`move ${Math.round(x)},${Math.round(y)}`));
    const log: string[] = [];
    await perform(studio, [{ do: 'dragInRoll', target: { label: 'piano-roll' }, from: { beat: 2.0625, midi: 67 }, to: { beat: 3, midi: 67 } }], (e) => log.push(`${e.kind} ${e.label}`), 'draw_notes');
    expect(asked).toEqual([[{ beat: 2.0625, midi: 67 }, { beat: 3, midi: 67 }]]);
    const down = order.indexOf('down');
    expect(order[down - 1]).toBe('move 183,-170');
    expect(order.at(-2)).toBe('move 220,-170');
    expect(order.at(-1)).toBe('up');
    // the drag moves through several points, as a hand does
    expect(order.slice(down + 1, -1).length).toBeGreaterThan(3);
    expect(log).toContain('click piano-roll');
  });

  /** The page's note at a point: a drawn box (wider than its length when the note is short), or none. */
  function noteDrawn(box: { left: number; right: number; top: number; bottom: number } | null, inRoll = true) {
    const at: { x: number; y: number }[] = [];
    (globalThis as unknown as { document: unknown }).document = {
      elementFromPoint: (x: number, y: number) => {
        at.push({ x, y });
        return { closest: (sel: string) => (sel === '[data-note]' && box ? { getBoundingClientRect: () => box } : sel === '[data-producer="piano-roll"]' && inRoll ? {} : null) };
      },
    };
    return at;
  }
  afterEach(() => {
    delete (globalThis as { document?: unknown }).document;
  });

  it('clickInRoll clicks the middle of the note drawn where the bridge says the place is (a short note is drawn wider than its length: its edges would take the click as a resize; rehearsal of Plan 2)', async () => {
    element();
    withRoll();
    const at = noteDrawn({ left: 118, right: 126, top: -105, bottom: -95 });
    const { studio, page } = fakeStudio();
    await perform(studio, [{ do: 'clickInRoll', target: { label: 'piano-roll' }, at: { beat: 0.5, midi: 60 } }], () => {}, 'delete_notes');
    expect(at[0]).toEqual({ x: 120, y: -100 });
    expect(page.mouse.click).toHaveBeenCalledWith(122, -100);
  });

  it('dragInRoll zooms the roll in (Zoom +) until the drag is long enough to draw, as a hand does (a short drag is a click; rehearsal of Plan 2)', async () => {
    element();
    noteDrawn(null);
    // 8 px a beat at first; each Zoom + makes it 1.4 times wider
    let px = 8;
    (globalThis as unknown as { window: unknown }).window = {
      __casperakiProducer: { pianoRollPoints: (points: { beat: number; midi: number }[]) => points.map((p) => ({ x: 100 + px * p.beat, y: 500 - 10 * p.midi })) },
    };
    const { studio, page } = fakeStudio();
    const zooms: string[] = [];
    page.evaluate.mockImplementation(async (fn: (...a: unknown[]) => unknown, ...args: unknown[]) => {
      if (fn.name !== 'probeTarget') return fn(...args);
      zooms.push(String(args[0]));
      return { state: 'ready', x: 10, y: 10, w: 20, h: 10 };
    });
    page.mouse.click.mockImplementation(async () => {
      px *= 1.4;
    });
    await perform(studio, [{ do: 'dragInRoll', target: { label: 'piano-roll' }, from: { beat: 0.625, midi: 60 }, to: { beat: 0.75, midi: 60 } }], () => {}, 'draw_notes');
    // 0.125 beats: 1 px, then 1.4, 2, 2.7, 3.8, 5.4, 7.5, 10.5 px after 7 presses of Zoom +
    expect(page.mouse.click).toHaveBeenCalledTimes(7);
    expect(zooms.some((z) => z.includes('roll-zoom-in'))).toBe(true);
    expect(page.mouse.down).toHaveBeenCalledTimes(1);
  }, 30_000);

  it('a roll step waits for the roll without scrolling its middle into view (a zoomed-in roll is wider than the window; rehearsal of Plan 2)', async () => {
    element();
    withRoll();
    noteDrawn({ left: 118, right: 126, top: -105, bottom: -95 });
    const { studio, page } = fakeStudio();
    const wholeFlags: unknown[] = [];
    page.evaluate.mockImplementation(async (fn: (...a: unknown[]) => unknown, ...args: unknown[]) => {
      if (fn.name !== 'probeTarget') return fn(...args);
      wholeFlags.push(args[2]);
      return { state: 'ready', x: 10, y: 10, w: 20, h: 10 };
    });
    await perform(studio, [{ do: 'clickInRoll', target: { label: 'piano-roll' }, at: { beat: 0.5, midi: 60 } }, { do: 'click', target: { label: 'roll-grid' } }], () => {}, 'draw_notes');
    expect(new Set(wholeFlags.slice(0, 2))).toEqual(new Set([true]));
    expect(wholeFlags.at(-1)).toBe(false);
  });

  it('a place the roll cannot show after Zoom + throws naming the step (review round 3)', async () => {
    element();
    noteDrawn(null);
    let calls = 0;
    (globalThis as unknown as { window: unknown }).window = {
      __casperakiProducer: {
        pianoRollPoints: (points: { beat: number; midi: number }[]) => {
          if (++calls > 1) throw new Error('beat 99 is not on it');
          return points.map((p) => ({ x: 100 + p.beat, y: 500 - 10 * p.midi }));
        },
      },
    };
    const { studio } = fakeStudio();
    await expect(perform(studio, [{ do: 'dragInRoll', target: { label: 'piano-roll' }, from: { beat: 0.625, midi: 60 }, to: { beat: 0.75, midi: 60 } }], () => {}, 'draw_notes')).rejects.toThrow(/draw_notes, step 1 .*after Zoom \+: beat 99/u);
  }, 30_000);

  it('dragInRoll refuses to press where something covers the roll (the key labels; rehearsal of Plan 2)', async () => {
    element();
    withRoll();
    noteDrawn(null, false);
    const { studio } = fakeStudio();
    await expect(perform(studio, [{ do: 'dragInRoll', target: { label: 'piano-roll' }, from: { beat: 2.0625, midi: 67 }, to: { beat: 3, midi: 67 } }], () => {}, 'draw_notes')).rejects.toThrow(/draw_notes, step 1 .*not on the piano roll's notes/u);
  });

  it('dragInRoll refuses to press where a note is drawn (the press would take that note, not draw one; rehearsal of Plan 2)', async () => {
    element();
    withRoll();
    noteDrawn({ left: 170, right: 190, top: -175, bottom: -165 });
    const { studio } = fakeStudio();
    await expect(perform(studio, [{ do: 'dragInRoll', target: { label: 'piano-roll' }, from: { beat: 2.0625, midi: 67 }, to: { beat: 3, midi: 67 } }], () => {}, 'draw_notes')).rejects.toThrow(/draw_notes, step 1 .*a note is drawn where the drag starts/u);
  });

  it('dragInRoll that takes a note presses the middle of the drawn note and lets go as far from there as the places are apart, along a straight line (Plan 2b Task 2)', async () => {
    element();
    withRoll();
    // bridge: beat 4.5, note 67 at (280, -170); the note is drawn from x 262 to 300, its middle at (281, -170)
    noteDrawn({ left: 262, right: 300, top: -175, bottom: -165 });
    const { studio, page } = fakeStudio();
    const order: string[] = [];
    page.mouse.down.mockImplementation(async () => void order.push('down'));
    page.mouse.up.mockImplementation(async () => void order.push('up'));
    page.mouse.move.mockImplementation(async (x: number, y: number) => void order.push(`move ${Math.round(x)},${Math.round(y)}`));
    await perform(studio, [{ do: 'dragInRoll', target: { label: 'piano-roll' }, from: { beat: 4.5, midi: 67 }, to: { beat: 6, midi: 67 }, takesNote: true, gridBeats: 0.25 }], () => {}, 'move_note');
    const down = order.indexOf('down');
    expect(order[down - 1]).toBe('move 281,-170');
    expect(order.at(-2)).toBe('move 341,-170');
    expect(order.at(-1)).toBe('up');
    // sideways only: the roll takes the first pixels as a move in time
    expect(order.slice(down + 1, -1).every((m) => m.endsWith(',-170'))).toBe(true);
    expect(page.mouse.click).not.toHaveBeenCalled();
  });

  it('dragInRoll that takes a note up or down does not zoom the roll in (it moves a row at a time; Plan 2b Task 2)', async () => {
    element();
    withRoll();
    noteDrawn({ left: 100, right: 140, top: -105, bottom: -95 });
    const { studio, page } = fakeStudio();
    const moves: string[] = [];
    page.mouse.move.mockImplementation(async (x: number, y: number) => void moves.push(`${Math.round(x)},${Math.round(y)}`));
    await perform(studio, [{ do: 'dragInRoll', target: { label: 'piano-roll' }, from: { beat: 0.5, midi: 60 }, to: { beat: 0.5, midi: 62 }, takesNote: true }], () => {}, 'move_note');
    expect(page.mouse.click).not.toHaveBeenCalled();
    expect(page.mouse.down).toHaveBeenCalledTimes(1);
    expect(moves.at(-1)).toBe('120,-120');
    expect(moves.slice(-19).every((m) => m.startsWith('120,'))).toBe(true);
  });

  it('dragInRoll that takes a note throws when no note is drawn where it starts (Plan 2b Task 2)', async () => {
    element();
    withRoll();
    noteDrawn(null);
    const { studio } = fakeStudio();
    await expect(perform(studio, [{ do: 'dragInRoll', target: { label: 'piano-roll' }, from: { beat: 0.5, midi: 60 }, to: { beat: 0.5, midi: 62 }, takesNote: true }], () => {}, 'move_note')).rejects.toThrow(/move_note, step 1 .*no note is drawn at beat 0.5, note 60/u);
  }, 20_000);

  it('dragInRoll that takes a note sideways zooms in until one grid step is 4 px wide, not only until the drag is 10 px (review of Plan 2b Task 2)', async () => {
    element();
    // 8 px a beat at first; each Zoom + makes it 1.4 times wider; the note is drawn wherever the press is
    let px = 8;
    (globalThis as unknown as { window: unknown }).window = {
      __casperakiProducer: { pianoRollPoints: (points: { beat: number; midi: number }[]) => points.map((p) => ({ x: 100 + px * p.beat, y: 500 - 10 * p.midi })) },
    };
    (globalThis as unknown as { document: unknown }).document = {
      elementFromPoint: (x: number, y: number) => ({ closest: (sel: string) => (sel === '[data-note]' ? { getBoundingClientRect: () => ({ left: x - 2, right: x + 2, top: y - 5, bottom: y + 5 }) } : {}) }),
    };
    const { studio, page } = fakeStudio();
    page.evaluate.mockImplementation(async (fn: (...a: unknown[]) => unknown, ...args: unknown[]) => (fn.name === 'probeTarget' ? { state: 'ready', x: 10, y: 10, w: 20, h: 10 } : fn(...args)));
    page.mouse.click.mockImplementation(async () => {
      px *= 1.4;
    });
    // 2 beats: 16 px already, but a 32nd (0.125 beats) is 1 px: 8, 11.2, 15.7, 22, 30.7 px a beat → 3.8 px a step after 4
    // presses, 5.4 px after 5
    await perform(studio, [{ do: 'dragInRoll', target: { label: 'piano-roll' }, from: { beat: 0.5, midi: 60 }, to: { beat: 2.5, midi: 60 }, takesNote: true, gridBeats: 0.125 }], () => {}, 'move_note');
    expect(page.mouse.click).toHaveBeenCalledTimes(5);
    expect(page.mouse.down).toHaveBeenCalledTimes(1);
    // a sideways note drag without its grid step is refused
    await expect(perform(studio, [{ do: 'dragInRoll', target: { label: 'piano-roll' }, from: { beat: 0.5, midi: 60 }, to: { beat: 2.5, midi: 60 }, takesNote: true }], () => {}, 'move_note')).rejects.toThrow(/needs the grid step/u);
  }, 30_000);

  it('dragInRoll that takes a note says whether its place is covered or out of view when no note is found there (review of Plan 2b Task 2)', async () => {
    element();
    withRoll();
    noteDrawn(null, false);
    const { studio } = fakeStudio();
    // beat 0.5, note 60 is at (120, -100): above the window
    await expect(perform(studio, [{ do: 'dragInRoll', target: { label: 'piano-roll' }, from: { beat: 0.5, midi: 60 }, to: { beat: 0.5, midi: 62 }, takesNote: true }], () => {}, 'move_note')).rejects.toThrow(/move_note, step 1 .*beat 0.5, note 60 is out of view/u);
    // beat 0.5, note 40 is at (120, 100): in the window, under something
    await expect(perform(studio, [{ do: 'dragInRoll', target: { label: 'piano-roll' }, from: { beat: 0.5, midi: 40 }, to: { beat: 0.5, midi: 42 }, takesNote: true }], () => {}, 'move_note')).rejects.toThrow(/move_note, step 1 .*beat 0.5, note 40 is not on the piano roll's notes: something covers it/u);
  }, 30_000);

  it('clickInRoll waits for the note to be drawn (a note just drawn comes once its edit is in; rehearsal of Plan 2)', async () => {
    element();
    withRoll();
    const box = { left: 118, right: 126, top: -105, bottom: -95 };
    let probes = 0;
    (globalThis as unknown as { document: unknown }).document = {
      elementFromPoint: () => ({ closest: () => (++probes >= 3 ? { getBoundingClientRect: () => box } : null) }),
    };
    const { studio, page } = fakeStudio();
    await perform(studio, [{ do: 'clickInRoll', target: { label: 'piano-roll' }, at: { beat: 0.5, midi: 60 } }], () => {}, 'draw_notes');
    expect(probes).toBe(3);
    expect(page.mouse.click).toHaveBeenCalledWith(122, -100);
  });

  it('clickInRoll throws when no note is drawn at the place', async () => {
    element();
    withRoll();
    noteDrawn(null);
    const { studio } = fakeStudio();
    await expect(perform(studio, [{ do: 'clickInRoll', target: { label: 'piano-roll' }, at: { beat: 0.5, midi: 60 } }], () => {}, 'delete_notes')).rejects.toThrow(/delete_notes, step 1 .*no note is drawn/u);
  }, 20_000);

  it('a place the bridge cannot show throws naming the step', async () => {
    element();
    (globalThis as unknown as { window: unknown }).window = { __casperakiProducer: { pianoRollPoints: () => { throw new Error('the note 20 is not on it'); } } };
    const { studio } = fakeStudio();
    await expect(perform(studio, [{ do: 'clickInRoll', target: { label: 'piano-roll' }, at: { beat: 0, midi: 20 } }], () => {}, 'delete_notes')).rejects.toThrow(/delete_notes, step 1 .*not on it/u);
  });
});

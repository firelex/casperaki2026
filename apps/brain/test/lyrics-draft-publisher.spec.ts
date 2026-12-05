// The words of a Write lyrics task go to the open pages as they are written (owner 2026-12-05), at most every
// DRAFT_EVERY_MS: the latest draft wins, and flush sends the one still waiting.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LyricsDraft } from '../src/lyrics/lyricsFirst.js';
import { DRAFT_EVERY_MS, draftPublisher } from '../src/tasks/tasks.js';

const draft = (n: number): LyricsDraft => ({ round: 1, sections: [{ name: 'Verse', lines: [], writing: 'x'.repeat(n) }] });

describe('draftPublisher', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('sends the latest draft once per interval, and the waiting one on flush', () => {
    const sent: LyricsDraft[] = [];
    const p = draftPublisher((d) => sent.push(d));
    p.publish(draft(1));
    p.publish(draft(2));
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(DRAFT_EVERY_MS);
    expect(sent).toEqual([draft(2)]);
    p.publish(draft(3));
    p.flush();
    expect(sent).toEqual([draft(2), draft(3)]);
    vi.advanceTimersByTime(DRAFT_EVERY_MS * 3);
    expect(sent).toHaveLength(2);
  });
});

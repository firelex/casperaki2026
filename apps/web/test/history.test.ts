// The History tab's words for each kept version (owner 2026-12-11).
import { describe, expect, it } from 'vitest';

import { versionLabel } from '../src/editor/HistoryView';

const v = (label: string) => ({ songId: 'a'.repeat(16), at: '2026-12-11T12:00:00.000Z', label });

describe('a kept version says what made it', () => {
  it('in words', () => {
    expect(versionLabel(v('created'))).toBe('Song made');
    expect(versionLabel(v('edit'))).toBe('Edited');
    expect(versionLabel(v('task:writeLyrics'))).toBe('Write lyrics');
    expect(versionLabel(v('back:2026-12-11T11:00:00.000Z'))).toMatch(/^Back to the version of /u);
  });
  it('refuses a label it does not know', () => {
    expect(() => versionLabel(v('magic'))).toThrow(/unknown label/u);
    expect(() => versionLabel(v('task:nope'))).toThrow(/unknown task kind/u);
  });
});

import { describe, expect, it } from 'vitest';

import { lyricNotesKey, lyricOrder, stepLyric, syllablesInOrder } from '../src/editor/sequencer/lyricEdit';

describe('lyrics edited on the notes', () => {
  const notes = [{ start: 2, label: 'lo' }, { start: 0, label: 'Hel-' }, { start: 4, label: 'world' }];

  it('the open word stays open when the same notes come as a new list, and closes when they change (2026-12-11)', () => {
    expect(lyricNotesKey(notes.map((n) => ({ ...n })))).toBe(lyricNotesKey(notes));
    expect(lyricNotesKey([...notes.slice(0, 2), { start: 4, label: 'word' }])).not.toBe(lyricNotesKey(notes));
    expect(lyricNotesKey([...notes.slice(0, 2), { start: 5, label: 'world' }])).not.toBe(lyricNotesKey(notes));
  });

  it('Tab walks the notes in time order and stops at the ends', () => {
    const order = lyricOrder(notes);
    expect(order).toEqual([1, 0, 2]);
    expect(stepLyric(order, 1, 1)).toBe(0);
    expect(stepLyric(order, 0, 1)).toBe(2);
    expect(stepLyric(order, 2, 1)).toBe(2);
    expect(stepLyric(order, 1, -1)).toBe(1);
  });

  it('sends every syllable in time order, the typed ones replacing theirs', () => {
    expect(syllablesInOrder(notes, lyricOrder(notes), { 2: 'there' })).toEqual(['Hel-', 'lo', 'there']);
  });
});

describe('a click in the score', () => {
  it('picks the note sung at that beat (the nearest start, among notes with a syllable)', async () => {
    const { noteAtBeat } = await import('../src/editor/sequencer/lyricEdit');
    const notes = [{ start: 0, label: 'Hel-' }, { start: 0.5, label: 'lo' }, { start: 1, label: undefined }, { start: 2, label: 'world' }];
    expect(noteAtBeat(notes, 0.5)).toBe(1);
    expect(noteAtBeat(notes, 0.49)).toBe(1);
    expect(noteAtBeat(notes, 1.1)).toBe(1); // the note without a syllable is skipped: 0.5 is nearer than 2
    expect(noteAtBeat(notes, 1.9)).toBe(3);
    expect(noteAtBeat([], 1)).toBeUndefined();
  });
});

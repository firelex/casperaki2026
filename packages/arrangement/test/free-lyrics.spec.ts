import { describe, expect, it } from 'vitest';

import { checkFreeLyrics, ECHO_TYPES, MAX_LINE_SYLLABLES, MIN_LINE_SYLLABLES } from '../src/vocals/free-lyrics.js';

const CHORUS = ['Cinnamon Boulevard that is where we are', 'Dancing in the summer heat', 'Cinnamon Boulevard that is where we are', 'Moving to the summer beat'];
const VERSE = ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'];
const counts = { verse: 4, chorus: 4 };

describe('checks for lyrics written first', () => {
  it('accepts a good song', () => {
    expect(checkFreeLyrics({ verse: VERSE, chorus: CHORUS }, counts, 'Cinnamon Boulevard', [])).toEqual([]);
  });

  it('the syllable range is 4 to 11', () => {
    expect([MIN_LINE_SYLLABLES, MAX_LINE_SYLLABLES]).toEqual([4, 11]);
    const p = checkFreeLyrics({ verse: ['Oh no', ...VERSE.slice(1)], chorus: CHORUS }, counts, 'Cinnamon Boulevard', []);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ type: 'verse', line: 0 });
    expect(p[0]!.message).toMatch(/4 to 11/u);
  });

  it('a line too long is spelled out syllable by syllable, with how many to remove', () => {
    const long = ['Maybe the cake gets cut and we slip out the door', ...VERSE.slice(1)];
    const p = checkFreeLyrics({ verse: long, chorus: CHORUS }, counts, 'Cinnamon Boulevard', []);
    expect(p[0]!.message).toContain('12 syllables');
    expect(p[0]!.message).toContain('may-be');
    expect(p[0]!.message).toMatch(/remove at least 1 syllable/u);
  });

  it('names a word the dictionary does not know', () => {
    const p = checkFreeLyrics({ verse: ['Saw your phone light up zxqvy', ...VERSE.slice(1)], chorus: CHORUS }, counts, 'Cinnamon Boulevard', []);
    expect(p.some((x) => x.line === 0 && /zxqvy/u.test(x.message))).toBe(true);
  });

  it('the opening may not start like a recent song', () => {
    const p = checkFreeLyrics({ verse: ['Met you at the gas station', ...VERSE.slice(1)], chorus: CHORUS }, counts, 'Cinnamon Boulevard', ['Met you at the corner store']);
    expect(p.some((x) => x.type === 'verse' && x.line === 0 && /recent/u.test(x.message))).toBe(true);
    // Most of its words in a recent opening is too close as well.
    const q = checkFreeLyrics({ verse: ['Your phone lit up again', ...VERSE.slice(1)], chorus: CHORUS }, counts, 'Cinnamon Boulevard', ['Saw your phone light up again tonight']);
    expect(q.some((x) => x.line === 0 && /recent/u.test(x.message))).toBe(true);
  });

  it('a word ends two different lines only when it is a title word or the lines are the same', () => {
    const night = ['Running through the city night', 'A name I do not know', 'Waiting for the summer night', 'But I could see it show'];
    const p = checkFreeLyrics({ verse: night, chorus: CHORUS }, counts, 'Cinnamon Boulevard', []);
    expect(p.some((x) => /night/u.test(x.message))).toBe(true);
    expect(checkFreeLyrics({ verse: night, chorus: CHORUS }, counts, 'Night Moves', [])).toEqual([]);
  });

  it('a rhyme pair may end on the same word only for the title or a repeated line', () => {
    const same = ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'I really want to know'];
    expect(checkFreeLyrics({ verse: same, chorus: CHORUS }, counts, 'Cinnamon Boulevard', []).some((x) => x.line === 3)).toBe(true);
    expect(checkFreeLyrics({ verse: same, chorus: CHORUS }, counts, 'Want to Know', [])).toEqual([]);
  });

  it('lines that do not rhyme where they must are named', () => {
    const bad = ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could feel it then'];
    expect(checkFreeLyrics({ verse: bad, chorus: CHORUS }, counts, 'Cinnamon Boulevard', []).some((x) => x.type === 'verse' && x.line === 3)).toBe(true);
  });

  it('in verses and choruses, lines 3 and 4 have about as many syllables as lines 1 and 2 (sung to their rhythm)', () => {
    expect([...ECHO_TYPES]).toEqual(['verse', 'chorus']);
    // Line 3 of 4 syllables after a line 1 of 7; line 4 of 7 after a line 2 of 6 (one off: fine).
    const verse = ['Saw your phone light up again', 'A name I do not know', 'You lied to me', 'But I can still see the show'];
    const p = checkFreeLyrics({ verse, chorus: CHORUS }, counts, 'Cinnamon Boulevard', []);
    expect(p.map((x) => [x.type, x.line])).toEqual([['verse', 2]]);
    expect(p[0]!.message).toContain('line 1 has 7');
    expect(p[0]!.message).toContain('6 to 8 syllables');
    // Each verse its own part ("verse2") is a verse too; a bridge is free.
    expect(checkFreeLyrics({ verse2: verse }, { verse2: 4 }, 'Cinnamon Boulevard', []).map((x) => x.line)).toEqual([2]);
    expect(checkFreeLyrics({ bridge: verse }, { bridge: 4 }, 'Cinnamon Boulevard', [])).toEqual([]);
  });

  it('the line count of each part', () => {
    expect(checkFreeLyrics({ verse: VERSE.slice(0, 3), chorus: CHORUS }, counts, 'Cinnamon Boulevard', [])).toEqual([expect.objectContaining({ type: 'verse', line: -1 })]);
  });
});

describe('short lines (a genre recipe\'s vocal space, Casperaki Pop 2026-12-02)', () => {
  it('every second line has at most the recipe\'s syllables; the others keep 4 to 11', () => {
    expect(checkFreeLyrics({ verse: VERSE, chorus: CHORUS }, counts, 'Cinnamon Boulevard', [], 7)).toEqual([]);
    const p = checkFreeLyrics({ verse: [VERSE[0]!, 'A name that I really do not know', VERSE[2]!, VERSE[3]!], chorus: CHORUS }, counts, 'Cinnamon Boulevard', [], 7);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ type: 'verse', line: 1 });
    expect(p[0]!.message).toMatch(/at most 7 syllables/u);
  });
});

describe('a genre\'s shorter lines (recipe lyricLineMaxSyllables)', () => {
  it('a line over the genre\'s maximum is a problem that names it', () => {
    const lines = { chorus: ['nobody knows what we did last night', 'nobody knows'] };
    expect(checkFreeLyrics(lines, { chorus: 2 }, 'Nobody Knows', [], undefined, 6).some((p) => p.line === 0 && /4 to 6/.test(p.message))).toBe(true);
    expect(checkFreeLyrics(lines, { chorus: 2 }, 'Nobody Knows', []).some((p) => p.line === 0 && /syllables/.test(p.message))).toBe(false);
  });
});

describe('echoed words (owner 2026-12-03: "knows, knows, knows ... like an echo")', () => {
  it('a line ending on a one-syllable word and its repeats counts them; others count one', async () => {
    const { echoCount } = await import('../src/vocals/recut.js');
    expect(echoCount('Nobody knows, knows, knows')).toBe(3);
    expect(echoCount('What can I say, say, say')).toBe(3);
    expect(echoCount('I like it that way')).toBe(1);
  });
});

describe('a line that comes back', () => {
  const check = (chorus: string[]) => checkFreeLyrics({ chorus }, { chorus: chorus.length }, 'Paper Crown', []);
  it('is the same line whatever its commas and capitals', () => {
    expect(check(['Paper crown is on my head', 'I only want to dance with you,', 'Paper crown is on my head', 'i only want to dance with you.'])).toEqual([]);
  });
  it('is never asked for more or fewer syllables than a line may have', () => {
    const long = check(['Paper crown is on my head', 'Everybody in the city wants the light', 'Paper crown is on my head', 'I only want the night']).find((x) => x.line === 3)!;
    expect(long.message).toContain('Give it 10 to 11 syllables');
  });
});

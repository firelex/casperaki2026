// The chapter format of MAKE's books (src/pages/make/books/format.ts): what it reads, and the errors that name what is
// wrong in a chapter file.

import { describe, expect, it } from 'vitest';

import { makeBook, parseBeat, parseChapter } from '../src/pages/make/books/format';

const head = '---\ntitle: Notes have names\nsummary: the musical alphabet\n---\n';
const end = '\n# Things to try\n\nSing it.\n';

describe('a chapter', () => {
  it('reads paragraphs, headings, lists, tips and the three kinds of example', () => {
    const c = parseChapter(
      `${head}\nSome **bold** words\non two lines.\n\n## A heading\n\n- one\n- two\n\n> **Did you know?** Yes.\n\n\`\`\`abc\nX:1\nK:C\nC D E F|]\n\`\`\`\n\n\`\`\`beat\ntempo: 90\nkick: x . . . | x . . .\nhat:  x x x x | x x x x\n\`\`\`\n\n\`\`\`listen effect=echo source=beat\nsnare: . . x .\n\`\`\`\n${end}`,
      'test.md',
    );
    expect(c.title).toBe('Notes have names');
    expect(c.blocks.map((b) => b.kind)).toEqual(['p', 'h', 'list', 'tip', 'abc', 'beat', 'listen', 'h', 'try']);
    expect(c.blocks[0]).toEqual({ kind: 'p', text: 'Some **bold** words on two lines.' });
    expect(c.blocks[5]).toEqual({ kind: 'beat', beat: { tempo: 90, stepsPerBeat: 4, rows: [{ drum: 'kick', steps: [true, false, false, false, true, false, false, false] }, { drum: 'hat', steps: Array(8).fill(true) }] } });
    expect(c.blocks[6]).toMatchObject({ kind: 'listen', effect: 'echo', source: { beat: { rows: [{ drum: 'snare' }] } } });
  });

  it('names what is wrong', () => {
    expect(() => parseChapter(`${head}\nNo end section.\n`, 'a.md')).toThrow(/a\.md: needs exactly one "# Things to try"/u);
    expect(() => parseChapter(`${head}\nAn *italic* word.\n${end}`, 'b.md')).toThrow(/b\.md: no italics/u);
    expect(() => parseChapter(`${head}\n\`\`\`listen effect=wobble\nX:1\nK:C\nC|]\n\`\`\`\n${end}`, 'c.md')).toThrow(/c\.md line 6: a listen example needs effect=/u);
    expect(() => parseChapter(`${head}\n\`\`\`lua\nprint(1)\n\`\`\`\n${end}`, 'd.md')).toThrow(/unknown kind of example "lua"/u);
    expect(() => parseChapter(`${head}\n\`\`\`abc\nX:1\n${end}`, 'e.md')).toThrow(/not closed/u);
    expect(() => parseChapter('title: x\n', 'f.md')).toThrow(/f\.md: must start with "---"/u);
  });
});

describe('a writing book\u2019s examples', () => {
  it('keep a sample\u2019s lines and label, and split a rewrite at its "---"', () => {
    const c = parseChapter(`${head}\n\`\`\`sample A haiku\n\nAn old silent pond\n\nA frog jumps in\n\`\`\`\n\n\`\`\`rewrite\nThe dog was sad.\n---\nThe dog lay with his nose on his paws.\n\`\`\`\n${end}`, 'w.md');
    expect(c.blocks[0]).toEqual({ kind: 'sample', label: 'A haiku', lines: ['An old silent pond', '', 'A frog jumps in'] });
    expect(c.blocks[1]).toEqual({ kind: 'rewrite', before: ['The dog was sad.'], after: ['The dog lay with his nose on his paws.'] });
    expect(() => parseChapter(`${head}\n\`\`\`rewrite\nOnly one version.\n\`\`\`\n${end}`, 'r.md')).toThrow(/r\.md line 6: a rewrite is the first version, one line "---"/u);
    expect(() => parseChapter(`${head}\n\`\`\`sample\n\n\`\`\`\n${end}`, 's.md')).toThrow(/a sample is empty/u);
  });
});

describe('a drum grid', () => {
  it('names a drum it does not know, a bad cell, rows of different lengths and part beats', () => {
    expect(() => parseBeat(['cowbell: x . . .'], 'g')).toThrow(/no drum called "cowbell"/u);
    expect(() => parseBeat(['kick: x o . .'], 'g')).toThrow(/"x" \(plays\) or "\." \(rest\), not "o"/u);
    expect(() => parseBeat(['kick: x . . .', 'snare: x .'], 'g')).toThrow(/same number of steps/u);
    expect(() => parseBeat(['kick: x . .'], 'g')).toThrow(/do not make whole beats/u);
    expect(() => parseBeat(['tempo: 300', 'kick: x . . .'], 'g')).toThrow(/tempo must be a whole number from 40 to 200/u);
  });
});

describe('a book', () => {
  it('numbers its chapters from the file names, with no gaps', () => {
    const json = JSON.stringify({ shelf: 'music', number: 1, title: 'T', subtitle: 'S', blurb: 'B', cover: { board: '#112233', ink: '#ffffff' } });
    const ch = `${head}\nText.\n${end}`;
    expect(makeBook('t', json, { '02-b.md': ch, '01-a.md': ch }).chapters.map((c) => [c.number, c.id])).toEqual([[1, 'a'], [2, 'b']]);
    expect(() => makeBook('t', json, { '01-a.md': ch, '03-c.md': ch })).toThrow(/t\/03-c\.md: chapter 2 expected here/u);
    expect(() => makeBook('t', JSON.stringify({ shelf: 'music', number: 1, title: 'T', subtitle: 'S', blurb: 'B', cover: { board: 'red', ink: '#fff' } }), { '01-a.md': ch })).toThrow(/"cover" must be/u);
  });
});

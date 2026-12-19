import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sungLines } from '../src/sung-lines.js';

// The same table runs through soulx.phrase_groups in apps/models/services/vocals/tests/test_sung_lines_table.py.
const table = JSON.parse(readFileSync(new URL('./fixtures/sung-lines.json', import.meta.url), 'utf8')) as {
  name: string;
  notes: { start: number; duration: number; midi: number; word: string }[];
  groups: number[][];
}[];

describe('sungLines: where a sung line starts and ends (the rule of soulx.phrase_groups)', () => {
  for (const row of table) {
    it(row.name, () => {
      expect(sungLines(row.notes, '4/4')).toEqual(row.groups);
    });
  }
});

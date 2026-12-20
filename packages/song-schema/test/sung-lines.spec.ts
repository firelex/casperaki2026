import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sungLines } from '../src/sung-lines.js';
import { TIME_SIGNATURES, type TimeSignature } from '../src/time-signature.js';

// The same table runs through soulx.phrase_groups in apps/models/services/vocals/tests/test_sung_lines_table.py.
const table = JSON.parse(readFileSync(new URL('./fixtures/sung-lines.json', import.meta.url), 'utf8')) as {
  name: string;
  timeSignature: TimeSignature;
  notes: { start: number; duration: number; midi: number; word: string }[];
  groups: number[][];
}[];

describe('sungLines: where a sung line starts and ends (the rule of soulx.phrase_groups)', () => {
  it('every row names its metre, and the table has rows in each', () => {
    for (const row of table) expect(TIME_SIGNATURES, row.name).toContain(row.timeSignature);
    expect(new Set(table.map((r) => r.timeSignature))).toEqual(new Set(TIME_SIGNATURES));
  });
  for (const row of table) {
    it(row.name, () => {
      expect(sungLines(row.notes, row.timeSignature)).toEqual(row.groups);
    });
  }
});

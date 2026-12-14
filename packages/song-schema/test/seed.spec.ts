import { describe, expect, it } from 'vitest';

import { seedValue } from '../src/seed.js';

describe('seedValue', () => {
  it('sends an all-digit seed as a number and any other as text, as the New song dialog does', () => {
    expect(seedValue('12345')).toBe(12345);
    expect(seedValue('-7')).toBe(-7);
    expect(seedValue('seed-ieawq1')).toBe('seed-ieawq1');
    expect(seedValue('12a')).toBe('12a');
  });
});

// Compounds take their stress on the first word (owner 2026-12-12, If I was boss: "We'll move play time up" sang "play"
// on a weak note; "snack" in "snack time" should have been stressed too).
import { describe, expect, it } from 'vitest';

import { pronounceLine } from '../src/vocals/written-lyrics.js';

/** Each word of the line with its stress marks ('+' stressed, '-' unstressed, '0' either) and whether it ends a
 *  compound. */
const read = (line: string) =>
  pronounceLine(line).map((p, i) => `${line.split(' ')[i]}:${p!.rhythm.join('')}${p!.compoundTail ? '~' : ''}`).join(' ');

describe('a compound is stressed on its first word', () => {
  it('a noun and a compound ending ("time", "break", "cup") take the stress on the noun', () => {
    expect(read("We'll move play time up")).toBe("We'll:0 move:0 play:+ time:0~ up:0");
    expect(read("We'll move snack time up")).toBe("We'll:0 move:0 snack:+ time:0~ up:0");
    expect(read('He walked in frowning with his coffee cup')).toContain('coffee:+- cup:0~');
  });

  it('two words the dictionary has as one compound ("school bus", like "schoolbus") too', () => {
    expect(read('We missed the school bus')).toContain('school:+ bus:0~');
  });

  it('an ending that is often a verb counts only as a noun: "your phone light up" is no compound', () => {
    expect(read('Saw your phone light up again')).not.toContain('~');
    expect(read('My heart breaks again')).not.toContain('~');
    expect(read('Meet me at the bus stop')).toContain('bus:+ stop:0~');
  });

  it('a chant is no compound: "la la la light"', () => {
    expect(read('la la la la la la light')).not.toContain('~');
    expect(read('na na na night')).not.toContain('~');
  });

  it('an adjective, a number, a verb or a small word before the ending is no compound: "good TIME", "spend TIME"', () => {
    expect(read('We had a good time')).toBe('We:0 had:0 a:- good:0 time:0');
    expect(read('Just one more time')).not.toContain('~');
    expect(read('Spend time with me')).not.toContain('~');
    expect(read('It is the time')).not.toContain('~');
  });
});

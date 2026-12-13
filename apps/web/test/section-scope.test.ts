import { describe, expect, it } from 'vitest';

import { allOfKindLabel, scopeChoice, sectionLabel, sectionsOfKind } from '../src/editor/sectionScope';

const NAMES = ['intro', 'verse1', 'preChorus1', 'chorus1', 'verse2', 'preChorus2', 'chorus2', 'verse3', 'outro'];

describe('section scope (owner 2026-12-13)', () => {
  it('the sections of a kind, filtered', () => {
    expect(sectionsOfKind(NAMES, 'verse2')).toEqual(['verse1', 'verse2', 'verse3']);
    expect(sectionsOfKind(NAMES, 'verse2', (n) => n !== 'verse3')).toEqual(['verse1', 'verse2']);
    expect(sectionsOfKind(NAMES, 'preChorus1')).toEqual(['preChorus1', 'preChorus2']);
  });
  it('offers "all" only when the kind has another section', () => {
    expect(scopeChoice(NAMES, 'verse2')).toEqual({ here: 'verse2', all: ['verse1', 'verse2', 'verse3'] });
    expect(scopeChoice(NAMES, 'intro')).toEqual({ here: 'intro', all: undefined });
    expect(scopeChoice(NAMES, 'verse2', (n) => n === 'verse2')).toEqual({ here: 'verse2', all: undefined });
  });
  it('labels', () => {
    expect(sectionLabel('preChorus1')).toBe('pre-chorus 1');
    expect(sectionLabel('intro')).toBe('intro');
    expect(allOfKindLabel('chorus1', 4)).toBe('all choruses (4)');
    expect(allOfKindLabel('verse2', 3)).toBe('all verses (3)');
  });
});

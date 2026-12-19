// Melody data in 3/4 and 6/8 (docs/superpowers/plans/2026-12-19-three-four-six-eight.md, Task 8): the transcription
// converter learns the metres (6/8 files count eighths, halved to quarter beats; a note held over its bar line stays one
// note; other metres are skipped by name), and the metre profiles measure their songs' lines.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { GenreSchema, TIME_SIGNATURES } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { buildMetreProfile } from '../src/vocals/catchy/profile-build.js';
import { loadMetreBank, loadMetreProfile, loadMetreProfileById, METRE_MELODY_PROFILE, METRE_PROFILE_IDS, metreProfileId } from '../src/vocals/catchy/metre-profile.js';

const [FOUR_FOUR, THREE_FOUR, SIX_EIGHT] = TIME_SIGNATURES;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = resolve(ROOT, 'data/vocals/transcriptions');

interface Converted {
  readonly skipped?: string;
  readonly timeSignature?: string;
  readonly entries?: readonly { readonly properties: Record<string, unknown> & { start: number; type: string }; readonly melody: Record<string, readonly { duration: number }[]> }[];
}
const convert = (file: string): Converted => JSON.parse(execFileSync('python3', [resolve(ROOT, 'scripts/transcriptions/convert.py'), '--song', resolve(SRC, file)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })) as Converted;
/** An entry's notes as [beat from bar 1, length] (its pickup bar before 0). */
const notesOf = (e: NonNullable<Converted['entries']>[number]) => Object.entries(e.melody).map(([b, [n]]) => [Number(b) - e.properties.start * 3, n!.duration] as const);

describe('convert.py in 3/4 and 6/8', () => {
  it('Row, Row, Row Your Boat (6/8, eighths): bar 1 is two notes of 1.5 beats', () => {
    const out = convert('children/non-4-4/row-row-row-your-boat.json');
    expect(out.timeSignature).toBe(SIX_EIGHT);
    expect(notesOf(out.entries![0]!).filter(([b]) => b >= 0 && b < 3)).toEqual([[0, 1.5], [1.5, 1.5]]);
  });

  it("My Bonnie (3/4): bar 3's \"cean\" (start 1, length 4) is one note held over the bar line into bar 4", () => {
    const out = convert('children/non-4-4/my-bonnie-lies-over-the-ocean.json');
    expect(out.timeSignature).toBe(THREE_FOUR);
    const verse = out.entries!.find((e) => e.properties.type === 'Verse')!;
    const notes = notesOf(verse);
    // Bar 3 starts at beat 6: "cean" at its beat 1, four beats long, sounding to bar 4's beat 2, where "My" starts.
    expect(notes).toContainEqual([7, 4]);
    expect(notes.filter(([b]) => b > 7 && b < 11)).toEqual([]);
    expect(notes).toContainEqual([11, 1]);
  });

  it('Do-Re-Mi (2/4) is skipped, with the reason', () => {
    expect(convert('children/non-4-4/do-re-mi.json')).toEqual({ skipped: expect.stringContaining('2/4') });
  });

  it("Brahms' Lullaby is skipped as form only, and fails once its sections are filled in", () => {
    expect(convert('children/non-4-4/brahms-lullaby.json')).toEqual({ skipped: expect.stringContaining('form only') });
    const dir = resolve(mkdtempSync(resolve(tmpdir(), 'metre-convert-')), 'children', 'non-4-4');
    mkdirSync(dir, { recursive: true });
    const brahms = JSON.parse(readFileSync(resolve(SRC, 'children/non-4-4/brahms-lullaby.json'), 'utf8')) as { sections: unknown[] };
    const lavender = JSON.parse(readFileSync(resolve(SRC, 'children/non-4-4/lavenders-blue.json'), 'utf8')) as { sections: unknown[] };
    writeFileSync(resolve(dir, 'brahms-lullaby.json'), JSON.stringify({ ...brahms, sections: lavender.sections }));
    expect(() => convert(resolve(dir, 'brahms-lullaby.json'))).toThrow(/sections are filled in now/);
  });

  it('Hickory Dickory Dock (a piano solo, no words) teaches rhythm only', () => {
    const out = convert('children/non-4-4/hickory-dickory-dock.json');
    expect(out.entries!.length).toBeGreaterThan(0);
    for (const e of out.entries!) expect(e.properties).toMatchObject({ type: 'Instrumental', rhythmOnly: true, timeSignature: SIX_EIGHT });
  });

  it('a song mapped onto 4/4 from 6/8 is read back onto its own bars (Breakaway: x 3/4)', () => {
    const out = convert('rock/breakaway.json');
    expect(out.timeSignature).toBe(SIX_EIGHT);
    expect(out.entries![0]!.properties['tempo']).toBe('90');
  });

  it('the metre banks name their metre on every entry', () => {
    for (const e of loadMetreBank('real-children-6-8')) expect(e.properties['timeSignature']).toBe(SIX_EIGHT);
    expect(() => loadMetreBank('real-children')).toThrow(/not a metre bank/);
  });
});

describe('metre melody profiles', () => {
  it('children-6-8 measures a line of 6 beats (plus or minus 1.5): two bars', () => {
    const p = buildMetreProfile('children-6-8');
    expect(Math.abs(p.line.beats.mean - 6)).toBeLessThanOrEqual(1.5);
    expect(p.line.bars).toBe(2);
  });

  it('three-four profiles sing the plan\'s 4-bar lines; the measured 2-bar phrases are noted as sub-phrases', () => {
    for (const id of ['children-3-4', 'shared-3-4'] as const) {
      const p = loadMetreProfileById(id);
      expect(p.line).toMatchObject({ bars: 4, measuredBars: 2 });
      expect(p.notes[0]).toMatch(/sub-phrases/);
      for (const t of Object.values(p.types)) for (const f of t.forms) expect(f).toHaveLength(2);
    }
    expect(loadMetreProfileById('children-6-8').line).toMatchObject({ bars: 2, measuredBars: 2 });
  });

  it('shared-3-4 has a bridge (Say Something), with its jumps measured on the 4-bar lines', () => {
    const bridge = loadMetreProfileById('shared-3-4').types.bridge;
    expect(bridge?.targets.length).toBeGreaterThan(0);
    expect(bridge?.jumps).not.toBeNull();
  });

  it('the stored profiles are the ones the build measures', () => {
    for (const id of METRE_PROFILE_IDS) expect(loadMetreProfileById(id)).toEqual(buildMetreProfile(id));
  });

  it('every base genre names its profile in 3/4 and in 6/8: children its own tunes, the rest the shared ones', () => {
    for (const g of GenreSchema.options) {
      expect(Object.keys(METRE_MELODY_PROFILE[g]).sort()).toEqual([THREE_FOUR, SIX_EIGHT].sort());
      expect(metreProfileId(g, THREE_FOUR)).toBe(g === 'children' ? 'children-3-4' : 'shared-3-4');
      expect(metreProfileId(g, SIX_EIGHT)).toBe(g === 'children' ? 'children-6-8' : 'shared-6-8');
    }
    expect(loadMetreProfile('childrenAction', SIX_EIGHT).genre).toBe('children-6-8');
    expect(loadMetreProfile('ballad', THREE_FOUR).timeSignature).toBe(THREE_FOUR);
  });

  it('a genre without a row, or 4/4, throws', () => {
    expect(() => metreProfileId('noSuchGenre', THREE_FOUR)).toThrow(/noSuchGenre/);
    expect(() => metreProfileId('ballad', FOUR_FOUR)).toThrow(/has none/);
  });
});

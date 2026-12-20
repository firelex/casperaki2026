// The piano school's Pieces: every piece's ABC reads (title, composer, origin, source and licence, a tempo), plays
// notes, has its PDF, and the pages list and open them.

import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import abcjs from 'abcjs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/auth/AuthContext', () => ({ useAuth: () => ({ user: null, signIn: () => undefined, signOut: async () => undefined }) }));
vi.mock('../src/audio/useLivePlayer', () => ({
  useLiveState: () => ({ status: 'idle', key: undefined, durationSec: 0, step: '', error: undefined, laneNames: [], muted: [], solo: [], looping: false, loopRange: undefined }),
  useLivePosition: () => 0,
}));

const { COMPOSERS, LEVELS, PIECES, findPiece, henleWord, parseLevel, pieceNotes, piecesBy, readPiece } = await import('../src/schools/piano/pieces');
const { SchoolRoutes } = await import('../src/pages/SchoolRoutes');
const { checkPieceFingering, pieceVoices } = await import('../src/schools/piano/pieceFingering');

const at = (path: string): string =>
  renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [path] }, createElement(Routes, null, createElement(Route, { path: '/schools/*', element: createElement(SchoolRoutes) }))));

describe('the piano pieces', () => {
  it('has all 35, each with its header, a tempo and its PDF', () => {
    expect(PIECES).toHaveLength(35);
    for (const p of PIECES) {
      expect(p.title.length, p.slug).toBeGreaterThan(0);
      expect(p.composer.length, p.slug).toBeGreaterThan(0);
      expect(p.notes.join(' '), p.slug).toMatch(/public domain|CC BY-SA/iu);
      expect(p.bpm, p.slug).toBeGreaterThan(40);
      expect(existsSync(`public${p.pdf}`), p.pdf).toBe(true);
    }
  });

  it('plays every piece: notes in quarter beats, every one written in the score', () => {
    for (const p of PIECES) {
      const tune = abcjs.parseOnly(p.abc)[0]!;
      const notes = pieceNotes(tune.setUpAudio({}).tracks);
      expect(notes.length, p.slug).toBeGreaterThan(40);
      for (const n of notes) if (n.startChar !== undefined) expect(tune.getElementFromChar(n.startChar), `${p.slug} @${n.startChar}`).not.toBeNull();
    }
  });

  /** Pieces whose fingers are still being written (the Schubert Impromptus, added 2026-12-20, have none yet). Empty
   *  this list as each one is fingered. */
  const FINGERING_PENDING = new Set(['28-schubert-impromptu-c-minor-d899-1', '29-schubert-impromptu-e-flat-major-d899-2', '30-schubert-impromptu-g-flat-major-d899-3', '31-schubert-impromptu-a-flat-major-d899-4', '32-schubert-impromptu-f-minor-d935-1', '33-schubert-impromptu-a-flat-major-d935-2', '34-schubert-impromptu-b-flat-major-d935-3', '35-schubert-impromptu-f-minor-d935-4']);

  it('fingers every piece by the school\'s rules (FINGERING.md), both hands', () => {
    for (const p of PIECES) {
      if (FINGERING_PENDING.has(p.slug)) continue;
      const tune = abcjs.parseOnly(p.abc)[0]!;
      tune.setUpAudio({});
      expect(checkPieceFingering(tune, p.hand), p.slug).toEqual([]);
      for (const hand of ['right', 'left'] as const) {
        const fingered = pieceVoices(tune).filter((v) => v.hand === hand).some((v) => v.notes.some((n) => n.fingers.length > 0));
        expect(fingered, `${p.slug}: the ${hand} hand has no fingers`).toBe(true);
      }
    }
  });

  it('refuses a piece with a tempo word and no speed for it, or with no source line', () => {
    const abc = (q: string, n = 'N:Public domain.\n') => `X:1\nT:A\nC:B\nO:C\n${n}M:3/4\nL:1/4\nQ:${q}\nK:C\nC D E|\n`;
    expect(() => readPiece('x', abc('"Allegro"'))).toThrow(/word table has no speed/u);
    expect(() => readPiece('x', abc('1/4=90', ''))).toThrow(/no N: line/u);
    expect(readPiece('01-menuet-f-major-bwv-anh-113', abc('1/4=90')).bpm).toBe(90);
    expect(() => readPiece('x', abc('1/4=90'))).toThrow(/Henle table does not list it/u);
    expect(findPiece('nope')).toEqual({ error: 'The piano school has no piece "nope".' });
  });

  it('filters by composer however the name is typed, and lists each composer once', () => {
    expect(COMPOSERS).toContain('Johann Friedrich Franz Burgmüller');
    expect(new Set(COMPOSERS).size).toBe(COMPOSERS.length);
    expect(piecesBy('burgmuller').map((p) => p.slug)).toEqual(['24-burgmuller-la-candeur', '25-burgmuller-la-pastorale']);
    expect(piecesBy('  SCHUMANN ')).toHaveLength(6);
    expect(piecesBy('')).toHaveLength(PIECES.length);
    expect(piecesBy('Chopin')).toHaveLength(0);
    const html = at('/schools/piano/pieces?composer=Handel');
    expect(html).toContain('5 of 35 pieces');
    expect(html).not.toContain('href="/schools/piano/pieces/01-menuet-f-major-bwv-anh-113"');
  });

  it('filters by Henle level, alone or with a composer, and refuses a level no piece has', () => {
    expect(LEVELS).toEqual([1, 2, 3, 5, 6, 7, 8]);
    expect(piecesBy('', 3).map((p) => p.slug)).toEqual(['20-schumann-choral-op68-4', '22-schumann-wilder-reiter-op68-8']);
    expect(piecesBy('Bach', 1)).toHaveLength(4);
    expect(piecesBy('', 'ungraded').map((p) => p.composer)).toEqual([...Array(5).fill('George Frideric Handel'), 'Pyotr Ilyich Tchaikovsky', 'Carl Friedrich Zelter']);
    expect(parseLevel(null)).toBe('any');
    expect(parseLevel('2')).toBe(2);
    expect(parseLevel('9')).toEqual({ error: 'No piece has the level "9".' });
    expect(henleWord(6)).toBe('medium');
    expect(() => henleWord(10)).toThrow(/not a Henle level/u);
    const html = at('/schools/piano/pieces?composer=Schumann&level=3');
    expect(html).toContain('2 of 35 pieces');
    expect(html).toContain('aria-label="Henle level 3 (easy)"');
  });

  it('shows Pieces on the piano school page, lists every piece, and opens one', () => {
    expect(at('/schools/piano')).toContain('href="/schools/piano/pieces"');
    const list = at('/schools/piano/pieces');
    for (const p of PIECES) expect(list).toContain(`href="/schools/piano/pieces/${p.slug}"`);
    const one = at('/schools/piano/pieces/27-der-kuckuck-und-der-esel');
    expect(one).toContain('Der Kuckuck und der Esel');
    expect(one).toContain('href="/schools/piano/pieces/27-der-kuckuck-und-der-esel.pdf"');
    expect(at('/schools/piano/pieces/nope')).toContain('has no piece');
  });
});

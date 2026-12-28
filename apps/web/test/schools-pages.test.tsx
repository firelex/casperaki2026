// The schools' pages (docs/superpowers/specs/2026-11-29-piano-school-design.md): a school's volumes (2-8
// coming soon, not links), a volume's exercise cards, and an exercise with its score and practice controls. An address
// that names no volume or exercise shows an error naming it (no silent redirect).

import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

// The pages carry the site's header: a visitor who is not signed in.
vi.mock('../src/auth/AuthContext', () => ({ useAuth: () => ({ user: null, signIn: () => undefined, signOut: async () => undefined }) }));

// The player's state hooks subscribe to the audio player, which a server render cannot: an idle player.
vi.mock('../src/audio/useLivePlayer', () => ({
  useLiveState: () => ({ status: 'idle', key: undefined, durationSec: 0, step: '', error: undefined, laneNames: [], muted: [], solo: [], looping: false, loopRange: undefined }),
  useLivePosition: () => 0,
}));

const { SchoolRoutes } = await import('../src/pages/SchoolRoutes');
const { ExerciseHeading } = await import('../src/pages/SchoolExercisePage');
const { PracticeControls } = await import('../src/editor/sequencer/PracticeControls');
const { DRUM_SCHOOL } = await import('../src/schools/drums/volumes');
const { SchoolVolumePage } = await import('../src/pages/SchoolVolumePage');
const { PRODUCTION } = await import('../src/schools/production/school');
const { PIANO_SCHOOL } = await import('../src/schools/piano/volumes');

const at = (path: string): string =>
  renderToStaticMarkup(
    createElement(
      MemoryRouter,
      { initialEntries: [path] },
      createElement(
        Routes,
        null,
        createElement(Route, { path: '/schools/*', element: createElement(SchoolRoutes) }),
      ),
    ),
  );

/** The text of the HTML (tags dropped, entities for quotes decoded). */
/** The page has a score: drawn, or its box, which draws it once a browser has measured it (server renders cannot). */
const hasScore = (html: string) => html.includes('aria-label="Score"') || html.includes('data-score-box');
const text = (html: string) => html.replace(/<[^>]+>/gu, ' ').replace(/&quot;/gu, '"').replace(/&#x27;/gu, "'").replace(/&amp;/gu, '&').replace(/\s+/gu, ' ');

describe.each([
  ['piano', PIANO_SCHOOL],
  ['drums', DRUM_SCHOOL],
] as const)('the %s school', (id, volumes) => {
  it('shows volume 1 as a link to its exercises, volumes 2-8 as coming soon with their topic', () => {
    const html = at(`/schools/${id}`);
    expect(html).toContain(`href="/schools/${id}/1"`);
    for (const v of volumes) {
      expect(text(html)).toContain(v.title);
      expect(text(html)).toContain(v.topic);
      if (v.number > 1) expect(html).not.toContain(`href="/schools/${id}/${v.number}"`);
    }
    expect(text(html).match(/Coming soon/gu)).toHaveLength(7);
  });

  it('opens every exercise of volume 1 from its card', () => {
    const cards = at(`/schools/${id}/1`);
    expect(cards.match(/data-exercise-card/gu)).toHaveLength(volumes[0]!.exercises.length);
    for (const e of volumes[0]!.exercises) {
      expect(cards).toContain(`href="/schools/${id}/1/${e.number}"`);
      expect(text(at(`/schools/${id}/1/${e.number}`))).toContain(e.teaches);
    }
  });
});

describe('a volume page', () => {
  it('lists volume 1’s 21 items as cards: number, title and what each teaches, each a link', () => {
    const html = at('/schools/piano/1');
    const v1 = PIANO_SCHOOL[0]!;
    expect(v1.exercises).toHaveLength(21);
    for (const e of v1.exercises) {
      expect(html).toContain(`href="/schools/piano/1/${e.number}"`);
      expect(text(html)).toContain(e.title);
      expect(text(html)).toContain(e.teaches);
    }
    expect(html.match(/data-exercise-card/gu)).toHaveLength(21);
  });

  it('names an unknown volume in an error', () => {
    const html = at('/schools/piano/9');
    expect(html).toContain('role="alert"');
    expect(text(html)).toContain('The piano school has no volume "9".');
  });
});

describe('the piano school rebuilt on Beyer (2026-12-07)', () => {
  const v1 = () => PIANO_SCHOOL[0]!.exercises;
  it('a Learn page shows its explanation, the parent note, and its try-it notes on the staff (owner: a score everywhere)', () => {
    const e = v1()[0]!;
    const html = at('/schools/piano/1/1');
    for (const p of e.paragraphs!) expect(text(html)).toContain(p);
    expect(text(html)).toContain(e.parentNote);
    expect(hasScore(html)).toBe(true);
  });
  it('every item, Learn pages too, has the Full screen button', () => {
    for (const e of v1()) expect(at(`/schools/piano/1/${e.number}`), `item ${e.number}`).toMatch(/<button[^>]*>[^<]*Full screen/u);
  });
  it('a Learn page with sounds to hear has Play and its notes on the staff', () => {
    const html = at('/schools/piano/1/2');
    expect(html).toContain('title="Play the exercise"');
    expect(hasScore(html)).toBe(true);
  });
  it('every piece shows its notes on the staff (owner: notes, not finger numbers), Bees in the Clover too', () => {
    for (const n of [4, 7, 11]) {
      const html = at(`/schools/piano/1/${n}`);
      expect(hasScore(html), `item ${n}`).toBe(true);
      expect(html, `item ${n}`).not.toContain('data-finger=');
    }
  });
  it('shows the item\'s drawing', () => {
    expect(at('/schools/piano/1/8')).toContain(`src="/schools/piano/drawings/${v1()[7]!.drawing}"`);
  });
  it('shows which computer key plays which piano key, in the 3D view too', () => {
    const html = at('/schools/piano/1/11');
    expect(html).toContain('aria-label="Computer keys"');
    for (const letter of ['A', 'G', 'L', 'W', 'Y']) expect(html).toMatch(new RegExp(`<text[^>]*>${letter}</text>`, 'u'));
  });
  it('every item offers Start listening and shows the typing keys', () => {
    for (const e of v1()) {
      const html = text(at(`/schools/piano/1/${e.number}`));
      expect(html, `item ${e.number}`).toContain('Start listening');
    }
  });
  it('a check-up lists its tasks', () => {
    const html = at('/schools/piano/1/20');
    for (const t of v1()[19]!.tasks!) expect(text(html)).toContain(t.say);
  });
  it('the piano school page offers Parent and Casperaki modes and the keyboard sound setting', () => {
    const raw = at('/schools/piano');
    const html = text(raw);
    expect(html).toContain('Parent reads');
    expect(html).toContain('Casperaki speaks');
    expect(html).not.toContain('coming soon');
    expect(raw).not.toMatch(/<button[^>]* disabled=""[^>]*>Casperaki speaks/u);
    expect(html).toContain('Sound the keyboard here');
  });
  it('the drums school page has no such settings', () => {
    expect(text(at('/schools/drums'))).not.toContain('Parent reads');
  });
});

describe('guess the notes (owner 2026-12-07)', () => {
  it('is linked from the piano school page', () => {
    expect(at('/schools/piano')).toContain('href="/schools/piano/notes"');
  });
  it('has the lowest and highest note sliders, treble/bass/sharps/flats boxes, Start, and the keyboard', () => {
    const html = at('/schools/piano/notes');
    expect(text(html)).toContain('Guess the notes');
    expect(html).toContain('aria-label="Lowest note"');
    expect(html).toContain('aria-label="Highest note"');
    expect(text(html)).toContain('Lowest note: F3');
    expect(text(html)).toContain('Highest note: G4');
    for (const box of ['Treble clef', 'Bass clef', 'Sharps ♯', 'Flats ♭']) expect(text(html)).toContain(box);
    expect(text(html)).toContain('Start');
    expect(html).toContain('aria-label="Keyboard"');
  });
});

describe('an exercise page', () => {
  it('shows a staff exercise (Beyer No. 1): its title, what it teaches, the score and the practice controls', () => {
    const html = at('/schools/piano/1/14');
    const e = PIANO_SCHOOL[0]!.exercises[13]!;
    expect(text(html)).toContain(e.title);
    expect(text(html)).toContain(e.teaches);
    expect(hasScore(html)).toBe(true);
    expect(html).toContain('aria-label="Practice tempo"');
    expect(text(html)).toContain('Click');
    expect(text(html)).toContain('Repeat');
    // Repeat is off by default (owner: "no auto-repeat"); no count-in
    const boxes = [...html.matchAll(/<input type="checkbox"[^>]*>/gu)].map((m) => m[0]);
    expect(boxes).toHaveLength(2); // Click, then Repeat
    expect(boxes[1]).not.toMatch(/ checked=""/u);
    expect(text(html)).not.toContain('Count-in');
    // the full-screen score (owner: "the score of every exercise in full-screen"), a touch-sized button
    expect(html).toMatch(/<button[^>]*min-h-\[44px\][^>]*>[^<]*(<[^>]+>[^<]*)*?Full screen/u);
    expect(text(html)).toContain('Play');
    // the 3D / 2D choice, as in Learn
    expect(text(html)).toContain('3D');
    expect(text(html)).toContain('2D');
    // the next exercise
    expect(html).toContain('href="/schools/piano/1/15"');
    expect(text(html)).toContain('Next exercise');
  });

  it('a later exercise links to the one before it and the one after it', () => {
    const html = at('/schools/piano/1/2');
    expect(html).toContain('href="/schools/piano/1/1"');
    expect(html).toContain('aria-label="Previous exercise"');
    expect(html).toContain('href="/schools/piano/1/3"');
    // the last has no next one
    expect(at('/schools/piano/1/21')).not.toContain('Next exercise');
  });

  it('credits a public-domain melody when the exercise uses one (none in volume 1 does yet)', () => {
    const e = PIANO_SCHOOL[0]!.exercises[0]!;
    const withSource = text(renderToStaticMarkup(createElement(ExerciseHeading, { exercise: { ...e, source: 'Traditional (France)' } })));
    expect(withSource).toContain('Melody: Traditional (France)');
    expect(text(renderToStaticMarkup(createElement(ExerciseHeading, { exercise: e })))).not.toContain('Melody:');
  });

  it('names an unknown exercise (or volume) in an error', () => {
    expect(text(at('/schools/piano/1/22'))).toContain('Volume 1 of the piano school has no exercise "22".');
    expect(text(at('/schools/piano/7/1'))).toContain('Volume 7 of the piano school has no exercise "1".');
    expect(at('/schools/piano/1/22')).toContain('role="alert"');
  });
});

describe('the practice controls (shared by Learn and the piano school)', () => {
  const controls = (node: ReactNode) => renderToStaticMarkup(node as never);
  it('a tempo slider from 40 % to 120 % of the written tempo, the click, and a way back to the written tempo', () => {
    const html = controls(createElement(PracticeControls, { songBpm: 100, practiceBpm: 80, onPracticeBpm: () => {}, click: false, onClick: () => {}, tempoName: 'song', size: 'compact' }));
    expect(html).toContain('min="40"');
    expect(html).toContain('max="120"');
    expect(html).toContain('value="80"');
    expect(text(html)).toContain('80 BPM');
    expect(text(html)).toContain('Click');
    expect(html.replace(/&#x27;/gu, "'")).toContain("Back to the song's 100 BPM");
    // no repeat switch unless asked for (Learn always loops)
    expect(text(html)).not.toContain('Repeat');
  });
  it('touch size: controls at least 44 px tall, and the repeat switch when given', () => {
    const html = controls(createElement(PracticeControls, { songBpm: 72, practiceBpm: undefined, onPracticeBpm: () => {}, click: true, onClick: () => {}, repeat: { on: true, onChange: () => {} }, tempoName: 'exercise', size: 'touch' }));
    expect(text(html)).toContain('Repeat');
    expect(html).toContain('min-h-[44px]');
    expect(html).not.toContain('Back to the song');
  });
});

describe('the production school', () => {
  it('lists its eight volumes with their topics, every one with its lessons', () => {
    const html = at('/schools/production');
    expect(PRODUCTION.volumes).toHaveLength(8);
    expect(PRODUCTION.volumes[0]!.title).toBe('Listening and Balance');
    for (const v of PRODUCTION.volumes) {
      expect(text(html)).toContain(v.title);
      expect(text(html)).toContain(v.topic);
    }
    expect(text(html)).not.toContain('Coming soon');
    for (const v of PRODUCTION.volumes) expect(html).toContain(`href="/schools/production/${v.number}"`);
    expect(at('/schools/production/2')).toContain('href="/schools/production/2/1"');
  });

  it('prints "Theory and practice" at the foot of a lesson card', () => {
    const lesson = { number: 1, title: 'What each part does', teaches: 'The jobs in a song.', song: 'test-song', theory: [], examples: [], practice: [] };
    expect(PRODUCTION.cardNote(lesson)).toBe('Theory and practice');
    const school = { ...PRODUCTION, volumes: [{ number: 1, title: 'Test volume', topic: 'A topic.', exercises: [lesson] }] };
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        { initialEntries: ['/schools/production/1'] },
        createElement(Routes, null, createElement(Route, { path: '/schools/production/:volume', element: createElement(SchoolVolumePage, { school }) })),
      ),
    );
    expect(text(html)).toContain('What each part does');
    expect(text(html)).toContain('Theory and practice');
    expect(html).toContain('href="/schools/production/1/1"');
  });
});

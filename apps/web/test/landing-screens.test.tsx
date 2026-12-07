// The Studio's page for visitors who are not signed in shows real screenshots of the app in every image slot.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { Control, HowItWorks } from '../src/pages/landing/LandingPage';

const PUBLIC = new URL('../public', import.meta.url).pathname;
const SLOTS = ['step-genre', 'step-draft', 'step-edit', 'step-render', 'control-structure', 'control-sounds', 'control-render'];

describe('the Studio page', () => {
  it('shows a screenshot that exists in each of its seven slots, and no placeholder', () => {
    const page = [HowItWorks, Control].map((c) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(c)))).join('');
    const shots = [...page.matchAll(/<img [^>]*src="(\/landing\/screens\/[^"]+)"/gu)].map((m) => m[1]!);
    expect(shots).toEqual(SLOTS.map((s) => `/landing/screens/${s}.webp`));
    for (const s of shots) expect(existsSync(PUBLIC + s), s).toBe(true);
    expect(page).not.toContain('Image to come');
  });
});

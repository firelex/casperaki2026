// The Studio's page for visitors who are not signed in shows real screenshots of the app in every image slot.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { Control, HowItWorks, Mixing } from '../src/pages/landing/StudioChapters';

const PUBLIC = new URL('../public', import.meta.url).pathname;
const SLOTS = ['step-genre', 'melody-library', 'vocal-score', 'step-render', 'sound-library', 'control-sounds'];

describe('the Studio page', () => {
  it('shows a screenshot that exists in each of its slots, and no placeholder', () => {
    const page = [HowItWorks, Control].map((c) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(c)))).join('');
    const shots = [...page.matchAll(/<img [^>]*src="(\/landing\/screens\/[^"]+)"/gu)].map((m) => m[1]!);
    expect(shots).toEqual(SLOTS.map((s) => `/landing/screens/${s}.webp`));
    for (const s of shots) expect(existsSync(PUBLIC + s), s).toBe(true);
    expect(page).not.toContain('Image to come');
  });

  it('uses below its opening only real screenshots of the app, each once (owner, 2026-12-21)', () => {
    const page = [HowItWorks, Control, Mixing].map((c) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(c)))).join('');
    const pictures = [...page.matchAll(/<img [^>]*src="([^"]+)"/gu)].map((m) => m[1]!);
    expect(pictures.length).toBe(12);
    // The sequencer once (owner, 2026-12-21): the other views carry the rest.
    expect(pictures.filter((p) => /step-draft|step-edit|control-structure|control-render/u.test(p))).toEqual([]);
    expect(new Set(pictures).size, 'a picture is used twice').toBe(pictures.length);
    for (const p of pictures) {
      expect(p, p).toMatch(/^\/(landing\/screens|start\/inside)\//u);
      expect(existsSync(PUBLIC + p), p).toBe(true);
    }
    expect(page).not.toContain('landing-arrangement');
  });
});

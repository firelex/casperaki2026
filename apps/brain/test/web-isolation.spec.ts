import { describe, expect, it } from 'vitest';

import { isolatedPage } from '../src/web/isolation.js';

describe('cross-origin isolation of the web pages', () => {
  it('isolates the app pages (the WASM engine needs it) and their files', () => {
    for (const p of ['/', '/studio', '/editor/abc', '/schools/production/1/4', '/talent', '/assets/index-x.js', '/wasm/engine-render.wasm']) expect(isolatedPage(p)).toBe(true);
  });
  it('leaves Showcase and its old address not isolated, so its YouTube players can play', () => {
    for (const p of ['/showcase', '/showcase/', '/tv', '/tv/', '/showcase/cassie', '/showcase/marbox/', '/showcase/deejay-one']) expect(isolatedPage(p)).toBe(false);
  });
});

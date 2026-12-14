import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { CLICK_PATHS } from '../../../web/src/producer/clickPaths';
import { appendLog } from '../sessionLog.js';
import { clone, fixtureSong } from './fixtures.js';
import { episodeRoute, loadRoute, sameStep, startStep } from './session.js';

const STEP = { tool: 'remove_track', args: { track: 'Bass' }, group: 'tracks', show: 'full', why: 'The bass fights the kick, so it goes.' };

function routeDir(route: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'route-'));
  writeFileSync(join(dir, 'route.json'), JSON.stringify(route));
  writeFileSync(join(dir, 'finished-song.json'), JSON.stringify({ song: fixtureSong(), mix: null, standard: [] }));
  return dir;
}

describe('the route a session follows', () => {
  it('starts with New song in the finished song’s style, key, tempo and seed, then the planned steps in order', () => {
    const dir = routeDir({ projectId: 'fin', templateProjectId: 'tpl', steps: [STEP], refused: [], left: [] });
    const r = loadRoute(join(dir, 'route.json'));
    expect(r.projectId).toBe('fin');
    expect(r.steps.map((s) => s.tool)).toEqual(['new_song', 'remove_track']);
    expect(r.steps[0]).toMatchObject({ args: { genre: 'edm', key: 'C', bpm: 128, seed: 'seed-x' }, group: 'start', show: 'full' });
    expect(r.steps[0]!.why).toMatch(/Dance.*C.*128/);
    expect(r.steps[0]!.why).not.toMatch(/seed number/);
    expect(r.steps[1]).toEqual({ ...STEP, how: CLICK_PATHS.remove_track!.how });
    // every step says how a viewer does it, from its click path
    expect(r.steps[0]!.how).toBe(CLICK_PATHS.new_song!.how);
    expect(r.finished.song).toEqual(fixtureSong());
  });

  it('refuses a route that left a difference or had a refused step, naming it', () => {
    const left = routeDir({ projectId: 'fin', templateProjectId: 'tpl', steps: [STEP], refused: [], left: [{ where: 'bridge2 / Drums (fill)', what: 'differs' }] });
    expect(() => loadRoute(join(left, 'route.json'))).toThrow(/bridge2 \/ Drums \(fill\)/);
    const refused = routeDir({ projectId: 'fin', templateProjectId: 'tpl', steps: [STEP], refused: [{ step: STEP, error: 'no such track' }], left: [] });
    expect(() => loadRoute(join(refused, 'route.json'))).toThrow(/no such track/);
  });

  it('startStep throws for a finished song without generator settings', () => {
    const song = clone(fixtureSong()) as any;
    delete song.generator.seed;
    expect(() => startStep(song)).toThrow(/seed/);
  });

  it('a call is the step when the tool and its arguments are the same, whatever the key order', () => {
    const step = { tool: 'set_roll', args: { section: 'chorus1', soundId: 'a', soundId2: 'b' } };
    expect(sameStep(step, 'set_roll', { soundId2: 'b', soundId: 'a', section: 'chorus1' })).toBe(true);
    expect(sameStep(step, 'set_roll', { section: 'chorus2', soundId: 'a', soundId2: 'b' })).toBe(false);
    expect(sameStep(step, 'set_transition', step.args)).toBe(false);
  });

  it('refuses a route step whose tool has no click path (there is no "how" to tell)', () => {
    const dir = routeDir({ projectId: 'fin', templateProjectId: 'tpl', steps: [{ ...STEP, tool: 'get_song' }], refused: [], left: [] });
    expect(() => loadRoute(join(dir, 'route.json'))).toThrow(/get_song.*click path/);
  });

  it("a resumed episode's route: its route.json, none for an episode without one, and an error naming the file when the log followed a route", () => {
    const ep = routeDir({ projectId: 'fin', templateProjectId: 'tpl', steps: [STEP], refused: [], left: [] });
    appendLog(ep, { t: 'song', songId: 's' });
    expect(episodeRoute(ep)?.steps).toHaveLength(2);
    const plain = mkdtempSync(join(tmpdir(), 'ep-'));
    appendLog(plain, { t: 'song', songId: 's' });
    expect(episodeRoute(plain)).toBeUndefined();
    const lost = mkdtempSync(join(tmpdir(), 'ep-'));
    appendLog(lost, { t: 'song', songId: 's' });
    appendLog(lost, { t: 'route', tool: 'new_song', step: 0 });
    expect(() => episodeRoute(lost)).toThrow(new RegExp(`${join(lost, 'route.json')}.*missing`));
  });
});

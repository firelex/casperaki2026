// The Ad-libs dialog (docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md): its first values (a singer other
// than the lead's, the stored settings when editing) and Apply (the ad-libs written on the lane, then sung).

import { describe, expect, it } from 'vitest';
import type { Song } from '@casperaki/song-schema';

import { applyAdlibs, defaultAdlibSinger, initialAdlibChoice, adlibsMenu } from '../src/editor/sequencer/AdlibsDialog';
import { TASK_LABELS } from '../src/api/tasks';
import { takeKey } from '../src/editor/singing';

const singers = [{ id: 'cassie' }, { id: 'marbox' }, { id: 'female1' }];

describe('the Ad-libs dialog', () => {
  it("the default singer differs from the lead's", () => {
    expect(defaultAdlibSinger(singers, ['cassie'])).toBe('marbox');
    expect(defaultAdlibSinger(singers, [])).toBe('cassie');
    expect(defaultAdlibSinger(singers, ['cassie', 'marbox', 'female1'])).toBe('cassie');
    expect(defaultAdlibSinger([], ['cassie'])).toBeUndefined();
  });

  it('the stored settings fill the dialog; without them, the final choruses and take 1', () => {
    const stored = { lines: ['oh yeah', 'hey'], sections: ['chorus2'], singerId: 'marbox', take: 4 };
    expect(initialAdlibChoice(stored, ['chorus3'], ['chorus2', 'chorus3'])).toEqual({ lines: 'oh yeah\nhey', sections: ['chorus2'], singerId: 'marbox', take: 4 });
    expect(initialAdlibChoice(undefined, ['chorus3'], ['chorus2', 'chorus3'])).toEqual({ lines: '', sections: ['chorus3'], singerId: undefined, take: 1 });
    // a stored section since renamed or deleted (before they were kept in step) is not ticked: it has no box
    expect(initialAdlibChoice({ ...stored, sections: ['gone', 'chorus2'] }, ['chorus3'], ['chorus2', 'chorus3']).sections).toEqual(['chorus2']);
  });

  it('Apply sends setAdlibs, then starts the task on the written song; empty choruses are said', async () => {
    const calls: string[] = [];
    const settings = { lines: ['oh yeah'], sections: ['chorus1', 'chorus2'], singerId: 'marbox', take: 1 };
    const out = await applyAdlibs(settings, {
      write: async (s) => {
        calls.push(`write ${s.sections.join(',')}`);
        return { empty: ['chorus2'] };
      },
      sing: async () => {
        calls.push('sing');
      },
    });
    expect(calls).toEqual(['write chorus1,chorus2', 'sing']);
    expect(out).toEqual({ empty: ['chorus2'] });
    // every chorus empty: nothing to sing
    const none: string[] = [];
    await expect(applyAdlibs(settings, { write: async () => ({ empty: ['chorus1', 'chorus2'] }), sing: async () => void none.push('sing') })).rejects.toThrow(/no room/u);
    expect(none).toEqual([]);
  });

  it('the menu: Add ad-libs without them; Edit, Sing again (when a take is missing or stale) and Remove with them', () => {
    expect(adlibsMenu({ has: false, sections: [], sung: new Set(), stale: new Set() }).map((i) => i.label)).toEqual(['Add ad-libs…']);
    const sung = new Set(['chorus1', 'chorus2']);
    expect(adlibsMenu({ has: true, sections: ['chorus1', 'chorus2'], sung, stale: new Set() }).map((i) => i.label)).toEqual(['Edit ad-libs…', 'Remove ad-libs']);
    expect(adlibsMenu({ has: true, sections: ['chorus1', 'chorus2'], sung, stale: new Set([takeKey('Ad-libs', 'chorus2')]) }).map((i) => i.label)).toEqual(['Edit ad-libs…', 'Sing ad-libs again', 'Remove ad-libs']);
    expect(adlibsMenu({ has: true, sections: ['chorus1', 'chorus2'], sung: new Set(['chorus1']), stale: new Set() }).map((i) => i.label)).toContain('Sing ad-libs again');
  });

  it('the Tasks menu names the task', () => {
    expect(TASK_LABELS.adlibs).toBe('Sing ad-libs');
  });
});

describe('a finished Sing ad-libs put into unsaved edits', () => {
  it('merges with applyAdlibTakes; a kind with no merge is refused, not taken for lyrics', async () => {
    const { mergeOp } = await import('../src/state/tasks');
    const result = { melody: {}, takes: [] };
    const saved = {} as Parameters<typeof mergeOp>[2];
    expect(mergeOp('adlibs', result, saved)).toEqual({ kind: 'applyAdlibTakes', result });
    expect(() => mergeOp('castingVideo', {}, saved)).toThrow(/castingVideo/u);
  });
});

describe('Delete on the Ad-libs track', () => {
  // owner 2026-12-13: "I deleted the ad libs after singing, but the menu still said Edit"
  it('removes the ad-libs (the whole track, or the sections picked); other tracks are deleted as before', async () => {
    const { adlibsDeleteOp } = await import('../src/editor/sequencer/AdlibsDialog');
    expect(adlibsDeleteOp('Ad-libs')).toEqual({ kind: 'removeAdlibs' });
    expect(adlibsDeleteOp('Ad-libs', ['chorus1'])).toEqual({ kind: 'removeAdlibs', sections: ['chorus1'] });
    expect(adlibsDeleteOp('Pad')).toBeUndefined();
  });
});

describe('Apply waits for the written ad-libs', () => {
  it('tells a rewrite on the page from the song before it, whatever the key order', async () => {
    const { adlibLanes } = await import('../src/editor/sequencer/AdlibsDialog');
    const settings = { lines: ['oh yeah'], sections: ['chorus1'], singerId: 's', take: 1 };
    const lane = (midi: number) => ({ bars: [{ notes: { '1': [{ type: 'vocalNote', note: midi, duration: 1, fullWord: 'oh', vocaloidPhonemes: ['ow'] }] } }] });
    const make = (midi: number) =>
      ({
        bpm: 110,
        songStructure: [{ name: 'chorus1', bars: [{ chords: ['C', 'C', 'C', 'C'] }] }],
        arrangement: { chorus1: { instruments: { 'Ad-libs': true }, overrides: { 'Ad-libs': lane(midi), Vocal: lane(60) } } },
        generator: { name: 'orchestrate', version: '1', seed: 'a', params: { params: { adlibs: settings } } },
      }) as unknown as Song;
    const one = make(64);
    const two = make(67);
    expect(adlibLanes(two)).not.toBe(adlibLanes(one));
    const reordered = JSON.parse(JSON.stringify(one, (_k, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v))) as typeof one;
    expect(adlibLanes(reordered)).toBe(adlibLanes(one));
  });
});

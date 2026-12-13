// The Ad-libs dialog (docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md): its first values (a singer other
// than the lead's, the stored settings when editing) and Apply (the ad-libs written on the lane, then sung).

import { describe, expect, it } from 'vitest';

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
    expect(initialAdlibChoice(stored, ['chorus3'])).toEqual({ lines: 'oh yeah\nhey', sections: ['chorus2'], singerId: 'marbox', take: 4 });
    expect(initialAdlibChoice(undefined, ['chorus3'])).toEqual({ lines: '', sections: ['chorus3'], singerId: undefined, take: 1 });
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

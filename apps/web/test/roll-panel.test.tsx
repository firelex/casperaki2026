// The Roll panel (Plan 2 Task 4) in the Transitions window: a snare roll's step grid (one cell a step for each snare),
// its two snares, how it rises and how long it is, sent as one setRoll edit. The draft (rollDraft.ts) is shared with the
// producer's click path. The web tests run in node without a DOM: the panel is tested through its markup.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { RollPanelBody } from '../src/editor/sequencer/RollPanel';
import { draftOf, requestOf, toggleStep, withLength, withSteps, type RollDraft } from '../src/editor/sequencer/rollDraft';

const lane = (hits: readonly number[], n: number) => Array.from({ length: n }, (_, i) => (hits.includes(i) ? 'x' : '0')).join('');
/** A 2-bar roll at the end of chorus1: snare 1 on every 8th step, snare 2 silent (not stored). */
const roll = {
  key: 'edmSnareDrumRoll',
  lengthInBars: 2,
  stepsPerBar: 32 as const,
  pattern: { snareDrum1: lane([0, 8, 16, 24, 32, 40, 48, 56], 64) },
  rise: { fromVelocity: 0.65, semitones: 7, toVelocity: 1 },
  soundId: 'snare-a',
  soundId2: 'snare-b',
};
const sounds = [
  { id: 'snare-a', name: 'Crack' },
  { id: 'snare-b', name: 'Tight' },
  { id: 'snare-c', name: 'Wide' },
];

describe('the roll draft', () => {
  it('starts from the roll and sends it back unchanged when nothing is changed', () => {
    const d = draftOf(roll);
    expect(d.lanes.snareDrum2).toBe('0'.repeat(64));
    expect(requestOf('chorus1', roll, d)).toEqual({
      request: {
        section: 'chorus1',
        lengthInBars: 2,
        stepsPerBar: 32,
        pattern: { snareDrum1: roll.pattern.snareDrum1, snareDrum2: '0'.repeat(64) },
        rise: roll.rise,
        soundId: 'snare-a',
        soundId2: 'snare-b',
      },
    });
  });

  it('a new length keeps the bars at the roll end; a finer grid keeps every hit at its time; a cell toggles', () => {
    const one = withLength(draftOf(roll), 1);
    expect(one.lanes.snareDrum1).toBe(lane([0, 8, 16, 24], 32));
    const fine = withSteps(one, 192);
    expect(fine.lanes.snareDrum1).toBe(lane([0, 48, 96, 144], 192));
    expect(toggleStep(fine, 'snareDrum2', 191).lanes.snareDrum2).toBe(lane([191], 192));
    expect(toggleStep(fine, 'snareDrum1', 0).lanes.snareDrum1).toBe(lane([48, 96, 144], 192));
  });

  it('names the roll it edits by its bar, and refuses a rise filled in only in part', () => {
    const mid = { ...roll, atBar: 9 };
    expect((requestOf('bridge2', mid, draftOf(mid)) as { request: { atBar?: number } }).request.atBar).toBe(9);
    const d: RollDraft = { ...draftOf(roll), rise: { from: '0.5', semitones: '', to: '1' } };
    expect(requestOf('chorus1', roll, d)).toEqual({ problem: 'Fill in all three rise values (or none).' });
    // Blank rise fields mean no rise: sent as null, so a stored rise is taken away, never silently kept (final review I3).
    const none: RollDraft = { ...draftOf({ ...roll, rise: undefined }) };
    expect((requestOf('chorus1', roll, none) as { request: { rise: unknown } }).request.rise).toBeNull();
    const blanked: RollDraft = { ...draftOf(roll), rise: { from: ' ', semitones: '', to: '' } };
    expect((requestOf('chorus1', roll, blanked) as { request: { rise: unknown } }).request.rise).toBeNull();
    // Snare 2 set back to "The same as Snare 1" is sent as null: its own snare is taken away (final review minor 3).
    expect((requestOf('chorus1', roll, { ...draftOf(roll), soundId2: '' }) as { request: { soundId2: unknown } }).request.soundId2).toBeNull();
  });
});

describe('the Roll panel', () => {
  const html = (d: RollDraft) =>
    renderToStaticMarkup(
      createElement(RollPanelBody, { section: 'chorus1', roll, room: 8, draft: d, sounds, busy: false, onDraft: () => {}, onApply: () => {}, onBack: () => {} }),
    );

  it('has a cell a step for each snare, keyed <snare>:<step>, with the hits pressed', () => {
    const out = html(draftOf(roll));
    const cells = [...out.matchAll(/data-producer="roll-step" data-producer-key="([^"]+)"/gu)].map((m) => m[1]);
    expect(cells).toHaveLength(128);
    expect(cells.slice(0, 2)).toEqual(['snareDrum1:0', 'snareDrum1:1']);
    expect(cells).toContain('snareDrum2:63');
    expect(/<button[^>]*data-producer-key="snareDrum1:8"[^>]*>/u.exec(out)?.[0]).toMatch(/aria-pressed="true"/u);
    expect(/<button[^>]*data-producer-key="snareDrum1:9"[^>]*>/u.exec(out)?.[0]).toMatch(/aria-pressed="false"/u);
  });

  it('has the two snare lists, the length (1 to the room there is), the steps a bar, the three rise fields and Apply, in plain words', () => {
    const out = html(draftOf(roll));
    for (const key of ['1', '2']) expect(out).toMatch(new RegExp(`<select[^>]*data-producer="roll-sound" data-producer-key="${key}"`, 'u'));
    expect(out).toContain('Snare 1');
    expect(out).toContain('Snare 2');
    const lengths = /<select[^>]*data-producer="roll-length"[^>]*>(.*?)<\/select>/su.exec(out)![1]!;
    expect([...lengths.matchAll(/<option value="(\d+)"/gu)].map((m) => m[1])).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    const steps = /<select[^>]*data-producer="roll-steps"[^>]*>(.*?)<\/select>/su.exec(out)![1]!;
    expect([...steps.matchAll(/<option value="(\d+)"/gu)].map((m) => m[1])).toEqual(['32', '192']);
    for (const key of ['from', 'semitones', 'to']) expect(out).toMatch(new RegExp(`<input[^>]*data-producer="roll-rise" data-producer-key="${key}"`, 'u'));
    expect(out).toContain('Starts at velocity');
    expect(out).toContain('Rises by');
    expect(out).toContain('semitones');
    expect(/<button[^>]*data-producer="roll-apply"[^>]*>/u.exec(out)?.[0]).not.toMatch(/\sdisabled=""/u);
    const partial = html({ ...draftOf(roll), rise: { from: '0.5', semitones: '', to: '1' } });
    expect(/<button[^>]*data-producer="roll-apply"[^>]*>/u.exec(partial)?.[0]).toMatch(/\sdisabled=""/u);
    expect(partial).toContain('Fill in all three rise values (or none).');
  });
});

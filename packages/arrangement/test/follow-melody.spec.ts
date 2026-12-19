// Guitar and keys follow the sung melody (owner 2026-12-05, "Live Check Tonight": "the production and the melody feel
// like they're working against each other", "Chop sounds instead of cut off strums would be much better", "use the base
// pattern for a given segment type and then adjust it slightly for each segment").
import { describe, expect, it } from 'vitest';

import { createRng } from '@casperaki/music-theory';

import { followBrassBar, followGuitarBar, followKeysBar, followsMelody, vocalShape, CHOPS, KNOCKS, SLIDE } from '../src/arrangement-polish/follow-melody.js';
import type { BarPattern } from '../src/patterns/types.js';
import type { VocalBar } from '../src/vocals/types.js';

const sung = (notes: [number, number, string?][]): VocalBar => ({
  notes: Object.fromEntries(notes.map(([at, d, w]) => [at === 0 ? '0.0' : String(at), [{ type: 'vocalNote', note: 60, duration: d, fullWord: w ?? 'la' }]])),
} as VocalBar);
const strum = (event: string, duration: number) => ({ type: 'virtualGuitarist', event, duration, chordPosition: '1', chord: 'C' });
const fx = (event: string) => ({ type: 'virtualGuitarist', event, chord: 'C' });
const bar = (entries: [number, object[]][]): BarPattern => ({ notes: Object.fromEntries(entries.map(([at, evs]) => [at === 0 ? '0.0' : String(at), evs])) } as BarPattern);
const at = (b: BarPattern) => Object.entries(b.notes).map(([k, evs]) => [Number(k), (evs as { event?: string; duration?: number }[]).map((e) => `${e.event ?? e.type}${e.duration !== undefined ? `/${e.duration}` : ''}`).join('+')]).sort((a, b) => (a[0] as number) - (b[0] as number));

describe('the vocal\'s shape in a bar', () => {
  it('accents are its notes of an eighth or longer; busy beats have two or more onsets; rest beats have nothing sung', () => {
    const s = vocalShape([sung([[0, 0.5], [0.5, 0.25], [0.75, 0.25], [1, 1], [3.5, 0.5]])], 0, '4/4');
    expect(s.accents).toEqual([0, 1, 3.5]);
    expect([...s.busy].sort()).toEqual([0]);
    expect([...s.rest].sort()).toEqual([2]);
  });

  it('a held note ("-") is no onset, but it is still sung', () => {
    const s = vocalShape([sung([[0, 2], [2, 2, '-']])], 0, '4/4');
    expect(s.accents).toEqual([0]);
    expect([...s.rest]).toEqual([]);
  });
});

describe('the guitar follows the melody', () => {
  it('every event it writes names a chord (the schema asks for one)', () => {
    const b = bar([[0, [strum('chordLongStrumDown', 0.5)]], [1.5, [strum('chordShortStrumDown', 0.25)]], [3, [strum('chordShortStrumDown', 0.25)]]]);
    const out = followGuitarBar(b, vocalShape([sung([[0, 2]])], 0, '4/4'), createRng('t'), 0, false);
    for (const evs of Object.values(out.notes)) for (const e of evs as { chord?: string }[]) expect(e.chord).toBe('C');
  });

  it('a bar with no strum gets no slide or knock: they join a strum and take its chord', () => {
    const b = bar([[1, [fx('fx4')]]]);
    const out = followGuitarBar(b, vocalShape([sung([[0, 4]])], 0, '4/4'), createRng('t'), 0, true);
    expect(Object.values(out.notes).flat()).toEqual([]);
  });

  it('a strum shorter than an eighth becomes a chop (fx1-4); the noises layered on every strum go', () => {
    const b = bar([[0, [strum('chordLongStrumDown', 0.5), fx('fx4')]], [1.5, [strum('chordShortStrumDown', 0.25), fx('fx6')]]]);
    const out = followGuitarBar(b, vocalShape([sung([[0, 4]])], 0, '4/4'), createRng('t'), 1, false);
    const events = at(out);
    expect(events[0]).toEqual([0, 'chordLongStrumDown/0.5']);
    expect(events[1]![0]).toBe(1.5);
    expect(CHOPS).toContain(events[1]![1]);
  });

  it('on a vocal accent the guitar strums, in the pattern\'s own kind (a short strum stays short: "not every strum needs to be a full strum"), even inside a busy beat', () => {
    const b = bar([[0, [strum('chordLongStrumDown', 0.5)]], [1, [strum('chordShortStrumDown', 0.25)]], [1.25, [strum('chordShortStrumUp', 0.25)]], [1.5, [strum('chordShortStrumDown', 0.25)]]]);
    const out = followGuitarBar(b, vocalShape([sung([[0, 1], [1, 0.25], [1.25, 0.25], [1.5, 1]])], 0, '4/4'), createRng('t'), 1, false);
    const events = at(out);
    expect(events[3]).toEqual([1.5, 'chordShortStrumDown/0.25']);
    expect(CHOPS).toContain(events[1]![1]);
    expect(CHOPS).toContain(events[2]![1]);
  });

  it('a long strum a sixteenth from a vocal accent moves onto it, keeping where it ends', () => {
    const b = bar([[0, [strum('chordLongStrumDown', 1)]], [1.75, [strum('chordLongStrumUp', 0.75)]]]);
    const out = followGuitarBar(b, vocalShape([sung([[0, 1.5], [1.5, 2]])], 0, '4/4'), createRng('t'), 1, false);
    expect(at(out)).toEqual([[0, 'chordLongStrumDown/1'], [1.5, 'chordLongStrumUp/1']]);
  });

  it('under a busy vocal beat a long strum becomes a chop (the downbeat stays a strum)', () => {
    const b = bar([[0, [strum('chordLongStrumDown', 0.5)]], [2, [strum('chordLongStrumDown', 0.5)]]]);
    const out = followGuitarBar(b, vocalShape([sung([[0, 0.25], [0.25, 0.25], [2, 0.25], [2.25, 0.25], [2.5, 0.25]])], 0, '4/4'), createRng('t'), 1, false);
    const events = at(out);
    expect(events[0]).toEqual([0, 'chordLongStrumDown/0.5']);
    expect(CHOPS).toContain(events[1]![1]);
  });

  it('in a beat where nothing is sung, a chop becomes a short strum again', () => {
    const b = bar([[0, [strum('chordLongStrumDown', 0.5)]], [3, [strum('chordShortStrumDown', 0.25)]], [3.5, [strum('chordShortStrumUp', 0.25)]]]);
    const out = followGuitarBar(b, vocalShape([sung([[0, 2.5]])], 0, '4/4'), createRng('t'), 1, false);
    const events = at(out);
    expect(events[1]).toEqual([3, 'chordShortStrumDown/0.25']);
    expect(CHOPS).toContain(events[2]![1]);
  });

  it('a knock on the guitar\'s body (fx6-8) marks the first bar of every four, nowhere else', () => {
    const b = bar([[0, [strum('chordLongStrumDown', 1)]]]);
    const shape = vocalShape([sung([[0, 4]])], 0, '4/4');
    const first = followGuitarBar(b, shape, createRng('t'), 0, false);
    expect(first.notes['0.0']!.some((e) => KNOCKS.includes((e as { event: string }).event))).toBe(true);
    const second = followGuitarBar(b, shape, createRng('t'), 1, false);
    expect(second.notes['0.0']!.some((e) => KNOCKS.includes((e as { event: string }).event))).toBe(false);
  });
});

describe('the guitar keeps its rhythm (owner: "the guitar also sounds fuller, almost continuous now")', () => {
  it('a long strum stays long on a downbeat (beats 1 and 3) or a vocal accent; elsewhere it is a short strum', () => {
    const b = bar([[0, [strum('chordLongStrumDown', 0.5)]], [0.5, [strum('chordLongStrumDown', 0.5)]], [1, [strum('chordLongStrumUp', 0.5)]], [2, [strum('chordLongStrumDown', 0.5)]]]);
    const out = followGuitarBar(b, vocalShape([sung([[1, 1.5]])], 0, '4/4'), createRng('t'), 1, false);
    expect(at(out)).toEqual([[0, 'chordLongStrumDown/0.5'], [0.5, 'chordShortStrumDown/0.25'], [1, 'chordLongStrumUp/0.5'], [2, 'chordLongStrumDown/0.5']]);
  });

  it('a slide (fx5) leads into a new chord at the end of a phrase, on the last eighth before it', () => {
    const b = bar([[0, [strum('chordLongStrumDown', 0.5)]], [3.5, [strum('chordShortStrumUp', 0.25)]]]);
    const shape = vocalShape([sung([[0, 2]])], 0, '4/4');
    const into = followGuitarBar(b, shape, createRng('t'), 3, true);
    expect(into.notes['3.5']!.some((e) => (e as { event: string }).event === SLIDE)).toBe(true);
    const not = followGuitarBar(b, shape, createRng('t'), 3, false);
    expect(Object.values(not.notes).flat().some((e) => (e as { event: string }).event === SLIDE)).toBe(false);
  });
});

describe(`which parts follow the melody (owner: "everything that's written with playful gets adjusted, no matter the instrument")`, () => {
  const playful = { type: 'noteRelative', chord: 'C', octave: 5, direction: 'center', numberOfNotes: 5, note: 2, offset: 0, duration: 0.5 };
  const stab = [{ type: 'note', note: 60, duration: 0.25 }, { type: 'note', note: 64, duration: 0.25 }];
  it('guitar, keys, strings and brass always; any other part only where the playful style wrote it', () => {
    const played = bar([[0, [playful]], [1.5, [playful]]]);
    const stabs = bar([[0, stab], [0.75, stab]]);
    expect(followsMelody('guitar', stabs)).toBe(true);
    expect(followsMelody('keys', stabs)).toBe(true);
    expect(followsMelody('synths', played)).toBe(true);
    expect(followsMelody('pluckedSynths', played)).toBe(true);
    expect(followsMelody('popStrings', played)).toBe(true);
    // strings and brass always (owner 2026-12-07)
    expect(followsMelody('popStrings', stabs)).toBe(true);
    expect(followsMelody('popBrass', stabs)).toBe(true);
    expect(followsMelody('synths', stabs)).toBe(false);
    expect(followsMelody('pluckedSynths', stabs)).toBe(false);
    expect(followsMelody('drums', played)).toBe(false);
    expect(followsMelody('bass', played)).toBe(false);
  });
});

describe('the keys follow the melody', () => {
  const chord = (duration: number) => ({ type: 'chord', chord: 'C', duration });

  it('a hit a sixteenth from a vocal accent moves onto it, keeping where it ends', () => {
    const b = bar([[0, [chord(1.75)]], [1.75, [chord(2.25)]]]);
    const out = followKeysBar(b, vocalShape([sung([[0, 1.5], [1.5, 2]])], 0, '4/4'));
    expect(at(out)).toEqual([[0, 'chord/1.5'], [1.5, 'chord/2.5']]);
  });

  it('under a busy vocal beat a hit is left out and the one before holds through', () => {
    const b = bar([[0, [chord(1)]], [1, [chord(1)]], [2, [chord(2)]]]);
    const out = followKeysBar(b, vocalShape([sung([[1, 0.25], [1.25, 0.25], [1.5, 0.5]])], 0, '4/4'));
    expect(at(out)).toEqual([[0, 'chord/2'], [2, 'chord/2']]);
  });
});

// Owner 2026-12-08: "brass can play small hits while the melody plays"; in the pauses "accents based on the original
// pattern, not a whole phrase".
describe('the brass around the vocal', () => {
  const tone = (chord: string, duration: number) => ({ type: 'noteRelative', chord, distanceFromMiddleC: 4, duration });
  const hits = (b: BarPattern) => Object.entries(b.notes).map(([k, evs]) => [Number(k), (evs as { chord: string; duration: number }[]).map((e) => `${e.chord}/${e.duration}`).join('+')]).sort((x, y) => (x[0] as number) - (y[0] as number));

  it('a bar the vocal rests in plays nothing the pattern does not have there', () => {
    expect(hits(followBrassBar(bar([]), vocalShape([sung([])], 0, '4/4')))).toEqual([]);
  });

  it('while the vocal sings: at most two short hits, on its accents or the downbeat; in its rest the own hits, short', () => {
    // sung beats 0-2 (accents 0, 1, 2), rest on beat 3
    const shape = vocalShape([sung([[0, 1], [1, 1], [2, 1]])], 0, '4/4');
    const busy = bar([[0, [tone('C', 2)]], [0.5, [tone('C', 0.25)]], [1, [tone('C', 0.5)]], [2, [tone('C', 0.5)]], [3, [tone('G', 1)]], [3.5, [tone('G', 0.5)]]]);
    expect(hits(followBrassBar(busy, shape))).toEqual([[0, 'C/0.5'], [1, 'C/0.5'], [3, 'G/0.5'], [3.5, 'G/0.5']]);
  });

  it('a long rest keeps at most two of its own hits', () => {
    const own = bar([[0, [tone('C', 1)]], [1, [tone('C', 1)]], [2, [tone('C', 1)]], [3, [tone('C', 1)]]]);
    expect(hits(followBrassBar(own, vocalShape([sung([])], 0, '4/4')))).toEqual([[0, 'C/0.5'], [1, 'C/0.5']]);
  });
});

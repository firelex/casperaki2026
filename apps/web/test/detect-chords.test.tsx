// Detect chords on the lead (MIDI keyboard note entry, Task 11): the brain fits chords to the section's melody, the
// view shows them in the detail view's chord lane as a proposal, Apply writes them to the sections an edit changes
// (the "All matching sections" switch) as one undoable edit, Cancel drops them and sends nothing. The web tests run in
// node without a DOM: the proposal is tested on its own with a fake brain, the lane and the buttons through their markup.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import type { TrackEdit } from '../src/api/tracks';
import { ChordProposalButtons, ChordProposalStrip, SectionChordLane } from '../src/editor/sequencer/ChordLane';
import {
  appliedText,
  chordTargets,
  ChordProposal,
  MELODY_CHANGED,
  melodyFingerprint,
  proposalText,
  type ChordProposalContext,
} from '../src/editor/sequencer/chordProposal';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(over: Partial<ChordProposalContext> = {}) {
  const asked: { section: string; signal: AbortSignal; answer: ReturnType<typeof deferred<{ bars: string[][] }>> }[] = [];
  const ran: { op: TrackEdit; answer: ReturnType<typeof deferred<void>> }[] = [];
  let renders = 0;
  const proposal = new ChordProposal(() => {
    renders += 1;
  });
  proposal.setContext({
    section: 'Chorus 1',
    sectionBars: 2,
    sections: ['Chorus 1', 'Chorus 2'],
    leftOut: [],
    melody: 'C4 E4 G4',
    chordFit: (section, signal) => {
      const answer = deferred<{ bars: string[][] }>();
      asked.push({ section, signal, answer });
      return answer.promise;
    },
    run: (op) => {
      const answer = deferred<void>();
      ran.push({ op, answer });
      return answer.promise;
    },
    ...over,
  });
  return { proposal, asked, ran, renders: () => renders };
}

describe('Detect chords', () => {
  it("asks the brain for chords that fit the section's melody and shows them as a proposal", async () => {
    const t = setup();
    t.proposal.detect();
    expect(t.asked.map((a) => a.section)).toEqual(['Chorus 1']);
    expect(t.proposal.view().phase).toBe('asking');
    t.asked[0]!.answer.resolve({ bars: [['C'], ['Am', 'F']] });
    await tick();
    expect(t.proposal.view()).toEqual({ phase: 'shown', bars: [['C'], ['Am', 'F']], message: undefined });
    expect(t.ran).toEqual([]);
    expect(t.renders()).toBeGreaterThan(0);
  });

  it('Apply sets the chords of the matching sections to the proposal as one edit', async () => {
    const t = setup();
    t.proposal.detect();
    t.asked[0]!.answer.resolve({ bars: [['C'], ['Am', 'F']] });
    await tick();
    t.proposal.apply();
    expect(t.proposal.view().phase).toBe('applying');
    expect(t.ran.map((r) => r.op)).toEqual([{ kind: 'setSectionChords', sections: ['Chorus 1', 'Chorus 2'], bars: [['C'], ['Am', 'F']] }]);
    t.ran[0]!.answer.resolve();
    await tick();
    expect(t.proposal.view()).toEqual({ phase: 'idle', bars: undefined, message: { text: 'Chords set in Chorus 1 and Chorus 2', error: false } });
    expect(t.ran).toHaveLength(1);
  });

  it('Apply uses the sections as the switch says when Apply is pressed', async () => {
    const t = setup();
    t.proposal.detect();
    t.asked[0]!.answer.resolve({ bars: [['C'], ['G']] });
    await tick();
    t.proposal.setContext({ ...t.proposal.context(), sections: ['Chorus 1'] });
    t.proposal.apply();
    expect(t.ran.map((r) => (r.op as { sections: readonly string[] }).sections)).toEqual([['Chorus 1']]);
  });

  it('Cancel drops the proposal and sends nothing', async () => {
    const t = setup();
    t.proposal.detect();
    t.asked[0]!.answer.resolve({ bars: [['C'], ['G']] });
    await tick();
    t.proposal.cancel();
    expect(t.proposal.view()).toEqual({ phase: 'idle', bars: undefined, message: undefined });
    expect(t.ran).toEqual([]);
  });

  it('Cancel while asking stops the request, and its late answer is not shown', async () => {
    const t = setup();
    t.proposal.detect();
    t.proposal.cancel();
    expect(t.asked[0]!.signal.aborted).toBe(true);
    t.asked[0]!.answer.reject(new Error('The operation was aborted'));
    await tick();
    expect(t.proposal.view()).toEqual({ phase: 'idle', bars: undefined, message: undefined });
  });

  it('shows an error from the brain in plain words', async () => {
    const t = setup();
    t.proposal.detect();
    t.asked[0]!.answer.reject(new Error('the section has no melody'));
    await tick();
    expect(t.proposal.view()).toEqual({ phase: 'idle', bars: undefined, message: { text: 'Detect chords failed: the section has no melody', error: true } });
  });

  it('refuses an answer that does not have one chord list a bar', async () => {
    const t = setup();
    t.proposal.detect();
    t.asked[0]!.answer.resolve({ bars: [['C']] });
    await tick();
    expect(t.proposal.view().message).toEqual({ text: 'Detect chords failed: the brain answered 1 bar for a section of 2 bars', error: true });
    expect(t.proposal.view().bars).toBeUndefined();

    t.proposal.detect();
    t.asked[1]!.answer.resolve({ bars: [['C'], []] });
    await tick();
    expect(t.proposal.view().message).toEqual({ text: 'Detect chords failed: the brain gave bar 2 no chord', error: true });
  });

  it('a refused Apply keeps the proposal and says why', async () => {
    const t = setup();
    t.proposal.detect();
    t.asked[0]!.answer.resolve({ bars: [['C'], ['G']] });
    await tick();
    t.proposal.apply();
    t.ran[0]!.answer.reject(new Error('Chorus 2 has 4 bars, not 2'));
    await tick();
    expect(t.proposal.view()).toEqual({ phase: 'shown', bars: [['C'], ['G']], message: { text: 'The chords could not go in: Chorus 2 has 4 bars, not 2', error: true } });
  });

  it('a new Detect clears the last message', async () => {
    const t = setup();
    t.proposal.detect();
    t.asked[0]!.answer.reject(new Error('down'));
    await tick();
    t.proposal.detect();
    expect(t.proposal.view()).toEqual({ phase: 'asking', bars: undefined, message: undefined });
  });
});

describe('Detect chords, fix round 1', () => {
  const shown = async () => {
    const t = setup();
    t.proposal.detect();
    t.asked[0]!.answer.resolve({ bars: [['C'], ['G']] });
    await tick();
    return t;
  };

  it('drops a proposal once the melody changes, and says to detect again', async () => {
    const t = await shown();
    t.proposal.setContext({ ...t.proposal.context(), melody: 'C4 E4 G4 A4' });
    expect(t.proposal.view()).toEqual({ phase: 'idle', bars: undefined, message: { text: MELODY_CHANGED, error: true } });
    expect(MELODY_CHANGED).toBe('The melody changed since Detect chords: detect them again');
    expect(() => t.proposal.apply()).toThrow(/no proposal/);
    expect(t.ran).toEqual([]);
  });

  it('keeps the proposal while the melody stays the same', async () => {
    const t = await shown();
    t.proposal.setContext({ ...t.proposal.context() });
    expect(t.proposal.view().phase).toBe('shown');
  });

  it('does not show an answer fitted to a melody changed while asking', async () => {
    const t = setup();
    t.proposal.detect();
    t.proposal.setContext({ ...t.proposal.context(), melody: 'D4' });
    t.asked[0]!.answer.resolve({ bars: [['C'], ['G']] });
    await tick();
    expect(t.proposal.view()).toEqual({ phase: 'idle', bars: undefined, message: { text: MELODY_CHANGED, error: true } });
  });

  it('refuses Detect while applied chords are on their way', async () => {
    const t = await shown();
    t.proposal.apply();
    expect(() => t.proposal.detect()).toThrow(/still on their way/);
    expect(t.asked).toHaveLength(1);
    t.ran[0]!.answer.resolve();
    await tick();
    expect(t.proposal.view().message).toEqual({ text: 'Chords set in Chorus 1 and Chorus 2', error: false });
  });

  it('shows an error thrown before the request goes out', () => {
    const t = setup({
      chordFit: () => {
        throw new Error('no song is open');
      },
    });
    t.proposal.detect();
    expect(t.proposal.view()).toEqual({ phase: 'idle', bars: undefined, message: { text: 'Detect chords failed: no song is open', error: true } });
  });

  it('applies to the matching sections as long as the shown one and names the ones left out', async () => {
    const t = setup({ sections: ['Chorus 1'], leftOut: ['Chorus 3'] });
    t.proposal.detect();
    t.asked[0]!.answer.resolve({ bars: [['C'], ['G']] });
    await tick();
    t.proposal.apply();
    expect(t.ran.map((r) => r.op)).toEqual([{ kind: 'setSectionChords', sections: ['Chorus 1'], bars: [['C'], ['G']] }]);
    t.ran[0]!.answer.resolve();
    await tick();
    expect(t.proposal.view().message).toEqual({ text: 'Chords set in Chorus 1; Chorus 3 has another length and is left as it is', error: false });
  });

  it('splits the sections an edit changes by length', () => {
    const sections = [
      { name: 'Chorus 1', beats: 32 },
      { name: 'Chorus 2', beats: 32 },
      { name: 'Chorus 3', beats: 16 },
      { name: 'Verse 1', beats: 16 },
    ];
    expect(chordTargets(sections, ['Chorus 1', 'Chorus 2', 'Chorus 3'], 32)).toEqual({ sections: ['Chorus 1', 'Chorus 2'], leftOut: ['Chorus 3'] });
    expect(() => chordTargets(sections, ['Bridge'], 32)).toThrow(/no section Bridge/);
    expect(appliedText(['Chorus 1'], ['Chorus 2', 'Chorus 3'])).toBe('Chords set in Chorus 1; Chorus 2 and Chorus 3 have another length and are left as they are');
  });

  it('fingerprints a melody by its notes, in time order', () => {
    const a = melodyFingerprint([
      { start: 1, duration: 1, midi: 64 },
      { start: 0, duration: 1, midi: 60 },
    ]);
    expect(a).toBe(melodyFingerprint([{ start: 0, duration: 1, midi: 60 }, { start: 1, duration: 1, midi: 64 }]));
    expect(a).not.toBe(melodyFingerprint([{ start: 0, duration: 1, midi: 60 }, { start: 1, duration: 1, midi: 65 }]));
  });

  it('shows the proposal over the score as a strip of numbered bars', () => {
    expect(proposalText([['C'], ['Am', 'F']])).toBe('1: C | 2: Am F');
    const html = renderToStaticMarkup(createElement(ChordProposalStrip, { bars: [['C'], ['Am', 'F']] }));
    expect(html).toContain('1: C | 2: Am F');
    expect(html).toContain('aria-label="Proposed chords"');
  });
});

describe('the chord lane in the detail view', () => {
  it("shows the section's chords", () => {
    const html = renderToStaticMarkup(createElement(SectionChordLane, { chordsByBar: [['C', 'C', 'C', 'C'], ['G', 'G', 'F', 'F']], bars: 2, pxPerBar: 160, labelW: 100, proposal: undefined }));
    expect(html).toContain('aria-label="Chords"');
    expect(html).toContain('>C<');
    expect(html).toContain('>G<');
    expect(html).toContain('>F<');
    expect(html).not.toContain('Proposed');
  });

  it('shows a proposal highlighted in place of the chords', () => {
    const html = renderToStaticMarkup(createElement(SectionChordLane, { chordsByBar: [['C', 'C', 'C', 'C'], ['G', 'G', 'G', 'G']], bars: 2, pxPerBar: 160, labelW: 100, proposal: [['Dm'], ['Am', 'F']] }));
    expect(html).toContain('aria-label="Proposed chords"');
    expect(html).toContain('Proposed');
    expect(html).toContain('>Dm<');
    expect(html).toContain('>Am<');
    expect(html).not.toContain('>G<');
  });
});

describe('the Detect chords buttons', () => {
  const noop = () => undefined;
  const render = (view: Parameters<typeof ChordProposalButtons>[0]['view'], locked?: string, busy = false) =>
    renderToStaticMarkup(createElement(ChordProposalButtons, { view, locked, busy, onDetect: noop, onApply: noop, onCancel: noop }));

  it('offers Detect chords, then Apply and Cancel on a proposal', () => {
    expect(render({ phase: 'idle', bars: undefined, message: undefined })).toContain('Detect chords');
    expect(render({ phase: 'asking', bars: undefined, message: undefined })).toContain('Detecting chords…');
    const shown = render({ phase: 'shown', bars: [['C']], message: undefined });
    expect(shown).toContain('Apply chords');
    expect(shown).toContain('Cancel');
    expect(shown).not.toContain('Detect chords');
  });

  it('locks Detect chords and Apply while a take is recorded', () => {
    const lock = 'Not while a take is recorded: stop it first';
    const idle = render({ phase: 'idle', bars: undefined, message: undefined }, lock);
    expect(idle).toMatch(/<button[^>]*disabled=""[^>]*title="Not while a take is recorded: stop it first"[^>]*>Detect chords/);
    const shown = render({ phase: 'shown', bars: [['C']], message: undefined }, lock);
    expect(shown).toMatch(/<button[^>]*disabled=""[^>]*title="Not while a take is recorded: stop it first"[^>]*>Apply chords/);
  });
});

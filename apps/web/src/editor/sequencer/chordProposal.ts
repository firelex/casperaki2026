// Detect chords on the lead (spec 2026-12-11-midi-keyboard-note-entry, goal 11): the brain fits chords to the section's
// melody as written now; the detail view shows them in its chord lane as a proposal. Apply makes them the chords of the
// sections an edit changes (the "All matching sections" switch) as one undoable edit; Cancel drops them and sends
// nothing. The brain answers a chord list a bar (one chord, or two for the bar's halves): the song stores them a chord
// a beat, so the lane shows them that way once applied.
//
// ChordProposal holds the state outside React (tested with a fake brain); useChordProposal only renders it.

import { useEffect, useReducer, useRef } from 'react';

import type { TrackEdit } from '../../api/tracks';
import { listNames } from './useLeadEntry';

/** What the view knows now; given again on every render. */
export interface ChordProposalContext {
  /** The section shown: the one whose melody the chords are fitted to. */
  section: string;
  sectionBars: number;
  /** The sections Apply changes (the shown one first): the ones an edit changes that are as long as the shown one. */
  sections: readonly string[];
  /** The ones an edit changes that are of another length: the chords do not fit them, so they are left as they are
   *  (named in Apply's message). */
  leftOut: readonly string[];
  /** The shown section's melody as it is now (melodyFingerprint): a proposal fitted to another melody is dropped. */
  melody: string;
  /** The brain's chords for the section's melody, a list a bar. */
  chordFit(section: string, signal: AbortSignal): Promise<{ bars: string[][] }>;
  /** The chords set, as one undoable edit of the song; rejects with why when it is refused. */
  run(op: SetSectionChords): Promise<unknown>;
}

export interface ChordProposalView {
  /** idle: nothing proposed; asking: the brain is fitting; shown: a proposal waits for Apply or Cancel; applying: Apply
   *  sent, the brain has not answered yet. */
  readonly phase: 'idle' | 'asking' | 'shown' | 'applying';
  /** The proposal, a chord list a bar (shown and applying). */
  readonly bars: readonly (readonly string[])[] | undefined;
  readonly message: { text: string; error: boolean } | undefined;
}

export type SetSectionChords = Extract<TrackEdit, { kind: 'setSectionChords' }>;

export const MELODY_CHANGED = 'The melody changed since Detect chords: detect them again';

/** The lead's notes as one string, so a proposal can tell whether the melody it was fitted to is still the one shown. */
export function melodyFingerprint(notes: readonly { start: number; duration: number; midi: number }[]): string {
  return [...notes]
    .sort((a, b) => a.start - b.start || a.midi - b.midi)
    .map((n) => `${n.start}:${n.duration}:${n.midi}`)
    .join(' ');
}

/** The sections Apply sends: of the ones an edit changes (`targets`, the shown one first), those as long as the shown
 *  one (`beats`); the brain refuses chords whose bar count differs from a section's, so the others are left out. */
export function chordTargets(
  sections: readonly { name: string; beats: number }[],
  targets: readonly string[],
  beats: number,
): { sections: string[]; leftOut: string[] } {
  const out = { sections: [] as string[], leftOut: [] as string[] };
  for (const name of targets) {
    const s = sections.find((x) => x.name === name);
    if (!s) throw new Error(`chordTargets: the song has no section ${name}`);
    (Math.abs(s.beats - beats) < 1e-9 ? out.sections : out.leftOut).push(name);
  }
  return out;
}

/** Apply's message: where the chords went, and the sections of another length left as they are. */
export function appliedText(sections: readonly string[], leftOut: readonly string[]): string {
  const set = `Chords set in ${listNames(sections)}`;
  if (leftOut.length === 0) return set;
  return `${set}; ${listNames(leftOut)} ${leftOut.length === 1 ? 'has another length and is' : 'have another length and are'} left as ${leftOut.length === 1 ? 'it is' : 'they are'}`;
}

/** The proposal as text a bar at a time ("1: C | 2: Am F"), for the score, whose bars the chord lane cannot line up with. */
export function proposalText(bars: readonly (readonly string[])[]): string {
  return bars.map((chords, i) => `${i + 1}: ${chords.join(' ')}`).join(' | ');
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The brain's answer as a proposal: a list of one or two chords for every bar of the section, else an error. */
function checkBars(bars: unknown, sectionBars: number): string[][] {
  if (!Array.isArray(bars)) throw new Error('the brain answered no chord list');
  if (bars.length !== sectionBars) {
    throw new Error(`the brain answered ${bars.length} ${bars.length === 1 ? 'bar' : 'bars'} for a section of ${sectionBars} ${sectionBars === 1 ? 'bar' : 'bars'}`);
  }
  return bars.map((bar: unknown, i) => {
    if (!Array.isArray(bar) || bar.length === 0) throw new Error(`the brain gave bar ${i + 1} no chord`);
    if (bar.length > 2 || bar.some((c) => typeof c !== 'string' || c === '')) throw new Error(`the brain's chords for bar ${i + 1} are not one or two chord names`);
    return bar as string[];
  });
}

export class ChordProposal {
  private ctx: ChordProposalContext | undefined;
  private phase: ChordProposalView['phase'] = 'idle';
  private bars: string[][] | undefined;
  private message: ChordProposalView['message'];
  /** The request in flight: Cancel (or the view closing) stops it, and its answer is then not shown. */
  private asking: AbortController | undefined;
  /** The melody (fingerprint) the proposal asked for or shown was fitted to. */
  private fittedTo: string | undefined;

  constructor(private readonly changed: () => void) {}

  /** Called on every render, so it changes the state without asking for another render: the view reads it next. */
  setContext(ctx: ChordProposalContext): void {
    this.ctx = ctx;
    // Notes stepped in or recorded after Detect: the proposal fits a melody that is gone.
    if (this.phase === 'shown' && ctx.melody !== this.fittedTo) this.stale();
  }

  private stale(): void {
    this.phase = 'idle';
    this.bars = undefined;
    this.fittedTo = undefined;
    this.message = { text: MELODY_CHANGED, error: true };
  }

  context(): ChordProposalContext {
    if (!this.ctx) throw new Error('ChordProposal: used before the view gave it its context');
    return this.ctx;
  }

  view(): ChordProposalView {
    return { phase: this.phase, bars: this.bars, message: this.message };
  }

  /** Asks the brain for chords that fit the section's melody; the answer is shown as the proposal. */
  detect(): void {
    if (this.phase === 'applying') throw new Error('Detect chords: the chords applied are still on their way');
    const ctx = this.context();
    this.asking?.abort();
    const asking = new AbortController();
    this.asking = asking;
    this.phase = 'asking';
    this.bars = undefined;
    this.fittedTo = ctx.melody;
    this.message = undefined;
    let answer: Promise<{ bars: string[][] }>;
    try {
      answer = ctx.chordFit(ctx.section, asking.signal);
    } catch (err) {
      this.asking = undefined;
      this.phase = 'idle';
      this.message = { text: `Detect chords failed: ${errText(err)}`, error: true };
      this.changed();
      return;
    }
    this.changed();
    answer.then(
      (answer) => {
        if (this.asking !== asking) return;
        this.asking = undefined;
        if (this.context().melody !== this.fittedTo) {
          this.stale();
          this.changed();
          return;
        }
        try {
          this.bars = checkBars(answer.bars, ctx.sectionBars);
          this.phase = 'shown';
        } catch (err) {
          this.phase = 'idle';
          this.message = { text: `Detect chords failed: ${errText(err)}`, error: true };
        }
        this.changed();
      },
      (err: unknown) => {
        // Cancelled (or the view closed): the user dropped this request, so its abort is no failure to show.
        if (this.asking !== asking) return;
        this.asking = undefined;
        this.phase = 'idle';
        this.message = { text: `Detect chords failed: ${errText(err)}`, error: true };
        this.changed();
      },
    );
  }

  /** Makes the proposal the chords of the sections an edit changes now, as one edit. */
  apply(): void {
    const ctx = this.context();
    const bars = this.bars;
    if (this.phase !== 'shown' || !bars) throw new Error(`Apply chords: there is no proposal to apply (${this.phase})`);
    const sections = [...ctx.sections];
    const leftOut = [...ctx.leftOut];
    if (sections.length === 0) throw new Error('Apply chords: no section to apply them to');
    this.phase = 'applying';
    this.message = undefined;
    this.changed();
    ctx.run({ kind: 'setSectionChords', sections, bars }).then(
      () => {
        if (this.bars !== bars) return;
        this.phase = 'idle';
        this.bars = undefined;
        this.fittedTo = undefined;
        this.message = { text: appliedText(sections, leftOut), error: false };
        this.changed();
      },
      (err: unknown) => {
        if (this.bars !== bars) return;
        // Refused: the proposal stays, to try again or cancel.
        this.phase = 'shown';
        this.message = { text: `The chords could not go in: ${errText(err)}`, error: true };
        this.changed();
      },
    );
  }

  /** Drops the proposal (or stops the request for one); nothing is sent. */
  cancel(): void {
    if (this.phase === 'applying') throw new Error('Cancel: the chords are already on their way');
    this.asking?.abort();
    this.asking = undefined;
    this.phase = 'idle';
    this.bars = undefined;
    this.fittedTo = undefined;
    this.message = undefined;
    this.changed();
  }

  /** The view closed: a request in flight is stopped. */
  close(): void {
    this.asking?.abort();
    this.asking = undefined;
  }
}

/** Detect chords in the lead's detail view. */
export function useChordProposal(ctx: ChordProposalContext): ChordProposalView & { detect(): void; apply(): void; cancel(): void } {
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const ref = useRef<ChordProposal | undefined>(undefined);
  ref.current ??= new ChordProposal(rerender);
  const proposal = ref.current;
  proposal.setContext(ctx);
  useEffect(() => () => proposal.close(), [proposal]);
  return { ...proposal.view(), detect: () => proposal.detect(), apply: () => proposal.apply(), cancel: () => proposal.cancel() };
}

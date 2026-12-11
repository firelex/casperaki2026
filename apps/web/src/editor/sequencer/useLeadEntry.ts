// Step entry on the lead vocal from a USB MIDI keyboard (spec 2026-12-11-midi-keyboard-note-entry, goal 3): each key
// pressed sounds at once on the key piano, puts a note at the cursor one grid step long, moves the cursor on a step and
// is sent to the brain as its own undoable edit. The notes as edited are shown at once, before the brain answers; the
// edits go out one at a time, each after the one before has come back, so they apply in the order they were played.
//
// LeadEntry holds all of it outside React (tested with a fake keyboard and a fake piano); useLeadEntry only renders it.

import { useEffect, useReducer, useRef } from 'react';

import { watchMidi, type MidiNote, type MidiStatus } from '../../midi/midi';
import type { SeqNote } from '../sequencerModel';
import { matchingSections, scaleSnap, stepBackspace, stepInsert, type Grid, type Note } from './noteEntry';

/** The part of PianoVoice the keys use (a fake one stands in for tests). */
export interface KeyPiano {
  readonly needsTap: boolean;
  noteOn(pitch: number, velocity: number): void;
  noteOff(pitch: number): void;
}

/** What the view knows now; given again on every render. */
export interface LeadEntryContext {
  /** The song's lead in this section, beats from the section start. */
  notes: readonly Note[];
  sectionBeats: number;
  grid: Grid;
  cursor: number | undefined;
  setCursor(beat: number): void;
  /** Set only when Scale notes only is on: keys are moved to the nearest note of this key ("C", "Am"). */
  scaleKey: string | undefined;
  /** The preview is playing: keys only sound (step entry is for a stopped view). */
  playing: boolean;
  /** The piano the keys sound on, once loaded. */
  piano: KeyPiano | undefined;
  /** The sections an edit changes (the shown one first). */
  sections: readonly string[];
  /** The sections Refit lyrics changes (the shown one first; only played ones). */
  refitSections: readonly string[];
  onSetLeadMelody(sections: readonly string[], notes: readonly Note[]): Promise<void>;
  onRefitLyrics(sections: readonly string[]): Promise<{ dropped: number; spare: number }>;
}

export interface LeadEntryView {
  readonly status: MidiStatus;
  /** The notes as edited so far, while edits are on their way; undefined: the song's notes. */
  readonly shown: Note[] | undefined;
  readonly message: { text: string; error: boolean } | undefined;
  /** Edits sent or waiting to be sent. */
  readonly pending: number;
}

const EPS = 1e-9;

export const AT_SECTION_END = 'The cursor is at the end of the section';
export const LAST_NOTE = "A section's lead needs at least one note";

export function keyboardStatusText(s: MidiStatus): string {
  switch (s.state) {
    case 'connected':
      return `Keyboard: ${s.name}`;
    case 'none':
      return 'No keyboard connected';
    case 'unsupported':
      return 'This browser cannot read a MIDI keyboard: use Chrome or Edge.';
    case 'refused':
      return `The browser refused the MIDI keyboard: ${s.why}`;
    case 'asking':
      return 'Asking the browser for the MIDI keyboard…';
  }
}

/** "A", "A and B", "A, B and C". */
function listNames(names: readonly string[]): string {
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`;
}

/** The sections of the same kind whose lead differs: never changed, so the view names them. */
export function differText(differ: readonly string[]): string | undefined {
  if (differ.length === 0) return undefined;
  return differ.length === 1 ? `${differ[0]} differs and is left as it is` : `${listNames(differ)} differ and are left as they are`;
}

/** The sections an edit of `shown` changes: with "All matching sections" on, every one of its kind whose lead is the
 *  same (owner 2026-12-11); the ones that differ are named either way. */
export function editTargets(
  sections: Parameters<typeof matchingSections>[0],
  shown: string,
  allMatching: boolean,
): { sections: string[]; differ: string[] } {
  const { same, differ } = matchingSections(sections, shown);
  return { sections: allMatching ? [shown, ...same] : [shown], differ };
}

export function refitMessage(r: { dropped: number; spare: number }): string {
  const parts: string[] = [];
  if (r.dropped > 0) parts.push(`${r.dropped} ${r.dropped === 1 ? 'syllable' : 'syllables'} dropped`);
  if (r.spare > 0) parts.push(`${r.spare} ${r.spare === 1 ? 'note has' : 'notes have'} no syllable`);
  return parts.length > 0 ? parts.join(', ') : 'Every syllable has a note';
}

/** The lead's notes as the view draws them (beats from the section start) → as step entry edits them. */
export function leadNotesOf(notes: readonly SeqNote[]): Note[] {
  return notes.map((n) => {
    if (n.pitch === null) throw new Error(`leadNotesOf: the lead's note at beat ${n.start} has no pitch`);
    return { start: n.start, duration: n.length, midi: n.pitch };
  });
}

/** The notes as edited, drawn like the song's: a note the song already has keeps its word. */
export function seqNotesOf(shown: readonly Note[], song: readonly SeqNote[]): SeqNote[] {
  return shown.map(
    (n) =>
      song.find((s) => Math.abs(s.start - n.start) < EPS && Math.abs(s.length - n.duration) < EPS && s.pitch === n.midi) ?? {
        start: n.start,
        length: n.duration,
        pitch: n.midi,
        kind: 'note' as const,
      },
  );
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export class LeadEntry {
  private ctx: LeadEntryContext | undefined;
  private status: MidiStatus = { state: 'asking' };
  private shown: Note[] | undefined;
  private message: LeadEntryView['message'];
  private pending = 0;
  /** Raised when an edit is refused: the edits queued after it were built on it and are not sent. */
  private epoch = 0;
  private tail: Promise<void> = Promise.resolve();
  /** Keys held down (as pressed → as sounded and entered, after Scale notes only). */
  private readonly held = new Map<number, number>();
  /** Keys pressed together: where their note went and their pitches (the highest is kept). */
  private chord: { at: number; pitches: number[] } | undefined;

  constructor(private readonly changed: () => void) {}

  /** The view's state as rendered now. Once no edit is on its way, the song has the notes: they are shown again. */
  setContext(ctx: LeadEntryContext): void {
    this.ctx = ctx;
    if (this.pending === 0) this.shown = undefined;
  }

  view(): LeadEntryView {
    return { status: this.status, shown: this.shown, message: this.message, pending: this.pending };
  }

  private context(): LeadEntryContext {
    if (!this.ctx) throw new Error('LeadEntry: used before the view gave it its context');
    return this.ctx;
  }

  /** Listens to every connected keyboard; returns the function that stops listening. */
  start(nav: Parameters<typeof watchMidi>[0]): Promise<() => void> {
    return watchMidi(
      nav,
      (n) => this.key(n),
      (s) => {
        this.status = s;
        this.changed();
      },
    );
  }

  private say(text: string, error: boolean): void {
    this.message = { text, error };
    this.changed();
  }

  key(n: MidiNote): void {
    const ctx = this.context();
    if (!n.on) {
      const sounded = this.held.get(n.pitch);
      if (sounded === undefined) return;
      this.held.delete(n.pitch);
      if (this.held.size === 0) this.chord = undefined;
      ctx.piano?.noteOff(sounded);
      return;
    }
    // Scale notes only: moved before it is heard and stored.
    const pitch = ctx.scaleKey === undefined ? n.pitch : scaleSnap(n.pitch, ctx.scaleKey);
    const together = this.held.size > 0;
    this.held.set(n.pitch, pitch);
    // Why the key is not heard, when it is not (said after the note went in, so entering does not clear it).
    const unheard = !ctx.piano
      ? 'The piano for the keys is still loading: the keys are not heard yet.'
      : ctx.piano.needsTap
        ? 'Click the page once so the browser lets the keys sound.'
        : undefined;
    if (ctx.piano && unheard === undefined) ctx.piano.noteOn(pitch, n.velocity);
    if (!ctx.playing) this.step(ctx, pitch, together);
    if (unheard !== undefined) this.say(unheard, false);
  }

  private step(ctx: LeadEntryContext, pitch: number, together: boolean): void {
    if (together && this.chord) {
      // Another key of a chord: the note already went in at the chord's step; the highest key is kept there.
      const pitches = [...this.chord.pitches, pitch];
      const higher = Math.max(...pitches) > Math.max(...this.chord.pitches);
      this.chord.pitches = pitches;
      if (higher) this.enter(stepInsert(this.base(), this.chord.at, pitches, ctx.grid, ctx.sectionBeats), 'The note could not go in');
      return;
    }
    if (ctx.cursor === undefined) {
      this.say('Click in the piano roll to put the cursor where the notes go.', true);
      return;
    }
    // stepInsert refuses a cursor at the section's end (no room for a note): the view says so, nothing changes.
    if (ctx.cursor >= ctx.sectionBeats - EPS) {
      this.say(AT_SECTION_END, true);
      return;
    }
    this.chord = { at: ctx.cursor, pitches: [pitch] };
    this.enter(stepInsert(this.base(), ctx.cursor, [pitch], ctx.grid, ctx.sectionBeats), 'The note could not go in');
  }

  /** A problem with the key piano, shown in the view. */
  pianoFailed(text: string): void {
    this.say(text, true);
  }

  /** Backspace: the note of the step before the cursor out, the cursor back onto it. False: nothing to do. */
  backspace(): boolean {
    const ctx = this.context();
    if (ctx.cursor === undefined || ctx.playing) return false;
    const base = this.base();
    const next = stepBackspace(base, ctx.cursor, ctx.grid);
    // Nothing removed: no edit is sent (setLeadMelody would make the section a played melody and take its words off).
    // An empty step before the cursor: the cursor steps back over it.
    if (next.notes.length === base.length) {
      if (Math.abs(next.cursor - ctx.cursor) < EPS) return false;
      this.chord = undefined;
      ctx.setCursor(next.cursor);
      this.ctx = { ...ctx, cursor: next.cursor };
      return true;
    }
    // The brain refuses a lead with no notes: said here, nothing sent.
    if (next.notes.length === 0) {
      this.say(LAST_NOTE, true);
      return true;
    }
    this.chord = undefined;
    this.enter(next, 'The note could not be taken out');
    return true;
  }

  /** Refit lyrics on the sections it changes now, queued behind the edits before it. */
  refit(): void {
    const ctx = this.context();
    const sections = [...ctx.refitSections];
    this.enqueue(async () => {
      const r = await this.context().onRefitLyrics(sections);
      this.message = { text: refitMessage(r), error: false };
    }, 'Refit lyrics failed');
  }

  /** The notes the next edit starts from: the ones as edited, else the song's. */
  private base(): readonly Note[] {
    return this.shown ?? this.context().notes;
  }

  private enter(next: { notes: Note[]; cursor: number }, failed: string): void {
    const ctx = this.context();
    const sections = [...ctx.sections];
    const before = ctx.cursor;
    this.shown = next.notes;
    this.message = undefined;
    ctx.setCursor(next.cursor);
    // The next key may come before the page renders the moved cursor: it goes in after this note all the same.
    this.ctx = { ...ctx, cursor: next.cursor };
    this.enqueue(() => this.context().onSetLeadMelody(sections, next.notes), failed, before);
  }

  /** `cursorBefore`: where the cursor goes back to when the edit is refused. */
  private enqueue(work: () => Promise<void>, failed: string, cursorBefore?: number): void {
    const epoch = this.epoch;
    this.pending += 1;
    this.changed();
    this.tail = this.tail.then(async () => {
      try {
        if (epoch !== this.epoch) return;
        await work();
      } catch (err) {
        // Refused: the edits after it were built on it, so they go too; the song's notes are shown again.
        this.epoch += 1;
        this.shown = undefined;
        this.chord = undefined;
        this.message = { text: `${failed}: ${errText(err)}`, error: true };
        if (cursorBefore !== undefined) {
          const ctx = this.context();
          ctx.setCursor(cursorBefore);
          this.ctx = { ...ctx, cursor: cursorBefore };
        }
      } finally {
        this.pending -= 1;
        this.changed();
      }
    });
  }

  /** The keyboard unplugged or the view closed: every sounding key released. */
  release(): void {
    const piano = this.ctx?.piano;
    for (const sounded of this.held.values()) piano?.noteOff(sounded);
    this.held.clear();
    this.chord = undefined;
  }
}

/** The lead's step entry in the detail view (`enabled` only for the lead: no other view asks for the keyboard). */
export function useLeadEntry(o: LeadEntryContext & { enabled: boolean; unlock?: () => Promise<void> }): LeadEntryView & {
  backspace(): boolean;
  refit(): void;
} {
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const ref = useRef<LeadEntry | undefined>(undefined);
  ref.current ??= new LeadEntry(rerender);
  const entry = ref.current;
  entry.setContext(o);
  useEffect(() => {
    if (!o.enabled) return;
    let stop: (() => void) | undefined;
    let gone = false;
    void entry.start(navigator as unknown as Parameters<typeof watchMidi>[0]).then((s) => {
      if (gone) s();
      else stop = s;
    });
    return () => {
      gone = true;
      stop?.();
      entry.release();
    };
  }, [entry, o.enabled]);
  // Browsers let a page sound only after a touch: the first click or key in the view unlocks the piano.
  const unlock = o.unlock;
  useEffect(() => {
    if (!o.enabled || !unlock) return;
    const go = () => {
      unlock().then(rerender, (err: unknown) => entry.pianoFailed(`The key piano could not start: ${errText(err)}`));
    };
    window.addEventListener('pointerdown', go);
    window.addEventListener('keydown', go);
    return () => {
      window.removeEventListener('pointerdown', go);
      window.removeEventListener('keydown', go);
    };
  }, [entry, o.enabled, unlock]);
  return { ...entry.view(), backspace: () => entry.backspace(), refit: () => entry.refit() };
}

// Step entry on the lead vocal from a USB MIDI keyboard (spec 2026-12-11-midi-keyboard-note-entry, goal 3): each key
// pressed sounds at once on the key piano, puts a note at the cursor one grid step long, moves the cursor on a step and
// is sent to the brain as its own undoable edit. The notes as edited are shown at once, before the brain answers; the
// edits go out one at a time, each after the one before has come back, so they apply in the order they were played.
//
// Recording (goal 4): Record counts one bar in with the click, then plays from the cursor (or loops the selection) while
// the keys are played in time; Stop turns the take into notes. They replace the old notes in the stretch recorded (with
// Overdub the old notes around the new ones stay) and go to the brain as one undoable edit.
//
// LeadEntry holds all of it outside React (tested with a fake keyboard and a fake piano); useLeadEntry only renders it.

import { useEffect, useReducer, useRef } from 'react';

import { beatsPerBar, type TimeSignature } from '@casperaki/song-schema/time-signature';

import { watchMidi, type MidiNote, type MidiStatus } from '../../midi/midi';
import type { SeqNote } from '../sequencerModel';
import { countInClicks } from './metronome';
import {
  applyTake,
  gridStep,
  matchingSections,
  scaleSnap,
  stepBackspace,
  stepInsert,
  takeNotes,
  type Grid,
  type Note,
  type TakeEvent,
} from './noteEntry';

/** The part of PianoVoice the keys use (a fake one stands in for tests). */
export interface KeyPiano {
  readonly needsTap: boolean;
  noteOn(pitch: number, velocity: number): void;
  noteOff(pitch: number): void;
}

/** The detail view's player as a take uses it (a fake one stands in for tests). */
export interface LeadRecorder {
  /** The player's audio context: the count-in clicks and the take's clock run on it. */
  audioContext(): AudioContext;
  /** Before the count-in (called from the Record click): whatever the view plays stops, the context runs, and the
   *  pattern is ready to start without loading. */
  ready(): Promise<void>;
  /** The engine built and placed to loop beats `from`–`to` of the section from `from`, silent and standing still until
   *  startAt (building it takes a moment, so it is done before the count-in is timed). */
  arm(from: number, to: number): Promise<void>;
  /** The armed engine begins at context time `at` or a hair after; returns the context time it begins at, when it
   *  renders beat `from`. The count-in clicks are timed from it: clicks and music share one clock. */
  startAt(at: number): number;
  /** A click at context time `at`; the function it returns takes the click back (Stop in the count-in). */
  click(at: number, accent: boolean): () => void;
  /** Resolves `ms` milliseconds from now. */
  wait(ms: number): Promise<void>;
  /** Stops the player; an engine armed but not begun is dropped (it would sit there "playing" in silence). */
  pause(): void;
  /** Mutes (or unmutes) the lead's own preview on the player. */
  muteLead(on: boolean): void;
  /** Now, in performance.now() time (the MIDI keys' clock). */
  now(): number;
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
  /** The tempo the preview plays at (the practice tempo when one is set): a take's beats are counted at it. */
  bpm: number;
  /** The song's metre: the count-in clicks a bar of it. */
  timeSignature: TimeSignature;
  /** The player a take plays along with; undefined: nothing to record with yet. */
  recorder: LeadRecorder | undefined;
}

export interface LeadEntryView {
  readonly status: MidiStatus;
  /** The notes as edited so far, while edits are on their way; undefined: the song's notes. */
  readonly shown: Note[] | undefined;
  readonly message: { text: string; error: boolean } | undefined;
  /** Edits sent or waiting to be sent. */
  readonly pending: number;
  /** Recording: counting in, or the take under way. */
  readonly recording: 'countIn' | 'take' | undefined;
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
export function listNames(names: readonly string[]): string {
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

export const NO_OUTPUT_CLOCK = 'This browser cannot line recorded notes up with the beat';
export const NOTHING_PLAYED = 'Nothing was played: the melody is unchanged.';

/** How a take's keys are placed in beats: the context time at which the engine renders beat `startBeat` of the
 *  section, and the tempo it plays at. */
export interface TakeClock {
  ctx: AudioContext;
  startCtxTime: number;
  startBeat: number;
  bpm: number;
}

/**
 * The beat a key was heard with, from its MIDI time (performance.now() time). The audio's output timestamp pairs a
 * performance time with the context time the speakers play then: the audio clock less its output delay (outputLatency),
 * so a key pressed with the click lands on the click, not a latency late. Beats keep counting past a loop's end.
 * A browser that cannot say when the audio is heard (no output timestamp, or none yet) is an error, not a guess.
 */
export function beatOfMidiTime(timeStamp: number, clock: TakeClock): number {
  const ctx = clock.ctx as AudioContext & { getOutputTimestamp?: () => AudioTimestamp };
  if (typeof ctx.getOutputTimestamp !== 'function') throw new Error(NO_OUTPUT_CLOCK);
  const out = ctx.getOutputTimestamp();
  if (typeof out.contextTime !== 'number' || typeof out.performanceTime !== 'number' || !(out.performanceTime > 0)) {
    throw new Error(NO_OUTPUT_CLOCK);
  }
  const heard = out.contextTime + (timeStamp - out.performanceTime) / 1000;
  return clock.startBeat + ((heard - clock.startCtxTime) * clock.bpm) / 60;
}

/**
 * A take's notes, as the lead becomes with them. `range`: what played (looped); `stopBeat`: where Stop was heard. A loop
 * played more than once keeps its last whole pass (the take then covers the whole range); stopped within the first pass,
 * the take covers the range up to Stop. Each key belongs to the pass its key-on is nearest on the grid: a key a hair
 * before a pass's downbeat (or the count-in's end) is that pass's first note, and a key held across the loop's end
 * stays with the pass it began in. Notes outside the stretch (keys pressed early in the count-in) are left out, and a
 * note held past its end is cut there. Undefined: no note was played.
 */
export function recordedNotes(
  old: readonly Note[],
  events: readonly TakeEvent[],
  range: { start: number; end: number },
  stopBeat: number,
  grid: Grid,
  sectionBeats: number,
  overdub: boolean,
): Note[] | undefined {
  const wholePass = stopBeat - range.start >= range.end - range.start - EPS;
  const stretch = { start: range.start, end: wholePass ? range.end : Math.max(range.start, stopBeat) };
  const length = range.end - range.start;
  if (!(length > 0)) throw new Error(`recordedNotes: the range ${range.start}-${range.end} is empty`);
  const wholePasses = Math.floor((stopBeat - range.start + EPS) / length);
  const kept = wholePasses >= 1 ? wholePasses - 1 : 0;
  const half = gridStep(grid) / 2;
  // The pass of each key-on (nearest grid step), carried to its key-off.
  const passOfOpen = new Map<number, number>();
  const inPass: TakeEvent[] = [];
  for (const e of events) {
    let pass: number | undefined;
    if (e.on) {
      pass = Math.max(0, Math.floor((e.beat - range.start + half) / length));
      passOfOpen.set(e.midi, pass);
    } else {
      pass = passOfOpen.get(e.midi);
      passOfOpen.delete(e.midi);
    }
    if (pass === kept) inPass.push({ ...e, beat: e.beat - kept * length });
  }
  const take = takeNotes(inPass, grid, sectionBeats)
    .filter((n) => n.start >= stretch.start - EPS && n.start < stretch.end - EPS)
    .map((n) => ({ ...n, duration: Math.min(n.duration, stretch.end - n.start) }));
  if (take.length === 0) return undefined;
  return applyTake(old, take, stretch, overdub);
}

/** A take under way: its keys by MIDI time (placed in beats on Stop, when the clock has heard them all). */
interface Take {
  readonly range: { start: number; end: number };
  readonly overdub: boolean;
  readonly keys: { timeStamp: number; midi: number; on: boolean }[];
  clock: TakeClock | undefined;
  /** The count-in's clicks, each to take back on a Stop before they are heard. */
  clicks: (() => void)[];
  /** The view shows the take under way (just before its first beat). */
  started?: boolean;
}

/** The count-in's first click is this far ahead, so it is scheduled before it is due. */
const COUNT_IN_AHEAD_SEC = 0.1;
/** Record counts in one bar of the song's metre. */
const COUNT_IN_BARS = 1;
/** The view says the take is under way this long before its first beat, so the click (scheduled 0.15 s ahead) has
 *  the first beat too. */
const TAKE_SHOWN_AHEAD_SEC = 0.1;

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
  /** Recording: the take (counting in while it has no clock). */
  private take: Take | undefined;

  constructor(private readonly changed: () => void) {}

  /** The view's state as rendered now. Once no edit is on its way, the song has the notes: they are shown again. */
  setContext(ctx: LeadEntryContext): void {
    this.ctx = ctx;
    if (this.pending === 0) this.shown = undefined;
  }

  view(): LeadEntryView {
    return {
      status: this.status,
      shown: this.shown,
      message: this.message,
      pending: this.pending,
      recording: this.take ? (this.take.started ? 'take' : 'countIn') : undefined,
    };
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
      this.take?.keys.push({ timeStamp: n.timeStamp, midi: sounded, on: false });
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
    // Recording: the key goes into the take (count-in included: a key a hair early lands on the downbeat), not at the cursor.
    if (this.take) this.take.keys.push({ timeStamp: n.timeStamp, midi: pitch, on: true });
    else if (!ctx.playing) this.step(ctx, pitch, together);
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
    if (ctx.cursor === undefined || ctx.playing || this.take) return false;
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

  /**
   * Record: one bar of clicks, then the player loops `range` (beats from the section start) while the keys are played.
   * Without Overdub the lead's own preview is muted (the keys still sound on the key piano). Resolves once the take is
   * under way, or once it could not start (said in the view).
   */
  async record(range: { start: number; end: number }, overdub: boolean): Promise<void> {
    const ctx = this.context();
    if (this.take) throw new Error('A take is already being recorded.');
    const rec = ctx.recorder;
    if (!rec) throw new Error('Recording needs the detail view\'s player, which is not there.');
    const take: Take = { range, overdub, keys: [], clock: undefined, clicks: [] };
    this.take = take;
    this.chord = undefined;
    this.message = undefined;
    this.changed();
    const spb = 60 / ctx.bpm;
    try {
      if (!overdub) rec.muteLead(true);
      await rec.ready();
      if (this.take !== take) return;
      // Built first, silent: the time it takes cannot come between the count-in and the music (R21).
      await rec.arm(range.start, range.end);
      // Stopped while the engine was being built: it finished armed, so it is stopped now.
      if (this.take !== take) {
        rec.pause();
        return;
      }
      const audio = rec.audioContext();
      const clicks = countInClicks(0, spb, ctx.timeSignature, COUNT_IN_BARS);
      const countInSec = COUNT_IN_BARS * beatsPerBar(ctx.timeSignature) * spb;
      const begin = rec.startAt(audio.currentTime + COUNT_IN_AHEAD_SEC + countInSec);
      take.clicks = clicks.map((c) => rec.click(begin - countInSec + c.at, c.accent));
      const clock: TakeClock = { ctx: audio, startCtxTime: begin, startBeat: range.start, bpm: ctx.bpm };
      // A browser that cannot place the keys is told now, not after a whole take.
      beatOfMidiTime(rec.now(), clock);
      take.clock = clock;
      await rec.wait((begin - TAKE_SHOWN_AHEAD_SEC - audio.currentTime) * 1000);
      if (this.take !== take) return;
      take.started = true;
      this.changed();
    } catch (err) {
      if (this.take !== take) return;
      this.take = undefined;
      for (const stop of take.clicks) stop();
      rec.pause();
      if (!overdub) rec.muteLead(false);
      this.say(`Recording could not start: ${errText(err)}`, true);
    }
  }

  /** Stop: the player stops; the take (if past its count-in) becomes notes, sent as one edit. False: not recording. */
  stopRecording(): boolean {
    const take = this.take;
    if (!take) return false;
    const ctx = this.context();
    const rec = ctx.recorder;
    if (!rec) throw new Error('Recording needs the detail view\'s player, which is not there.');
    this.take = undefined;
    // Stopped before the music began (in the count-in): the clicks to come are taken back, nothing goes in.
    const begun = take.clock !== undefined && rec.audioContext().currentTime >= take.clock.startCtxTime;
    if (!begun) for (const stop of take.clicks) stop();
    // Placed before the player stops: its clock is read while it still runs.
    let next: Note[] | undefined;
    let failed: string | undefined;
    if (begun && take.clock) {
      const clock = take.clock;
      try {
        const now = rec.now();
        const stopBeat = beatOfMidiTime(now, clock);
        // A key still held ends where Stop was pressed.
        const open = new Set<number>();
        for (const k of take.keys) {
          if (k.on) open.add(k.midi);
          else open.delete(k.midi);
        }
        const keys = [...take.keys, ...[...open].map((midi) => ({ timeStamp: now, midi, on: false }))];
        const events = keys.map((k) => ({ beat: beatOfMidiTime(k.timeStamp, clock), midi: k.midi, on: k.on }));
        next = recordedNotes(this.base(), events, take.range, stopBeat, ctx.grid, ctx.sectionBeats, take.overdub);
        if (!next) this.message = { text: NOTHING_PLAYED, error: false };
      } catch (err) {
        failed = errText(err);
      }
    }
    rec.pause();
    if (!take.overdub) rec.muteLead(false);
    if (failed !== undefined) this.say(`The take could not go in: ${failed}`, true);
    else if (next) {
      const sections = [...ctx.sections];
      const notes = next;
      this.shown = notes;
      this.message = undefined;
      this.enqueue(() => this.context().onSetLeadMelody(sections, notes), 'The take could not go in');
    } else this.changed();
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
    // A take not stopped by the player is dropped (the view closed): the player stops, the lead is heard again.
    const take = this.take;
    if (take) {
      this.take = undefined;
      for (const stop of take.clicks) stop();
      const rec = this.ctx?.recorder;
      rec?.pause();
      if (!take.overdub) rec?.muteLead(false);
    }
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
  record(range: { start: number; end: number }, overdub: boolean): void;
  stopRecording(): boolean;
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
  return {
    ...entry.view(),
    backspace: () => entry.backspace(),
    refit: () => entry.refit(),
    record: (range, overdub) => void entry.record(range, overdub),
    stopRecording: () => entry.stopRecording(),
  };
}

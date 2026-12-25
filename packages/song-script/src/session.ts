// The song side of a script run: the working copy of the song and every host function the Lua prelude calls
// (src/prelude.ts). The song stays here, in TypeScript; Lua holds only numbers that name sections and notes.
//
// Positions follow the script API's rules (docs/lua-scripting-proposal.md, section 4.1): bars count from 1 inside a
// section, beats count from 1 inside the bar, lengths are in beats, pitches are MIDI numbers. In the song a note at
// bar b, beat t is an event in arrangement[section].overrides[track].bars[b - 1].notes[beatKey(t - 1)].
//
// Every function checks its input before it changes anything, so a refused call leaves the song as it was, and the
// error stops the script at the line that made the call.
import type { Song } from '@casperaki/song-schema';
import { beatsPerBar, timeSignatureOf } from '@casperaki/song-schema/time-signature';
import { applyCommand, beatKey, initEditState, type EditCommand } from '@casperaki/song-edit';
import { chordNotes, createRng, midiToNoteString, parseChord, parseKey, parseNoteString, scalePitchClasses, type Rng } from '@casperaki/music-theory';

import { ScriptError } from './errors.js';
import type { HostFn, LuaValue } from './lua.js';

/** What the page does once the script has finished (the proposal's "page actions"). */
export type PageAction = { readonly kind: 'play'; readonly section?: string } | { readonly kind: 'loop'; readonly section: string } | { readonly kind: 'stop' };

/** The most notes one run may add (a runaway loop of add_note stops with a clear message). */
export const MAX_ADDED_NOTES = 20_000;
/** The most lines one run may print. */
export const MAX_PRINTED_LINES = 1_000;
/** The most characters one run may print in all. */
export const MAX_PRINTED_CHARS = 100_000;

/** The drum track: the only track with drum hits (the name song-edit and the engine adapter use). */
const DRUMS = 'Drums';

/** Plain drum names → General MIDI pitches, as the engine adapter maps the kit (apps/brain/src/assistant/tools.ts). */
export const DRUM_PITCHES: Readonly<Record<string, number>> = {
  kick: 36, kick2: 35, snare: 38, snare2: 40, clap: 39, snap: 31,
  hihat: 42, hihat2: 44, open_hihat: 46, ride: 51, crash: 49, crash2: 57,
  shaker: 70, tom1: 50, tom2: 47, tom3: 43,
};
const DRUM_NAMES = Object.keys(DRUM_PITCHES);
const DRUM_BY_PITCH = new Map(Object.entries(DRUM_PITCHES).map(([name, pitch]) => [pitch, name]));

/** Drum hits sit on the engine's 32nd-note grid: 8 steps a beat (song-edit setDrumHit, the "legacy" grid). */
const DRUM_STEPS_PER_BEAT = 8;

/** Instrument groups → the plain kind a script sees (track.kind), as the engine adapter routes them. */
const KIND_BY_GROUP: Readonly<Record<string, string>> = {
  basses: 'bass', keys: 'keys', pads: 'pad', leadSynths: 'synths', acousticGuitars: 'guitar', electricGuitars: 'guitar',
  popStrings: 'strings', popBrass: 'brass', orchestral: 'orchestral', Vocal: 'vocal', vocals: 'vocal',
  percussion: 'percussion', percussionLoops: 'percussion', percussionBreaks: 'percussion', percussionMisc: 'percussion',
  tonalLoops: 'loop', fx: 'fx',
};
const VOCAL_GROUPS = new Set(['Vocal', 'vocals']);

const SONG_FIELDS = ['title', 'key', 'tempo', 'genre', 'beats_per_bar'];
const SECTION_FIELDS = ['name', 'type', 'bars'];
const SECTION_HELP = 'a section has name, type, bars, chords(), copy(), delete(), rename(new_name), move_to(position) and set_bars(n)';
const TRACK_HELP = 'a track has name, kind, notes(section), add_note(section, note), remove_note(section, note), clear(section), mute(section), unmute(section), and for the drums hit, unhit and hits';
const NOTE_HELP = 'a note has pitch, bar, beat, length and velocity';

/** A plain note event as the song stores it (schemas/notes.ts PlainNoteEventSchema; extra fields pass through). */
interface PlainEvent {
  type: 'note';
  note: number | string;
  duration?: number;
  velocity?: number;
  [field: string]: unknown;
}
interface Bar {
  notes?: Record<string, Array<{ type: string; [field: string]: unknown }>>;
  [field: string]: unknown;
}
interface Override {
  bars?: Bar[];
  pattern?: Record<string, string>;
  [field: string]: unknown;
}

/** A note the script holds, by its place in the song. */
interface NoteHandle {
  readonly track: string;
  readonly section: string;
  /** The section structure version it was read in (any section command makes older notes stale). */
  readonly structure: number;
  /** The version of its part (track in section) it was read in (clear makes older notes stale). */
  readonly part: number;
  barIndex: number;
  key: string;
  readonly event: PlainEvent;
  removed: boolean;
}

/** How a number looks in a message: at most four decimals. */
function shown(v: number): string {
  return String(Number(v.toFixed(4)));
}

function describe(v: LuaValue): string {
  if (v === null) return 'nil';
  if (typeof v === 'string') return `"${v}"`;
  if (typeof v === 'object') return `a ${v.kind}`;
  return typeof v === 'number' ? shown(v) : String(v);
}

function text(v: LuaValue, what: string): string {
  if (typeof v !== 'string') throw new Error(`${what} must be text, not ${describe(v)}`);
  return v;
}

function wholeNumber(v: LuaValue, what: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v)) throw new Error(`${what} must be a whole number from ${min} to ${max}, not ${describe(v)}`);
  if (v < min || v > max) throw new Error(`${what} must be from ${min} to ${max}, not ${shown(v)}`);
  return v;
}

/**
 * A beat position or a length from Lua, as an exact number. PICO-8 numbers hold 1/65536 steps, so halves, quarters
 * and so on down to 1/64 beat are exact; thirds, sixths and twelfths (triplets) are not, and come in as the nearest
 * 16.16 number (1/3 arrives as 0.333328), which is turned back into the exact fraction here. Anything else is refused:
 * the song would otherwise hold beat keys like "0.29998779".
 */
function musical(v: LuaValue, what: string): number {
  if (typeof v !== 'number') throw new Error(`${what} must be a number, not ${describe(v)}`);
  if (Number.isInteger(v * 64)) return v;
  const twelfths = Math.round(v * 12);
  if (Math.abs(v * 12 - twelfths) <= (12 * 2) / 65536) return twelfths / 12;
  throw new Error(`${what} ${shown(v)} is not a beat position the song can hold: use whole beats, halves, quarters and so on down to 1/64 (1.5, 2.25), or thirds (1 + 1/3)`);
}

/** The beat key of a beat (counting from 1) checked by musical(): beat - 1, worked out in twelfths for triplets so that
 *  1 + 1/3 gives the key of exactly 1/3 ("0.3333333333333333"), as the generator writes it. */
function keyOfBeat(beat: number): string {
  if (Number.isInteger(beat * 64)) return beatKey(beat - 1);
  return beatKey((Math.round(beat * 12) - 12) / 12);
}

function cloneSong(song: Song): Song {
  return structuredClone(song);
}

export interface SessionOptions {
  /** The seed for random(), rnd() and their kin until the script calls seed() itself. */
  readonly seed: number;
}

export class SongSession {
  private song: Song;
  private readonly original: Song;
  /** Section ids (from 1) → the section's current name, or null once deleted. */
  private readonly sectionNames: (string | null)[] = [];
  private readonly notes: NoteHandle[] = [];
  private structure = 0;
  private readonly parts = new Map<string, number>();
  private readonly plainNoteTracks = new Map<string, true | string>();
  private added = 0;
  private printedChars = 0;
  readonly output: string[] = [];
  private readonly actions: { kind: PageAction['kind']; sectionId?: number }[] = [];
  private rng: Rng;
  private readonly startSeed: number;
  private scriptSeeded = false;
  private randomUsed = false;

  constructor(song: Song, options: SessionOptions) {
    this.original = song;
    this.song = cloneSong(song);
    if (!Number.isInteger(options.seed)) throw new Error(`the run's seed must be a whole number, not ${options.seed}`);
    this.startSeed = options.seed;
    this.rng = createRng(options.seed);
  }

  /** The song as the script left it. */
  result(): Song {
    return this.song;
  }

  /** The page actions, with each section's name as it is at the end of the run. */
  pageActions(): PageAction[] {
    return this.actions.map((a) => {
      if (a.kind === 'stop') return { kind: 'stop' };
      if (a.sectionId === undefined) {
        if (a.kind === 'loop') throw new Error('internal: loop without a section');
        return { kind: 'play' };
      }
      const name = this.sectionNames[a.sectionId - 1];
      if (name === null || name === undefined) throw new ScriptError('runtime', null, `${a.kind}(...) names a section the script deleted afterwards`);
      return { kind: a.kind, section: name };
    });
  }

  /** The line to add to the output when random numbers were used from the run's seed (so a result can be made again). */
  seedNote(): string | undefined {
    if (!this.randomUsed || this.scriptSeeded) return undefined;
    return `Random numbers in this run came from seed ${this.startSeed}. Put seed(${this.startSeed}) at the top of the script to get the same result again.`;
  }

  /** The host functions, by the name the prelude looks for (registered as __host_<name>). */
  hostFunctions(): Record<string, HostFn> {
    return {
      print: ([s]) => this.print(text(s ?? null, 'print')),
      action: ([kind, section]) => this.action(text(kind ?? null, 'action'), section ?? null),
      song_field: ([k]) => this.songField(k ?? null),
      sections: () => this.song.songStructure.map((s) => this.sectionId(s.name)),
      section_find: ([name]) => this.sectionFind(name ?? null),
      section_field: ([id, k]) => this.sectionField(id ?? null, k ?? null),
      section_chords: ([id]) => this.sectionChords(id ?? null),
      section_copy: ([id]) => this.sectionCopy(id ?? null),
      section_delete: ([id]) => this.sectionDelete(id ?? null),
      section_rename: ([id, name]) => this.sectionRename(id ?? null, name ?? null),
      section_move: ([id, position]) => this.sectionMove(id ?? null, position ?? null),
      section_set_bars: ([id, n]) => this.sectionSetBars(id ?? null, n ?? null),
      tracks: () => this.song.instrumentDefinitions.map((d) => d.name),
      track_find: ([name]) => this.requireTrack(name ?? null, 'song.track'),
      track_field: ([name, k]) => this.trackField(text(name ?? null, 'track'), k ?? null),
      notes: ([track, section]) => this.notesOf(text(track ?? null, 'track'), text(section ?? null, 'section')),
      note_get: ([id, k]) => this.noteGet(id ?? null, k ?? null),
      note_set: ([id, k, v]) => this.noteSet(id ?? null, k ?? null, v ?? null),
      note_add: ([track, section, pitch, bar, beat, length, velocity]) =>
        this.noteAdd(text(track ?? null, 'track'), text(section ?? null, 'section'), pitch ?? null, bar ?? null, beat ?? null, length ?? null, velocity ?? null),
      note_remove: ([track, section, id]) => this.noteRemove(text(track ?? null, 'track'), text(section ?? null, 'section'), id ?? null),
      clear: ([track, section]) => this.clear(text(track ?? null, 'track'), text(section ?? null, 'section')),
      hit: ([track, section, drum, bar, beat]) => this.drumHit(text(track ?? null, 'track'), text(section ?? null, 'section'), drum ?? null, bar ?? null, beat ?? null, true),
      unhit: ([track, section, drum, bar, beat]) => this.drumHit(text(track ?? null, 'track'), text(section ?? null, 'section'), drum ?? null, bar ?? null, beat ?? null, false),
      hits: ([track, section]) => this.drumHits(text(track ?? null, 'track'), text(section ?? null, 'section')),
      mute: ([track, section, on]) => this.mute(text(track ?? null, 'track'), text(section ?? null, 'section'), on === true),
      note_number: ([name]) => this.noteNumber(name ?? null),
      note_name: ([n]) => midiToNoteString(wholeNumber(n ?? null, 'note_name(n): n', 0, 127)),
      chord_notes: ([symbol]) => this.chordNotes(symbol ?? null),
      scale: ([name]) => this.scale(name ?? null),
      random: ([low, high]) => this.random(low ?? null, high ?? null),
      seed: ([n]) => this.seed(n ?? null),
      rnd: ([x]) => this.rnd(x ?? null),
    };
  }

  // --- output and page actions ---------------------------------------------------------------------------------

  private print(s: string): void {
    if (this.output.length >= MAX_PRINTED_LINES) throw new Error(`the script printed more than ${MAX_PRINTED_LINES} lines and was stopped`);
    this.printedChars += s.length;
    if (this.printedChars > MAX_PRINTED_CHARS) throw new Error(`the script printed more than ${MAX_PRINTED_CHARS} characters and was stopped`);
    this.output.push(s);
  }

  private action(kind: string, section: LuaValue): void {
    if (kind === 'stop') {
      this.actions.push({ kind });
      return;
    }
    if (kind !== 'play' && kind !== 'loop') throw new Error(`internal: unknown page action ${kind}`);
    if (section === null) {
      if (kind === 'loop') throw new Error('loop needs a section: loop("chorus1")');
      this.actions.push({ kind });
      return;
    }
    const name = text(section, `${kind}(section)`);
    this.segment(name);
    this.actions.push({ kind, sectionId: this.sectionId(name) });
  }

  // --- the song ---------------------------------------------------------------------------------------------------

  private songField(k: LuaValue): LuaValue {
    switch (k) {
      case 'title': return this.song.title ?? null;
      case 'key': return this.song.key;
      case 'tempo': return this.song.bpm;
      case 'genre': return this.song.genre ?? null;
      case 'beats_per_bar': return this.beatsPerBar();
      default: throw new Error(`the song has ${SONG_FIELDS.join(', ')}, sections(), section(name), tracks() and track(name): there is no ${describe(k)}`);
    }
  }

  private beatsPerBar(): number {
    return beatsPerBar(timeSignatureOf(this.song));
  }

  // --- sections ---------------------------------------------------------------------------------------------------

  private sectionNamesNow(): string {
    return this.song.songStructure.map((s) => s.name).join(', ');
  }

  /** The section named, and its arrangement, or an error listing the sections. */
  private segment(name: string): { seg: Song['songStructure'][number]; index: number; bars: number } {
    const index = this.song.songStructure.findIndex((s) => s.name === name);
    if (index < 0) throw new Error(`the song has no section "${name}". Its sections are: ${this.sectionNamesNow()}`);
    const seg = this.song.songStructure[index]!;
    if (!this.song.arrangement[name]) throw new Error(`the section "${name}" has no arrangement in the song`);
    return { seg, index, bars: seg.lengthInBars ?? seg.bars.length };
  }

  /** The id of a section by its current name (made the first time the script meets it). */
  private sectionId(name: string): number {
    const at = this.sectionNames.indexOf(name);
    if (at >= 0) return at + 1;
    this.sectionNames.push(name);
    return this.sectionNames.length;
  }

  private sectionById(id: LuaValue): string {
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 1 || id > this.sectionNames.length) throw new Error('internal: not a section id');
    const name = this.sectionNames[id - 1];
    if (name === null || name === undefined) throw new Error('this section was deleted (section.delete), so it cannot be used any more');
    return name;
  }

  private sectionFind(name: LuaValue): number {
    const n = text(name, 'song.section(name): the name');
    this.segment(n);
    return this.sectionId(n);
  }

  private sectionField(id: LuaValue, k: LuaValue): LuaValue {
    const name = this.sectionById(id);
    const { seg, bars } = this.segment(name);
    switch (k) {
      case 'name': return name;
      case 'type': return seg.type ?? null;
      case 'bars': return bars;
      default: throw new Error(`${SECTION_HELP}: there is no ${describe(k)}`);
    }
  }

  /** Flat for the bridge: the number of bars, then for each bar its chord count and its chords. */
  private sectionChords(id: LuaValue): LuaValue[] {
    const { seg } = this.segment(this.sectionById(id));
    const out: LuaValue[] = [seg.bars.length];
    for (const bar of seg.bars) out.push(bar.chords.length, ...bar.chords);
    return out;
  }

  /** Run a song-edit command (the editor's own reducer), its refusal as the error. Notes read before go stale. */
  private songEdit(command: EditCommand): void {
    const next = applyCommand(initEditState(this.song), command);
    if (next.lastError !== undefined) throw new Error(next.lastError);
    this.song = next.working;
  }

  private structureCommand(command: EditCommand): void {
    this.songEdit(command);
    this.structure += 1;
  }

  private sectionCopy(id: LuaValue): number {
    const name = this.sectionById(id);
    const { index } = this.segment(name);
    this.structureCommand({ kind: 'duplicateSegment', segmentName: name });
    // duplicateSegment puts the copy right after the section it copied.
    const copy = this.song.songStructure[index + 1];
    if (!copy) throw new Error('internal: the copied section is missing');
    return this.sectionId(copy.name);
  }

  private sectionDelete(id: LuaValue): void {
    const name = this.sectionById(id);
    this.segment(name);
    this.structureCommand({ kind: 'deleteSegment', segmentName: name });
    this.sectionNames[(id as number) - 1] = null;
  }

  private sectionRename(id: LuaValue, newName: LuaValue): void {
    const name = this.sectionById(id);
    const to = text(newName, 'section.rename(new_name): the new name');
    this.segment(name);
    this.structureCommand({ kind: 'renameSegment', segmentName: name, newName: to });
    this.sectionNames[(id as number) - 1] = to;
  }

  private sectionMove(id: LuaValue, position: LuaValue): void {
    const name = this.sectionById(id);
    const { index } = this.segment(name);
    const count = this.song.songStructure.length;
    const to = wholeNumber(position, 'section.move_to(position): the position', 1, count);
    if (to === index + 1) throw new Error(`the section "${name}" is already at position ${to}`);
    this.structureCommand({ kind: 'moveSegment', segmentName: name, targetIndex: to - 1 });
  }

  private sectionSetBars(id: LuaValue, n: LuaValue): void {
    const name = this.sectionById(id);
    this.segment(name);
    const bars = wholeNumber(n, 'section.set_bars(n): the number of bars', 1, 256);
    this.structureCommand({ kind: 'setBarCount', segmentName: name, bars });
  }

  // --- tracks -----------------------------------------------------------------------------------------------------

  private requireTrack(name: LuaValue, what: string): string {
    const n = text(name, `${what}(name): the name`);
    if (!this.song.instrumentDefinitions.some((d) => d.name === n)) {
      throw new Error(`the song has no track "${n}". Its tracks are: ${this.song.instrumentDefinitions.map((d) => d.name).join(', ')}`);
    }
    return n;
  }

  private definition(track: string): Song['instrumentDefinitions'][number] {
    const def = this.song.instrumentDefinitions.find((d) => d.name === track);
    if (!def) throw new Error(`the song has no track "${track}" any more`);
    return def;
  }

  private kindOf(track: string): string {
    if (track === DRUMS) return 'drums';
    const group = this.definition(track).instrumentGroup;
    if (group === undefined) throw new Error(`the track "${track}" has no instrument group, so its kind is not known`);
    const kind = KIND_BY_GROUP[group];
    if (kind !== undefined) return kind;
    if (group === 'synths') {
      // The engine adapter plays a "synths" track as plucked when its sound is a pluck, else as a pad.
      return /pluck/i.test(this.definition(track).lowLevelType ?? '') ? 'plucked' : 'pad';
    }
    throw new Error(`the track "${track}" has the instrument group "${group}", which scripts do not know yet`);
  }

  private trackField(track: string, k: LuaValue): LuaValue {
    this.definition(track);
    switch (k) {
      case 'name': return track;
      case 'kind': return this.kindOf(track);
      default: throw new Error(`${TRACK_HELP}: there is no ${describe(k)}`);
    }
  }

  /**
   * Whether a track's notes can be changed one by one: a track that is not the drums, not sung, and whose events in
   * the song as it was when the run started are all plain notes (at least one). Tracks written as chords or as notes
   * that follow the chords (pads, synths, guitars) have no single notes to change.
   */
  private requirePlainNoteTrack(track: string, call: string): void {
    this.definition(track);
    if (track === DRUMS) throw new Error(`${call}: the Drums track plays drum hits, not notes: use drums.hit(section, "snare", bar, beat), drums.unhit(...) and drums.hits(section)`);
    if (VOCAL_GROUPS.has(this.definition(track).instrumentGroup ?? '')) {
      throw new Error(`${call}: "${track}" is sung, and scripts cannot change sung notes yet (it would put the sung takes out of date and move the lyrics)`);
    }
    let verdict = this.plainNoteTracks.get(track);
    if (verdict === undefined) {
      verdict = this.plainNoteVerdict(track);
      this.plainNoteTracks.set(track, verdict);
    }
    if (verdict !== true) throw new Error(`${call}: ${verdict}`);
  }

  private plainNoteVerdict(track: string): true | string {
    let notes = 0;
    for (const payload of Object.values(this.original.arrangement)) {
      const override = payload.overrides?.[track] as Override | undefined;
      for (const bar of override?.bars ?? []) {
        for (const events of Object.values(bar.notes ?? {})) {
          for (const ev of events) {
            if (ev.type !== 'note') {
              return `"${track}" is written as ${ev.type} events (chords, or notes that follow the chords), not single notes, so scripts cannot change its notes one by one yet`;
            }
            notes += 1;
          }
        }
      }
    }
    if (notes === 0) return `"${track}" has no written notes anywhere in the song, so this first version cannot tell whether it plays single notes`;
    return true;
  }

  private partKey(track: string, section: string): string {
    return `${track}\u0000${section}`;
  }

  private partVersion(track: string, section: string): number {
    return this.parts.get(this.partKey(track, section)) ?? 0;
  }

  /** The track's override in the section, made if missing, with one bar for every bar of the section. */
  private partBars(track: string, section: string): Bar[] {
    const { bars } = this.segment(section);
    const payload = this.song.arrangement[section]!;
    const overrides = (payload.overrides ?? {}) as Record<string, Override>;
    const override: Override = overrides[track] ?? {};
    const list = override.bars ?? [];
    while (list.length < bars) list.push({ notes: {} });
    override.bars = list;
    overrides[track] = override;
    (payload as { overrides: unknown }).overrides = overrides;
    return list;
  }

  /** The track's written bars in the section, without making anything (empty when there are none). */
  private writtenBars(track: string, section: string): Bar[] {
    const override = this.song.arrangement[section]?.overrides?.[track] as Override | undefined;
    return override?.bars ?? [];
  }

  /** The track plays in the section: a part added to a section where it was switched off would not be heard. */
  private switchOn(track: string, section: string): void {
    const payload = this.song.arrangement[section]!;
    (payload as { instruments: Record<string, boolean> }).instruments = { ...(payload.instruments ?? {}), [track]: true };
  }

  // --- notes ------------------------------------------------------------------------------------------------------

  private notesOf(track: string, section: string): number[] {
    this.requirePlainNoteTrack(track, 'notes');
    const { bars } = this.segment(section);
    // Only the bars the section plays: a part can hold more bars than its section after the section was shortened.
    const written = this.writtenBars(track, section).slice(0, bars);
    const ids: number[] = [];
    written.forEach((bar, barIndex) => {
      const keys = Object.keys(bar.notes ?? {}).sort((a, b) => Number.parseFloat(a) - Number.parseFloat(b));
      for (const key of keys) {
        for (const ev of bar.notes![key]!) {
          if (ev.type !== 'note') throw new Error(`internal: "${track}" holds a ${ev.type} event in ${section}`);
          ids.push(this.handle(track, section, barIndex, key, ev as PlainEvent));
        }
      }
    });
    return ids;
  }

  private handle(track: string, section: string, barIndex: number, key: string, event: PlainEvent): number {
    this.notes.push({ track, section, structure: this.structure, part: this.partVersion(track, section), barIndex, key, event, removed: false });
    return this.notes.length;
  }

  private live(id: LuaValue): NoteHandle {
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 1 || id > this.notes.length) throw new Error('internal: not a note id');
    const h = this.notes[id - 1]!;
    if (h.removed) throw new Error('this note was removed (remove_note), so it cannot be used any more');
    if (h.structure !== this.structure) {
      throw new Error("this note was read before the song's sections changed (copy, delete, rename, move_to or set_bars): read the notes again with track.notes(section)");
    }
    if (h.part !== this.partVersion(h.track, h.section)) throw new Error(`this note was cleared (clear) from ${h.track} in ${h.section}, so it cannot be used any more`);
    return h;
  }

  private pitchOf(ev: PlainEvent): number {
    if (typeof ev.note === 'number') return ev.note;
    return parseNoteString(ev.note).midi;
  }

  private noteGet(id: LuaValue, k: LuaValue): LuaValue {
    const h = this.live(id);
    switch (k) {
      case 'pitch': return this.pitchOf(h.event);
      case 'bar': return h.barIndex + 1;
      case 'beat': return Number.parseFloat(h.key) + 1;
      // A plain note without a duration plays one beat (the engine adapter's rule for note events).
      case 'length': return h.event.duration ?? 1;
      // No velocity: the engine chooses the loudness by the note's place in the bar.
      case 'velocity': return h.event.velocity ?? null;
      default: throw new Error(`${NOTE_HELP}: there is no ${describe(k)}`);
    }
  }

  private checkBeat(v: LuaValue, what: string): number {
    const beat = musical(v, what);
    const per = this.beatsPerBar();
    if (beat < 1 || beat >= per + 1) throw new Error(`${what} must be from 1 up to (not including) ${per + 1}: a bar here has ${per} beats, so ${shown(beat)} is outside it`);
    return beat;
  }

  private checkLength(v: LuaValue, what: string): number {
    const length = musical(v, what);
    if (length <= 0) throw new Error(`${what} must be more than 0 beats, not ${shown(length)}`);
    return length;
  }

  private checkVelocity(v: LuaValue, what: string): number | null {
    if (v === null) return null;
    return wholeNumber(v, what, 1, 127);
  }

  private noteSet(id: LuaValue, k: LuaValue, v: LuaValue): void {
    const h = this.live(id);
    switch (k) {
      case 'pitch':
        h.event.note = wholeNumber(v, 'pitch (a MIDI number)', 0, 127);
        return;
      case 'velocity': {
        const velocity = this.checkVelocity(v, 'velocity');
        if (velocity === null) delete h.event.velocity;
        else h.event.velocity = velocity;
        return;
      }
      case 'length':
        h.event.duration = this.checkLength(v, 'length');
        return;
      case 'bar': {
        const { bars } = this.segment(h.section);
        const bar = wholeNumber(v, `bar (${h.section} has ${bars} bars)`, 1, bars);
        this.move(h, bar - 1, h.key);
        return;
      }
      case 'beat': {
        const beat = this.checkBeat(v, 'beat');
        this.move(h, h.barIndex, keyOfBeat(beat));
        return;
      }
      default: throw new Error(`${NOTE_HELP}: there is no ${describe(k)}`);
    }
  }

  /** The key in `notes` for a beat: an existing key with the same value (the song may write "0" or "0.0"), or a new one. */
  private keyFor(notes: Record<string, unknown>, key: string): string {
    const beat = Number.parseFloat(key);
    return Object.keys(notes).find((k) => Math.abs(Number.parseFloat(k) - beat) < 1e-9) ?? key;
  }

  private move(h: NoteHandle, barIndex: number, key: string): void {
    const bars = this.partBars(h.track, h.section);
    const from = bars[h.barIndex]!;
    const events = from.notes?.[h.key];
    const at = events ? events.indexOf(h.event) : -1;
    if (!events || at < 0) throw new Error('internal: a note is no longer where it was read');
    events.splice(at, 1);
    if (events.length === 0) delete from.notes![h.key];
    const to = bars[barIndex]!;
    const notes = (to.notes ??= {});
    const k = this.keyFor(notes, key);
    (notes[k] ??= []).push(h.event);
    h.barIndex = barIndex;
    h.key = k;
  }

  private noteAdd(track: string, section: string, pitch: LuaValue, bar: LuaValue, beat: LuaValue, length: LuaValue, velocity: LuaValue): number {
    this.requirePlainNoteTrack(track, 'add_note');
    const { bars } = this.segment(section);
    if (pitch === null) throw new Error('add_note needs pitch (a MIDI number from 0 to 127, or note("C4"))');
    if (bar === null) throw new Error('add_note needs bar (counting from 1)');
    if (beat === null) throw new Error('add_note needs beat (counting from 1)');
    if (length === null) throw new Error('add_note needs length (in beats)');
    const event: PlainEvent = {
      duration: this.checkLength(length, 'length'),
      note: wholeNumber(pitch, 'pitch (a MIDI number)', 0, 127),
      type: 'note',
    };
    const barNumber = wholeNumber(bar, `bar (${section} has ${bars} bars)`, 1, bars);
    const key = keyOfBeat(this.checkBeat(beat, 'beat'));
    const v = this.checkVelocity(velocity, 'velocity');
    if (v !== null) event.velocity = v;
    if (this.added >= MAX_ADDED_NOTES) throw new Error(`the script added more than ${MAX_ADDED_NOTES} notes and was stopped`);
    const list = this.partBars(track, section);
    const notes = (list[barNumber - 1]!.notes ??= {});
    const k = this.keyFor(notes, key);
    (notes[k] ??= []).push(event);
    this.switchOn(track, section);
    this.added += 1;
    return this.handle(track, section, barNumber - 1, k, event);
  }

  private noteRemove(track: string, section: string, id: LuaValue): void {
    const h = this.live(id);
    if (h.track !== track || h.section !== section) {
      throw new Error(`remove_note: this note belongs to ${h.track} in ${h.section}, not to ${track} in ${section}`);
    }
    const bar = this.partBars(track, section)[h.barIndex]!;
    const events = bar.notes?.[h.key];
    const at = events ? events.indexOf(h.event) : -1;
    if (!events || at < 0) throw new Error('internal: a note is no longer where it was read');
    events.splice(at, 1);
    if (events.length === 0) delete bar.notes![h.key];
    h.removed = true;
  }

  private clear(track: string, section: string): void {
    if (track === DRUMS) this.requireDrumBars(section);
    else this.requirePlainNoteTrack(track, 'clear');
    this.segment(section);
    for (const bar of this.writtenBars(track, section)) bar.notes = {};
    this.parts.set(this.partKey(track, section), this.partVersion(track, section) + 1);
  }

  // --- drums ------------------------------------------------------------------------------------------------------

  private requireDrumTrack(track: string, call: string): void {
    this.definition(track);
    if (track !== DRUMS) throw new Error(`${call} is for the Drums track; "${track}" plays notes: use add_note and notes instead`);
  }

  /** The drums of a section written as a grid pattern (not as hits per bar) are not changeable in this first version. */
  private requireDrumBars(section: string): void {
    this.segment(section);
    const override = this.song.arrangement[section]!.overrides?.[DRUMS] as Override | undefined;
    if (override?.pattern !== undefined) {
      throw new Error(`the drums in ${section} are written as a pattern grid, not as hits per bar, and scripts cannot change those yet`);
    }
  }

  private drumHit(track: string, section: string, drum: LuaValue, bar: LuaValue, beat: LuaValue, on: boolean): void {
    const call = on ? 'hit' : 'unhit';
    this.requireDrumTrack(track, call);
    this.requireDrumBars(section);
    const { bars } = this.segment(section);
    const name = text(drum, `${call}: the drum`);
    const pitch = DRUM_PITCHES[name];
    if (pitch === undefined) throw new Error(`there is no drum called "${name}". The drums are: ${DRUM_NAMES.join(', ')}`);
    const barNumber = wholeNumber(bar, `bar (${section} has ${bars} bars)`, 1, bars);
    const b = this.checkBeat(beat, 'beat');
    if (!Number.isInteger((b - 1) * DRUM_STEPS_PER_BEAT)) {
      throw new Error(`drum hits sit on 32nd notes (every 1/8 beat): beat ${shown(b)} is between two of them`);
    }
    const bars_ = this.partBars(DRUMS, section);
    const notes = (bars_[barNumber - 1]!.notes ??= {});
    const k = this.keyFor(notes, keyOfBeat(b));
    const events = notes[k] ?? [];
    const at = events.findIndex((ev) => ev.type === 'note' && ev.note === pitch);
    if (on) {
      if (at >= 0) throw new Error(`there is already a ${name} at bar ${barNumber}, beat ${shown(b)} in ${section}`);
      events.push({ note: pitch, type: 'note' });
      notes[k] = events;
      this.switchOn(DRUMS, section);
    } else {
      if (at < 0) throw new Error(`there is no ${name} at bar ${barNumber}, beat ${shown(b)} in ${section} to take away`);
      events.splice(at, 1);
      if (events.length === 0) delete notes[k];
    }
  }

  /** Flat for the bridge: for each hit its drum name (nil for a pitch without a name), pitch, bar and beat. */
  private drumHits(track: string, section: string): LuaValue[] {
    this.requireDrumTrack(track, 'hits');
    this.requireDrumBars(section);
    const { bars } = this.segment(section);
    const out: LuaValue[] = [];
    this.writtenBars(DRUMS, section).slice(0, bars).forEach((bar, barIndex) => {
      const keys = Object.keys(bar.notes ?? {}).sort((a, b) => Number.parseFloat(a) - Number.parseFloat(b));
      for (const key of keys) {
        for (const ev of bar.notes![key]!) {
          if (ev.type !== 'note') throw new Error(`the drums in ${section} hold a ${ev.type} event, which is not a drum hit`);
          const pitch = typeof ev.note === 'number' ? ev.note : parseNoteString(String(ev.note)).midi;
          out.push(DRUM_BY_PITCH.get(pitch) ?? null, pitch, barIndex + 1, Number.parseFloat(key) + 1);
        }
      }
    });
    return out;
  }

  // --- mute -------------------------------------------------------------------------------------------------------

  private mute(track: string, section: string, muted: boolean): void {
    this.definition(track);
    this.segment(section);
    this.songEdit({ kind: 'setClipsMuted', track, segments: [section], muted });
  }

  // --- music helpers ----------------------------------------------------------------------------------------------

  private noteNumber(name: LuaValue): number {
    const n = text(name, 'note(name): the name');
    try {
      return parseNoteString(n).midi;
    } catch {
      throw new Error(`note("${n}"): a note name is a letter A to G, maybe # or b, and an octave, like "C4" (60), "F#3" or "Bb2"`);
    }
  }

  private chordNotes(symbol: LuaValue): number[] {
    const s = text(symbol, 'chord_notes(chord): the chord');
    let parsed;
    try {
      parsed = parseChord(s);
    } catch {
      throw new Error(`chord_notes("${s}"): a chord is a root note and a kind, like "C", "Am", "G7", "Cmaj7", "F#m7b5" or "G/B"`);
    }
    if (parsed.quality === 'unknown') throw new Error(`chord_notes("${s}"): this kind of chord is not known to chord_notes`);
    // From the root in octave 3 (Am7 gives 57, 60, 64, 67); a slash chord's bass note goes below the root.
    const notes = chordNotes(parsed, 3);
    if (parsed.bass === undefined) return notes;
    let bass = 48 + parsed.bass;
    if (bass >= notes[0]!) bass -= 12;
    return [bass, ...notes];
  }

  private scale(name: LuaValue): number[] {
    const s = text(name, 'scale(name): the name');
    let key;
    try {
      key = parseKey(s.replace(/\s+/g, ''));
    } catch {
      throw new Error(`scale("${s}"): name a key and major or minor, like "C major", "A minor" or "F# minor"`);
    }
    // One octave up from the key note in octave 4 (C major gives 60, 62, 64, 65, 67, 69, 71).
    const tonic = 60 + key.tonic;
    return scalePitchClasses(key).map((pc) => tonic + ((pc - key.tonic + 12) % 12));
  }

  private random(low: LuaValue, high: LuaValue): number {
    const lo = wholeNumber(low, 'random(low, high): low', -32768, 32767);
    const hi = wholeNumber(high, 'random(low, high): high', -32768, 32767);
    if (hi < lo) throw new Error(`random(low, high): high (${hi}) is smaller than low (${lo})`);
    this.randomUsed = true;
    return this.rng.int(lo, hi);
  }

  private rnd(x: LuaValue): number {
    if (typeof x !== 'number' || x <= 0) throw new Error(`rnd(x): x must be a number above 0, not ${describe(x)}`);
    this.randomUsed = true;
    // Below x, on the 1/65536 steps PICO-8 numbers have.
    return Math.floor(this.rng.next() * x * 65536) / 65536;
  }

  private seed(n: LuaValue): void {
    const s = wholeNumber(n, 'seed(n): n', -32768, 32767);
    this.rng = createRng(s);
    this.scriptSeeded = true;
  }
}

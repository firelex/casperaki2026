/**
 * Pure reducer for client-side song structure editing.
 *
 * The editor session holds the **original** generated Song (what the
 * brain returned, immutable) and a **working** Song that diverges as the
 * user applies edits. Every mutation:
 *
 *   1. produces a *candidate* Song via a pure transform,
 *   2. re-parses the candidate through `parseSong` so an edit that
 *      would invalidate the schema is rejected and reported, and
 *   3. pushes the previous `working` onto the undo stack on success.
 *
 * No backend persistence in this slice — the working Song lives entirely
 * in the editor session (see docs/54f-ui-structure-editing.md for the
 * deferred items). The reducer is the seam where a future
 * `POST /api/songs/:id/draft` endpoint hangs.
 */

// `parseSong` from the dedicated `/parse` subpath rather than the
// package barrel — the barrel re-exports `contentHash` from
// `canonical/hash`, which pulls in `node:crypto`. Vite then refuses to
// bundle the package for the browser even though parseSong itself is
// pure Zod. The subpath is declared in @casperaki/song-schema's
// `exports` field, so this is a supported entry point.
import { parseSong } from '@casperaki/song-schema/parse';
import { ACE_LAYER_KIND, ACE_MIX_TYPES, aceInstrumentOfTrack, RAP_TRACK } from '@casperaki/song-schema/ace-layer';
import { userAudioTracks, userAudioWindow } from '@casperaki/song-schema/user-audio';
import { withAdlibSections } from '@casperaki/song-schema/adlibs';

/** Where the rap's words live in the generator params (as @casperaki/arrangement's RAP_LYRICS_PARAM). */
const RAP_LYRICS_PARAM = 'rapLyrics';
import type {
  Arrangement,
  Segment,
  SegmentPayload,
  Song,
  SongStructure,
} from '@casperaki/song-schema';

const MAX_UNDO = 100;

/** All UI-driven song mutations + the undo/redo/revert controls. */
export type EditCommand =
  | { kind: 'duplicateSegment'; segmentName: string }
  | { kind: 'deleteSegment'; segmentName: string }
  | {
      kind: 'reorderSegment';
      segmentName: string;
      direction: 'left' | 'right';
    }
  | {
      /** Drag/drop reorder — move `segmentName` to absolute index
       *  `targetIndex` in `songStructure`. Indices outside [0, length)
       *  are clamped; a no-op move (target === current) is rejected so
       *  the dispatch path stays observable. */
      kind: 'moveSegment';
      segmentName: string;
      targetIndex: number;
    }
  | { kind: 'changeBarCount'; segmentName: string; delta: number; min?: number }
  | { kind: 'setBarCount'; segmentName: string; bars: number; min?: number }
  | { kind: 'renameSegment'; segmentName: string; newName: string }
  /**
   * Turn one drum hit on or off in the sections named, in every bar (the
   * engine plays a section's drums as one repeating bar). `step` is in 32nd
   * notes from the start of the bar (0..31); `pitch` the kit piece's note. With `bars` (1-based), only those bars of
   * each section change (Plan 2 Task 5: the drum grid's "this bar only").
   */
  | { kind: 'setDrumHit'; segments: string[]; pitch: number; step: number; on: boolean; bars?: number[] }
  /**
   * One cell of a section's drum end fill (`fills.Drums.patterns.patternEndOfSegment`: one bar of 32nd-note cells per
   * drum, played over the section's last bar), as the drum window's Fill view sets it (Plan 2 Task 6b). `pitch` names
   * the drum as the drum grid does; `step` is 0..31; `cell` is what the fill does there (FILL_CELLS). The fill is made
   * when the section has none; a cell set back to `none` everywhere takes the drum, then the fill, out again.
   */
  | { kind: 'setFillCell'; segment: string; pitch: number; step: number; cell: FillCell }
  /** Take a track out of every section and drop its instrument. */
  | { kind: 'removeTrack'; track: string }
  /** One track's part in the sections named (and their takes on the track): the clips there (owner 2026-12-13: one
   *  section, or every section of its kind, as one edit). */
  | { kind: 'removeClip'; track: string; segments: string[] }
  /** A generated track's clips in the sections named silenced or heard again (`mutes[track] = true` in the section;
   *  the engine adapter plays a muted lane as silent, the clip stays). Owner 2026-12-13. */
  | { kind: 'setClipsMuted'; track: string; segments: string[]; muted: boolean }
  /** A filter sweep or a volume fade over the sections named, on every track playing there except the singing
   *  (sectionEffectTracks); null takes the effect off. Owner 2026-12-13. */
  | { kind: 'setSectionEffect'; segments: string[]; effect: SectionEffect | null }
  /** A whole new working song, e.g. the brain's answer to a track edit
   *  (new sound, new pattern, added track). Undoable like any edit. */
  | { kind: 'replaceSong'; song: Song }
  | { kind: 'revertToOriginal' }
  | { kind: 'undo' }
  | { kind: 'redo' };

export type ValidationStatus =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string };

export interface EditState {
  readonly original: Song;
  readonly working: Song;
  /** Snapshots of `working` BEFORE each successful mutation, most recent
   *  last. `undo` pops from this stack. */
  readonly undoStack: readonly Song[];
  /** Snapshots produced by undo, ready to be re-applied via redo. */
  readonly redoStack: readonly Song[];
  /** True iff `working` canonicalises to different bytes than `original`. */
  readonly dirty: boolean;
  /** Schema validation of the current `working`. Mutations that would
   *  invalidate the song are rejected; this never reflects an
   *  invalid `working` — it's the *last* validation outcome. */
  readonly validation: ValidationStatus;
  /** True when any local render artifact no longer matches the working
   *  Song. The brain has no render-by-Song endpoint yet, so today this
   *  collapses to `dirty`: the moment the user edits, the rendered WAV
   *  is stale by definition. */
  readonly renderStale: boolean;
  /** Last command error (validation failure, out-of-bounds, …) — used
   *  by the UI to surface a toast/banner. Cleared on the next
   *  successful command. */
  readonly lastError: string | undefined;
}

export function initEditState(song: Song): EditState {
  return {
    original: song,
    working: song,
    undoStack: [],
    redoStack: [],
    dirty: false,
    validation: { ok: true },
    renderStale: false,
    lastError: undefined,
  };
}

export function canUndo(state: EditState): boolean {
  return state.undoStack.length > 0;
}

export function canRedo(state: EditState): boolean {
  return state.redoStack.length > 0;
}

export function applyCommand(state: EditState, command: EditCommand): EditState {
  switch (command.kind) {
    case 'undo':
      return undo(state);
    case 'redo':
      return redo(state);
    case 'revertToOriginal':
      return revertToOriginal(state);
    default:
      return applyMutation(state, command);
  }
}

function applyMutation(state: EditState, command: EditCommand): EditState {
  let candidate: Song;
  try {
    candidate = mutate(state.working, command);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ...state, lastError: message };
  }
  const validation = validate(candidate);
  if (!validation.ok) {
    return { ...state, validation, lastError: validation.error };
  }
  const dirty = !sameSong(candidate, state.original);
  return {
    ...state,
    working: candidate,
    undoStack: pushBounded(state.undoStack, state.working),
    redoStack: [],
    dirty,
    validation: { ok: true },
    renderStale: dirty,
    lastError: undefined,
  };
}

function undo(state: EditState): EditState {
  if (state.undoStack.length === 0) return state;
  const previous = state.undoStack[state.undoStack.length - 1]!;
  const dirty = !sameSong(previous, state.original);
  return {
    ...state,
    working: previous,
    undoStack: state.undoStack.slice(0, -1),
    redoStack: [...state.redoStack, state.working],
    dirty,
    validation: { ok: true },
    renderStale: dirty,
    lastError: undefined,
  };
}

function redo(state: EditState): EditState {
  if (state.redoStack.length === 0) return state;
  const next = state.redoStack[state.redoStack.length - 1]!;
  const dirty = !sameSong(next, state.original);
  return {
    ...state,
    working: next,
    undoStack: pushBounded(state.undoStack, state.working),
    redoStack: state.redoStack.slice(0, -1),
    dirty,
    validation: { ok: true },
    renderStale: dirty,
    lastError: undefined,
  };
}

function revertToOriginal(state: EditState): EditState {
  if (sameSong(state.working, state.original)) return state;
  return {
    ...state,
    working: state.original,
    undoStack: pushBounded(state.undoStack, state.working),
    redoStack: [],
    dirty: false,
    validation: { ok: true },
    renderStale: false,
    lastError: undefined,
  };
}

function pushBounded(stack: readonly Song[], value: Song): readonly Song[] {
  const next = [...stack, value];
  return next.length > MAX_UNDO ? next.slice(next.length - MAX_UNDO) : next;
}

function validate(candidate: Song): ValidationStatus {
  try {
    parseSong(candidate);
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}

/** Reference-equality dirty check. Every mutation produces a new Song
 *  object; `undo`/`redo` restore the *exact* previous references, and
 *  `revertToOriginal` assigns `working = original` directly. So
 *  reference equality is correct in every reachable state — and it's
 *  free, which `canonicalStringifySong` (a `node:crypto` neighbour
 *  in the schema barrel) is not when bundled for the browser. */
function sameSong(a: Song, b: Song): boolean {
  return a === b;
}

// --- mutations ----------------------------------------------------------

function mutate(song: Song, command: EditCommand): Song {
  switch (command.kind) {
    case 'duplicateSegment':
      return duplicateSegment(song, command.segmentName);
    case 'deleteSegment':
      return deleteSegment(song, command.segmentName);
    case 'reorderSegment':
      return reorderSegment(song, command.segmentName, command.direction);
    case 'moveSegment':
      return moveSegment(song, command.segmentName, command.targetIndex);
    case 'changeBarCount':
      return changeBarCount(
        song,
        command.segmentName,
        command.delta,
        command.min ?? 1,
      );
    case 'setBarCount': {
      const idx = findSegmentIndex(song, command.segmentName);
      const current = song.songStructure[idx]!.bars.length;
      const delta = command.bars - current;
      if (delta === 0) {
        throw new Error('setBarCount: bar count is unchanged — no-op');
      }
      return changeBarCount(
        song,
        command.segmentName,
        delta,
        command.min ?? 1,
      );
    }
    case 'renameSegment':
      return renameSegment(song, command.segmentName, command.newName);
    case 'removeTrack':
      return removeTrack(song, command.track);
    case 'removeClip':
      if (command.segments.length === 0) throw new Error('removeClip: no sections named');
      return command.segments.reduce((s, segment) => removeClip(s, command.track, segment), song);
    case 'setClipsMuted':
      return setClipsMuted(song, command.track, command.segments, command.muted);
    case 'setSectionEffect':
      if (command.segments.length === 0) throw new Error('setSectionEffect: no sections named');
      return command.segments.reduce((s, segment) => setSectionEffect(s, segment, command.effect), song);
    case 'setDrumHit':
      return setDrumHit(song, command.segments, command.pitch, command.step, command.on, command.bars);
    case 'setFillCell':
      return setFillCell(song, command.segment, command.pitch, command.step, command.cell);
    case 'replaceSong':
      return command.song;
    default:
      throw new Error(`unreachable mutation kind ${(command as { kind: string }).kind}`);
  }
}

// --- section effects (owner 2026-12-13: "a low-pass filter sweep, volume in/out ... the user can't add/remove them") --

/** The effects a section can have on all its tracks, as the generator's tags (the engine adapter expands each into a
 *  filter or volume curve over the section): a low-pass filter opening from 100, 300, 700 or 1000 Hz to fully open,
 *  or a fade in or out. */
export const SECTION_EFFECTS = ['lowPassFilter100SweepUp', 'lowPassFilter300SweepUp', 'lowPassFilter700SweepUp', 'lowPassFilter1000SweepUp', 'fadeIn', 'fadeOut'] as const;
export type SectionEffect = (typeof SECTION_EFFECTS)[number];

const VOCAL_GROUP = 'Vocal';

/** The tracks a section effect goes on: the generated instruments playing in the section, the AI layers sung or
 *  played there and the uploaded tracks sounding there, never a vocal one (the generator leaves the singing out too). */
export function sectionEffectTracks(song: Song, segment: string): string[] {
  const idx = findSegmentIndex(song, segment);
  const payload = song.arrangement[segment];
  if (!payload) throw new Error(`segment '${segment}' has no arrangement`);
  const vocal = new Set(song.instrumentDefinitions.filter((d) => d.instrumentGroup === VOCAL_GROUP).map((d) => d.name));
  const tracks = Object.entries(payload.instruments ?? {}).filter(([name, on]) => on && !vocal.has(name)).map(([name]) => name);
  const add = (name: string) => {
    if (!tracks.includes(name)) tracks.push(name);
  };
  for (const a of song.aiArtifacts) {
    const at = a.attachedTo as { scope?: string; segment?: string; instrument?: string };
    if (a.kind !== ACE_LAYER_KIND || at.scope !== 'segment' || at.segment !== segment || at.instrument === undefined) continue;
    const instrument = aceInstrumentOfTrack(at.instrument);
    if (instrument === undefined) throw new Error(`The AI track "${at.instrument}" has no instrument the app knows`);
    if (!ACE_MIX_TYPES[instrument].startsWith('vocals')) add(at.instrument);
  }
  const secPerBeat = 60 / song.bpm;
  const startSec = song.songStructure.slice(0, idx).reduce((n, s) => n + s.bars.length * 4, 0) * secPerBeat;
  const endSec = startSec + song.songStructure[idx]!.bars.length * 4 * secPerBeat;
  for (const a of userAudioTracks(song)) {
    if (a.attachedTo.group === 'vocals') continue;
    const w = userAudioWindow(a);
    if (w.startSec < endSec && w.startSec + w.lengthSec > startSec) add(a.attachedTo.instrument);
  }
  return tracks;
}

/** The effect a section has: the tag on its tracks (the first one found), or undefined. */
export function sectionEffectOf(song: Song, segment: string): string | undefined {
  const sp = song.arrangement[segment]?.signalProcessors ?? {};
  return Object.values(sp).map((b) => b.type).find((t): t is string => typeof t === 'string' && t.length > 0);
}

/** The section's effect (every tag there, the drums' break filter too) replaced by `effect` on sectionEffectTracks,
 *  or removed (null). Other curves on a track (a sidechain pump's volume) stay. */
function setSectionEffect(song: Song, segment: string, effect: SectionEffect | null): Song {
  const payload = song.arrangement[segment];
  if (!payload) throw new Error(`segment '${segment}' has no arrangement`);
  const sp: SegmentPayload['signalProcessors'] = {};
  for (const [track, block] of Object.entries(payload.signalProcessors ?? {})) {
    const { type: _type, ...rest } = block;
    if (Object.keys(rest).length > 0) sp[track] = rest;
  }
  if (effect !== null) for (const track of sectionEffectTracks(song, segment)) sp[track] = { ...sp[track], type: effect };
  return { ...song, arrangement: { ...song.arrangement, [segment]: { ...payload, signalProcessors: sp } } };
}

function findSegmentIndex(song: Song, name: string): number {
  const idx = song.songStructure.findIndex((s) => s.name === name);
  if (idx < 0) throw new Error(`segment '${name}' not found in songStructure`);
  return idx;
}

const DRUMS = 'Drums';
const STEPS_PER_BAR = 32;

/** Beat key as the generator writes it: "1.0", "0.5", "2.25", "0.125". */
export function beatKey(beat: number): string {
  return Number.isInteger(beat) ? beat.toFixed(1) : String(beat);
}

function setDrumHit(song: Song, segments: readonly string[], pitch: number, step: number, on: boolean, only?: readonly number[]): Song {
  if (!Number.isInteger(step) || step < 0 || step >= STEPS_PER_BAR) throw new Error(`drum step ${step} is outside 0..31`);
  if (segments.length === 0) throw new Error('setDrumHit: no sections given');
  if (only !== undefined && only.length === 0) throw new Error('setDrumHit: no bars given');
  const beat = step / 8;
  const arrangement: Arrangement = { ...song.arrangement };
  let changed = false;
  for (const name of segments) {
    const seg = song.songStructure.find((x) => x.name === name);
    if (!seg) throw new Error(`segment '${name}' not found in songStructure`);
    const payload = song.arrangement[name];
    if (!payload) throw new Error(`segment '${name}' has no arrangement`);
    const barCount = seg.lengthInBars ?? seg.bars.length;
    const existing = payload.overrides?.[DRUMS];
    if (only !== undefined) {
      const outside = only.filter((b) => !Number.isInteger(b) || b < 1 || b > barCount);
      if (outside.length > 0) throw new Error(`setDrumHit: ${name} has ${barCount} bars, so it has no bar ${outside.join(', ')}`);
    }
    const bars = Array.from({ length: barCount }, (_, i) => cloneDeep(existing?.bars?.[i] ?? { notes: {} }));
    for (const [i, bar] of bars.entries()) {
      if (only !== undefined && !only.includes(i + 1)) continue;
      const notes = { ...(bar.notes ?? {}) } as Record<string, Array<{ type: string; note?: unknown }>>;
      const key = Object.keys(notes).find((k) => Math.abs(Number.parseFloat(k) - beat) < 1e-6) ?? beatKey(beat);
      const events = [...(notes[key] ?? [])];
      const at = events.findIndex((ev) => ev.type === 'note' && ev.note === pitch);
      if (on && at < 0) {
        events.push({ note: pitch, type: 'note' });
        changed = true;
      } else if (!on && at >= 0) {
        events.splice(at, 1);
        changed = true;
      }
      if (events.length) notes[key] = events;
      else delete notes[key];
      (bar as { notes: unknown }).notes = notes;
    }
    arrangement[name] = {
      ...payload,
      instruments: { ...payload.instruments, [DRUMS]: true },
      overrides: { ...payload.overrides, [DRUMS]: { ...(existing ?? {}), bars } },
    };
  }
  if (!changed) throw new Error('setDrumHit: nothing to change');
  return { ...song, arrangement };
}

/** What a drum fill does at one 32nd step, in words, and the character the song stores for it (the generator's fill
 *  grids, arrangement-polish/fills.ts): a hit, an accented (full-velocity) hit, a soft (ghost) hit, silence (the drum's
 *  own bar is muted there), or nothing (the drum's own bar plays). */
export const FILL_CELLS = { hit: 'x', accent: 'a', soft: 'g', silent: '0', none: '-' } as const;
export type FillCell = keyof typeof FILL_CELLS;
/** The cell a stored fill character is (undefined for one the fill editor does not know). */
export function fillCellOf(ch: string): FillCell | undefined {
  return (Object.keys(FILL_CELLS) as FillCell[]).find((k) => FILL_CELLS[k] === ch);
}
/** The fill slot a section's end fill is stored under. */
export const END_FILL_SLOT = 'patternEndOfSegment';
/** The drum parts by name and the note each plays (the engine adapter's DRUM_MIDI, General MIDI; the pedal hi-hat
 *  shares its note with the second closed hi-hat and is not played). The one table the assistant's tools, the producer's
 *  click paths and its route planner name drums by. */
export const DRUM_PITCH: Readonly<Record<string, number>> = {
  bassDrum1: 36, bassDrum2: 35, snareDrum1: 38, snareDrum2: 40, clap: 39, snap: 31,
  hiHatClosed1: 42, hiHatClosed2: 44, hiHatOpen: 46, ride: 51, crash1: 49, crash2: 57,
  shaker: 70, tom1: 50, tom2: 47, tom3: 43,
};
/** The drum part a note plays (DRUM_PITCH the other way round): the lanes a fill names. */
export const FILL_DRUM_BY_PITCH: Readonly<Record<number, string>> = Object.fromEntries(Object.entries(DRUM_PITCH).map(([name, pitch]) => [pitch, name]));

function setFillCell(song: Song, segment: string, pitch: number, step: number, cell: FillCell): Song {
  if (!song.songStructure.some((x) => x.name === segment)) throw new Error(`segment '${segment}' not found in songStructure`);
  const payload = song.arrangement[segment];
  if (!payload) throw new Error(`segment '${segment}' has no arrangement`);
  if (payload.instruments?.[DRUMS] !== true) throw new Error(`setFillCell: the drums do not play in ${segment}`);
  const drum = FILL_DRUM_BY_PITCH[pitch];
  if (drum === undefined) throw new Error(`setFillCell: the kit has no drum at note ${pitch}`);
  if (!Number.isInteger(step) || step < 0 || step >= STEPS_PER_BAR) throw new Error(`setFillCell: a fill has steps 0..31, not step ${step}`);
  const ch = FILL_CELLS[cell];
  if (ch === undefined) throw new Error(`setFillCell: "${String(cell)}" is not a fill cell (${Object.keys(FILL_CELLS).join(', ')})`);
  const block = payload.fills?.[DRUMS];
  const patterns = { ...(block?.patterns ?? {}) };
  const lanes = { ...(patterns[END_FILL_SLOT] ?? {}) };
  const was = lanes[drum] ?? '-'.repeat(STEPS_PER_BAR);
  if (was.length !== STEPS_PER_BAR) throw new Error(`setFillCell: ${segment}'s end fill for ${drum} has ${was.length} cells, not ${STEPS_PER_BAR}`);
  if (was[step] === ch) throw new Error(`setFillCell: nothing to change (${drum} at step ${step} of ${segment}'s end fill is ${cell} already)`);
  const now = was.slice(0, step) + ch + was.slice(step + 1);
  if (/^-+$/u.test(now)) delete lanes[drum];
  else lanes[drum] = now;
  if (Object.keys(lanes).length > 0) patterns[END_FILL_SLOT] = lanes;
  else delete patterns[END_FILL_SLOT];
  const fills = { ...(payload.fills ?? {}) };
  if (Object.keys(patterns).length > 0) fills[DRUMS] = { ...(block ?? { reset: false }), patterns };
  else delete fills[DRUMS];
  return { ...song, arrangement: { ...song.arrangement, [segment]: { ...payload, fills } } };
}

const TRACK_KEYED = ['instruments', 'overrides', 'fills', 'mutes', 'signalProcessors'] as const;

function removeTrack(song: Song, track: string): Song {
  let found = song.instrumentDefinitions.some((d) => d.name === track);
  const arrangement: Arrangement = {};
  for (const [seg, payload] of Object.entries(song.arrangement)) {
    const next: SegmentPayload = { ...payload };
    for (const field of TRACK_KEYED) {
      const map = payload[field] as Record<string, unknown> | undefined;
      if (map && track in map) {
        found = true;
        const copy = { ...map };
        delete copy[track];
        (next as Record<string, unknown>)[field] = copy;
      }
    }
    arrangement[seg] = next;
  }
  // Audio clips on the track (sung takes, ad-libs, ACE layers, an uploaded track's audio) go with it.
  const onTrack = (a: Song['aiArtifacts'][number]) => a.attachedTo.scope !== 'song' && a.attachedTo.instrument === track;
  if (song.aiArtifacts.some(onTrack)) found = true;
  // The Rap track shows the rap's words before anything is rapped (docs/superpowers/specs/
  // 2026-11-28-rap-like-singing-design.md): removing it removes them too.
  const block = song.generator?.params as { params?: Record<string, unknown> } | undefined;
  const rapWords = track === RAP_TRACK && block?.params?.[RAP_LYRICS_PARAM] !== undefined;
  if (rapWords) found = true;
  if (!found) throw new Error(`track '${track}' is not in this song`);
  const generator = rapWords
    ? (() => {
        const { [RAP_LYRICS_PARAM]: _gone, ...inner } = block!.params!;
        return { ...song.generator!, params: { ...(song.generator!.params as Record<string, unknown>), params: inner } };
      })()
    : song.generator;
  return {
    ...song,
    ...(generator ? { generator } : {}),
    arrangement,
    instrumentDefinitions: song.instrumentDefinitions.filter((d) => d.name !== track),
    aiArtifacts: song.aiArtifacts.filter((a) => !onTrack(a)),
    ...(song.trackOrder ? { trackOrder: song.trackOrder.filter((n) => n !== track) } : {}),
  };
}

function removeClip(song: Song, track: string, segment: string): Song {
  const payload = song.arrangement[segment];
  if (!payload) throw new Error(`section '${segment}' is not in this song`);
  let found = false;
  const next: SegmentPayload = { ...payload };
  for (const field of TRACK_KEYED) {
    const map = payload[field] as Record<string, unknown> | undefined;
    if (map && track in map) {
      found = true;
      const copy = { ...map };
      delete copy[track];
      (next as Record<string, unknown>)[field] = copy;
    }
  }
  const here = (a: Song['aiArtifacts'][number]) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === segment && a.attachedTo.instrument === track;
  if (song.aiArtifacts.some(here)) found = true;
  if (!found) throw new Error(`track '${track}' has nothing in section '${segment}'`);
  return { ...song, arrangement: { ...song.arrangement, [segment]: next }, aiArtifacts: song.aiArtifacts.filter((a) => !here(a)) };
}

function setClipsMuted(song: Song, track: string, segments: readonly string[], muted: boolean): Song {
  if (segments.length === 0) throw new Error('setClipsMuted: no sections named');
  const arrangement = { ...song.arrangement };
  for (const segment of segments) {
    const payload = arrangement[segment];
    if (!payload) throw new Error(`section '${segment}' is not in this song`);
    if (payload.overrides?.[track] === undefined && payload.instruments?.[track] !== true) throw new Error(`track '${track}' has no clip in section '${segment}'`);
    const mutes = { ...(payload.mutes ?? {}) } as Record<string, unknown>;
    if (muted) mutes[track] = true;
    else delete mutes[track];
    arrangement[segment] = { ...payload, mutes };
  }
  return { ...song, arrangement };
}

/** Whether `track`'s clip in a section is muted (setClipsMuted). */
export function clipMuted(payload: SegmentPayload | undefined, track: string): boolean {
  return (payload?.mutes as Record<string, unknown> | undefined)?.[track] === true;
}

function duplicateSegment(song: Song, name: string): Song {
  const idx = findSegmentIndex(song, name);
  const original = song.songStructure[idx]!;
  const taken = new Set(song.songStructure.map((s) => s.name));
  const newName = nextUniqueSegmentName(name, taken);
  const duplicate: Segment = {
    ...cloneDeep(original),
    name: newName,
  };
  const newStructure: SongStructure = [
    ...song.songStructure.slice(0, idx + 1),
    duplicate,
    ...song.songStructure.slice(idx + 1),
  ];
  const newArrangement: Arrangement = { ...song.arrangement };
  const payload = song.arrangement[name];
  if (payload) {
    newArrangement[newName] = cloneDeep(payload);
  }
  return { ...song, songStructure: newStructure, arrangement: newArrangement };
}

function deleteSegment(song: Song, name: string): Song {
  if (song.songStructure.length <= 1) {
    throw new Error('cannot delete the last remaining segment');
  }
  const idx = findSegmentIndex(song, name);
  const newStructure = song.songStructure.filter((_, i) => i !== idx);
  const newArrangement = { ...song.arrangement };
  delete newArrangement[name];
  const newAiArtifacts = (song.aiArtifacts ?? []).filter(
    (a) => a.attachedTo.scope !== 'segment' || a.attachedTo.segment !== name,
  );
  // its ad-libs (the sections they were written for) lose it too
  return withAdlibSections({ ...song, songStructure: newStructure, arrangement: newArrangement, aiArtifacts: newAiArtifacts }, (xs) => xs.filter((x) => x !== name));
}

function reorderSegment(song: Song, name: string, direction: 'left' | 'right'): Song {
  const idx = findSegmentIndex(song, name);
  const target = direction === 'left' ? idx - 1 : idx + 1;
  if (target < 0 || target >= song.songStructure.length) {
    throw new Error(`cannot move segment '${name}' ${direction}: already at the boundary`);
  }
  const next = [...song.songStructure];
  const [moved] = next.splice(idx, 1);
  next.splice(target, 0, moved!);
  return { ...song, songStructure: next };
}

function moveSegment(song: Song, name: string, targetIndex: number): Song {
  const idx = findSegmentIndex(song, name);
  const length = song.songStructure.length;
  const clamped = Math.max(0, Math.min(length - 1, Math.floor(targetIndex)));
  if (clamped === idx) {
    throw new Error(`moveSegment: '${name}' is already at index ${clamped} — no-op`);
  }
  const next = [...song.songStructure];
  const [moved] = next.splice(idx, 1);
  next.splice(clamped, 0, moved!);
  return { ...song, songStructure: next };
}

function changeBarCount(song: Song, name: string, delta: number, min: number): Song {
  if (delta === 0) throw new Error('changeBarCount: delta is zero — no-op');
  const idx = findSegmentIndex(song, name);
  const segment = song.songStructure[idx]!;
  const currentBars = segment.bars.length;
  const nextBars = currentBars + delta;
  if (nextBars < min) {
    throw new Error(
      `cannot change bar count of '${name}' to ${nextBars} — minimum is ${min}`,
    );
  }
  let newBars = segment.bars;
  if (delta > 0) {
    // Pad by repeating the last bar so the chord progression keeps its
    // shape. If the segment is empty, fall back to an empty-chord bar
    // (still parseSong-valid: `chords: []` passes the structure schema).
    const template = segment.bars[currentBars - 1] ?? { chords: [] };
    const padding: SongStructure[number]['bars'] = [];
    for (let i = 0; i < delta; i++) padding.push(cloneDeep(template));
    newBars = [...segment.bars, ...padding];
  } else {
    newBars = segment.bars.slice(0, nextBars);
  }
  const newSegment: Segment = {
    ...segment,
    bars: newBars,
    ...(segment.lengthInBars !== undefined ? { lengthInBars: nextBars } : {}),
  };
  const newStructure = [...song.songStructure];
  newStructure[idx] = newSegment;
  return { ...song, songStructure: newStructure };
}

function renameSegment(song: Song, name: string, newName: string): Song {
  if (!newName.trim()) throw new Error('new segment name cannot be empty');
  if (newName === name) throw new Error('rename: new name is identical to the old name');
  if (song.songStructure.some((s) => s.name === newName)) {
    throw new Error(`segment '${newName}' already exists`);
  }
  const idx = findSegmentIndex(song, name);
  const newStructure = [...song.songStructure];
  newStructure[idx] = { ...newStructure[idx]!, name: newName };
  const newArrangement: Arrangement = {};
  for (const [key, value] of Object.entries(song.arrangement)) {
    newArrangement[key === name ? newName : key] = value as SegmentPayload;
  }
  // aiArtifacts may reference the segment by name (`attachedTo.segment`).
  // Update those refs in lockstep so semantic validation stays green.
  const newAiArtifacts = (song.aiArtifacts ?? []).map((a) => {
    if (a.attachedTo.scope === 'segment' && a.attachedTo.segment === name) {
      return { ...a, attachedTo: { ...a.attachedTo, segment: newName } };
    }
    return a;
  });
  // the ad-libs written for it keep it, under its new name
  return withAdlibSections({ ...song, songStructure: newStructure, arrangement: newArrangement, aiArtifacts: newAiArtifacts }, (xs) => xs.map((x) => (x === name ? newName : x)));
}

/** Append the next available numeric suffix to produce a unique
 *  segment name. e.g. `chorus1` → `chorus2`, `intro` → `intro2`. */
export function nextUniqueSegmentName(base: string, taken: Set<string>): string {
  const match = base.match(/^(.+?)(\d+)$/u);
  const prefix = match ? match[1]! : base;
  const start = match ? parseInt(match[2]!, 10) + 1 : 2;
  for (let n = start; n < 10_000; n++) {
    const candidate = `${prefix}${n}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new Error(`could not generate unique segment name based on '${base}'`);
}

function cloneDeep<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';

import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@teamsuzie/ui';
import type { PlaceMoment } from '@casperaki/song-schema/vocal-fx-moments';
import { FILL_CELLS, fillCellOf, FILL_DRUM_BY_PITCH, type FillCell } from '@casperaki/song-edit';
import type { DrumKitRow } from '../../api/tracks';
import { BEATS_PER_BAR, DRUM_KIT, DRUM_ROLE_BY_PITCH, drumName, midiName, type SeqClip, type SeqNote, type SeqSection, type SeqTrack } from '../sequencerModel';
import { resolveColor, SILENT_CLIP_COLOR } from './layout';
import { resingMenu, type LineRange, type ResingItem, type SectionLines } from '../singing';
import { asSungView, type AsSung } from '../../api/asSung';
import { beginRangeDrag, DRAG_THRESHOLD, type BarRange } from './rangeDrag';
import { gridStep, snapBeat, type Note } from './noteEntry';
import { differText, editTargets, keyboardStatusText, leadNotesOf, seqNotesOf, useLeadEntry, type KeyPiano, type LeadRecorder } from './useLeadEntry';
import { ExportMenu, type ExportItem } from '../../export/ExportMenu';
import { Score } from './Score';
import { noteAtBeat, useLyricEdit, type LyricEdit } from './lyricEdit';
import { stepInKey } from './notation';
import { useNoteView } from './noteView';
import { LearnView } from './LearnView';
import { FretboardLearnView, GuitarChordChart } from './FretboardLearnView';
import { DrumLearnView, DrumScore } from './DrumLearnView';
import { useMetronome } from './metronome';
import { PracticeControls } from './PracticeControls';
import { livePlayer, patternPlayer } from '../../audio/livePlayer';
import { playsAlone, useScaleOnly } from './soloPlay';
import { chordTargets, melodyFingerprint, useChordProposal, type SetSectionChords } from './chordProposal';
import { ChordProposalButtons, ChordProposalStrip, SectionChordLane, sectionChordMarks } from './ChordLane';
import { usePlayClock } from './playClock';
import { SelectionOverlay } from './Selection';
import { inSelection, notesForMenu, planMessage, type AddEffectMenu, type PlacePlan } from './vocalFxPlace';
import { clearPianoRollAim, setPianoRollAim } from '../../producer/bridge';

/** Default row heights; vertical zoom scales them. */
export const DRUM_ROW_BASE = 26;
export const KEY_ROW_BASE = 12;
const LABEL_W = 184;
/** The upbeat bar before a section (owner 2026-12-13): the last bar of what comes before, shown greyed. */
const LEAD_IN_BEATS = 4;

/** The track's notes in the bar before beat `startBeat` (absolute beats), from that bar's start; undefined at the
 *  song's start (no bar before). */
export function leadInNotes(clips: readonly { readonly notes: readonly SeqNote[] }[], startBeat: number): SeqNote[] | undefined {
  if (startBeat < LEAD_IN_BEATS - 1e-6) return undefined;
  const from = startBeat - LEAD_IN_BEATS;
  return clips
    .flatMap((c) => c.notes)
    .filter((n) => n.pitch !== null && n.start >= from - 1e-6 && n.start < startBeat - 1e-6)
    .map((n) => ({ ...n, start: n.start - from, length: Math.min(n.length, startBeat - n.start) }));
}
const MIN_PX_PER_BEAT = 6;
const MAX_PX_PER_BEAT = 480;
const MIN_V_ZOOM = 0.5;
const MAX_V_ZOOM = 3;
/** How fast a pinch zooms: a wheel step of 100 (a mouse notch) is a factor of e^(-1). */
const PINCH_SPEED = 0.01;

/** The width of a beat after a pinch by `factor`, within the zoom's limits. */
export function pinchZoomed(pxPerBeat: number, factor: number): number {
  if (!Number.isFinite(factor) || factor <= 0) throw new Error(`pinch zoom: bad factor ${factor}`);
  return Math.min(MAX_PX_PER_BEAT, Math.max(MIN_PX_PER_BEAT, pxPerBeat * factor));
}
/** Grid choices: notes per bar, as on a DAW's grid menu. */
const GRIDS = [4, 8, 16, 32] as const;
type Grid = (typeof GRIDS)[number];
/** Which part of a lead note a drag takes: the whole note (moved in time), or its start or end edge (its length). */
export type NoteGrip = 'move' | 'start' | 'end';

/** How far a lead note dragged `dragged` beats moves its start (`move`, `start`) or its end (`end`), on the grid of
 *  `step` beats. It may run into a neighbour, which the brain shortens to fit (owner 2026-12-12), but leaves it at least a
 *  step; it stays in the section and keeps at least a step itself. */
export function noteTimeShift(notes: readonly { readonly start: number; readonly length: number }[], i: number, dragged: number, grip: NoteGrip, step: number, sectionBeats: number, pickupBeats = 0): number {
  const n = notes[i];
  if (!n) throw new Error(`move a note: there is no note ${i}`);
  const prev = notes[i - 1];
  const next = notes[i + 1];
  // the first note may go back into the bar before the section (a pickup, `pickupBeats`)
  const earliest = prev ? prev.start + step : 0 - pickupBeats;
  const latest = next ? next.start + next.length - step : sectionBeats;
  const end = n.start + n.length;
  const snapped = Math.round(dragged / step) * step;
  if (grip === 'end') return Math.min(latest, Math.max(n.start + step, end + snapped)) - end;
  if (grip === 'start') return Math.min(end - step, Math.max(earliest, n.start + snapped)) - n.start;
  return Math.min(latest - end, Math.max(earliest - n.start, snapped));
}

/** The notes a selection (beats from the section start) takes (inSelection: their middle is in it), in order (owner
 *  2026-12-12: select several notes and move them). */
export function notesInSelection(notes: readonly { readonly start: number; readonly length: number }[], sel: { readonly start: number; readonly end: number } | undefined): number[] {
  return notes.flatMap((n, i) => (inSelection(n, sel) ? [i] : []));
}

/** How far a run of lead notes (indices `first` to `last`) dragged `dragged` beats moves, on the grid of `step` beats:
 *  as noteTimeShift for one note, the notes before and after the run keep at least a step, and it stays in the section. */
export function groupTimeShift(notes: readonly { readonly start: number; readonly length: number }[], first: number, last: number, dragged: number, step: number, sectionBeats: number, pickupBeats = 0): number {
  const a = notes[first];
  const b = notes[last];
  if (!a || !b || last < first) throw new Error(`move notes: there are no notes ${first} to ${last}`);
  const prev = notes[first - 1];
  const next = notes[last + 1];
  const earliest = prev ? prev.start + step : 0 - pickupBeats;
  const latest = next ? next.start + next.length - step : sectionBeats;
  const snapped = Math.round(dragged / step) * step;
  return Math.min(latest - (b.start + b.length), Math.max(earliest - a.start, snapped));
}

/** The pitch a lead note is being dragged to (up or down), or a note being drawn is on; undefined otherwise. A released
 *  drag or drawing held until the edit comes back (`held`) marks nothing. */
export function dragTargetPitch(
  notes: readonly { readonly pitch?: number | null }[],
  drag: { readonly i: number; readonly axis?: 'pitch' | 'time'; readonly rows: number; readonly held?: string } | undefined,
  drawn: { readonly pitch: number; readonly held?: string } | undefined,
): number | undefined {
  if (drawn !== undefined && drawn.held === undefined) return drawn.pitch;
  if (drag === undefined || drag.held !== undefined || drag.axis !== 'pitch') return undefined;
  const pitch = notes[drag.i]?.pitch;
  if (pitch === undefined || pitch === null) throw new Error(`dragTargetPitch: the dragged note ${drag.i} has no pitch`);
  return pitch + drag.rows;
}

/** A press this close to a lead note's start or end edge drags its length (pixels). */
const EDGE_PX = 5;
/** A drag this long decides whether a lead note moves in pitch or in time (pixels). */
const AXIS_PX = 4;
/** The highest MIDI note: a melodic part's roll has a row for every note from 0 to this (fullRange). */
const MIDI_TOP = 127;
/** Drum hits are stored on a 32nd-note grid: 8 steps per beat, 32 per bar. */
const STEPS_PER_BEAT_32 = 8;

export type DrumScope = 'this' | 'all';

/**
 * A closer look at one track in one section (double-click a clip). Drums get
 * an editable step grid of the bar the engine repeats through the section;
 * click a cell to add or remove a hit, in this section or in every section
 * of the same kind. Everything with pitches gets a piano roll (view only).
 * Zoom and grid resolution are adjustable for both.
 */
export function ClipDetail({
  track,
  clip,
  section,
  sameKind,
  previewBeat,
  follow,
  onFollow,
  onClose,
  onNewPattern,
  onChangeSound,
  onSetDrumHit,
  previewPlaying,
  onLearnChange,
  learnKind = 'piano',
  songBpm,
  practiceBpm,
  onPracticeBpm,
  onPlay,
  onPause,
  solo,
  onSolo,
  onTakeChange,
  editable,
  soundChangeable,
  busy,
  editError,
  engineNotes,
  soundName,
  songKey,
  bpm,
  exportItems,
  drumKit,
  onDrumSound,
  fill,
  notesFromSong,
  pianoName,
  onEditLyrics,
  onSetLeadPitch,
  onSetLeadTiming,
  onAddLeadNote,
  noteLevels,
  onMoveLeadNotes,
  onSetLeadMelody,
  part,
  partReadOnly,
  lead,
  vocalFx,
  asSung,
  resing,
}: {
  track: SeqTrack;
  clip: SeqClip;
  section: SeqSection;
  /** Names of every section of the same kind (this one included), in song order. */
  sameKind: readonly string[];
  /** The preview's playhead in beats from the section start, while it is loaded. */
  previewBeat: number | undefined;
  /** Follow playhead, shared with the track view (owner 2026-12-13): the piano roll and the score keep the playing in view. */
  follow: boolean;
  onFollow(on: boolean): void;
  onClose(): void;
  onNewPattern(): void;
  onChangeSound(): void;
  /** Add or remove a drum hit (step in 32nds of the bar) in the sections named: in every bar, or in `bars` only
   *  (1-based; the bar choice, Plan 2 Task 5). */
  onSetDrumHit(segments: string[], pitch: number, step: number, on: boolean, bars?: number[]): void;
  /** Whether this window's Play is looping. */
  previewPlaying: boolean;
  /** Learn opened or closed (an instrument's part then plays on the concert grand). */
  onLearnChange(on: boolean): void;
  /** Loop beats `fromBeat`–`toBeat` of the pattern shown (played on its own); `resume`: on from where it was paused. */
  onPlay(fromBeat: number, toBeat: number, resume?: boolean): void;
  /** How the part is learnt: on the piano, or on a guitar's or a bass's fretboard (by its sound). */
  learnKind?: 'piano' | 'guitar' | 'bass';
  /** The song's tempo, and Learn's practice tempo (undefined: the song's) with its setter. */
  songBpm: number;
  practiceBpm: number | undefined;
  onPracticeBpm(bpm: number | undefined): void;
  onPause(): void;
  /** Solo (remembered in this browser, on by default): on, Play plays this track alone; off, the whole song plays with
   *  it, looping the section from the cursor (pitched tracks outside Learn; Learn and drums always play alone). */
  solo: boolean;
  onSolo(on: boolean): void;
  /** A take started or ended (the page locks what would swap the song meanwhile: the mix's Pro controls). */
  onTakeChange?: ((recording: boolean) => void) | undefined;
  editable: boolean;
  soundChangeable: boolean;
  busy: boolean;
  /** The last edit's error, if it was refused. */
  editError: string | undefined;
  /** Pitched tracks: the notes the engine plays for this pattern (beats from its start), or why they could not be read. */
  engineNotes: { notes: SeqNote[] } | { error: string } | undefined;
  /** Public name of the track's sound. */
  soundName: string | undefined;
  /** The notes come from the song, not the engine (sung parts: the engine does not sing yet). */
  notesFromSong?: boolean;
  /** The lead vocal: its notes as the singer gets them (the singer's phrasing, owner 2026-12-06), for the As sung
   *  view; the piano roll shows the melody as written. */
  asSung?: { readonly key: string; load(): Promise<AsSung> } | undefined;
  /** Sung parts: the piano the preview plays them on, once known. */
  pianoName?: string | undefined;
  /** The lead vocal: its words edited note by note (every note's syllable, in time order). */
  onEditLyrics?: ((syllables: string[]) => void) | undefined;
  /** The lead vocal: one note (its start, beats from the section start) moved up or down, nothing else changed (owner
   *  2026-12-11); rejects with why when refused. */
  onSetLeadPitch?: ((start: number, midi: number) => Promise<void>) | undefined;
  /** The lead: a note moved in time or made longer or shorter (its start before, its new start and length). */
  onSetLeadTiming?: ((start: number, to: number, duration: number) => Promise<void>) | undefined;
  /** The lead: a note drawn on empty space (owner 2026-12-13): its start, length (beats) and pitch. */
  onAddLeadNote?: ((start: number, duration: number, midi: number) => Promise<void>) | undefined;
  /** The lead vocal: the notes made quieter (owner 2026-12-13: right-click a note, Volume) and setting them. */
  noteLevels?: NoteLevelsProps | undefined;
  /** The lead vocal: several notes (their starts, beats from the section start) moved together, `rows` semitones up or
   *  `shift` beats later (owner 2026-12-12). */
  onMoveLeadNotes?: ((starts: readonly number[], rows: number, shift: number) => Promise<void>) | undefined;
  /** The lead vocal (MIDI keyboard step entry): its melody in `sections` set to `notes` (beats from the section start),
   *  as one undoable edit; rejects with why when the edit is refused. */
  onSetLeadMelody?: ((sections: readonly string[], notes: readonly Note[]) => Promise<void>) | undefined;
  /** A melodic track's own notes (Plan 2 Task 2: the piano roll of every instrument part): drawn, moved and deleted as
   *  on the lead. The edits take pitches as stored in the song; the roll shows them `octaveShift` octaves higher, where
   *  the sound plays them. Each rejects with why when refused. */
  part?: PartEdit | undefined;
  /** A melodic part that cannot be edited note by note, and why (a note walked along the chord, a chord the engine does
   *  not know, an arpeggiator): shown read-only with the reason. */
  partReadOnly?: string | undefined;
  /** The lead vocal, with onSetLeadMelody: every section's lead (to find the ones an edit changes with this one),
   *  whether this section has a played melody (Refit lyrics), whether it needs Sing (undefined: not known yet), the
   *  piano the keys sound on (or why it could not load), Refit lyrics, the player a take is recorded along with
   *  (undefined until the pattern can play), and Detect chords. */
  lead?:
    | {
        readonly sections: readonly { name: string; type: string; lead: readonly Note[]; beats: number }[];
        readonly played: ReadonlySet<string>;
        readonly needsSing: boolean | undefined;
        readonly piano: { voice: KeyPiano; unlock(): Promise<void> } | { error: string } | undefined;
        onRefitLyrics(sections: readonly string[]): Promise<{ dropped: number; spare: number }>;
        readonly recorder: LeadRecorder | undefined;
        /** Detect chords: the brain's chords for a section's melody as written now, a list a bar. */
        chordFit(section: string, signal: AbortSignal): Promise<{ bars: string[][] }>;
        /** Detect chords' Apply: the sections' chords set, as one undoable edit; rejects with why when refused. */
        onSetSectionChords(op: SetSectionChords): Promise<unknown>;
      }
    | undefined;
  /** The lead vocal (owner 2026-11-29): right-click a note, a word or a selection of notes in the piano roll → Add
   *  vocal effect. `menu`: the menu for notes starting at these beats (vocalFxPlace.addEffectMenu); `onPlace` starts
   *  Add vocal FX on exactly those moments. */
  vocalFx?: { menu(starts: number[]): AddEffectMenu; onPlace(place: readonly PlaceMoment[]): Promise<void> } | undefined;
  /** The lead vocal's line takes (docs/superpowers/specs/2026-12-11-line-takes-design.md, "The detail view"): `lines`,
   *  the section's sung lines and which are out of date (singing.ts staleLinesOf; undefined while checked, null when
   *  the section has no lead take), drawn grey; right-click → Re-sing; `onResing` starts Sing on those lines (rejects
   *  with the brain's message when refused). `singing`: Sing runs on the song. */
  resing?:
    | {
        readonly lines: SectionLines | null | { error: string } | undefined;
        readonly singing: boolean;
        /** The lines being sung again (a re-sing waiting, running or not applied yet): grey at once (owner 2026-12-12). */
        readonly resinging?: readonly LineRange[];
        /** The sections sharing the take, which a re-sing of its lines re-sings too (every chorus). */
        readonly sharedBy?: readonly string[];
        onResing(indexes: readonly number[]): Promise<void>;
      }
    | undefined;
  /** Drums: the kit (each drum's sound), or why it could not be read. */
  drumKit?: { kit: readonly DrumKitRow[] } | { error: string } | undefined;
  /** Drums: replace one drum's sound (`reset`: back to the style's own). */
  onDrumSound?(row: DrumKitRow, action: 'replace' | 'reset'): void;
  /** Drums (Plan 2 Task 6b): the fill that ends this section (per drum, 32 cells of the bar it plays over; undefined:
   *  none yet) and setting one cell of it, for the Fill view. */
  fill?: { readonly lanes: Readonly<Record<string, string>> | undefined; onSetCell(pitch: number, step: number, cell: FillCell): void } | undefined;
  /** The song's key and tempo, for the score. */
  songKey: string;
  bpm: number;
  /** Export this pattern (MIDI, audio). */
  exportItems: readonly ExportItem[];
}) {
  const startBeat = clip.startBar * BEATS_PER_BAR;
  const notes = useMemo(() => clip.notes.map((n) => ({ ...n, start: n.start - startBeat })), [clip, startBeat]);
  // the upbeat: the bar before the section, greyed (pitched tracks)
  // (the section's own pickups are its notes, drawn in its own colour over that bar)
  const leadIn = useMemo(() => (track.isDrums ? undefined : leadInNotes(track.clips.filter((c) => c !== clip), startBeat)), [track, clip, startBeat]);
  /** Drums: the one bar the preview loops (the first bar of each drum), for Learn. */
  const drumPattern = useMemo(() => (track.isDrums ? drumBarPattern(notes, clip.bars) : new Map<number, Set<number>>()), [track.isDrums, notes, clip.bars]);
  const offSixteenth = notes.some((n) => Math.abs(n.start * 4 - Math.round(n.start * 4)) > 1e-6);
  const [grid, setGrid] = useState<Grid>(offSixteenth ? 32 : 16);
  const [pxPerBeat, setPxPerBeat] = useState(track.isDrums ? 255 : 88);
  /** Vertical zoom: row height scale. */
  const [vZoom, setVZoom] = useState(1);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Which sections a drum edit changes; asked on the first edit when there is a choice.
  const [scope, setScope] = useState<DrumScope | undefined>(sameKind.length > 1 ? undefined : 'this');
  const [pending, setPending] = useState<{ pitch: number; step: number; on: boolean } | undefined>(undefined);
  /** Drums: the bar the grid shows and edits (1-based), or undefined for every bar (the bar the engine repeats). */
  const [drumBar, setDrumBar] = useState<number | undefined>(undefined);
  const gridNotes = useMemo(() => (drumBar === undefined ? notes : notesOfBar(notes, drumBar)), [notes, drumBar]);
  /** Selection in beats from the start of what's shown (the bar for drums, the section otherwise). */
  const [sel, setSel] = useState<BarRange | undefined>(undefined);
  /** Pitched tracks: the cursor, in beats from the section start (where Play starts and, later, where played notes go). */
  const [cursor, setCursor] = useState<number | undefined>(undefined);
  /** Pitched tracks: piano roll or score. */
  const [view, setView] = useNoteView('roll');
  /** Learn: the score over a keyboard that lights up (owner 2026-11-29), full screen on request. */
  const [learn, setLearn] = useState(false);
  /** The lead vocal: the melody as written, or as the singer gets it. */
  const [sungView, setSungView] = useState<'written' | 'sung'>('written');
  const [sung, setSung] = useState<{ data: AsSung } | { error: string } | undefined>(undefined);
  useEffect(() => {
    if (sungView !== 'sung' || !asSung) return;
    let live = true;
    setSung(undefined);
    asSung.load().then(
      (data) => live && setSung({ data }),
      (err: unknown) => live && setSung({ error: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key names what load fetches (song and section)
  }, [sungView, asSung?.key]);
  /** Drums: their score alone (owner 2026-11-29: "just a score function for drums"). */
  const [drumScore, setDrumScore] = useState(false);
  /** Drums: the Fill view (the fill that ends the section), and the kind of cell a click paints there. */
  const [drumFill, setDrumFill] = useState(false);
  const [fillPaint, setFillPaint] = useState<FillCell>('hit');
  /** Learn's click (owner 2026-11-29: "a click/metronome optional"). */
  const [clickOn, setClickOn] = useState(false);
  /** The lead's take: Overdub keeps the old notes around the new ones (off: the take replaces the stretch it covers). */
  const [overdub, setOverdub] = useState(false);
  // The player's position as a beat that moves every frame (the score, the keys and the hand follow one clock).
  const playBeat = usePlayClock(previewPlaying ? previewBeat : undefined, bpm);
  const learnChange = useRef(onLearnChange);
  learnChange.current = onLearnChange;
  useEffect(() => {
    learnChange.current(learn);
  }, [learn]);
  useEffect(() => () => learnChange.current(false), []);
  const showScore = !track.isDrums && (view === 'score' || learn);
  const showLearn = learn;
  const songNotes = useMemo(() => (engineNotes && 'notes' in engineNotes ? engineNotes.notes : []), [engineNotes]);
  // The lead vocal: notes played in from a MIDI keyboard at the cursor (spec 2026-12-11-midi-keyboard-note-entry).
  const leadOn = onSetLeadMelody !== undefined && lead !== undefined;
  const songLead = useMemo(() => (leadOn ? leadNotesOf(songNotes) : []), [leadOn, songNotes]);
  /** "All matching sections" (owner 2026-12-11: on by default): an edit changes every section of this kind whose lead
   *  is the same as this one's; the ones that differ are named and left alone. */
  const [allMatching, setAllMatching] = useState(true);
  const matching = useMemo(() => (lead ? editTargets(lead.sections, section.name, true) : undefined), [lead, section.name]);
  const targets = matching && allMatching ? matching.sections : [section.name];
  // Scale notes only (off until chosen, remembered in this browser): a key outside the song's key is moved to the nearest
  // scale note before the piano sounds it and before it is stored.
  const [scaleOnly, setScaleOnly] = useScaleOnly();
  const entry = useLeadEntry({
    enabled: leadOn,
    notes: songLead,
    sectionBeats: clip.bars * BEATS_PER_BAR,
    grid,
    cursor,
    setCursor,
    scaleKey: scaleOnly ? songKey : undefined,
    playing: previewPlaying,
    piano: lead?.piano && 'voice' in lead.piano ? lead.piano.voice : undefined,
    ...(lead?.piano && 'voice' in lead.piano ? { unlock: lead.piano.unlock } : {}),
    sections: targets,
    refitSections: targets.filter((t) => lead?.played.has(t)),
    onSetLeadMelody: (sections, notes) => {
      if (!onSetLeadMelody) throw new Error('Notes can be played in only on the lead vocal.');
      return onSetLeadMelody(sections, notes);
    },
    onRefitLyrics: (sections) => {
      if (!lead) throw new Error('Refit lyrics is only on the lead vocal.');
      return lead.onRefitLyrics(sections);
    },
    bpm,
    recorder: lead?.recorder,
  });
  // Keys and takes go into the written melody, so As sung gives way to Written while they edit it, and stays there
  // (review 2026-12-11: step entry in As sung was invisible).
  const entering = leadOn && (entry.shown !== undefined || entry.recording !== undefined);
  useEffect(() => {
    if (entering) setSungView('written');
  }, [entering]);
  const melodyView = melodyViewShown(sungView, { entering });
  // Detect chords (lead only): a proposal in the chord lane, applied to the same sections as the melody edits, less
  // those of another length (the chords would not fit them; ruling R30). The melody as shown (edits on their way
  // included) is its fingerprint: a proposal fitted to an older one is dropped.
  const chordSections = useMemo(
    () => (lead ? chordTargets(lead.sections, targets, clip.bars * BEATS_PER_BAR) : { sections: [section.name], leftOut: [] }),
    [lead, targets, clip.bars, section.name],
  );
  const chordProposal = useChordProposal({
    section: section.name,
    sectionBars: clip.bars,
    sections: chordSections.sections,
    leftOut: chordSections.leftOut,
    melody: melodyFingerprint(entry.shown ?? songLead),
    chordFit: (name, signal) => {
      if (!lead) throw new Error('Detect chords is only on the lead vocal.');
      return lead.chordFit(name, signal);
    },
    run: (op) => {
      if (!lead) throw new Error('Detect chords is only on the lead vocal.');
      return lead.onSetSectionChords(op);
    },
  });
  // The lead's chord lane over the piano roll: the section's chords, or the proposal in their place until Apply or
  // Cancel (the score lays its bars out its own way: there the proposal is a strip of bars, ruling R29).
  // Every pitched track shows the section's chords over its piano roll and score (owner 2026-12-11); only the lead
  // gets proposals (Detect chords).
  const chordLane = !track.isDrums ? (
    <SectionChordLane chordsByBar={section.chordsByBar} bars={clip.bars} pxPerBar={pxPerBeat * BEATS_PER_BAR} labelW={LABEL_W} leadW={leadIn ? LEAD_IN_BEATS * pxPerBeat : 0} proposal={chordProposal.bars} />
  ) : undefined;
  /** Whether Play plays this track alone (the pattern song on the detail player) or with the song (the song's player). */
  const scoreChords = useMemo(() => sectionChordMarks(section.chordsByBar), [section.chordsByBar]);
  const alone = playsAlone({ solo, learn, drums: track.isDrums });
  // A take plays along with the click (its count-in is the controller's), on the clock of the player that plays.
  useMetronome({ click: ((learn && clickOn) || entry.recording === 'take') && previewPlaying, meter: 4, bpm, player: alone ? patternPlayer : livePlayer });
  // The notes as edited are shown at once, before the brain answers.
  const shownNotes = useMemo(() => (entry.shown ? seqNotesOf(entry.shown, songNotes) : songNotes), [entry.shown, songNotes]);
  // The lead's words edited on its notes, in the piano roll or the score (one edit shared by both views).
  const lyric = useLyricEdit(shownNotes, onEditLyrics);
  /** A note moved up or down (the piano roll by a semitone a row, the score by a step of the key), or why it was not. */
  const [pitchError, setPitchError] = useState<string | undefined>(undefined);
  /** A melodic part's notes are stored this many semitones below where the roll shows them. */
  const partShift = part ? part.octaveShift * 12 : 0;
  /** Note i of the roll as the part's edits name it: its start and its pitch as stored in the song. */
  const partNote = (i: number) => {
    const n = shownNotes[i];
    if (!n || n.pitch === null) throw new Error(`change a note: there is no note ${i}`);
    return { start: n.start, midi: n.pitch - partShift, length: n.length };
  };
  const partFailed = (what: string) => (err: unknown) => setPitchError(`${what} failed: ${err instanceof Error ? err.message : String(err)}`);
  /** The part's edits while they can be made (not while an edit is on its way). */
  const partEditable = part !== undefined && !busy ? part : undefined;
  const movePitch = partEditable
    ? (i: number, midi: number) => {
        const n = partNote(i);
        setPitchError(undefined);
        partEditable.onMove(n.start, n.midi, { start: n.start, duration: n.length, midi: midi - partShift }).catch(partFailed('Moving the note'));
      }
    : onSetLeadPitch && !entering && !busy
      ? (i: number, midi: number) => {
          const n = shownNotes[i];
          if (!n) throw new Error(`move a note: there is no note ${i}`);
          setPitchError(undefined);
          onSetLeadPitch(n.start, midi).catch((err: unknown) => setPitchError(`Moving the note failed: ${err instanceof Error ? err.message : String(err)}`));
        }
      : undefined;
  const moveTiming = partEditable
    ? (i: number, to: number, duration: number) => {
        const n = partNote(i);
        setPitchError(undefined);
        partEditable.onMove(n.start, n.midi, { start: to, duration, midi: n.midi }).catch(partFailed('Changing the note'));
      }
    : onSetLeadTiming && !entering && !busy
      ? (i: number, to: number, duration: number) => {
          const n = shownNotes[i];
          if (!n) throw new Error(`move a note: there is no note ${i}`);
          setPitchError(undefined);
          onSetLeadTiming(n.start, to, duration).catch((err: unknown) => setPitchError(`Changing the note failed: ${err instanceof Error ? err.message : String(err)}`));
        }
      : undefined;
  const addNote = partEditable
    ? (start: number, duration: number, midi: number) => {
        setPitchError(undefined);
        partEditable.onAdd(start, duration, midi - partShift).catch(partFailed('Adding the note'));
      }
    : onAddLeadNote && !entering && !busy
      ? (start: number, duration: number, midi: number) => {
          setPitchError(undefined);
          onAddLeadNote(start, duration, midi).catch((err: unknown) => setPitchError(`Adding the note failed: ${err instanceof Error ? err.message : String(err)}`));
        }
      : undefined;
  const moveGroup =
    onMoveLeadNotes && !entering && !busy
      ? (idx: readonly number[], rows: number, shift: number) => {
          const starts = idx.map((i) => {
            const n = shownNotes[i];
            if (!n) throw new Error(`move notes: there is no note ${i}`);
            return n.start;
          });
          setPitchError(undefined);
          onMoveLeadNotes(starts, rows, shift).catch((err: unknown) => setPitchError(`Moving the notes failed: ${err instanceof Error ? err.message : String(err)}`));
        }
      : undefined;
  const setNoteProps = partEditable
    ? (i: number, to: { start: number; length: number; midi: number }) => {
        const n = partNote(i);
        setPitchError(undefined);
        partEditable.onMove(n.start, n.midi, { start: to.start, duration: to.length, midi: to.midi }).catch(partFailed('Changing the note'));
      }
    : undefined;
  const deleteNotes = partEditable
    ? (idx: readonly number[]) => {
        setPitchError(undefined);
        partEditable.onDelete(idx.map((i) => partNote(i))).catch(partFailed(idx.length === 1 ? 'Deleting the note' : 'Deleting the notes'));
      }
    : undefined;
  const draft = lyric?.draft;
  // Stable notes for the score (re-engraving only when the notes or the typed words change).
  const scoreNotes = useMemo(
    // Sung parts carry their syllables (the lyrics go under the score), the typed ones where there are any.
    () => shownNotes.map((n, i) => ({ pitch: n.pitch!, start: n.start, length: n.length, ...(track.isVocal && n.label ? { lyric: draft?.[i] ?? n.label } : {}) })),
    [shownNotes, track.isVocal, draft],
  );

  const beats = clip.bars * BEATS_PER_BAR;
  const color = resolveColor(track.color);
  const kindLabel = plural(section.kind);
  // What Play loops: the selection, else the whole pattern shown (drums: the bar).
  const patternBeats = track.isDrums ? BEATS_PER_BAR : beats;
  /** Zoom so the whole pattern fits the window's width. */
  const fitTo = (el: HTMLElement) => {
    // Leave room for a vertical scrollbar, which may appear once the notes are in.
    const room = el.clientWidth - LABEL_W - 28;
    setPxPerBeat(Math.min(MAX_PX_PER_BEAT, Math.max(MIN_PX_PER_BEAT, room / (patternBeats + (leadIn ? LEAD_IN_BEATS : 0)))));
  };
  const fit = () => {
    if (!scrollRef.current) throw new Error('The pattern view is not mounted.');
    fitTo(scrollRef.current);
  };
  // Open with the whole pattern in view: fit once, when the view mounts
  // (the dialog mounts its content after this component renders).
  const fitted = useRef(false);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  // Stable, so React attaches it once (the fit at mount uses that render's pattern length).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const attachScroll = useCallback((el: HTMLDivElement | null) => {
    scrollRef.current = el;
    setScrollEl(el);
    if (el && !fitted.current) {
      fitted.current = true;
      fitTo(el);
    }
  }, []);
  // Follow playhead (owner 2026-12-13, as on the track view): while the snippet plays, the piano roll turns the page
  // when the playhead leaves it, the score scrolls to the playing note's line. Learn follows on its own; the drum grid
  // shows one bar.
  useEffect(() => {
    if (!follow || !scrollEl || playBeat === undefined || track.isDrums || showLearn) return;
    if (showScore) {
      const now = scrollEl.querySelector('.cs-note-on');
      if (!now) return;
      const top = scrollLineTo(scrollEl.getBoundingClientRect(), now.getBoundingClientRect());
      if (top !== undefined) scrollEl.scrollTop += top;
      return;
    }
    const lead = leadIn && !showScore ? LEAD_IN_BEATS * pxPerBeat : 0;
    const left = followScrollLeft(LABEL_W + lead + playBeat * pxPerBeat, scrollEl.scrollLeft, scrollEl.clientWidth, LABEL_W);
    if (left !== undefined) scrollEl.scrollLeft = left;
  }, [follow, scrollEl, playBeat, pxPerBeat, track.isDrums, showLearn, showScore]);
  // Trackpad pinch (owner 2026-12-12: "obey zoom mousepad gestures"): the width of a beat, the beat under the pointer
  // staying put; with Alt (Option), the rows' height. Browsers send a pinch as a wheel with Ctrl held, Safari as gestures.
  const zoomNow = useRef({ px: pxPerBeat, v: vZoom });
  zoomNow.current = { px: pxPerBeat, v: vZoom };
  const keepBeat = useRef<{ beat: number; x: number } | undefined>(undefined);
  useEffect(() => {
    if (!scrollEl) return;
    const zoom = (factor: number, clientX: number, rows: boolean) => {
      if (rows) {
        setVZoom(Math.min(MAX_V_ZOOM, Math.max(MIN_V_ZOOM, zoomNow.current.v * factor)));
        return;
      }
      const x = clientX - scrollEl.getBoundingClientRect().left - LABEL_W - (leadIn ? LEAD_IN_BEATS * zoomNow.current.px : 0);
      keepBeat.current = { beat: (scrollEl.scrollLeft + x) / zoomNow.current.px, x };
      setPxPerBeat(pinchZoomed(zoomNow.current.px, factor));
    };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoom(Math.exp(-e.deltaY * PINCH_SPEED), e.clientX, e.altKey);
    };
    let scale = 1;
    const gesture = (e: Event) => {
      const g = e as Event & { scale: number; clientX: number; altKey: boolean };
      e.preventDefault();
      if (e.type === 'gesturestart') scale = 1;
      else {
        zoom(g.scale / scale, g.clientX, g.altKey);
        scale = g.scale;
      }
    };
    scrollEl.addEventListener('wheel', wheel, { passive: false });
    scrollEl.addEventListener('gesturestart', gesture);
    scrollEl.addEventListener('gesturechange', gesture);
    return () => {
      scrollEl.removeEventListener('wheel', wheel);
      scrollEl.removeEventListener('gesturestart', gesture);
      scrollEl.removeEventListener('gesturechange', gesture);
    };
  }, [scrollEl]);
  useLayoutEffect(() => {
    const k = keepBeat.current;
    if (!k || !scrollEl) return;
    keepBeat.current = undefined;
    scrollEl.scrollLeft = Math.max(0, k.beat * pxPerBeat - k.x);
  }, [pxPerBeat, scrollEl]);
  const playPattern = () => onPlay(...playRange(sel, cursor, patternBeats));
  /** The whole snippet from its first beat, whatever the cursor or selection (owner 2026-12-11). */
  const playFromStart = () => onPlay(0, patternBeats);
  /** While a take is recorded, nothing may change the preview's song or tempo (its keys are counted on that clock). */
  const takeLock = entry.recording ? 'Not while a take is recorded: stop it first' : undefined;
  const recordingNow = entry.recording !== undefined;
  const takeChange = useRef(onTakeChange);
  takeChange.current = onTakeChange;
  useEffect(() => {
    takeChange.current?.(recordingNow);
  }, [recordingNow]);
  // The view going away ends any take with it.
  useEffect(() => () => takeChange.current?.(false), []);
  /** Record: what Play would loop (the selection, or from the cursor), after a bar of clicks. */
  const recordTake = () => {
    const [start, end] = playRange(sel, cursor, patternBeats);
    entry.record({ start, end }, overdub);
  };

  // Space plays and pauses the preview while this window is open; Left and Right move the cursor a grid step.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const menuOpen = document.querySelector('[role="menu"]') !== null;
      const dir = cursorArrow(e.key, e.target as Element | null, { cursor, learn, menuOpen });
      if (dir !== undefined && cursor !== undefined) {
        e.preventDefault();
        setCursor(cursorStep(cursor, dir, grid, beats));
        return;
      }
      // The lead: Backspace takes out the note of the step before the cursor (not in the open word's box); neither it nor
      // Delete reaches the page, which would ask to delete the Vocal track.
      if (leadKeepsDeleteKey(e.key, e.target as Element | null, { leadOn })) {
        e.stopPropagation();
        if (e.key === 'Backspace' && !learn && !menuOpen && entry.backspace()) e.preventDefault();
        return;
      }
      if (e.code !== 'Space' || e.repeat) return;
      // Typed in a field (the note properties): a space, not Play.
      if (spaceIsTyped(e.target as Element | null)) return;
      // A sound browser opened from here (replace a drum) takes Space for its previews.
      if (document.querySelector('[data-sound-browser]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const action = spaceAction({ recording: entry.recording !== undefined, playing: previewPlaying, learn });
      // Shift+Space: from the snippet's start (owner 2026-12-11), as the From start button.
      if (e.shiftKey && action === 'play') playFromStart();
      else if (action === 'stopRecording') entry.stopRecording();
      else if (action === 'pause') onPause();
      else if (action === 'resume') onPlay(...playRange(sel, cursor, patternBeats), true);
      else playPattern();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  // The cursor is for pitched tracks; the drum bar keeps its click-to-clear ruler.
  /** A click puts the cursor there; while the snippet plays (not recording), playing jumps there too (owner 2026-12-11:
   *  a click in the score's white space or the top of the piano roll sets the playhead there). */
  const clickCursor = (b: number | undefined) => {
    setCursor(b);
    if (b !== undefined && previewPlaying && !entry.recording) onPlay(...playRange(undefined, b, patternBeats));
  };
  /** A plain click on the score: the cursor there and no selection. */
  const scoreClick = (b: number) => {
    setSel(undefined);
    clickCursor(b);
  };
  const selectionProps = { sel, onSel: setSel, looping: previewPlaying, ...(track.isDrums ? {} : { cursor, onCursor: clickCursor }) };
  /** Add vocal effect: what was started (or why not), under the piano roll. */
  const [fxNote, setFxNote] = useState<{ text: string; error: boolean } | undefined>(undefined);
  const placeFx = vocalFx
    ? (plan: PlacePlan) => {
        setFxNote({ text: 'Starting Add vocal FX…', error: false });
        vocalFx.onPlace(plan.place).then(
          () => setFxNote({ text: [`Rendering ${plan.place.length === 1 ? 'the effect' : `${plan.place.length} effects`} (Tasks menu); they arrive active.`, planMessage(plan)].filter(Boolean).join(' '), error: false }),
          (err: unknown) => setFxNote({ text: `Add vocal effect failed: ${err instanceof Error ? err.message : String(err)}`, error: true }),
        );
      }
    : undefined;

  // Line takes: the out-of-date lines grey (the whole section when its take is out of date as a whole), a line over the
  // view saying so, and Re-sing on the right-click menus.
  const sectionLines = resing?.lines && !('error' in resing.lines) ? resing.lines : undefined;
  const greyLines = useMemo<readonly LineRange[] | undefined>(
    () => {
      const resung = resing?.resinging ?? [];
      if (!sectionLines) return resung.length > 0 ? resung : undefined;
      return sectionLines.whole !== undefined ? [{ startBeat: 0, endBeat: beats }] : [...sectionLines.stale, ...resung];
    },
    [sectionLines, beats, resing?.resinging],
  );
  const [resingNote, setResingNote] = useState<{ text: string; error: boolean } | undefined>(undefined);
  /** The Re-sing menu for a range (the selection, or the cursor as an empty range), or why there is none. */
  const resingFor = (range: BarRange | undefined): ResingMenuProps | undefined => {
    if (!resing || resing.lines === null) return undefined;
    const onResing = (it: ResingItem) => {
      setResingNote({ text: 'Starting Sing…', error: false });
      resing.onResing(it.indexes).then(
        () => setResingNote({ text: `Singing ${it.indexes.length === 1 ? 'the line' : `${it.indexes.length} lines`} again in the background (Tasks menu).`, error: false }),
        (err: unknown) => setResingNote({ text: `Re-sing failed: ${err instanceof Error ? err.message : String(err)}`, error: true }),
      );
    };
    if (resing.lines === undefined) return { items: { none: 'Checking the sung lines…' }, onResing };
    if ('error' in resing.lines) return { items: { none: resing.lines.error }, onResing };
    const l = resing.lines;
    return { items: resingMenu(range, l.stale, l.lines, { lineTakes: l.lineTakes, singing: resing.singing, whole: l.whole, ...(resing.sharedBy ? { sharedBy: resing.sharedBy } : {}) }), onResing };
  };
  // The selection, else the line the cursor is in (an empty range); the score has no range of its own, so it takes the
  // selection made in the piano roll.
  const resingRange = sel ?? (cursor !== undefined ? { start: cursor, end: cursor } : undefined);
  const rollResing = resingFor(resingRange);
  // right-click on notes: their lines (owner 2026-12-13: right-clicking "Teddy" re-sang line 1, where the cursor was)
  const resingOn = (starts: readonly number[]) => resingFor(sectionLines ? resingRangeOf(starts, sectionLines.lines) : undefined);
  const scoreResing = resingFor(resingRange);
  const banner = !resing
    ? undefined
    : resing.lines && 'error' in resing.lines
      ? { text: resing.lines.error, error: true }
      : sectionLines?.whole !== undefined
        ? { text: `This section changed since it was sung: ${sectionLines.whole}.`, error: false }
        : sectionLines && sectionLines.stale.length > 0
          ? {
              text:
                sectionLines.stale.length === 1
                  ? '1 line changed since it was sung — select it and right-click to re-sing'
                  : `${sectionLines.stale.length} lines changed since they were sung — select them and right-click to re-sing`,
              error: false,
            }
          : undefined;

  const apply = (edit: { pitch: number; step: number; on: boolean }, s: DrumScope) =>
    onSetDrumHit(s === 'all' ? [...sameKind] : [section.name], edit.pitch, edit.step, edit.on, ...(drumBar !== undefined ? [[drumBar]] : []));
  const onCell = (pitch: number, step: number, on: boolean) => {
    if (scope === undefined) setPending({ pitch, step, on });
    else apply({ pitch, step, on }, scope);
  };

  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent
        data-owns-space
        data-producer="clip-detail"
        // Esc while a word is open closes the word, not the window.
        onEscapeKeyDown={(e) => {
          if (lyric?.editing !== undefined) e.preventDefault();
        }}
        // Learn fills the browser window (owner 2026-11-29: "the viewport is not high enough"): the hand gets the room.
        className={
          showLearn
            ? 'top-0 left-0 flex h-screen max-h-none w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-0 bg-panel p-0 text-white sm:max-w-none'
            : 'max-h-[88vh] w-[min(1180px,calc(100vw-2rem))] max-w-none gap-0 overflow-hidden rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none'
        }>
        <div className="flex flex-wrap items-center gap-3 border-b border-line/60 px-5 py-4 pr-12">
          <span className="h-3 w-3 rounded-full" style={{ background: track.color }} aria-hidden="true" />
          <div className="min-w-0">
            <DialogTitle className="text-[17px] font-semibold text-white">
              {track.name} · {section.name}
            </DialogTitle>
            <DialogDescription className="text-[12px] text-white/50">
              Bars {section.startBar + 1}–{section.startBar + section.bars}
              {track.isDrums
                ? drumFill
                  ? ' · the fill over the last bar of this section: edits change this section only'
                  : drumBar === undefined
                  ? ' · the bar below repeats through the section'
                  : ` · bar ${drumBar} of the section: edits change this bar only`
                : engineNotes && 'notes' in engineNotes
                  ? notesFromSong
                    ? ` · ${engineNotes.notes.length} sung notes with their words · Play uses a piano`
                    : ` · ${engineNotes.notes.length} notes as played`
                  : ''}
            </DialogDescription>
          </div>
          <div className="ml-auto flex flex-wrap gap-2">
            <ExportMenu items={exportItems} />
            {editable ? (
              <>
                <ActionButton onClick={onNewPattern} disabled={busy || takeLock !== undefined} title={takeLock}>New pattern</ActionButton>
                {soundName ? (
                  <span className="flex h-8 items-center rounded-[6px] border border-line bg-black/30 px-3 text-[13px] text-white/85" title="This track's sound">
                    <span className="mr-1.5 text-white/45">Sound</span>
                    {soundName}
                  </span>
                ) : null}
                {soundChangeable ? <ActionButton onClick={onChangeSound} disabled={busy || takeLock !== undefined} title={takeLock}>Change sound…</ActionButton> : null}
              </>
            ) : null}
          </div>
        </div>

        {/* Grid, zoom and (drums) which sections edits apply to. */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line/60 px-5 py-2.5 text-[13px]">
          <button
            type="button"
            onClick={entry.recording ? () => entry.stopRecording() : previewPlaying ? onPause : playPattern}
            className={`inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-[13px] font-semibold ${previewPlaying ? 'bg-sky-400/25 text-sky-200' : 'bg-white text-black hover:bg-white/85'} disabled:opacity-40`}
            title={`Loop ${sel ? 'the selection' : cursor !== undefined ? 'from the cursor' : 'this pattern'}, ${alone ? 'on its own' : 'with the rest of the song'} (Space)${notesFromSong && alone ? ', played on a piano: the engine does not sing yet' : ''}`}
          >
            <span aria-hidden="true">{previewPlaying ? '❚❚' : '▶'}</span>
            {previewPlaying ? 'Pause' : `Play ${sel ? 'selection' : cursor !== undefined ? 'from cursor' : 'pattern'}`}
          </button>
          {fromStartShown({ playing: previewPlaying, recording: entry.recording !== undefined, sel, cursor }) ? (
            <button
              type="button"
              onClick={playFromStart}
              className="inline-flex h-8 items-center gap-2 rounded-full border border-white/25 px-3.5 text-[13px] font-semibold text-white/85 hover:border-white/60 hover:text-white"
              title="Loop the whole snippet from its first beat (Shift+Space)"
            >
              <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 fill-current"><rect x="1" y="1.5" width="1.8" height="9" /><path d="M11 1.5v9L3.5 6z" /></svg>From start
            </button>
          ) : null}
          {!track.isDrums ? <SoloButton solo={solo} onSolo={onSolo} locked={takeLock ?? (learn ? 'Learn plays the part on its own' : undefined)} /> : null}
          {leadOn ? <ScaleOnlyButton on={scaleOnly} onChange={setScaleOnly} locked={takeLock} /> : null}
          {!track.isDrums ? (
            <Segmented<'roll' | 'score' | 'learn'>
              label="View"
              value={learn ? 'learn' : view}
              options={[
                { value: 'roll', label: 'Piano roll' },
                { value: 'score', label: 'Score' },
                { value: 'learn', label: 'Learn' },
              ]}
              onChange={(v) => {
                setLearn(v === 'learn');
                if (v !== 'learn') setView(v);
              }}
              locked={takeLock}
            />
          ) : (
            <Segmented<'grid' | 'fill' | 'score' | 'learn'>
              label="View"
              producer="drum-view"
              value={learn ? 'learn' : drumScore ? 'score' : drumFill ? 'fill' : 'grid'}
              options={[
                { value: 'grid', label: 'Grid' },
                ...(fill ? [{ value: 'fill' as const, label: 'Fill' }] : []),
                { value: 'score', label: 'Score' },
                { value: 'learn', label: 'Learn' },
              ]}
              onChange={(v) => {
                setLearn(v === 'learn');
                setDrumScore(v === 'score');
                setDrumFill(v === 'fill');
              }}
            />
          )}
          {!track.isDrums && !showLearn ? (
            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-white/70" title="Keep the playhead in view while it plays (F)">
              <input type="checkbox" checked={follow} onChange={(e) => onFollow(e.target.checked)} className="accent-[#ff0000]" />
              Follow
            </label>
          ) : null}
          {showLearn ? (
            // Practice: a slower (or faster) tempo, and a click.
            <PracticeControls songBpm={songBpm} practiceBpm={practiceBpm} onPracticeBpm={onPracticeBpm} click={clickOn} onClick={setClickOn} tempoName="song" size="compact" tempoLocked={takeLock} />
          ) : null}
          {asSung && !showScore && !showLearn ? (
            <Segmented<'written' | 'sung'>
              label="Melody"
              value={melodyView}
              options={[
                { value: 'written', label: 'Written' },
                { value: 'sung', label: 'As sung' },
              ]}
              onChange={setSungView}
            />
          ) : null}
          {showScore || showLearn || (track.isDrums && (drumScore || drumFill)) ? null : (
          <>
          <Segmented<Grid>
            label="Grid"
            producer="roll-grid"
            value={grid}
            options={GRIDS.map((g) => ({ value: g, label: `1/${g}` }))}
            onChange={setGrid}
          />
          <span className="flex items-center gap-1">
            <span className="mr-1 text-white/55">Zoom</span>
            <SmallButton label="Zoom out" onClick={() => setPxPerBeat((z) => Math.max(MIN_PX_PER_BEAT, Math.round(z / 1.4)))}>−</SmallButton>
            <SmallButton label="Zoom in" producer="roll-zoom-in" onClick={() => setPxPerBeat((z) => Math.min(MAX_PX_PER_BEAT, Math.round(z * 1.4)))}>+</SmallButton>
            <span className="ml-2 mr-1 text-white/55">Height</span>
            <SmallButton label="Rows smaller" onClick={() => setVZoom((z) => Math.max(MIN_V_ZOOM, z / 1.25))}>−</SmallButton>
            <SmallButton label="Rows taller" onClick={() => setVZoom((z) => Math.min(MAX_V_ZOOM, z * 1.25))}>+</SmallButton>
            <button type="button" onClick={() => { fit(); setVZoom(1); }} title="Fit the whole pattern" className="ml-1 h-7 rounded-[6px] border border-line px-2 text-[12px] text-white/85 hover:border-white/50">
              Fit
            </button>
          </span>
          </>
          )}
          {track.isDrums && drumFill && !showLearn ? (
            <label className="flex items-center gap-2 text-[12px] text-white/55">
              Paint
              <select
                data-producer="fill-paint"
                aria-label="What a click puts in the fill"
                className="h-7 rounded-[6px] border border-line bg-panel px-2 text-[12px] text-white"
                value={fillPaint}
                onChange={(e) => setFillPaint(e.target.value as FillCell)}
              >
                {(Object.keys(FILL_CELLS) as FillCell[]).map((c) => (
                  <option key={c} value={c}>
                    {FILL_PAINT_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {track.isDrums && sameKind.length > 1 && !drumFill ? (
            <Segmented<DrumScope>
              label="Edits change"
              value={scope}
              options={[
                { value: 'this' as const, label: `This ${section.kind} only` },
                { value: 'all' as const, label: `All ${kindLabel} (${sameKind.length})` },
              ]}
              onChange={setScope}
            />
          ) : null}
          {track.isDrums && clip.bars > 1 && !showLearn && !drumScore && !drumFill ? (
            <label className="flex items-center gap-2 text-[12px] text-white/55">
              Bars
              <select
                data-producer="drum-bar"
                aria-label="The bars drum edits change"
                className="h-7 rounded-[6px] border border-line bg-panel px-2 text-[12px] text-white"
                value={drumBar === undefined ? 'all' : String(drumBar)}
                onChange={(e) => setDrumBar(e.target.value === 'all' ? undefined : Number(e.target.value))}
              >
                <option value="all">Every bar</option>
                {Array.from({ length: clip.bars }, (_, i) => (
                  <option key={i + 1} value={String(i + 1)}>
                    Bar {i + 1} only
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        {leadOn && !showLearn ? (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line/60 px-5 py-2.5 text-[13px]">
            <span className={entry.status.state === 'connected' ? 'text-white/85' : 'text-white/55'} role="status">
              {keyboardStatusText(entry.status)}
            </span>
            {lead.piano && 'error' in lead.piano ? (
              <span className="text-err" role="alert">The piano for the keys could not load: {lead.piano.error}</span>
            ) : null}
            {matching && matching.sections.length > 1 ? (
              <label className="flex items-center gap-2 text-white/85" title={`Edits change ${matching.sections.join(', ')}`}>
                <input type="checkbox" checked={allMatching} onChange={(e) => setAllMatching(e.target.checked)} />
                All matching sections ({matching.sections.length})
              </label>
            ) : null}
            {matching && differText(matching.differ) ? <span className="text-white/55">{differText(matching.differ)}</span> : null}
            <button
              type="button"
              onClick={entry.recording ? () => entry.stopRecording() : recordTake}
              disabled={!entry.recording && (!lead.recorder || entry.status.state !== 'connected')}
              className={`inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-[13px] font-semibold disabled:opacity-40 ${entry.recording ? 'bg-red-500/30 text-red-100' : 'border border-red-400/60 text-red-200 hover:bg-red-500/15'}`}
              title={
                entry.recording
                  ? 'Stop recording (Space)'
                  : entry.status.state !== 'connected'
                    ? 'Connect a MIDI keyboard to record'
                    : `Record ${sel ? 'the selection, looped' : cursor !== undefined ? 'from the cursor' : 'this section'} after one bar of clicks`
              }
            >
              <span aria-hidden="true">{entry.recording ? '■' : '●'}</span>
              {entry.recording === 'countIn' ? 'Counting in…' : entry.recording === 'take' ? 'Stop' : 'Record'}
            </button>
            <label className="flex items-center gap-2 text-white/85" title="On: the old notes around the ones played stay. Off: the take replaces the notes where it was played.">
              <input type="checkbox" checked={overdub} onChange={(e) => setOverdub(e.target.checked)} disabled={entry.recording !== undefined} />
              Overdub
            </label>
            <ChordProposalButtons
              view={chordProposal}
              locked={takeLock}
              busy={busy || entry.pending > 0}
              onDetect={chordProposal.detect}
              onApply={chordProposal.apply}
              onCancel={chordProposal.cancel}
            />
            {lead.played.has(section.name) ? (
              <ActionButton onClick={entry.refit} disabled={busy || takeLock !== undefined} title={takeLock}>Refit lyrics</ActionButton>
            ) : null}
            {lead.needsSing ? (
              <span className="rounded-full bg-amber-300/20 px-2.5 py-0.5 text-[12px] font-semibold text-amber-200" title="The melody changed since this section was sung: its old takes are silent until Sing runs again">
                Needs Sing
              </span>
            ) : null}
          </div>
        ) : null}
        {leadOn && chordProposal.message ? (
          <p className={`border-b border-line/60 px-5 py-2 text-[13px] ${chordProposal.message.error ? 'text-err' : 'text-white/70'}`} role={chordProposal.message.error ? 'alert' : 'status'}>
            {chordProposal.message.text}
          </p>
        ) : null}
        {leadOn && entry.message ? (
          <p className={`border-b border-line/60 px-5 py-2 text-[13px] ${entry.message.error ? 'text-err' : 'text-white/70'}`} role={entry.message.error ? 'alert' : 'status'}>
            {entry.message.text}
          </p>
        ) : null}

        {banner && !showLearn ? (
          <p className={`border-b border-line/60 px-5 py-2 text-[13px] ${banner.error ? 'text-err' : 'text-white/70'}`} role={banner.error ? 'alert' : 'status'} data-testid="stale-lines-banner">
            {banner.text}
          </p>
        ) : null}
        <div ref={attachScroll} className={showLearn ? 'flex min-h-0 flex-1 flex-col bg-[#1a1b1e]' : 'max-h-[calc(88vh-190px)] overflow-auto bg-[#1a1b1e]'}>
          {track.isDrums && showLearn ? (
            <DrumLearnView pattern={drumPattern} bpm={bpm} beat={playBeat} />
          ) : track.isDrums && drumScore ? (
            <DrumScore pattern={drumPattern} bpm={bpm} beat={playBeat} />
          ) : track.isDrums && drumFill && fill ? (
            <FillGrid
              lanes={fill.lanes}
              under={notesOfBar(notes, clip.bars)}
              pxPerBeat={pxPerBeat}
              color={color}
              rowH={Math.round(DRUM_ROW_BASE * vZoom)}
              busy={busy}
              onCell={(pitch, step, now) => fill.onSetCell(pitch, step, fillClickCell(now, fillPaint))}
            />
          ) : track.isDrums ? (
            <DrumBar
              notes={gridNotes}
              barCount={drumBar === undefined ? clip.bars : 1}
              grid={grid}
              pxPerBeat={pxPerBeat}
              color={color}
              head={previewBeat !== undefined ? previewBeat % BEATS_PER_BAR : undefined}
              onCell={onCell}
              rowH={Math.round(DRUM_ROW_BASE * vZoom)}
              kit={drumKit}
              onDrumSound={onDrumSound}
              busy={busy}
              {...selectionProps}
            />
          ) : engineNotes === undefined ? (
            <p className="px-5 py-10 text-[14px] text-white/55">Reading the notes the engine plays…</p>
          ) : 'error' in engineNotes ? (
            <p className="px-5 py-10 text-[14px] text-err">{engineNotes.error}</p>
          ) : shownNotes.length > 0 && showLearn && learnKind !== 'piano' ? (
            <FretboardLearnView notes={scoreNotes} beats={beats} songKey={songKey} bpm={bpm} beat={playBeat} kind={learnKind} chordsByBar={section.chordsByBar} />
          ) : shownNotes.length > 0 && showLearn ? (
            <LearnView
              notes={scoreNotes}
              beats={beats}
              songKey={songKey}
              bpm={bpm}
              beat={playBeat}
            />
          ) : shownNotes.length > 0 && showScore && learnKind === 'guitar' ? (
            <div className="py-3">
              <GuitarChordChart notes={scoreNotes} chordsByBar={section.chordsByBar} beats={beats} beat={playBeat} />
            </div>
          ) : shownNotes.length > 0 && showScore ? (
            <>
              {leadOn && chordProposal.bars ? <ChordProposalStrip bars={chordProposal.bars} /> : null}
              {lyric && lyric.editing !== undefined ? <LyricBar lyric={lyric} label={shownNotes[lyric.editing]?.label} /> : null}
              <ResingMenu resing={scoreResing}>
              <div data-word-picker="">
              <Score
                notes={scoreNotes}
                chords={scoreChords}
                {...(greyLines ? { greyRanges: greyLines } : {})}
                beats={beats}
                songKey={songKey}
                bpm={bpm}
                // The note whose word is open is marked like the playing one, unless it plays: then the mark follows the
                // playing (owner 2026-12-11: the playhead did not move after a click put it elsewhere).
                beat={lyric?.editing !== undefined && !previewPlaying ? shownNotes[lyric.editing]!.start : playBeat}
                cursorBeat={cursor}
                {...(movePitch
                  ? {
                      onDragPitch: (b: number, steps: number) => {
                        const i = noteAtBeat(shownNotes, b);
                        if (i === undefined) throw new Error(`move a note: no note at beat ${b}`);
                        movePitch(i, stepInKey(shownNotes[i]!.pitch!, steps, songKey));
                      },
                    }
                  : {})}
                // A click on a note puts the cursor there; on the lead it also opens the note's word, unless it plays: then
                // the click only moves the playing there.
                // A click clears the selection; a Shift+click selects from the cursor to the note clicked.
                onPlace={scoreClick}
                onExtend={(b: number) => {
                  if (cursor === undefined) scoreClick(b);
                  else setSel(scoreSelection(shownNotes, cursor, b));
                }}
                {...(sel ? { selRanges: [{ startBeat: sel.start, endBeat: sel.end }] } : {})}
                onSelectRange={(from: number, to: number) => {
                  setCursor(Math.min(from, to));
                  setSel(scoreSelection(shownNotes, from, to));
                }}
                onPick={scorePick(
                  scoreClick,
                  lyric && !busy && !previewPlaying
                    ? (b: number) => {
                        const i = noteAtBeat(shownNotes, b);
                        if (i !== undefined) lyric.open(i);
                      }
                    : undefined,
                )}
              />
              </div>
              </ResingMenu>
            </>
          ) : asSung && melodyView === 'sung' ? (
            sung === undefined ? (
              <p className="px-5 py-10 text-[14px] text-white/55">Loading the notes as sung…</p>
            ) : 'error' in sung ? (
              <p className="px-5 py-10 text-[14px] text-err" role="alert">{sung.error}</p>
            ) : (
              (() => {
                const v = asSungView(engineNotes.notes, sung.data);
                return (
                  <>
                    <p className="px-5 pt-3 text-[12px] text-white/60">
                      {!sung.data.phrased
                        ? 'Sung as written: this song was made before the singer’s phrasing.'
                        : v.moved === 0
                          ? 'Sung as written: the phrasing changes nothing here.'
                          : `The singer’s phrasing: a stressed syllable gets the length of the small word before it. Dashed outlines: the ${v.moved} notes as written.`}
                    </p>
                    <PianoRoll notes={v.notes} ghosts={v.ghosts} beats={beats} grid={grid} pxPerBeat={pxPerBeat} color={color} head={previewBeat} keyH={Math.round(KEY_ROW_BASE * vZoom)} busy={busy} {...(chordLane ? { above: chordLane } : {})} {...(greyLines ? { greyRanges: greyLines } : {})} {...(rollResing ? { resing: rollResing, resingOn } : {})} {...(leadIn ? { leadIn } : {})} {...selectionProps} />
                  </>
                );
              })()
            )
          ) : shownNotes.length > 0 || leadOn || part ? (
            // The lead shows its roll even with no notes yet: the cursor goes there for the keys.
            <PianoRoll
              notes={shownNotes}
              beats={beats}
              grid={grid}
              pxPerBeat={pxPerBeat}
              color={color}
              head={previewBeat}
              keyH={Math.round(KEY_ROW_BASE * vZoom)}
              {...(lyric ? { lyric } : {})}
              {...(movePitch ? { onPitch: movePitch } : {})}
              {...(moveTiming ? { onTiming: moveTiming } : {})}
              {...(moveGroup ? { onMoveNotes: moveGroup } : {})}
              {...(addNote ? { onAdd: addNote } : {})}
              {...(deleteNotes ? { onDelete: deleteNotes } : {})}
              {...(setNoteProps ? { onNoteProps: setNoteProps } : {})}
              aimOffset={partShift}
              {...(part ? { fullRange: true } : {})}
              {...(vocalFx && placeFx ? { fx: { menu: vocalFx.menu, onPlace: placeFx } } : {})}
              {...(noteLevels && !entering && !busy
                ? {
                    levels: {
                      ...noteLevels,
                      onSet: (starts: number[], gainDb: number | null, everywhere: boolean) => {
                        setPitchError(undefined);
                        noteLevels.onSet(starts, gainDb, everywhere).catch((err: unknown) => setPitchError(`Changing the volume failed: ${err instanceof Error ? err.message : String(err)}`));
                      },
                    },
                  }
                : noteLevels
                  ? { levels: { ...noteLevels, onSet: undefined } }
                  : {})}
              {...(chordLane ? { above: chordLane } : {})}
              {...(greyLines ? { greyRanges: greyLines } : {})}
              {...(rollResing ? { resing: rollResing, resingOn } : {})}
              {...(leadIn ? { leadIn, pickups: leadOn } : {})}
              busy={busy}
              {...selectionProps}
            />
          ) : (
            <p className="px-5 py-10 text-[14px] text-white/55">
              This part is played as patterns (strums or phrases) without single notes to show.
            </p>
          )}
        </div>
        {pitchError ? <p className="border-t border-line/60 px-5 py-2 text-[13px] text-err" role="alert">{pitchError}</p> : null}
        {editError ? <p className="border-t border-line/60 px-5 py-2 text-[13px] text-err" role="alert">{editError}</p> : null}
        {resingNote ? (
          <p className={`border-t border-line/60 px-5 py-2 text-[13px] ${resingNote.error ? 'text-err' : 'text-white/70'}`} role={resingNote.error ? 'alert' : 'status'}>
            {resingNote.text}
          </p>
        ) : null}
        {fxNote ? (
          <p className={`border-t border-line/60 px-5 py-2 text-[13px] ${fxNote.error ? 'text-err' : 'text-white/70'}`} role={fxNote.error ? 'alert' : 'status'}>
            {fxNote.text}
          </p>
        ) : null}
        <p hidden={showLearn} className="border-t border-line/60 px-5 py-3 text-[12px] text-white/45">
          {track.isDrums
            ? 'Click a cell to add or remove a hit. Undo with Ctrl+Z. Fills at the ends of sections come on top of this bar. Space plays and pauses.'
            : notesFromSong && asSung && melodyView === 'sung'
              ? 'The notes as the singer gets them: the singer’s phrasing of the written melody. Switch to Written to change the words; Sing sends these notes.'
              : notesFromSong
              ? `The sung melody as written, with its words.${onEditLyrics ? ' Click a word (or, in the score, a note or word) to change it: Tab (or a "-" ending the syllable, as in "Of-") goes to the next note, Enter saves (every chorus sings the same words), Esc closes the word.' : ''}${onAddLeadNote ? ' Drag on empty space to draw a note (double-click: a note one grid step long); it has no word of its own (it holds the syllable before it) until you type one. Right-drag selects.' : ''}${leadOn ? ' Keys played on a MIDI keyboard go in at the cursor, one grid step each; Backspace takes the last one out. Record counts a bar in, then plays from the cursor (or loops the selection) while you play; Stop puts the take in (Overdub keeps the notes around it). Played notes have no words until Refit lyrics. Detect chords fits chords to the melody and shows them in the chord lane: Apply sets them, Cancel drops them.' : ''} Play uses a piano${pianoName ? ` (${pianoName})` : ''}: the playback engine does not sing yet, so this part is silent when the song plays.`
              : part
                ? `The part’s notes, where the sound plays them${part.octaveShift !== 0 ? ` (${Math.abs(part.octaveShift)} octave${Math.abs(part.octaveShift) === 1 ? '' : 's'} ${part.octaveShift > 0 ? 'above' : 'below'} the notes as written)` : ''}. Drag on empty space to draw a note (double-click: one grid step long); drag a note up, down or sideways to move it, its edge to change its length; click a note to select it (Shift+click adds), Delete takes the selected notes out. A section that played a pattern keeps its notes: the first change writes them out. Space plays and pauses.`
                : `The notes the playback engine plays (chords as it voices them). ${partReadOnly !== undefined ? `They cannot be changed one by one here: ${partReadOnly} Ask for a new pattern or another sound to change them.` : 'Parts with pitches are written by the generator: ask for a new pattern or another sound to change them.'} Space plays and pauses.`}
        </p>

        {pending ? (
          <ScopeQuestion
            section={section}
            kindLabel={kindLabel}
            count={sameKind.length}
            onCancel={() => setPending(undefined)}
            onChoose={(s) => {
              setScope(s);
              apply(pending, s);
              setPending(undefined);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** "verse" → "verses", "chorus" → "choruses". */
function plural(kind: string): string {
  return /(s|sh|ch|x)$/u.test(kind) ? `${kind}es` : `${kind}s`;
}

/** Asked on the first drum edit in a window when other sections share the kind. */
function ScopeQuestion({
  section,
  kindLabel,
  count,
  onChoose,
  onCancel,
}: {
  section: SeqSection;
  kindLabel: string;
  count: number;
  onChoose(scope: DrumScope): void;
  onCancel(): void;
}) {
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onCancel())}>
      <DialogContent className="w-[min(460px,calc(100vw-2rem))] max-w-none gap-0 rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none">
        <div className="px-5 pb-2 pt-5 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">Change only {section.name}, or all {kindLabel}?</DialogTitle>
          <DialogDescription className="mt-2 text-[14px] leading-relaxed text-white/60">
            The song has {count} {kindLabel}. Your drum changes can apply to {section.name} alone or to every one of them.
            You can switch this later in the editor.
          </DialogDescription>
        </div>
        <div className="flex justify-end gap-2 px-5 pb-5 pt-4">
          <button type="button" data-producer="drum-scope-this" onClick={() => onChoose('this')} className="h-10 rounded-full border border-white/30 px-4 text-[14px] font-semibold text-white hover:border-white/60">
            Only {section.name}
          </button>
          <button type="button" data-producer="drum-scope-all" onClick={() => onChoose('all')} className="h-10 rounded-full bg-accent px-4 text-[14px] font-semibold text-white hover:bg-[#e00000]">
            All {kindLabel}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  locked,
  producer,
}: {
  label: string;
  /** The AI producer's label for its buttons (each keyed by its value). */
  producer?: string;
  value: T | undefined;
  options: readonly { value: T; label: string }[];
  onChange(v: T): void;
  /** Why the choice cannot change now (shown on hover); undefined: it can. */
  locked?: string | undefined;
}) {
  return (
    <span className="flex items-center gap-2" role="group" aria-label={label}>
      <span className="text-white/55">{label}</span>
      <span className="flex rounded-[7px] border border-line p-0.5">
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            aria-pressed={value === o.value}
            {...(producer !== undefined ? { 'data-producer': producer, 'data-producer-key': String(o.value) } : {})}
            onClick={() => onChange(o.value)}
            disabled={locked !== undefined}
            title={locked}
            className={`h-7 rounded-[5px] px-2.5 text-[12px] disabled:opacity-50 ${value === o.value ? 'bg-white text-black' : 'text-white/70 hover:text-white'}`}
          >
            {o.label}
          </button>
        ))}
      </span>
    </span>
  );
}

/** Scale notes only: on, a key outside the song's key is moved to the nearest scale note. `locked`: why it cannot change now. */
export function ScaleOnlyButton({ on, onChange, locked }: { on: boolean; onChange(on: boolean): void; locked: string | undefined }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!on)}
      disabled={locked !== undefined}
      aria-pressed={on}
      title={locked ?? (on ? 'Scale notes only: keys outside the song\'s key are moved to the nearest scale note. Click to play every key as pressed.' : 'Keys are played as pressed. Click to move keys outside the song\'s key to the nearest scale note.')}
      className={`h-8 rounded-full border px-3.5 text-[13px] font-semibold disabled:opacity-40 ${on ? 'border-emerald-400 bg-emerald-400 text-black' : 'border-white/25 text-white hover:border-white/60'}`}
    >
      Scale notes only
    </button>
  );
}

/** Solo: on, the track plays alone; off, with the rest of the song. `locked`: why it cannot change now. */
export function SoloButton({ solo, onSolo, locked }: { solo: boolean; onSolo(on: boolean): void; locked: string | undefined }) {
  return (
    <button
      type="button"
      onClick={() => onSolo(!solo)}
      disabled={locked !== undefined}
      aria-pressed={solo}
      title={locked ?? (solo ? 'Solo: this track plays on its own. Click to hear the rest of the song with it.' : 'This track plays with the rest of the song. Click to hear it on its own.')}
      className={`h-8 rounded-full border px-3.5 text-[13px] font-semibold disabled:opacity-40 ${solo ? 'border-emerald-400 bg-emerald-400 text-black' : 'border-white/25 text-white hover:border-white/60'}`}
    >
      Solo
    </button>
  );
}

export function SmallButton({ label, onClick, children, producer }: { label: string; onClick(): void; children: string; producer?: string }) {
  return (
    <button type="button" onClick={onClick} {...(producer ? { 'data-producer': producer } : {})} aria-label={label} title={label} className="h-7 w-7 rounded-[6px] border border-line text-[14px] text-white/85 hover:border-white/50">
      {children}
    </button>
  );
}

function ActionButton({ onClick, disabled, title, children }: { onClick(): void; disabled?: boolean; title?: string | undefined; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="h-8 rounded-full border border-white/25 px-3.5 text-[13px] font-semibold text-white hover:border-white/60 disabled:opacity-40"
    >
      {children}
    </button>
  );
}

/** Column shading and lines for `beats` beats at `grid` notes per bar. */
function GridColumns({ beats, grid, pxPerBeat, height }: { beats: number; grid: Grid; pxPerBeat: number; height: number }) {
  const cellsPerBeat = grid / BEATS_PER_BAR;
  const cellW = pxPerBeat / cellsPerBeat;
  const cells = Math.round(beats * cellsPerBeat);
  return (
    <>
      {Array.from({ length: beats }, (_, b) =>
        Math.floor(b / BEATS_PER_BAR) % 2 ? (
          <span key={`s${b}`} className="absolute top-0 bg-white/[0.02]" style={{ left: b * pxPerBeat, width: pxPerBeat, height }} />
        ) : null,
      )}
      {Array.from({ length: cells }, (_, c) => {
        const onBar = (c / cellsPerBeat) % BEATS_PER_BAR === 0;
        const onBeat = c % cellsPerBeat === 0;
        // Zoomed far out: only the lines that stay readable.
        if (!onBar && !onBeat && cellW < 4) return null;
        if (!onBar && pxPerBeat < 6) return null;
        return (
          <span
            key={c}
            className={`absolute top-0 w-px ${onBar ? 'bg-white/35' : onBeat ? 'bg-white/15' : 'bg-white/[0.06]'}`}
            style={{ left: c * cellW, height }}
          />
        );
      })}
    </>
  );
}

interface SelectionProps {
  sel: BarRange | undefined;
  onSel(range: BarRange | undefined): void;
  looping: boolean;
  /** Pitched tracks: the cursor (beats from the section start), and its setter (undefined: no cursor). */
  cursor?: number;
  onCursor?(beat: number | undefined): void;
}

/** What Space does in the detail view: stops a take being recorded; else pauses, goes on where Learn paused, or plays. */
export function spaceAction(s: { recording: boolean; playing: boolean; learn: boolean }): 'stopRecording' | 'pause' | 'resume' | 'play' {
  if (s.recording) return 'stopRecording';
  if (s.playing) return 'pause';
  // In Learn, Space goes on from where it paused (owner 2026-11-29), not from the pattern's start.
  if (s.learn) return 'resume';
  return 'play';
}

/** Whether From start is offered: stopped, not recording, and Play would not already start at the snippet's first beat
 *  (a selection, or a cursor past it). */
export function fromStartShown(s: { playing: boolean; recording: boolean; sel: BarRange | undefined; cursor: number | undefined }): boolean {
  return !s.playing && !s.recording && (s.sel !== undefined || (s.cursor !== undefined && s.cursor > 0));
}

/** What Play loops: the selection; else from the cursor to the pattern's end; else the whole pattern. */
export function playRange(sel: BarRange | undefined, cursor: number | undefined, patternBeats: number): [number, number] {
  if (sel) return [sel.start, sel.end];
  // A cursor at the section's end (step entry moves it there) leaves nothing to play: from the start instead (R16).
  if (cursor === undefined || cursor >= patternBeats) return [0, patternBeats];
  return [cursor, patternBeats];
}

/**
 * Whether a key press moves the cursor: Right (1) or Left (-1), or undefined to leave the key alone. Arrows stay with
 * fields (the open word), menus and other widgets that use them (Radix menus skip their own handling once a press is
 * prevented), with any open menu, and with Learn (no cursor is drawn there).
 */
export function cursorArrow(
  key: string,
  target: Element | null,
  state: { cursor: number | undefined; learn: boolean; menuOpen: boolean },
): 1 | -1 | undefined {
  if (key !== 'ArrowRight' && key !== 'ArrowLeft') return undefined;
  if (state.cursor === undefined || state.learn || state.menuOpen) return undefined;
  if (!keyIsTheViews(target)) return undefined;
  return key === 'ArrowRight' ? 1 : -1;
}

/** The lead's melody view shown: the one chosen, but the written melody while keys or a take edit it (they go into the
 *  written melody, which As sung does not draw). */
export function melodyViewShown(chosen: 'written' | 'sung', s: { entering: boolean }): 'written' | 'sung' {
  return s.entering ? 'written' : chosen;
}

/** Whether Backspace or Delete pressed on `target` stays in the lead's detail view (review 2026-12-11): there Backspace
 *  takes out a played note, and neither key may reach the page, which would ask to delete the Vocal track. A key typed
 *  in a field (the open word) is the field's. */
export function leadKeepsDeleteKey(key: string, target: Element | null, state: { leadOn: boolean }): boolean {
  return state.leadOn && (key === 'Backspace' || key === 'Delete') && keyIsTheViews(target);
}

/** Whether a key pressed on `target` is the view's (the cursor's, step entry's): not when it is in a field (the open
 *  word), a menu or a widget that uses the key itself. */
/** Whether a key pressed on `target` is typed there: a text field, list box or editable text. */
export function spaceIsTyped(target: Element | null): boolean {
  if (!target) return false;
  const t = target as HTMLElement;
  return t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable;
}

export function keyIsTheViews(target: Element | null): boolean {
  if (!target) return true;
  const t = target as HTMLElement;
  if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable) return false;
  return !t.closest('[role="menu"], [role="menuitem"], [role="radiogroup"], [role="slider"], select, button[aria-haspopup]');
}

/**
 * A press on the piano roll's note area (owner 2026-12-11: "set the cursor in the piano roll"; the ruler alone is easy
 * to miss): released without a drag on empty space, it clears the selection and puts the cursor there, snapped like a
 * ruler click (Alt: exactly there). A press on a note (its word), or on the open word's box, is left to them.
 */
export function pressNoteArea(
  e: React.PointerEvent<HTMLElement>,
  opts: { el: HTMLElement; pxPerBeat: number; beats: number; grid: Grid; onSel(range: BarRange | undefined): void; onCursor(beat: number | undefined): void },
): void {
  // A press on a note moves the note; on empty space it does what a press on the ruler does, through the same code
  // (owner 2026-12-13: selecting on the ruler and among the notes should be one and the same).
  if ((e.target as Element).closest('[data-note], input, textarea, button')) return;
  pressRuler(e, opts);
}

/** A note drawn on empty space (owner 2026-12-13, as in Reaper): from the grid cell pressed to the grid line nearest the
 *  pointer, at least one grid step (with `exact`, Alt: where pressed and let go, at least a 64th); within the section.
 *  Undefined when the press is at the section's end. */
export function drawnNote(from: number, to: number, grid: Grid, exact: boolean, beats: number, pickupBeats = 0): { start: number; length: number } | undefined {
  const step = gridStep(grid);
  const start = Math.max(0 - pickupBeats, exact ? from : Math.floor(from / step + 1e-9) * step);
  const end = Math.min(beats, exact ? Math.max(start + 1 / 16, to) : Math.max(start + step, Math.round(to / step) * step));
  return end - start > 1e-9 ? { start, length: end - start } : undefined;
}

/** Scrolls the boxes `el` sits in up or down so the page height `y` is in their middle (a roll opening on its notes). */
export function centreRowInView(el: HTMLElement, y: number): void {
  for (let a = el.parentElement; a; a = a.parentElement) {
    if (!/auto|scroll/u.test(getComputedStyle(a).overflowY)) continue;
    const r = a.getBoundingClientRect();
    a.scrollTop += y - (r.top + r.height / 2);
  }
}

/** Scrolls the boxes `el` sits in so every point (page coordinates) shows, as a person scrolls to where they will
 *  click: each scrolled box that cuts a point off is scrolled to centre the points. */
/** Beats as typed and shown in the note properties (sums of beats rounded to a millionth). */
const beatText = (x: number) => String(Math.round(x * 1e6) / 1e6);

/**
 * The note properties as typed (start and length in beats from the section start, the pitch as the song stores it):
 * the note they set, or why not, naming the field (review ruling of Plan 2 Task 6: exact values off the roll's grid,
 * as in a DAW's note properties). `beats`: the section's length.
 */
export function notePropsEdit(typed: { readonly start: string; readonly length: string; readonly midi: string }, beats: number): { start: number; length: number; midi: number } | { error: string } {
  // plain decimals only (Number() would also take 0x10 or 1e1)
  const num = (what: string, text: string) => (/^\s*-?(\d+\.?\d*|\.\d+)\s*$/u.test(text) ? Number(text) : `The ${what} "${text}" is not a number.`);
  const start = num('start', typed.start);
  if (typeof start === 'string') return { error: start };
  const length = num('length', typed.length);
  if (typeof length === 'string') return { error: length };
  const midi = num('pitch', typed.midi);
  if (typeof midi === 'string') return { error: midi };
  if (start < 0) return { error: `The start ${beatText(start)} is before the section: it starts at beat 0.` };
  if (!(length > 0)) return { error: `The length ${beatText(length)} beats is not a note: a length must be more than 0 beats.` };
  const end = start + length;
  if (end > beats + 1e-9) return { error: `The note ends at beat ${beatText(end)}, past the section's end (beat ${beatText(beats)}).` };
  if (!Number.isInteger(midi) || midi < 0 || midi > 127) return { error: `The pitch ${typed.midi} is not a MIDI note (a whole number from 0 to 127).` };
  return { start, length, midi };
}

/** Whether typed properties change the note (Enter with nothing changed makes no edit). */
export function notePropsChanged(note: { readonly start: number; readonly length: number; readonly midi: number }, to: { readonly start: number; readonly length: number; readonly midi: number }): boolean {
  return Math.abs(note.start - to.start) > 1e-9 || Math.abs(note.length - to.length) > 1e-9 || note.midi !== to.midi;
}

/** A selected note's properties (a melodic part): its start, length and pitch, typed and set with Enter. */
export function NoteProps({ note, beats, onSet }: { note: { readonly start: number; readonly length: number; readonly midi: number }; beats: number; onSet(to: { start: number; length: number; midi: number }): void }) {
  const [draft, setDraft] = useState({ start: beatText(note.start), length: beatText(note.length), midi: String(note.midi) });
  const [error, setError] = useState<string | undefined>(undefined);
  const commit = () => {
    const r = notePropsEdit(draft, beats);
    if ('error' in r) return setError(r.error);
    setError(undefined);
    if (notePropsChanged(note, r)) onSet(r);
  };
  const field = (key: 'start' | 'length' | 'midi', label: string, producer: string) => (
    <label className="flex items-center gap-1">
      <span className="text-white/55">{label}</span>
      <input
        type="text"
        inputMode="decimal"
        data-producer={producer}
        value={draft[key]}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') commit();
        }}
        className="h-6 w-16 rounded-[3px] border border-white/20 bg-[#1d1e22] px-1 font-mono text-[11px] text-white"
      />
    </label>
  );
  return (
    <div className="flex flex-wrap items-center gap-3 px-2 py-1 text-[11px]" data-producer="note-props" onPointerDown={(e) => e.stopPropagation()}>
      <span className="font-semibold text-white/80">Note</span>
      {field('start', 'Start (beats)', 'note-start')}
      {field('length', 'Length (beats)', 'note-length')}
      {field('midi', 'Pitch (MIDI)', 'note-pitch')}
      <span className="text-white/40">Enter sets it</span>
      {error ? (
        <span className="text-err" data-producer="note-props-error">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export function scrollPointsIntoView(el: HTMLElement, points: readonly { x: number; y: number }[], gutter = 0): void {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [midX, midY] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  for (let a = el.parentElement; a; a = a.parentElement) {
    const o = getComputedStyle(a);
    if (!/auto|scroll/u.test(`${o.overflowX} ${o.overflowY}`)) continue;
    const r = a.getBoundingClientRect();
    // the key labels (`gutter` px, sticky at the left) cover the roll's left edge: a place there does not show
    const left = r.left + gutter;
    if (xs.some((x) => x < left || x > r.right)) a.scrollLeft += midX - (left + r.right) / 2;
    if (ys.some((y) => y < r.top || y > r.bottom)) a.scrollTop += midY - (r.top + r.height / 2);
  }
}

/** The key row under a point `y` px below the top of the note area (the highest row `high`, rows `rowH` px tall). */
export function pitchAtY(y: number, high: number, rowH: number): number {
  return high - Math.floor(y / rowH);
}

/**
 * The left button on the lead's empty space draws a note, as in Reaper (owner 2026-12-13): dragging past the threshold
 * shows it (onDraft) and letting go adds it (onDraw); a press that does not move is a click (onClick: the cursor, as
 * on the ruler). Positions against `el`, whose top-left is beat 0 of the highest row.
 */
export function pressDraw(
  e: React.PointerEvent<HTMLElement>,
  opts: {
    el: HTMLElement;
    pxPerBeat: number;
    beats: number;
    grid: Grid;
    high: number;
    rowH: number;
    onDraft(note: { start: number; length: number; pitch: number } | undefined): void;
    onDraw(note: { start: number; length: number; pitch: number }): void;
    onClick(beat: number, ev: PointerEvent): void;
    /** Beats before the section a note may be drawn in (a pickup); 0 when absent. */
    pickupBeats?: number;
  },
): void {
  if (e.button !== 0) return;
  const { el, pxPerBeat, beats, grid } = opts;
  const box = el.getBoundingClientRect();
  const x0 = e.clientX;
  const from = (x0 - box.left) / pxPerBeat;
  const pitch = pitchAtY(e.clientY - box.top, opts.high, opts.rowH);
  let dragging = false;
  let note: { start: number; length: number; pitch: number } | undefined;
  const at = (ev: PointerEvent) => {
    const n = drawnNote(from, (ev.clientX - el.getBoundingClientRect().left) / pxPerBeat, grid, ev.altKey, beats, opts.pickupBeats ?? 0);
    return n && { ...n, pitch };
  };
  const move = (ev: PointerEvent) => {
    if (!dragging && Math.abs(ev.clientX - x0) < DRAG_THRESHOLD) return;
    dragging = true;
    ev.preventDefault();
    note = at(ev);
    opts.onDraft(note);
  };
  const stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
  };
  const up = (ev: PointerEvent) => {
    stop();
    if (!dragging) return opts.onClick(Math.max(0, Math.min(beats, (ev.clientX - el.getBoundingClientRect().left) / pxPerBeat)), ev);
    if (note) opts.onDraw(note);
    else opts.onDraft(undefined);
  };
  // A cancelled touch draws nothing and leaves no listener behind.
  const cancel = () => {
    stop();
    opts.onDraft(undefined);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}

/** The cursor moved one grid step forward (1) or back (-1), kept within the section. */
export function cursorStep(cursor: number, dir: 1 | -1, grid: Grid, beats: number): number {
  return Math.min(beats, Math.max(0, cursor + dir * gridStep(grid)));
}

/** A click on a note in the score: the cursor goes to its beat; on the lead, `openWord` also opens its word. */
/** The score's Shift+click selection: the notes starting from the earlier of the cursor and the clicked beat to the
 *  later one, both included, to their end (beats from the passage start; the cursor may sit where no note starts). */
export function scoreSelection(notes: readonly { readonly start: number; readonly length: number }[], cursor: number, beat: number): BarRange {
  const start = Math.min(cursor, beat);
  const last = Math.max(cursor, beat);
  const ends = notes.filter((n) => n.start >= start - 1e-6 && n.start <= last + 1e-6).map((n) => n.start + n.length);
  return { start, end: Math.max(last, ...ends) };
}

export function scorePick(onCursor: (beat: number) => void, openWord: ((beat: number) => void) | undefined): (beat: number) => void {
  return (beat) => {
    onCursor(beat);
    openWord?.(beat);
  };
}

/**
 * A press on the ruler: a drag selects (and takes the cursor away); a click without a drag clears the selection and,
 * where there is a cursor, puts it at the click, snapped to the grid (Alt: exactly there).
 */
export function pressRuler(
  e: React.PointerEvent<HTMLElement>,
  opts: { el: HTMLElement; pxPerBeat: number; beats: number; grid: Grid; onSel(range: BarRange | undefined): void; onCursor?(beat: number | undefined): void },
): void {
  const { el, pxPerBeat, beats, grid, onSel, onCursor } = opts;
  beginRangeDrag(e, {
    el,
    pxPerBar: pxPerBeat,
    totalBars: beats,
    snap: gridSnap(grid, beats),
    onRange: (r) => {
      onSel(r);
      onCursor?.(undefined);
    },
    onClick: (beat, ev) => {
      onSel(undefined);
      onCursor?.(snapBeat(beat, grid, ev.altKey, beats));
    },
  });
}

/** Snap to the grid's cells (in beats), unless `exact`. */
function gridSnap(grid: Grid, total: number) {
  const unit = BEATS_PER_BAR / grid;
  return (v: number, exact: boolean) => {
    const c = Math.max(0, Math.min(total, v));
    return exact ? c : Math.max(0, Math.min(total, Math.round(c / unit) * unit));
  };
}

/** The selectable area: beat ruler on top (drag it to select), body below, selection over both. */
function Selectable({
  beats,
  pxPerBeat,
  grid,
  sel,
  onSel,
  looping,
  onCursor,
  resing,
  leadW = 0,
  children,
}: SelectionProps & { beats: number; pxPerBeat: number; grid: Grid; resing?: ResingMenuProps | undefined; leadW?: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const snap = gridSnap(grid, beats);
  return (
    <div ref={ref} className="relative min-w-max select-none">
      <div className="sticky top-0 z-10 flex bg-[#2c2d32]" style={{ height: 20 }}>
        <div className="sticky left-0 z-10 shrink-0 bg-[#2c2d32] pl-3 text-[10px] leading-[20px] text-white/35" style={{ width: LABEL_W }}>
          Drag to select
        </div>
        {leadW > 0 ? <div className="shrink-0 border-r border-white/20 bg-black/30 pl-1 text-[10px] leading-[20px] text-white/35" style={{ width: leadW }}>before</div> : null}
        <ResingMenu resing={resing}>
        <div
          className="relative cursor-crosshair"
          style={{ width: beats * pxPerBeat }}
          onPointerDown={(e) => pressRuler(e, { el: e.currentTarget, pxPerBeat, beats, grid, onSel, ...(onCursor ? { onCursor } : {}) })}
          title={onCursor ? `Drag to select; click to place the cursor (Alt: off the grid)${resing ? '; right-click to re-sing lines' : ''}` : 'Drag to select (click to clear)'}
        >
          <BeatMarks beats={beats} pxPerBeat={pxPerBeat} />
        </div>
        </ResingMenu>
      </div>
      {children}
      {sel ? (
        <SelectionOverlay
          range={sel}
          pxPerUnit={pxPerBeat}
          total={beats}
          offsetPx={LABEL_W + leadW}
          looping={looping}
          originX={() => ref.current!.getBoundingClientRect().left + LABEL_W + leadW}
          snap={snap}
          onChange={(r) => {
            onSel(r);
            onCursor?.(undefined);
          }}
          zIndex={6}
        />
      ) : null}
    </div>
  );
}

function BeatMarks({ beats, pxPerBeat }: { beats: number; pxPerBeat: number }) {
  // Beat labels when there is room; otherwise bar numbers, thinned out as needed.
  const showBeats = pxPerBeat >= 22;
  const barPx = pxPerBeat * BEATS_PER_BAR;
  const barEvery = barPx >= 26 ? 1 : barPx >= 13 ? 2 : barPx >= 7 ? 4 : 8;
  return (
    <>
      {Array.from({ length: beats }, (_, b) => {
        const onBar = b % BEATS_PER_BAR === 0;
        const bar = Math.floor(b / BEATS_PER_BAR);
        if (!onBar && !showBeats) return null;
        if (onBar && bar % barEvery !== 0) return null;
        return (
          <span
            key={b}
            className={`absolute top-0 h-full border-l pl-1 font-mono text-[10px] leading-[20px] ${onBar ? 'border-white/40 text-white/80' : 'border-white/10 text-white/40'}`}
            style={{ left: b * pxPerBeat }}
          >
            {onBar ? bar + 1 : `.${(b % BEATS_PER_BAR) + 1}`}
          </span>
        );
      })}
    </>
  );
}

function Playhead({ head, pxPerBeat }: { head: number | undefined; pxPerBeat: number }) {
  if (head === undefined) return null;
  return <span className="pointer-events-none absolute top-0 bottom-0 z-[5] w-[2px] bg-accent" style={{ left: head * pxPerBeat }} />;
}

/** One bar's drum notes (bar: 1-based), moved to the start, for the grid's bar choice. */
export function notesOfBar(notes: readonly SeqNote[], bar: number): SeqNote[] {
  const from = (bar - 1) * BEATS_PER_BAR;
  return notes.filter((n) => n.start >= from - 1e-9 && n.start < from + BEATS_PER_BAR - 1e-9).map((n) => ({ ...n, start: n.start - from }));
}

/**
 * The bar the engine repeats: per kit piece, the hits of the first bar of
 * the section that has that piece (as the engine adapter lowers it), on
 * the 32nd grid. Returns piece pitch → set of 32nd steps.
 */
export function drumBarPattern(notes: readonly SeqNote[], barCount: number): Map<number, Set<number>> {
  const byPitch = new Map<number, Map<number, Set<number>>>();
  for (const n of notes) {
    if (n.pitch === null) continue;
    const bar = Math.floor(n.start / BEATS_PER_BAR + 1e-9);
    if (bar < 0 || bar >= barCount) continue;
    const step = Math.round((n.start - bar * BEATS_PER_BAR) * STEPS_PER_BEAT_32);
    if (step < 0 || step >= 32) continue;
    const bars = byPitch.get(n.pitch) ?? new Map<number, Set<number>>();
    const set = bars.get(bar) ?? new Set<number>();
    set.add(step);
    bars.set(bar, set);
    byPitch.set(n.pitch, bars);
  }
  const out = new Map<number, Set<number>>();
  for (const [pitch, bars] of byPitch) out.set(pitch, bars.get(Math.min(...bars.keys()))!);
  return out;
}

function DrumBar({
  notes,
  barCount,
  grid,
  pxPerBeat,
  color,
  head,
  onCell,
  rowH: DRUM_ROW_H,
  kit,
  onDrumSound,
  busy,
  ...selection
}: SelectionProps & {
  kit: { kit: readonly DrumKitRow[] } | { error: string } | undefined;
  onDrumSound: ((row: DrumKitRow, action: 'replace' | 'reset') => void) | undefined;
  busy: boolean;
  /** Row height (vertical zoom). */
  rowH: number;
  notes: SeqNote[];
  barCount: number;
  grid: Grid;
  pxPerBeat: number;
  color: string;
  head: number | undefined;
  onCell(pitch: number, step: number, on: boolean): void;
}) {
  const pattern = useMemo(() => drumBarPattern(notes, barCount), [notes, barCount]);
  // The whole kit, used pieces or not, plus any note outside it.
  const pitches = [...DRUM_KIT.map((d) => d.pitch), ...[...pattern.keys()].filter((p) => !DRUM_KIT.some((d) => d.pitch === p))];
  const height = pitches.length * DRUM_ROW_H;
  const stepsPerCell = 32 / grid;
  const cellW = (pxPerBeat * BEATS_PER_BAR) / grid;
  const stepW = pxPerBeat / STEPS_PER_BEAT_32;
  const gridW = pxPerBeat * BEATS_PER_BAR;

  return (
    <Selectable beats={BEATS_PER_BAR} pxPerBeat={pxPerBeat} grid={grid} {...selection}>
      <div className="flex">
        <div className="sticky left-0 z-10 shrink-0 bg-[#2a2b30]" style={{ width: LABEL_W }}>
          {pitches.map((p) => {
            const role = DRUM_ROLE_BY_PITCH.get(p);
            const row = kit && 'kit' in kit && role ? kit.kit.find((k) => k.role === role) : undefined;
            const sound = kit === undefined ? '…' : 'error' in kit ? '' : (row?.name ?? '');
            const two = DRUM_ROW_H >= 30;
            const label = (
              <span className="flex min-w-0 flex-1 flex-col justify-center leading-tight">
                <span className={`truncate text-[12px] ${pattern.has(p) ? 'text-white/85' : 'text-white/35'}`}>
                  {drumName(p)}
                  {!two && sound ? <span className="text-white/40"> · {sound}</span> : null}
                </span>
                {two && sound ? <span className={`truncate text-[10px] ${row?.overridden ? 'text-sky-300/80' : 'text-white/40'}`}>{sound}</span> : null}
              </span>
            );
            return (
              <DrumRowMenu key={p} row={row} busy={busy} onDrumSound={onDrumSound}>
              <div className="flex border-b border-white/5 pl-3 pr-1" style={{ height: DRUM_ROW_H }} title={row?.name ? `${drumName(p)}: ${row.name}${row.overridden ? ' (replaced)' : ''}` : undefined}>
                {row && onDrumSound ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild disabled={busy}>
                      <button type="button" className="flex min-w-0 flex-1 items-center gap-1 text-left hover:text-white" aria-label={`${drumName(p)}: ${row.name ?? 'no sound'}. Replace the sound`}>
                        {label}
                        <span className="shrink-0 text-[10px] text-white/30" aria-hidden="true">▾</span>
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="z-[70] min-w-[230px] rounded-[10px] border border-line bg-panel p-1 text-white shadow-2xl">
                      <DropdownMenuLabel className="px-3 py-2 text-[12px] font-normal text-white/50">
                        {row.label}: {row.name ?? 'no sound'}
                        {row.overridden ? ' (replaced)' : ''}
                      </DropdownMenuLabel>
                      <DropdownMenuItem onSelect={() => onDrumSound(row, 'replace')} className="cursor-pointer rounded-[6px] px-3 py-2 text-[13px] outline-none data-[highlighted]:bg-white/10">
                        Replace the sound…
                      </DropdownMenuItem>
                      {row.overridden ? (
                        <DropdownMenuItem onSelect={() => onDrumSound(row, 'reset')} className="cursor-pointer rounded-[6px] px-3 py-2 text-[13px] outline-none data-[highlighted]:bg-white/10">
                          Back to the style&rsquo;s own sound
                        </DropdownMenuItem>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  label
                )}
              </div>
              </DrumRowMenu>
            );
          })}
        </div>
        <div className="relative" style={{ width: gridW, height }}>
          <GridColumns beats={BEATS_PER_BAR} grid={grid} pxPerBeat={pxPerBeat} height={height} />
          {pitches.map((p, row) => {
            const steps = pattern.get(p) ?? new Set<number>();
            const role = DRUM_ROLE_BY_PITCH.get(p);
            const kitRow = kit && 'kit' in kit && role ? kit.kit.find((k) => k.role === role) : undefined;
            return (
              <DrumRowMenu key={p} row={kitRow} busy={busy} onDrumSound={onDrumSound}>
              <div className="absolute left-0 right-0 border-b border-white/5" style={{ top: row * DRUM_ROW_H, height: DRUM_ROW_H }}>
                {/* Clickable cells at the grid resolution. */}
                {Array.from({ length: grid }, (_, c) => {
                  const step = c * stepsPerCell;
                  const on = steps.has(step);
                  return (
                    <button
                      key={c}
                      type="button"
                      data-producer="drum-cell"
                      data-producer-key={`${p}/${step}`}
                      onClick={() => onCell(p, step, !on)}
                      aria-label={`${drumName(p)}, ${fmtStep(step)}: ${on ? 'remove hit' : 'add hit'}`}
                      className="absolute top-0 h-full hover:bg-white/[0.08]"
                      style={{ left: c * cellW, width: cellW }}
                    />
                  );
                })}
                {/* Hits, at their exact 32nd (also those between grid cells). */}
                {[...steps].map((step) => {
                  const aligned = step % stepsPerCell === 0;
                  return (
                    <span
                      key={step}
                      className="pointer-events-none absolute top-[4px] rounded-[3px]"
                      style={{
                        left: step * stepW + 2,
                        width: Math.max(4, (aligned ? cellW : stepW) - 4),
                        height: DRUM_ROW_H - 8,
                        background: color,
                        opacity: aligned ? 1 : 0.55,
                      }}
                      title={`${drumName(p)} at ${fmtStep(step)}`}
                    />
                  );
                })}
              </div>
              </DrumRowMenu>
            );
          })}
          <Playhead head={head} pxPerBeat={pxPerBeat} />
        </div>
      </div>
    </Selectable>
  );
}

/** The Fill view's Paint choices, in plain words. */
const FILL_PAINT_LABELS: Readonly<Record<FillCell, string>> = {
  hit: 'Hit',
  accent: 'Accent (a loud hit)',
  soft: 'Soft hit',
  silent: "Silence (mutes the drum's own pattern)",
  none: "Clear (the drum's own pattern plays)",
};

/**
 * The fill that ends a section (Plan 2 Task 6b): per drum, the 32 steps of the bar it plays over. A cell is a hit, an
 * accent, a soft hit, silence (the drum's own pattern is muted there) or empty (the pattern plays: shown faintly from
 * the section's last bar). A click paints the cell with the chosen kind, or empties it when it has that kind already.
 */
/** What a click on a fill cell that is `now` puts there with `paint` chosen: the paint, or nothing when it is so already. */
export function fillClickCell(now: FillCell, paint: FillCell): FillCell {
  return now === paint ? 'none' : paint;
}

export function FillGrid({
  lanes,
  under,
  pxPerBeat,
  color,
  rowH,
  busy,
  onCell,
}: {
  lanes: Readonly<Record<string, string>> | undefined;
  /** The section's last bar, moved to the start (what plays where the fill is empty). */
  under: readonly SeqNote[];
  pxPerBeat: number;
  color: string;
  rowH: number;
  busy: boolean;
  onCell(pitch: number, step: number, now: FillCell): void;
}) {
  const pattern = useMemo(() => drumBarPattern([...under], 1), [under]);
  const pitches = DRUM_KIT.map((d) => d.pitch).filter((p) => FILL_DRUM_BY_PITCH[p] !== undefined);
  const stepW = pxPerBeat / STEPS_PER_BEAT_32;
  const gridW = pxPerBeat * BEATS_PER_BAR;
  return (
    <div className="flex">
      <div className="sticky left-0 z-10 shrink-0 bg-[#2a2b30]" style={{ width: LABEL_W }}>
        {pitches.map((p) => (
          <div key={p} className="flex items-center border-b border-white/5 pl-3 text-[12px] text-white/85" style={{ height: rowH }}>
            {drumName(p)}
          </div>
        ))}
      </div>
      <div className="relative" style={{ width: gridW, height: pitches.length * rowH }}>
        <GridColumns beats={BEATS_PER_BAR} grid={32} pxPerBeat={pxPerBeat} height={pitches.length * rowH} />
        {pitches.map((p, row) => {
          const drum = FILL_DRUM_BY_PITCH[p]!;
          const cells = lanes?.[drum];
          const below = pattern.get(p) ?? new Set<number>();
          return (
            <div key={p} className="absolute left-0 right-0 border-b border-white/5" style={{ top: row * rowH, height: rowH }}>
              {Array.from({ length: 32 }, (_, step) => {
                const ch = cells?.[step] ?? '-';
                const now = fillCellOf(ch);
                if (now === undefined) throw new Error(`The fill for ${drum} has a cell "${ch}" at step ${step} the Fill view does not know`);
                return (
                  <button
                    key={step}
                    type="button"
                    disabled={busy}
                    data-producer="drum-cell"
                    data-producer-key={`fill:${p}/${step}`}
                    onClick={() => onCell(p, step, now)}
                    aria-label={`${drumName(p)}, ${fmtStep(step)}: ${FILL_PAINT_LABELS[now]}`}
                    title={`${drumName(p)}, ${fmtStep(step)}: ${FILL_PAINT_LABELS[now]}`}
                    className="absolute top-0 flex h-full items-center justify-center hover:bg-white/[0.08]"
                    style={{ left: step * stepW, width: stepW }}
                  >
                    {now === 'none' ? (
                      below.has(step) ? <span className="pointer-events-none h-[40%] w-[60%] rounded-[2px] opacity-25" style={{ background: color }} /> : null
                    ) : now === 'silent' ? (
                      <span className="pointer-events-none text-[11px] leading-none text-white/40">×</span>
                    ) : (
                      <span
                        className="pointer-events-none rounded-[2px]"
                        style={{ background: color, width: '70%', height: now === 'soft' ? '40%' : '75%', opacity: now === 'soft' ? 0.6 : 1, outline: now === 'accent' ? '2px solid white' : undefined }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Right-click on a drum's row (its name or its line of hits; owner 2026-12-13): replace that drum alone, or put the
 *  style's own back. Without the kit or the replace action, just the children. */
function DrumRowMenu({ row, busy, onDrumSound, children }: { row: DrumKitRow | undefined; busy: boolean; onDrumSound: ((row: DrumKitRow, action: 'replace' | 'reset') => void) | undefined; children: ReactNode }) {
  if (!row || !onDrumSound) return <>{children}</>;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={busy}>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent className={FX_MENU} onContextMenu={(e) => e.preventDefault()}>
        <ContextMenuLabel className="px-3 py-2 text-[12px] font-normal text-white/50">
          {row.label}: {row.name ?? 'no sound'}
          {row.overridden ? ' (replaced)' : ''}
        </ContextMenuLabel>
        <ContextMenuItem className={FX_ITEM} onSelect={() => onDrumSound(row, 'replace')}>
          Replace the {row.label.toLowerCase()}…
        </ContextMenuItem>
        {row.overridden ? (
          <ContextMenuItem className={FX_ITEM} onSelect={() => onDrumSound(row, 'reset')}>
            Back to the style&rsquo;s own sound
          </ContextMenuItem>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** A 32nd step as beat.sub ("beat 2, 3rd 16th"). */
function fmtStep(step: number): string {
  const beat = Math.floor(step / 8) + 1;
  const rest = step % 8;
  return rest === 0 ? `beat ${beat}` : `beat ${beat} + ${rest}/32`;
}

export function PianoRoll({
  notes,
  beats,
  grid,
  pxPerBeat,
  color,
  head,
  keyH: KEY_ROW_H,
  lyric,
  fx,
  busy,
  ghosts,
  above,
  onPitch,
  onTiming,
  levels,
  onMoveNotes,
  onAdd,
  greyRanges,
  resing,
  resingOn,
  leadIn,
  pickups,
  onDelete,
  onNoteProps,
  aimOffset = 0,
  fullRange = false,
  ...selection
}: SelectionProps & {
  /** A melodic part: the one selected note's start, length and pitch (as stored) typed in its properties (its index). */
  onNoteProps?: (i: number, to: { start: number; length: number; midi: number }) => void;
  /** A melodic part: every MIDI note has a row (its notes shown `aimOffset` higher), the roll scrolled to the part's
   *  notes when it opens, so any pitch can be reached by scrolling, as in a DAW (an empty part: around middle C). */
  fullRange?: boolean;
  /** A melodic part (Plan 2 Task 2): a click on a note selects it (Shift+click adds or takes it out), Delete or
   *  Backspace takes the selected notes out (their indices). */
  onDelete?: (idx: readonly number[]) => void;
  /** Semitones from the notes as the song stores them to the rows they are shown on (a sound the engine plays an
   *  octave up: 12): the AI producer aims at stored notes (producer/bridge.ts pianoRollPoints). */
  aimOffset?: number;
  /** The lead vocal: a note drawn on empty space, as in Reaper (owner 2026-12-13): a left drag draws it, a double-click
   *  adds one a grid step long; its start, length (beats) and pitch. A right drag there selects. */
  onAdd?: (start: number, length: number, midi: number) => void;
  /** The lead's line takes: notes starting in these ranges (beats from the section start: lines changed since they were
   *  sung) are drawn in the grey of clips that do not play. */
  greyRanges?: readonly LineRange[];
  /** The lead's line takes: Re-sing on the right-click menus of the ruler and the notes (for the selection or cursor). */
  resing?: ResingMenuProps;
  /** Re-sing for notes right-clicked (their starts): their lines, not the cursor's. */
  resingOn?: (starts: readonly number[]) => ResingMenuProps | undefined;
  /** The upbeat: the notes of the bar before the section (beats from that bar's start), drawn greyed before it. */
  leadIn?: readonly SeqNote[];
  /** The lead's own pickup (owner 2026-12-13): its notes may be drawn and moved into the bar before the section. */
  pickups?: boolean;
  /** The lead vocal: a note dragged up or down, its index and new pitch (owner 2026-12-11: only its pitch changes). */
  onPitch?: (i: number, midi: number) => void;
  /** The lead vocal: a note moved in time (dragged sideways) or made longer or shorter (its right edge dragged): its
   *  index, new start and length in beats (owner 2026-12-12: "adjust note lengths and adjust the position slightly"). */
  onTiming?: (i: number, start: number, length: number) => void;
  /** The lead vocal: the notes selected (dragging across the ruler or empty space) dragged together by one of them: their
   *  indices, semitones up (rows) and beats later (shift); one of the two is 0 (owner 2026-12-12). */
  onMoveNotes?: (idx: readonly number[], rows: number, shift: number) => void;
  /** The As sung view: the written notes the sung ones differ from, drawn as dashed outlines behind them. */
  ghosts?: readonly SeqNote[];
  /** A lane under the ruler, above the keys (the lead: its chords, or Detect chords' proposal). */
  above?: ReactNode;
  /** Height of one key row (vertical zoom). */
  keyH: number;
  /** The lead vocal: right-click a note (or a selection) → Add vocal effect. */
  fx?: PianoRollFx;
  /** The lead vocal: the notes made quieter, drawn fainter with their level; right-click → Volume (onSet absent: busy). */
  levels?: PianoRollLevels;
  /** The lead vocal: click a word to change it, Tab to the next note, Enter saves, Esc closes the word. */
  lyric?: LyricEdit;
  busy?: boolean;
  notes: SeqNote[];
  beats: number;
  grid: Grid;
  pxPerBeat: number;
  color: string;
  head: number | undefined;
}) {
  // A lead with no notes yet (MIDI step entry starts there) shows the singing range around middle C.
  const ps = notes.length + (ghosts?.length ?? 0) + (leadIn?.length ?? 0) > 0 ? [...notes, ...(ghosts ?? []), ...(leadIn ?? [])].map((n) => n.pitch!) : [60, 72];
  const leadW = leadIn ? LEAD_IN_BEATS * pxPerBeat : 0;
  // The lead's pickups (notes before the section) are drawn over the bar before it, and can be drawn and moved there.
  const pickupBeats = pickups && leadIn ? LEAD_IN_BEATS : 0;
  // At least an octave and a half of keys, centred on the part.
  const spread = Math.max(...ps) - Math.min(...ps);
  const extra = Math.max(2, Math.ceil((18 - spread) / 2));
  const high = fullRange ? MIDI_TOP + aimOffset : Math.max(...ps) + extra;
  const low = fullRange ? aimOffset : Math.min(...ps) - extra;
  const rows = high - low + 1;
  const height = rows * KEY_ROW_H;
  const gridW = beats * pxPerBeat;
  const isBlack = (p: number) => [1, 3, 6, 8, 10].includes(((p % 12) + 12) % 12);
  const editing = lyric?.editing;
  const draft = lyric?.draft ?? {};
  /** The notes (their starts) the open right-click menu is on. */
  const [fxNotes, setFxNotes] = useState<number[] | undefined>(undefined);
  /** A note being dragged: its index, where the press was, and how it has moved. `edge`: its right edge, so its length
   *  changes; else the first few pixels decide whether it moves up or down (rows, up positive) or in time (beats). */
  const [drag, setDrag] = useState<{ i: number; x0: number; y0: number; grip: NoteGrip; axis?: 'pitch' | 'time'; rows: number; beats: number; group?: readonly number[]; held?: string } | undefined>(undefined);
  /** The notes as a key: a released drag stays drawn where it was let go (`held`: the notes then) until the edit's
   *  notes arrive or the edit ends, so the note does not jump back meanwhile (owner 2026-12-13). */
  const notesKey = notes.map((n) => `${n.start}:${n.length}:${n.pitch}`).join(' ');
  const wasBusy = useRef(busy === true);
  /** A note being drawn on empty space (onAdd), held where it was let go like a dragged one. */
  const [drawn, setDrawn] = useState<{ start: number; length: number; pitch: number; held?: string } | undefined>(undefined);
  useEffect(() => {
    if (drag?.held !== undefined && heldDragDone(drag.held, notesKey, wasBusy.current, busy === true)) setDrag(undefined);
    if (drawn?.held !== undefined && heldDragDone(drawn.held, notesKey, wasBusy.current, busy === true)) setDrawn(undefined);
    wasBusy.current = busy === true;
  }, [notesKey, busy, drag, drawn]);
  /** A right press on empty space (Reaper: a right drag selects, a right click opens the menu): whether it dragged,
   *  whether the browser's menu event came at the press (Mac, Linux) and was held back, whether the button is up. */
  const rightPress = useRef<{ dragged: boolean; swallowed: boolean; up: boolean } | undefined>(undefined);
  /** The notes the selection takes: dragging one of them (by its middle) moves them all. */
  const selected = onMoveNotes !== undefined && !busy ? notesInSelection(notes, selection.sel) : [];
  /** Whether note k moves with the drag, and by how much in time. */
  const inDrag = (k: number) => drag !== undefined && (drag.group ? drag.group.includes(k) : drag.i === k);
  const groupShift = (d: { group?: readonly number[]; beats: number }) =>
    d.group ? groupTimeShift(notes, d.group[0]!, d.group[d.group.length - 1]!, d.beats, gridStep(grid), beats, pickupBeats) : 0;
  /** A drag just ended: the click that follows it does not open the word. */
  const dragged = useRef(false);
  const movable = onPitch !== undefined && !busy;
  const retimable = onTiming !== undefined && !busy;
  const timeShift = (d: { i: number; grip: NoteGrip; beats: number }) => noteTimeShift(notes, d.i, d.beats, d.grip, gridStep(grid), beats, pickupBeats);
  /** The part of a note a press at clientX takes: an edge within a few pixels (a third of a short note), else the note. */
  const gripAt = (box: DOMRect, clientX: number): NoteGrip => {
    const near = Math.min(EDGE_PX, box.width / 3);
    return !retimable ? 'move' : box.right - clientX <= near ? 'end' : clientX - box.left <= near ? 'start' : 'move';
  };
  /** The row a note is being dragged up or down to, or drawn on: marked across the roll and on its key (owner
   *  2026-12-13: the keys are far from the note dragged). */
  const targetPitch = dragTargetPitch(notes, drag, drawn);
  /** A melodic part: the notes clicked (selected for Delete), cleared when the notes change. */
  const [picked, setPicked] = useState<readonly number[]>([]);
  useEffect(() => setPicked([]), [notesKey]);
  useEffect(() => {
    if (!onDelete || picked.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'Delete' && e.key !== 'Backspace') || e.repeat || !keyIsTheViews(e.target as Element | null)) return;
      if (document.querySelector('[role="menu"]') !== null) return;
      // the page would ask to delete the track
      e.preventDefault();
      e.stopImmediatePropagation();
      onDelete(picked);
      setPicked([]);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onDelete, picked]);
  // The AI producer aims at the roll by beat and stored note (producer/bridge.ts): where they are on the page, the roll
  // scrolled first so they show.
  const areaRef = useRef<HTMLDivElement | null>(null);
  // A full-range roll opens on its notes (the middle of their rows centred where the roll scrolls).
  const centredOnce = useRef(false);
  useEffect(() => {
    const area = areaRef.current;
    if (!fullRange || !area || centredOnce.current) return;
    centredOnce.current = true;
    const mid = (Math.max(...ps) + Math.min(...ps)) / 2;
    centreRowInView(area, area.getBoundingClientRect().top + (high - mid + 0.5) * KEY_ROW_H);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the roll opens
  }, [fullRange]);
  const aimRef = useRef<((points: readonly { beat: number; midi: number }[]) => { x: number; y: number }[]) | undefined>(undefined);
  useEffect(
    () => {
      const aim = (points: readonly { beat: number; midi: number }[]) => {
        const area = areaRef.current;
        if (!area) throw new Error('The piano roll is not on the page.');
        const rowsOf = points.map((p) => {
          const row = high - (p.midi + aimOffset);
          if (row < 0 || row >= rows) throw new Error(`The piano roll shows ${midiName(low)} to ${midiName(high)}: the note ${p.midi} (shown as ${midiName(p.midi + aimOffset)}) is not on it.`);
          if (p.beat < 0 || p.beat > beats) throw new Error(`The piano roll shows beats 0 to ${beats}: beat ${p.beat} is not on it.`);
          return row;
        });
        const at = () => {
          const box = area.getBoundingClientRect();
          return points.map((p, i) => ({ x: box.left + p.beat * pxPerBeat, y: box.top + (rowsOf[i]! + 0.5) * KEY_ROW_H }));
        };
        scrollPointsIntoView(area, at(), LABEL_W);
        return at();
      };
      aimRef.current = aim;
      setPianoRollAim(aim);
    },
    [high, low, rows, beats, pxPerBeat, KEY_ROW_H, aimOffset],
  );
  // Gone from the page: its aim taken away, unless another roll has put its own there since.
  useEffect(() => () => clearPianoRollAim(aimRef.current), []);
  return (
    <Selectable beats={beats} pxPerBeat={pxPerBeat} grid={grid} resing={resing} leadW={leadW} {...selection}>
      {onNoteProps && picked.length === 1 && notes[picked[0]!]?.pitch != null ? (
        <div className="sticky left-0 top-0 z-20 bg-[#2a2b30]">
          <NoteProps key={`${notesKey}/${picked[0]}`} note={{ start: notes[picked[0]!]!.start, length: notes[picked[0]!]!.length, midi: notes[picked[0]!]!.pitch! - aimOffset }} beats={beats} onSet={(to) => onNoteProps(picked[0]!, to)} />
        </div>
      ) : null}
      {above}
      <div className="flex">
        <div className="sticky left-0 z-10 shrink-0 bg-[#2a2b30]" style={{ width: LABEL_W }}>
          {Array.from({ length: rows }, (_, i) => high - i).map((p) => (
            <div
              key={p}
              {...(p === targetPitch ? { 'data-target-key': '' } : {})}
              className={`flex items-center justify-end border-b border-black/40 pr-2 font-mono text-[9px] ${p === targetPitch ? 'bg-amber-300 font-semibold text-black' : isBlack(p) ? 'bg-black/60 text-white/30' : 'bg-white/[0.07] text-white/55'}`}
              style={{ height: KEY_ROW_H }}
            >
              {p === targetPitch || !isBlack(p) ? midiName(p) : ''}
            </div>
          ))}
        </div>
        {leadIn ? <LeadInBar notes={leadIn} high={high} rows={rows} rowH={KEY_ROW_H} pxPerBeat={pxPerBeat} isBlack={isBlack} /> : null}
        {/* Notes that ring past the section's end are cut at its edge. */}
        <FxMenu fx={fx} resing={fxNotes !== undefined && resingOn ? (resingOn(fxNotes) ?? resing) : resing} levels={levels} notes={notes} menuFor={fxNotes} onClose={() => setFxNotes(undefined)}>
        <div
          ref={areaRef}
          data-producer="piano-roll"
          // the AI producer waits while an edit is on its way (its notes would not be drawn)
          {...(busy ? { 'aria-disabled': true } : {})}
          tabIndex={-1}
          className={`outline-none ${pickupBeats > 0 ? 'relative' : 'relative overflow-hidden'}`}
          // with pickups the notes show over the bar before the section too (clipped there, not at the section's start)
          style={{ width: gridW, height, ...(pickupBeats > 0 ? { clipPath: `inset(0 0 0 -${leadW}px)` } : {}) }}
          onPointerDown={(e: React.PointerEvent<HTMLElement>) => {
            if ((e.target as Element).closest('[data-note], input, textarea, button')) return;
            if (picked.length > 0) setPicked([]);
            const area = e.currentTarget;
            if (e.button === 2) {
              // Reaper: a right drag on empty space selects; a right click opens the menu (on its button-up).
              const g = { dragged: false, swallowed: false, up: false };
              rightPress.current = g;
              window.addEventListener('pointerup', () => setTimeout(() => (rightPress.current === g && g.dragged ? (rightPress.current = undefined) : undefined), 300), { once: true });
              beginRangeDrag(e, {
                el: area,
                pxPerBar: pxPerBeat,
                totalBars: beats,
                snap: gridSnap(grid, beats),
                button: 2,
                onRange: (r) => {
                  g.dragged = true;
                  selection.onSel(r);
                  selection.onCursor?.(undefined);
                },
                onClick: (_beat, ev) => {
                  g.up = true;
                  if (!g.swallowed) return; // the browser's own menu event is still to come (Windows)
                  rightPress.current = undefined;
                  area.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ev.clientX, clientY: ev.clientY, button: 2 }));
                },
              });
              return;
            }
            if (onAdd && !busy) {
              pressDraw(e, {
                el: area,
                pxPerBeat,
                beats,
                grid,
                high,
                rowH: KEY_ROW_H,
                onDraft: setDrawn,
                onDraw: (n) => {
                  setDrawn({ ...n, held: notesKey });
                  onAdd(n.start, n.length, n.pitch);
                },
                pickupBeats,
                onClick: (beat, ev) => {
                  selection.onSel(undefined);
                  selection.onCursor?.(snapBeat(beat, grid, ev.altKey, beats));
                },
              });
              return;
            }
            if (selection.onCursor) pressNoteArea(e, { el: area, pxPerBeat, beats, grid, onSel: selection.onSel, onCursor: selection.onCursor });
          }}
          {...(onAdd && !busy
            ? {
                onDoubleClick: (e: React.MouseEvent<HTMLElement>) => {
                  if ((e.target as Element).closest('[data-note], input, textarea, button')) return;
                  const box = e.currentTarget.getBoundingClientRect();
                  const beat = (e.clientX - box.left) / pxPerBeat;
                  const n = drawnNote(beat, beat, grid, false, beats, pickupBeats);
                  if (!n) return;
                  const pitch = pitchAtY(e.clientY - box.top, high, KEY_ROW_H);
                  setDrawn({ ...n, pitch, held: notesKey });
                  onAdd(n.start, n.length, pitch);
                },
              }
            : {})}
          onContextMenu={(e: React.MouseEvent) => {
            const el = (e.target as HTMLElement).closest('[data-note]');
            const g = rightPress.current;
            if (el === null && g && e.nativeEvent.isTrusted) {
              // the browser's menu event for a right press on empty space: held back while the button is down (it may
              // become a drag) and after a drag; let through on a click's button-up (Windows sends it then)
              if (!g.up || g.dragged) {
                e.preventDefault();
                g.swallowed = true;
                return;
              }
              rightPress.current = undefined;
            }
            if (!fx && !levels && !resingOn) return;
            const i = el === null ? undefined : Number(el.getAttribute('data-note'));
            setFxNotes(i === undefined ? undefined : notesForMenu(notes, i, selection.sel).map((k) => notes[k]!.start));
          }}
        >
          {Array.from({ length: rows }, (_, i) => high - i).map((p, i) => (
            <span key={p} className={`absolute left-0 right-0 ${isBlack(p) ? 'bg-black/25' : ''} ${p % 12 === 0 ? 'border-b border-white/15' : ''}`} style={{ top: i * KEY_ROW_H, height: KEY_ROW_H }} />
          ))}
          {/* the bar before the section: presses there draw this section's pickup */}
          {pickupBeats > 0 ? <span data-testid="pickup-area" className="absolute top-0 bottom-0" style={{ left: -leadW, width: leadW }} /> : null}
          <GridColumns beats={beats} grid={grid} pxPerBeat={pxPerBeat} height={height} />
          {targetPitch !== undefined ? (
            <span data-target-row="" className="pointer-events-none absolute left-0 right-0 border-y border-amber-300/80 bg-amber-300/15" style={{ top: (high - targetPitch) * KEY_ROW_H, height: KEY_ROW_H }} />
          ) : null}
          {(ghosts ?? []).map((n, i) => (
            <span
              key={`ghost-${i}`}
              className="pointer-events-none absolute rounded-[2px] border border-dashed border-white/60"
              style={{ left: n.start * pxPerBeat, width: Math.max(4, n.length * pxPerBeat - 2), top: (high - n.pitch!) * KEY_ROW_H + 0.5, height: KEY_ROW_H - 1 }}
              title={`As written: ${n.label ?? ''} ${+n.length.toFixed(3)} beats`}
            />
          ))}
          {drawn ? (
            <span
              data-drawn-note=""
              className="pointer-events-none absolute rounded-[2px] opacity-80"
              style={{ left: drawn.start * pxPerBeat, width: Math.max(4, drawn.length * pxPerBeat - 2), top: (high - drawn.pitch) * KEY_ROW_H + 0.5, height: KEY_ROW_H - 1, background: color }}
            />
          ) : null}
          {notes.map((n, i) => {
            const grey = greyRanges !== undefined && inLines(n.start, greyRanges);
            return (
            <span
              key={i}
              data-note={i}
              {...(grey ? { 'data-stale': '' } : {})}
              {...(picked.includes(i) ? { 'data-picked': '' } : {})}
              {...(lyric && n.label !== undefined && !busy
                ? {
                    'data-word': '',
                    onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
                    onClick: () => {
                      if (dragged.current) dragged.current = false;
                      else lyric.open(i);
                    },
                    role: 'button',
                    'aria-label': `Change the word ${draft[i] ?? n.label}`,
                  }
                : {})}
              {...(movable || retimable || selected.length > 1
                ? {
                    onPointerDown: (e: React.PointerEvent) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      dragged.current = false;
                      const grip = gripAt(e.currentTarget.getBoundingClientRect(), e.clientX);
                      // a selected note taken by its middle takes the other selected notes with it
                      const group = grip === 'move' && selected.length > 1 && selected.includes(i) ? selected : undefined;
                      setDrag({ i, x0: e.clientX, y0: e.clientY, grip, rows: 0, beats: 0, ...(grip !== 'move' ? { axis: 'time' as const } : {}), ...(group ? { group } : {}) });
                    },
                    onPointerMove: (e: React.PointerEvent) => {
                      if (drag?.held !== undefined) return;
                      if (drag?.i !== i) {
                        // over the right edge: the length can be dragged there
                        if (retimable && drag === undefined && !(selected.length > 1 && selected.includes(i))) (e.currentTarget as HTMLElement).style.cursor = gripAt(e.currentTarget.getBoundingClientRect(), e.clientX) === 'move' ? 'grab' : 'ew-resize';
                        return;
                      }
                      const dx = e.clientX - drag.x0;
                      const dy = drag.y0 - e.clientY;
                      // the first few pixels decide the way: a nudge in time does not also change the pitch
                      const axis = drag.axis ?? (Math.max(Math.abs(dx), Math.abs(dy)) < AXIS_PX ? undefined : Math.abs(dx) > Math.abs(dy) ? (retimable || drag.group ? 'time' : undefined) : movable || drag.group ? 'pitch' : undefined);
                      const rows = axis === 'pitch' ? Math.round(dy / KEY_ROW_H) : 0;
                      const moved = axis === 'time' ? dx / pxPerBeat : 0;
                      if (axis !== drag.axis || rows !== drag.rows || moved !== drag.beats) setDrag({ ...drag, ...(axis ? { axis } : {}), rows, beats: moved });
                    },
                    onPointerUp: (e: React.PointerEvent) => {
                      if (drag?.i !== i || drag.held !== undefined) return;
                      // drawn where it was let go until the edit's notes come (see notesKey)
                      const hold = () => setDrag({ ...drag, held: notesKey });
                      setDrag(undefined);
                      // a melodic part: a click (no drag) selects the note, Shift+click adds it or takes it out
                      if (onDelete && drag.axis === undefined) {
                        setPicked((p) => (e.shiftKey ? (p.includes(i) ? p.filter((k) => k !== i) : [...p, i]) : [i]));
                        return;
                      }
                      if (drag.group) {
                        const shift = drag.axis === 'time' ? groupShift(drag) : 0;
                        const rows = drag.axis === 'pitch' ? drag.rows : 0;
                        if (rows !== 0 || Math.abs(shift) > 1e-9) {
                          dragged.current = true;
                          hold();
                          onMoveNotes!(drag.group, rows, shift);
                          // the selection goes with the notes, so it still takes them and only them
                          if (shift !== 0 && selection.sel) selection.onSel({ start: selection.sel.start + shift, end: selection.sel.end + shift });
                        }
                        return;
                      }
                      if (drag.axis === 'pitch' && drag.rows !== 0) {
                        dragged.current = true;
                        hold();
                        onPitch!(i, n.pitch! + drag.rows);
                      }
                      const shift = drag.axis === 'time' ? timeShift(drag) : 0;
                      if (Math.abs(shift) > 1e-9) {
                        dragged.current = true;
                        hold();
                        if (drag.grip === 'end') onTiming!(i, n.start, n.length + shift);
                        else if (drag.grip === 'start') onTiming!(i, n.start + shift, n.length - shift);
                        else onTiming!(i, n.start + shift, n.length);
                      }
                    },
                    onPointerCancel: () => setDrag(undefined),
                  }
                : {})}
              className={`absolute overflow-hidden whitespace-nowrap rounded-[2px] border border-black/50 border-l-[3px] border-l-white px-0.5 text-[8px] leading-[10px] ${draft[i] !== undefined && draft[i] !== n.label ? 'text-black font-semibold underline' : 'text-black/80'} ${lyric && n.label !== undefined ? 'cursor-text' : ''}`}
              style={{
                left: (n.start + (drag?.group ? (inDrag(i) && drag.axis === 'time' ? groupShift(drag) : 0) : drag?.i === i && drag.grip !== 'end' && drag.axis === 'time' ? timeShift(drag) : 0)) * pxPerBeat,
                // A gap before the next note, so every onset is visible.
                width: Math.max(4, (n.length + (drag?.i === i && !drag.group && drag.grip !== 'move' ? (drag.grip === 'end' ? 1 : -1) * timeShift(drag) : 0)) * pxPerBeat - 2),
                top: (high - n.pitch! - (inDrag(i) ? drag!.rows : 0)) * KEY_ROW_H + 0.5,
                // the selected notes: outlined, so it shows which ones a drag takes
                ...((selected.length > 1 && selected.includes(i)) || picked.includes(i) ? { outline: '1px solid white', outlineOffset: 0 } : {}),
                height: KEY_ROW_H - 1,
                background: grey ? SILENT_CLIP_COLOR : color,
                ...(movable || retimable || selected.length > 1 ? { cursor: inDrag(i) ? (drag!.grip !== 'move' ? 'ew-resize' : 'grabbing') : 'grab' } : {}),
                opacity: levelOf(levels, n.start) !== undefined ? 0.55 : n.velocity !== undefined ? 0.45 + 0.55 * (n.velocity / 127) : n.kind === 'chord' ? 0.75 : 1,
              }}
              {...(levelOf(levels, n.start) !== undefined ? { 'data-level': levelOf(levels, n.start) } : {})}
              title={`${midiName(n.pitch!)}${n.label ? ` (${n.label})` : ''}, ${+n.length.toFixed(3)} beat${n.length === 1 ? '' : 's'}${n.velocity !== undefined ? `, velocity ${n.velocity}` : ''}${levelOf(levels, n.start) !== undefined ? `, ${levelOf(levels, n.start)} dB quieter` : ''}${grey ? ' · changed since it was sung' : ''}`}
            >
              {n.label && n.kind !== 'chord' ? (draft[i] ?? n.label) : ''}
              {levelOf(levels, n.start) !== undefined ? <span className="pointer-events-none absolute -top-[13px] left-0 text-[9px] leading-none text-white/70">{levelOf(levels, n.start)} dB</span> : null}
            </span>
            );
          })}
          {lyric && editing !== undefined && notes[editing] ? (
            <LyricInput
              lyric={lyric}
              label={notes[editing]!.label}
              className="absolute z-20"
              style={{
                left: notes[editing]!.start * pxPerBeat,
                top: (high - notes[editing]!.pitch!) * KEY_ROW_H - 2,
                width: Math.max(64, notes[editing]!.length * pxPerBeat),
                height: Math.max(18, KEY_ROW_H + 4),
              }}
            />
          ) : null}
          {selection.cursor !== undefined ? (
            <span data-testid="note-cursor" className="pointer-events-none absolute top-0 bottom-0 z-[5] w-[2px] bg-white" style={{ left: selection.cursor * pxPerBeat }} />
          ) : null}
          <Playhead head={head} pxPerBeat={pxPerBeat} />
        </div>
        </FxMenu>
      </div>
    </Selectable>
  );
}

type PianoRollFx = { menu(starts: number[]): AddEffectMenu; onPlace(plan: PlacePlan): void };

/** A melodic part's note edits (ClipDetail `part`): pitches as stored in the song. */
export interface PartEdit {
  readonly octaveShift: number;
  onAdd(start: number, duration: number, midi: number): Promise<void>;
  onMove(start: number, midi: number, to: { start: number; duration: number; midi: number }): Promise<void>;
  onDelete(notes: readonly { start: number; midi: number }[]): Promise<void>;
}

/** The lead's notes made quieter (owner 2026-12-13): their levels by start (beats from the section start, dB below 0),
 *  "every Chorus" when the section has others of its kind, and setting them (null: the note's level again). */
export type NoteLevelsProps = {
  levels: ReadonlyMap<number, number>;
  every: string | undefined;
  onSet(starts: number[], gainDb: number | null, everywhere: boolean): Promise<void>;
};
type PianoRollLevels = { levels: ReadonlyMap<number, number>; every: string | undefined; onSet: ((starts: number[], gainDb: number | null, everywhere: boolean) => void) | undefined };
/** The levels a note can be given (dB). */
export const NOTE_LEVEL_STEPS = [-3, -6, -9, -12] as const;

export function levelOf(levels: PianoRollLevels | undefined, start: number): number | undefined {
  if (!levels) return undefined;
  for (const [t, db] of levels.levels) if (Math.abs(t - start) < 1e-6) return db;
  return undefined;
}

/** The Volume submenus: here, and in every section of its kind. The level all the notes share is ticked. */
function LevelItems({ levels, starts, words }: { levels: PianoRollLevels; starts: number[]; words: string }) {
  const now = starts.map((t) => levelOf(levels, t));
  const shared = now.every((v) => v === now[0]) ? now[0] : 'mixed';
  const onSet = levels.onSet;
  const items = (everywhere: boolean) => (
    <>
      {[undefined, ...NOTE_LEVEL_STEPS].map((db) => (
        <ContextMenuItem key={db ?? 0} className={FX_ITEM} disabled={onSet === undefined} onSelect={() => onSet?.(starts, db ?? null, everywhere)}>
          <span>
            {!everywhere && shared === db ? '✓ ' : ''}
            {db === undefined ? 'Normal' : `${db} dB`}
          </span>
        </ContextMenuItem>
      ))}
    </>
  );
  return (
    <>
      <ContextMenuSub>
        <ContextMenuSubTrigger className={FX_ITEM}>Volume of {words}</ContextMenuSubTrigger>
        <ContextMenuSubContent className={FX_MENU}>{items(false)}</ContextMenuSubContent>
      </ContextMenuSub>
      {levels.every ? (
        <ContextMenuSub>
          <ContextMenuSubTrigger className={FX_ITEM}>Volume here and in {levels.every}</ContextMenuSubTrigger>
          <ContextMenuSubContent className={FX_MENU}>{items(true)}</ContextMenuSubContent>
        </ContextMenuSub>
      ) : null}
    </>
  );
}

const FX_MENU = 'z-50 min-w-[260px] max-w-[420px] rounded-[10px] border border-line bg-panel p-1 text-white shadow-2xl';
const FX_ITEM = 'flex cursor-pointer flex-col items-start rounded-[6px] px-3 py-1.5 text-[13px] outline-none data-[highlighted]:bg-white/10 data-[disabled]:cursor-default';

/** The piano roll's right-click menu on the lead's notes: "Add vocal effect on “Notice”", every suggested effect
 *  (greyed with why where it does not fit), then the same effects "here and in every Chorus". Without `fx`, just the
 *  children. */
function FxMenu({
  fx,
  resing,
  levels,
  notes,
  menuFor,
  onClose,
  children,
}: {
  fx: PianoRollFx | undefined;
  resing: ResingMenuProps | undefined;
  levels: PianoRollLevels | undefined;
  notes: readonly SeqNote[];
  menuFor: number[] | undefined;
  onClose(): void;
  children: ReactNode;
}) {
  if (!fx && !resing && !levels) return <>{children}</>;
  const levelWords =
    menuFor === undefined || menuFor.length === 0
      ? undefined
      : menuFor.length === 1
        ? `“${notes.find((n) => Math.abs(n.start - menuFor[0]!) < 1e-6)?.label?.replace(/-$/u, '') ?? 'the note'}”`
        : `${menuFor.length} notes`;
  const menu = fx === undefined || menuFor === undefined ? undefined : fx.menu(menuFor);
  // With the effects, Re-sing shows only when it has an item (an empty menu of its own would only be noise).
  const resingShown = resing !== undefined && (!fx || !Array.isArray(resing.items) || resing.items.length > 0);
  return (
    <ContextMenu onOpenChange={(open) => (open ? undefined : onClose())}>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className={FX_MENU} onContextMenu={(e) => e.preventDefault()}>
        {resingShown ? <ResingItems resing={resing!} /> : null}
        {resingShown && (fx || (levels && levelWords)) ? <ContextMenuSeparator className="my-1 h-px bg-line" /> : null}
        {levels && levelWords && menuFor ? <LevelItems levels={levels} starts={menuFor} words={levelWords} /> : null}
        {levels && levelWords && fx ? <ContextMenuSeparator className="my-1 h-px bg-line" /> : null}
        {!fx ? null : menu === undefined ? (
          <ContextMenuLabel className="px-3 py-2 text-[12px] font-normal text-white/50">Right-click a note to add a vocal effect.</ContextMenuLabel>
        ) : 'none' in menu ? (
          <ContextMenuLabel className="px-3 py-2 text-[12px] font-normal text-white/50">{menu.none}</ContextMenuLabel>
        ) : (
          <>
            <ContextMenuLabel className="px-3 py-2 text-[12px] font-normal text-white/50">Add vocal effect on {menu.title}</ContextMenuLabel>
            {menu.items.map((it) => (
              <ContextMenuItem key={it.effect} className={FX_ITEM} disabled={it.plan === undefined} onSelect={() => it.plan && fx.onPlace(it.plan)}>
                <span className={it.plan ? '' : 'text-white/40'}>{it.label}</span>
                {it.why ? <span className="text-[11px] leading-snug text-white/35">{it.why}</span> : null}
                {it.plan && planMessage(it.plan) ? <span className="text-[11px] leading-snug text-amber-200/70">{planMessage(it.plan)}</span> : null}
              </ContextMenuItem>
            ))}
            {menu.items.some((it) => it.everywhere) ? (
              <>
                <ContextMenuSeparator className="my-1 h-px bg-line" />
                {menu.items.flatMap((it) =>
                  it.everywhere
                    ? [
                        <ContextMenuItem key={`${it.effect}-every`} className={FX_ITEM} onSelect={() => fx.onPlace(it.everywhere!.plan)}>
                          <span>{it.everywhere.label}</span>
                          {planMessage(it.everywhere.plan) ? <span className="text-[11px] leading-snug text-amber-200/70">{planMessage(it.everywhere.plan)}</span> : null}
                        </ContextMenuItem>,
                      ]
                    : [],
                )}
              </>
            ) : null}
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The track view's rule: when the playhead at `headX` (px in the scrolled content) is left of the view (after its
 *  `gutter` of labels) or within 80 px of its right edge, the scroll that puts it 120 px into the view; else undefined. */
export function followScrollLeft(headX: number, scrollLeft: number, clientWidth: number, gutter: number): number | undefined {
  if (headX >= scrollLeft + gutter && headX <= scrollLeft + clientWidth - 80) return undefined;
  return Math.max(0, headX - gutter - 120);
}

/** How far to scroll down (negative: up) so the playing note's line sits a third down the box, when it is out of view. */
export function scrollLineTo(box: { top: number; bottom: number; height: number }, note: { top: number; bottom: number }): number | undefined {
  if (note.top >= box.top && note.bottom <= box.bottom) return undefined;
  return note.top - box.top - box.height / 3;
}

/** The word box's text when "-" typed at `selStart`..`selEnd` ends it (the caret at the end: "Of-", or "-" alone for a
 *  held note), so the box moves on to the next note; undefined for a "-" typed inside the text. */
export function hyphenEnds(value: string, selStart: number | null, selEnd: number | null): string | undefined {
  const from = selStart ?? value.length;
  const to = selEnd ?? from;
  if (to < value.length) return undefined;
  return `${value.slice(0, from)}-`;
}

/** Re-sing on a right-click menu: its items (singing.ts resingMenu), or why there are none. */
export type ResingMenuProps = { items: ResingItem[] | { none: string }; onResing(item: ResingItem): void };

/** Whether a note starting at `start` lies in one of the lines (from its first note's start to its last note's end). */
/** The upbeat bar before the section's notes: the bar before it, its notes greyed and not editable (where they belong
 *  is the section before). */
function LeadInBar({ notes, high, rows, rowH, pxPerBeat, isBlack }: { notes: readonly SeqNote[]; high: number; rows: number; rowH: number; pxPerBeat: number; isBlack(p: number): boolean }) {
  const KEY_ROW_H = rowH;
  return (
    <div className="pointer-events-none relative shrink-0 overflow-hidden border-r border-white/25 bg-black/25" style={{ width: LEAD_IN_BEATS * pxPerBeat, height: rows * KEY_ROW_H }} data-testid="lead-in" aria-label="The bar before this section">
      {Array.from({ length: rows }, (_, i) => high - i).map((p, i) => (
        <span key={p} className={`absolute left-0 right-0 ${isBlack(p) ? 'bg-black/25' : ''}`} style={{ top: i * KEY_ROW_H, height: KEY_ROW_H }} />
      ))}
      {notes.map((n, i) => (
        <span
          key={i}
          data-lead-in-note=""
          className="absolute overflow-hidden whitespace-nowrap rounded-[2px] bg-white/25 px-0.5 text-[10px] leading-none text-white/60"
          style={{ left: n.start * pxPerBeat, width: Math.max(4, n.length * pxPerBeat - 2), top: (high - n.pitch!) * KEY_ROW_H + 0.5, height: KEY_ROW_H - 1 }}
        >
          {n.label && n.kind !== 'chord' ? n.label : ''}
        </span>
      ))}
    </div>
  );
}

/** The range Re-sing takes for notes right-clicked (their starts): the whole of every line they are in (a note between
 *  lines: just its place). */
export function resingRangeOf(starts: readonly number[], lines: readonly LineRange[]): { start: number; end: number } {
  if (starts.length === 0) throw new Error('resingRangeOf: no notes');
  const spans = starts.map((t) => lines.find((l) => t >= l.startBeat - 1e-6 && t < l.endBeat) ?? { startBeat: t, endBeat: t });
  return { start: Math.min(...spans.map((l) => l.startBeat)), end: Math.max(...spans.map((l) => l.endBeat)) };
}

/** Whether a released note drag, held where it was let go (`held`: the notes then, as a key), can go: the notes changed
 *  (the edit's answer is in) or the edit ended (busy, then not: it was refused, or changed nothing). */
export function heldDragDone(held: string, notesNow: string, wasBusy: boolean, busy: boolean): boolean {
  return held !== notesNow || (wasBusy && !busy);
}

export function inLines(start: number, lines: readonly LineRange[]): boolean {
  return lines.some((l) => start >= l.startBeat - 1e-6 && start < l.endBeat - 1e-6);
}

function ResingItems({ resing }: { resing: ResingMenuProps }) {
  const items = resing.items;
  if (!Array.isArray(items)) return <ContextMenuLabel className="px-3 py-2 text-[12px] font-normal text-white/50">{items.none}</ContextMenuLabel>;
  if (items.length === 0) {
    return <ContextMenuLabel className="px-3 py-2 text-[12px] font-normal text-white/50">Select lines, or put the cursor in one, to sing them again.</ContextMenuLabel>;
  }
  return (
    <>
      {items.map((it) => (
        <ContextMenuItem key={it.label} className={FX_ITEM} disabled={it.disabled !== undefined} onSelect={() => it.disabled === undefined && resing.onResing(it)}>
          <span className={it.disabled === undefined ? '' : 'text-white/40'}>{it.label}</span>
          {it.disabled !== undefined ? <span className="text-[11px] leading-snug text-white/35">{it.disabled}</span> : null}
        </ContextMenuItem>
      ))}
    </>
  );
}

/** The ruler's and the score's right-click menu: Re-sing alone. Without `resing`, just the children. */
function ResingMenu({ resing, children }: { resing: ResingMenuProps | undefined; children: ReactNode }) {
  if (!resing) return <>{children}</>;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className={FX_MENU} onContextMenu={(e) => e.preventDefault()}>
        <ResingItems resing={resing} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The open note's word: Tab / Shift+Tab move to the next / previous note, Enter saves every changed word, Esc closes
 *  this word (its typing dropped). */
function LyricInput({ lyric, label, className, style }: { lyric: LyricEdit; label: string | undefined; className: string; style: React.CSSProperties }) {
  const at = lyric.editing!;
  const ref = useRef<HTMLInputElement>(null);
  // A press anywhere else saves the words typed and closes the box (owner 2026-12-12: "clicking outside a text box should
  // definitely release it"); a press on another note (or the score) moves the box there instead.
  const save = useRef(lyric.save);
  save.current = lyric.save;
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (wordBoxKeeps(e.target, ref.current)) return;
      save.current();
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, []);
  return (
    <input
      ref={ref}
      autoFocus
      key={at}
      value={lyric.draft[at] ?? label ?? ''}
      onChange={(e) => lyric.type(at, e.target.value)}
      onFocus={(e) => e.target.select()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        const hyphened = e.key === '-' && !e.altKey && !e.ctrlKey && !e.metaKey ? hyphenEnds(e.currentTarget.value, e.currentTarget.selectionStart, e.currentTarget.selectionEnd) : undefined;
        if (e.key === 'Tab') {
          e.preventDefault();
          lyric.step(e.shiftKey ? -1 : 1);
        } else if (hyphened !== undefined) {
          // "Of-" or a held "-": the syllable is done, on to the next note as with Tab (owner 2026-12-13)
          e.preventDefault();
          lyric.type(at, hyphened);
          lyric.step(1);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          lyric.save();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          lyric.closeOne();
        }
        // Space plays in this window: typed here, it is a space.
        e.stopPropagation();
      }}
      aria-label="The note's syllable"
      className={`${className} rounded-[3px] border border-white bg-[#101114] px-1 text-[11px] text-white outline-none`}
      style={style}
    />
  );
}

/** Whether a press on `target` leaves the open word box open: on the box itself, or on a note that opens another word
 *  instead (a piano-roll note with a word, `data-word`; a note or word of the score, abcjs's `selectable`). Anywhere
 *  else, the empty staff and the piano roll's empty space included, closes it (owner 2026-12-12: "still doesn't
 *  reliably close it"). */
export function wordBoxKeeps(target: EventTarget | null, box: { contains(node: unknown): boolean } | null): boolean {
  const el = target as { closest?: (query: string) => unknown } | null;
  // a press on no element (the window itself) is away from the box
  if (el === null || typeof el.closest !== 'function') return false;
  if (box !== null && box.contains(target)) return true;
  return el.closest('[data-word], [data-word-picker] [selectable]') !== null;
}

/** The score's word editor: the open note's word above the score. */
function LyricBar({ lyric, label }: { lyric: LyricEdit; label: string | undefined }) {
  const k = lyric.order.indexOf(lyric.editing!);
  return (
    <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-line/60 bg-[#1a1b1e] px-5 py-2 text-[13px] text-white/70">
      <span>
        Note {k + 1} of {lyric.order.length}
      </span>
      <LyricInput lyric={lyric} label={label} className="relative w-40" style={{ height: 26 }} />
      <span className="text-[12px] text-white/45">Tab: next note · Shift+Tab: back · Enter: save · Esc: close</span>
    </div>
  );
}

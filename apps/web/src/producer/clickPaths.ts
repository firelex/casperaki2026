// The AI producer's click paths (docs/superpowers/specs/2026-12-14-ai-producer-episodes-design.md): for each song
// assistant tool the producer uses on screen, the clicks a person would make in the Studio to do the same thing, and
// what must be true afterwards. Nothing is faked: the producer (apps/producer/src/player.ts) moves the mouse to each
// labelled control (`data-producer="<label>"`, with `data-producer-key="<key>"` where there are several) and clicks it.
//
// Pure data and small functions: apps/producer imports this file by relative path from Node, so no React, vite or
// browser imports here (song-schema by subpath only).
//
// Where the Studio cannot do what a tool's arguments ask with its controls (a vocal-effect decision the Vocal FX window
// has no single control for, a bus setting between the Pro slider's steps), the path throws or its check says how near
// it must land: see the notes on those paths.

import { GENRE_VARIANTS, genreTempoRange } from '@casperaki/song-schema/genres';
import { OWN_WORDS_TYPES } from '@casperaki/song-schema/section-types';
import { seedValue } from '@casperaki/song-schema/seed';
import type { AIArtifact, Song } from '@casperaki/song-schema/schemas';
import { vocalFxOf } from '@casperaki/song-schema/vocal-fx';
import { isTighteningOn } from '@casperaki/song-schema/vocal-switches';

import { editablePart, partNotesOf, partTrackRefusal, type PartNote } from '@casperaki/song-schema/part-notes';

import { ROLL_LANES, snareRollAt, type RollPattern, type RollRise, type RollStepsPerBar } from '@casperaki/song-schema/snare-rolls';

import { DRUM_PITCH, END_FILL_SLOT, FILL_CELLS, fillCellOf, type FillCell } from '@casperaki/song-edit';

import { draftOf, withLength, withSteps } from '../editor/sequencer/rollDraft';
import { busSettingOf, type ProducerSnapshot, type RollPoint } from './bridge';

export type Target = { readonly label: string; readonly key?: string };
export type Step =
  | { readonly do: 'click'; readonly target: Target }
  | { readonly do: 'rightClick'; readonly target: Target }
  /** Click into the field, select what is in it and type the text over it. */
  | { readonly do: 'type'; readonly target: Target; readonly text: string }
  /** Waits for the control to show: within 10 s, or `withinMs` for something that takes long (a mix rendering). */
  | { readonly do: 'waitFor'; readonly target: Target; readonly withinMs?: number }
  | { readonly do: 'hover'; readonly target: Target; readonly ms: number }
  /** A question the Studio asks only in some cases (e.g. a sound that plays the part in another octave): clicked when
   *  it shows within `withinMs`, otherwise the path goes on. */
  | { readonly do: 'clickIfShown'; readonly target: Target; readonly withinMs: number }
  /** Picks an option of a list box (a native `<select>`) by its value, as choosing it from the list does. */
  | { readonly do: 'select'; readonly target: Target; readonly value: string }
  /** Presses a key on the control (focused first), `times` times (once when absent). */
  | { readonly do: 'press'; readonly target: Target; readonly key: string; readonly times?: number }
  /** Moves a slider (`<input type="range">`) to `value` by arrow presses, counted from the value the slider has when the
   *  step runs (sliderPresses); it must land within half a step of `value`. */
  | { readonly do: 'slideTo'; readonly target: Target; readonly value: number }
  /** In the open piano roll (the target): presses the left button at `from` and lets go at `to`, a drag along the way
   *  (draws a note). Places are beats from the section start and notes as the song stores them; the producer bridge
   *  says where they are on the page (bridge.ts pianoRollPoints). `takesNote`: `from` is on a drawn note, which the drag
   *  takes and moves (pressed in the middle of what is drawn, let go as far from there as `to` is from `from`); without
   *  it, no note may be drawn at `from`. `gridBeats`: the roll's grid step (beats), for a note moved in time: the player
   *  zooms in until a step is wide enough on screen to land exactly. */
  | { readonly do: 'dragInRoll'; readonly target: Target; readonly from: RollPoint; readonly to: RollPoint; readonly takesNote?: true; readonly gridBeats?: number }
  /** In the open piano roll (the target): a click on the note drawn at `at`, in the middle of what is drawn (selects it). */
  | { readonly do: 'clickInRoll'; readonly target: Target; readonly at: RollPoint };

/** A check: null when it holds, otherwise what is wrong. It reads the page before and after the steps. */
export type Check<A> = (before: ProducerSnapshot, after: ProducerSnapshot, args: A) => string | null;

export interface ClickPath<A> {
  readonly tool: string;
  /** The clicks, for these tool arguments on the page's current song. Throws when the song does not allow them. */
  steps(args: A, song: Song): readonly Step[];
  /** What must be true after the steps, compared with the dry run (Task 5). 'exact': page song deep-equals the dry run's song. */
  readonly check: 'exact' | 'none' | Check<A>;
  /** How a person does it in the Studio, in plain English with the controls' names as they show on screen (the AI
   *  producer tells viewers this; it must never invent a control). Kept next to the clicks so the two stay together. */
  readonly how: string;
}

/** How long Export may take to render the mix in the browser (a long song with many tracks takes minutes). */
export const EXPORT_MIX_MS = 600_000;

const t = (label: string, key?: string): Target => (key === undefined ? { label } : { label, key });
const click = (label: string, key?: string): Step => ({ do: 'click', target: t(label, key) });
const rightClick = (label: string, key?: string): Step => ({ do: 'rightClick', target: t(label, key) });
const select = (label: string, value: string, key?: string): Step => ({ do: 'select', target: t(label, key), value });
const slideTo = (label: string, value: number, key?: string): Step => ({ do: 'slideTo', target: t(label, key), value });

/** The lead vocal's track name (types/song.ts LEAD_VOCAL_NAME). */
const VOCAL = 'Vocal';
/** How long a submenu trigger is hovered before its submenu is used. */
const SUBMENU_HOVER_MS = 500;
/** How long the change-sound dialog may take to ask about a sound that plays the part in another octave. */
const ASK_MS = 1500;

type Overrides = Record<string, { readonly bars?: readonly { readonly notes?: Record<string, readonly unknown[] | undefined> }[] }>;
type Section = { readonly instruments?: Record<string, boolean | undefined>; readonly overrides?: Overrides };
const sectionsOf = (song: Song): Record<string, Section | undefined> => song.arrangement as unknown as Record<string, Section | undefined>;

/** The tracks the Studio shows a row for: an instrument switched on or with a written part in some section. */
function rowTracks(song: Song): string[] {
  const arr = sectionsOf(song);
  return song.instrumentDefinitions
    .map((d) => d.name)
    .filter((name) => Object.values(arr).some((s) => s !== undefined && (s.instruments?.[name] === true || s.overrides?.[name] !== undefined)));
}

/** Whether a track has notes written in a section. */
function hasNotes(song: Song, section: string, track: string): boolean {
  const bars = sectionsOf(song)[section]?.overrides?.[track]?.bars ?? [];
  return bars.some((b) => Object.values(b.notes ?? {}).some((events) => (events ?? []).length > 0));
}

/** The track's written notes in every section, to compare. */
function partOf(song: Song, track: string): string {
  return JSON.stringify(song.songStructure.map((s) => sectionsOf(song)[s.name]?.overrides?.[track] ?? null));
}

/** A section's type from its name ("verse2" → "verse"), as the Write lyrics dialog tells it (MelodyDialog.tsx). */
function typeOfName(name: string): string {
  const type = /^([A-Za-z]+?)\d*$/u.exec(name)?.[1];
  if (type === undefined) throw new Error(`The section "${name}" has no type the Write lyrics dialog can tell from its name`);
  return type;
}
/** Write lyrics' entry for a section: a verse by its own name (each verse has its own words), others by type. */
const lyricsPartOf = (name: string) => (OWN_WORDS_TYPES.has(typeOfName(name)) ? name : typeOfName(name));

/** A section's kind, as the Studio's timeline tells it (sequencerModel.ts: its type, or its name without the number). */
function kindOf(song: Song, name: string): string {
  const seg = song.songStructure.find((s) => s.name === name) as { readonly name: string; readonly type?: string } | undefined;
  if (seg === undefined) throw new Error(`The song has no section "${name}" (sections: ${song.songStructure.map((s) => s.name).join(', ')})`);
  return seg.type ?? seg.name.replace(/\d+$/u, '');
}

/**
 * The windows a per-section edit is made in, for sections the Studio edits "this section only" or "all of its kind"
 * (the drum grid, the Transitions window): every section of a kind at once when the sections asked for are all of that
 * kind (and there are several), otherwise one section at a time. `scope` is what the window is set to: absent when the
 * kind has one section (the window does not ask).
 */
function windowsFor(song: Song, sections: readonly string[]): { section: string; scope?: 'this' | 'all' }[] {
  const out: { section: string; scope?: 'this' | 'all' }[] = [];
  const kinds = [...new Set(sections.map((s) => kindOf(song, s)))];
  for (const kind of kinds) {
    const sameKind = song.songStructure.map((s) => s.name).filter((n) => kindOf(song, n) === kind);
    const asked = sections.filter((s) => kindOf(song, s) === kind);
    if (sameKind.length === 1) out.push({ section: asked[0]! });
    else if (sameKind.every((n) => asked.includes(n))) out.push({ section: sameKind[0]!, scope: 'all' });
    else out.push(...asked.map((section) => ({ section, scope: 'this' as const })));
  }
  return out;
}

/** Every section of `section`'s kind, in song order (what the window's All … scope changes). */
function sameKindOf(song: Song, section: string): string[] {
  const kind = kindOf(song, section);
  return song.songStructure.map((s) => s.name).filter((n) => kindOf(song, n) === kind);
}

/** In the open Transitions window (scope set): Remove, or + Add and the type where it is missing from `sections`, then
 *  with a sound its Sound… picker. */
function transitionClicks(a: TransitionArgs, song: Song, sections: readonly string[], entryOf: (section: string) => unknown): Step[] {
  if (!a.on) return [click('transition-remove', a.type)];
  const missing = sections.some((s) => entryOf(s) === undefined);
  const add = a.soundId === undefined || missing ? [click('transitions-add', a.placement), click('transitions-add-type', a.type)] : [];
  if (a.soundId === undefined) return add;
  return [
    ...add,
    click('transition-sound', a.type),
    // The filter shows only for a song with a style (SoundBrowser's songStyle).
    ...(song.genre !== undefined ? [click('sounds-suit-song')] : []),
    { do: 'type', target: t('sound-search'), text: a.soundName! },
    click('transition-sound-use', a.soundId),
  ];
}

/** The drum track's name (the arrangement's drums lane). */
const DRUMS = 'Drums';

/**
 * The drum grid's cells for one drum part, in the order the steps are clicked, as the window shows them before each
 * click: the bar the grid shows for a part is the first bar it plays in (ClipDetail drumBarPattern), and a click sets
 * the hit in every bar of the section (song-edit setDrumHit); with `bar` (1-based, the grid's bar choice) the grid shows
 * that bar and a click changes only it. Throws naming the section, bar and step of a cell that already holds the asked
 * state (a click would turn it the other way).
 */
function checkDrumCells(song: Song, section: string, pitch: number, steps: readonly number[], on: boolean, bar?: number): void {
  const seg = song.songStructure.find((s) => s.name === section) as { readonly lengthInBars?: number; readonly bars?: readonly unknown[] } | undefined;
  const barCount = seg?.lengthInBars ?? seg?.bars?.length;
  if (barCount === undefined) throw new Error(`set_drum_hits: the section ${section} has no length in bars`);
  const written = (song.arrangement as unknown as Record<string, { overrides?: Record<string, { bars?: readonly { notes?: Record<string, readonly { type?: string; note?: unknown }[]> }[] }> } | undefined>)[section]?.overrides?.[DRUMS]?.bars;
  if (written === undefined) throw new Error(`set_drum_hits: ${section} has no written drum part to read the grid from`);
  if (bar !== undefined && (!Number.isInteger(bar) || bar < 1 || bar > barCount)) throw new Error(`set_drum_hits: ${section} has ${barCount} bars, so the grid's bar choice has no bar ${bar}`);
  // Per bar, the steps where this part plays.
  const bars = Array.from({ length: barCount }, (_, i) => {
    const out = new Set<number>();
    for (const [beat, events] of Object.entries(written[i]?.notes ?? {})) {
      if (events.some((e) => e.type === 'note' && e.note === pitch)) out.add(Math.round(Number.parseFloat(beat) * 8));
    }
    return out;
  });
  for (const step of steps) {
    // With a bar chosen the grid shows that bar, and a click changes only it.
    const shown = bar !== undefined ? bar - 1 : bars.findIndex((b) => b.size > 0);
    const held = shown >= 0 && bars[shown]!.has(step);
    if (held === on) throw new Error(`set_drum_hits: in ${section}, bar ${(shown >= 0 ? shown : 0) + 1} (the bar the grid shows), step ${step} is ${on ? 'on' : 'off'} already, so a click would turn it ${on ? 'off' : 'on'}`);
    for (const b of bar !== undefined ? [bars[bar - 1]!] : bars) {
      if (on) b.add(step);
      else b.delete(step);
    }
  }
}

/** The Pro settings' sliders move in steps of this (devices/ProParams.tsx). */
export const PRO_STEP = 0.005;

/** Arrow presses (positive: right) that take a slider with steps of `step` from `current` to the step nearest
 *  `target`. The browser puts a value between steps (a standard setting) on its nearest step (ties up) and the arrows
 *  move from there, so both are counted in whole steps from the nearest one. */
export function sliderPresses(current: number, target: number, step: number): number {
  if (!(step > 0)) throw new Error(`sliderPresses: the slider's step must be above 0, not ${step}`);
  return Math.round(target / step) - Math.round(current / step);
}

/** Whether the song's Vocal melody is hidden (a new song's: generator param vocalMelody false), as TimelineView tells it. */
function vocalMelodyHidden(song: Song): boolean {
  const inner = (song.generator?.params as { params?: Record<string, unknown> } | undefined)?.params;
  return inner?.vocalMelody === false;
}

/** A vocal effect's position in the Vocal FX window (vocalFxList.ts vocalFxGroups): its alternatives (its section's
 *  effects sharing its group, in song order; itself alone without a group) and the one that plays. */
function vocalFxPosition(song: Song, id: string): { fx: AIArtifact; members: AIArtifact[]; playing: AIArtifact | undefined } {
  const all = vocalFxOf(song);
  const fx = all.find((a) => a.id === id);
  if (fx === undefined) throw new Error(`set_vocal_fx: the song has no vocal effect "${id}" (its effects: ${all.map((a) => a.id).join(', ') || 'none'})`);
  if (fx.attachedTo.scope !== 'segment' || fx.vocalFx === undefined) throw new Error(`set_vocal_fx: "${id}" is not an effect on a section`);
  const { segment } = fx.attachedTo;
  const group = fx.vocalFx.group;
  const members = group === undefined ? [fx] : all.filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === segment && a.vocalFx?.group === group);
  return { fx, members, playing: members.find((a) => a.muted !== true) };
}

/** A new running job whose label starts with the task kind (bridge.ts jobsOf: "<kind>: <title>"). */
function jobQueued(kind: string): Check<unknown> {
  return (before, after) => {
    const known = new Set(before.jobs.map((j) => j.id));
    const fresh = after.jobs.filter((j) => !known.has(j.id) && j.label.startsWith(`${kind}: `));
    if (fresh.length === 0) return `No ${kind} job was queued (jobs now: ${after.jobs.map((j) => `${j.label} [${j.state}]`).join(', ') || 'none'})`;
    if (fresh.some((j) => j.state === 'failed')) return `The ${kind} job failed at once`;
    return null;
  };
}

type TrackArgs = { readonly track: string };
type NoArgs = Record<string, never>;
type NewSongArgs = { readonly genre: string; readonly key: string; readonly bpm: number; readonly seed?: string };
type DrumHitArgs = { readonly sections: readonly string[]; readonly drum: string; readonly steps: readonly number[]; readonly on: boolean; readonly bars?: readonly number[] };
/** A project id (store.ts newProjectId: 8 random bytes as hex). */
const PROJECT_ID = /^[0-9a-f]{16}$/u;
type BringInArgs = { readonly project: string; readonly vocals: boolean; readonly userAudio: readonly string[] };
type RollArgs = {
  readonly section: string;
  readonly atBar?: number;
  readonly lengthInBars?: number;
  readonly stepsPerBar?: RollStepsPerBar;
  readonly pattern?: RollPattern;
  readonly rise?: RollRise;
  readonly soundId?: string;
  readonly soundId2?: string;
};
type TransitionArgs = { readonly sections: readonly string[]; readonly type: string; readonly placement: string; readonly on: boolean; readonly soundId?: string; readonly soundName?: string };
type FillHitArgs = { readonly section: string; readonly hits: readonly { readonly drum: string; readonly step: number; readonly cell: FillCell }[] };
type ResetBusSettingArgs = { readonly bus: string; readonly slot: number; readonly setting: number };
type VocalFxArgs = { readonly id: string; readonly decision: 'approve' | 'unapprove' | 'mute' | 'unmute' | 'reject' };
type BusSettingArgs = { readonly bus: string; readonly slot: number; readonly param: number; readonly value: number };

/** A mixer button: page state only (the song must not change); the mixer must show the track in or out of the list. */
const mixerButton = (tool: string, label: string, list: 'muted' | 'soloed', on: boolean): ClickPath<TrackArgs> => ({
  tool,
  how: `Click the ${list === 'muted' ? 'M' : 'S'} button on the track's row on the left (its tooltip says ${list === 'muted' ? (on ? 'Mute' : 'Unmute') : on ? 'Solo' : 'Unsolo'}).`,
  steps: (a) => [click(label, a.track)],
  check: ((before, after, a) => {
    const now = after.mixer[list];
    if (now.includes(a.track) !== on) return `${a.track} is ${on ? 'not' : 'still'} ${list} (${list}: ${now.join(', ') || 'none'})`;
    if (JSON.stringify(after.song) !== JSON.stringify(before.song)) return `${tool} changed the song`;
    return null;
  }) satisfies Check<TrackArgs>,
});

/** The piano roll's grids (ClipDetail GRIDS), coarsest first: notes per bar. */
const ROLL_GRIDS = [16, 32] as const;
/** A section's length in beats (4 a bar). */
function sectionBeats(song: Song, section: string): number {
  const seg = song.songStructure.find((x) => x.name === section);
  if (!seg) throw new Error(`The song has no section ${section}`);
  return seg.bars.length * 4;
}

/**
 * The part of `track` in `section` as the piano roll shows it, and the clicks that open its roll, after checking that
 * the track takes notes (song-schema partTrackRefusal, the rule the edits keep: not drums, guitars, vocals or audio).
 * A section where the track plays (a clip) opens its clip; one where it is silent (`instruments[track]` not true, even
 * with notes stored under it) opens an empty roll with Draw notes here, where the first note drawn makes the clip.
 * Throws naming what is wrong.
 */
function rollPart(tool: string, song: Song, track: string, section: string): { part: PartNote[]; open: Step[]; hasClip: boolean } {
  const refusal = partTrackRefusal(song, track);
  if (refusal) throw new Error(`${tool}: ${refusal.message}`);
  kindOf(song, section);
  const hasClip = sectionsOf(song)[section]?.instruments?.[track] === true;
  const key = `${track}/${section}`;
  const open = hasClip ? [rightClick('clip', key), click('track-menu-open')] : [rightClick('empty-section', key), click('track-menu-draw-here')];
  return { part: hasClip ? partNotesOf(song, track, section) : [], open, hasClip };
}

/** The note of `part` at `midi` whose length covers `beat` (a press there takes that note), or undefined. */
const noteCovering = (part: readonly PartNote[], beat: number, midi: number) => part.find((n) => n.midi === midi && n.start <= beat + 1e-9 && beat < n.start + n.duration - 1e-9);

interface DrawNotesArgs {
  readonly track: string;
  readonly section: string;
  readonly notes: readonly { readonly start: number; readonly duration: number; readonly midi: number }[];
}
interface DeleteNotesArgs {
  readonly track: string;
  readonly section: string;
  readonly notes: readonly { readonly start: number; readonly midi: number }[];
}

interface MoveNoteArgs {
  readonly track: string;
  readonly section: string;
  readonly from: { readonly start: number; readonly midi: number };
  readonly to: { readonly start: number; readonly duration: number; readonly midi: number };
}

interface CopyPartArgs {
  readonly track: string;
  readonly from: string;
  readonly to: readonly string[];
  readonly bars?: number;
}

/** A section's length in bars (the song names it, or the path throws). */
function barsOf(song: Song, name: string): number {
  kindOf(song, name);
  return song.songStructure.find((s) => s.name === name)!.bars.length;
}

export const CLICK_PATHS: Readonly<Record<string, ClickPath<any>>> = {
  /** The dialog's tempo slider moves one bpm per arrow press (counted from where it stands as it is moved); the seed
   *  sits under "More options". */
  new_song: {
    tool: 'new_song',
    how: 'Click ← Songs at the top left, then New song. Pick the style, open More options and type the seed, choose the key, set the tempo slider, then click Create song.',
    steps: (a: NewSongArgs) => {
      const range = genreTempoRange(a.genre);
      if (a.bpm < range.min || a.bpm > range.max) throw new Error(`new_song: the ${a.genre} tempo slider goes from ${range.min} to ${range.max} bpm, so it cannot be set to ${a.bpm}`);
      return [
        click('songs'),
        click('new-song'),
        click('new-song-genre', a.genre),
        ...(a.seed !== undefined ? [click('new-song-more-options'), { do: 'type', target: t('new-song-seed'), text: a.seed } as const] : []),
        select('new-song-key', a.key),
        slideTo('new-song-tempo', a.bpm),
        click('new-song-create'),
      ];
    },
    check: ((before, after, a) => {
      if (after.songId === before.songId) return `No new song is open (still ${after.songId})`;
      // A genre with variants (Bright pop) gives one of them by chance, as it does for a person.
      const allowed = GENRE_VARIANTS[a.genre]?.map((v) => v.genre) ?? [a.genre];
      const genre = after.song.genre;
      if (genre === undefined) return 'The new song has no genre';
      if (!allowed.includes(genre)) return `The new song is ${genre}, not ${allowed.join(' or ')}`;
      if (after.song.key !== a.key) return `The new song is in ${after.song.key}, not ${a.key}`;
      if (after.song.bpm !== a.bpm) return `The new song is at ${after.song.bpm} bpm, not ${a.bpm}`;
      if (a.seed !== undefined && after.song.generator?.seed !== seedValue(a.seed)) return `The new song's seed is ${JSON.stringify(after.song.generator?.seed)}, not ${a.seed}`;
      return null;
    }) satisfies Check<NewSongArgs>,
  } satisfies ClickPath<NewSongArgs>,
  /** Play from a section: the section menu's Play from here, which starts the playback there. Play without a section
   *  presses Play/Pause, which is labelled "play" only while the song is stopped. */
  play: {
    tool: 'play',
    how: 'Right-click the section\'s name in the bar ruler above the tracks and choose Play from here (or press the Play button at the bottom).',
    steps: (a: { fromSection?: string }) =>
      a.fromSection !== undefined ? [rightClick('section', a.fromSection), click('section-play-from-here')] : [click('play')],
    check: 'none',
  } satisfies ClickPath<{ fromSection?: string }>,
  stop: { tool: 'stop', steps: () => [click('stop')], check: 'none', how: 'Press the Stop button at the bottom of the screen.' } satisfies ClickPath<NoArgs>,
  loop_section: {
    tool: 'loop_section',
    how: 'Right-click the section\'s name in the bar ruler above the tracks and choose Loop this section.',
    steps: (a: { section: string }) => [rightClick('section', a.section), click('section-loop')],
    check: 'none',
  } satisfies ClickPath<{ section: string }>,
  mute_track: mixerButton('mute_track', 'track-mute', 'muted', true),
  unmute_track: mixerButton('unmute_track', 'track-unmute', 'muted', false),
  solo_track: mixerButton('solo_track', 'track-solo', 'soloed', true),
  unsolo_track: mixerButton('unsolo_track', 'track-unsolo', 'soloed', false),
  /** `soundName` is the sound's name (search_sounds / get_track_options give it with the id): the dialog's search finds
   *  sounds by name, then the sound is picked by its id. The list starts with the sounds that suit the song's style:
   *  that filter is switched off so any sound of the kind can be found. */
  change_sound: {
    tool: 'change_sound',
    how: 'Right-click the track\'s name on the left and choose Change sound…, type the sound\'s name in the search box, then click Use next to it.',
    steps: (a: { track: string; soundId: string; soundName: string }, song) => {
      if (!a.soundName) throw new Error(`change_sound on ${a.track}: the sound's name is needed to search for ${a.soundId}`);
      return [
        rightClick('track-header', a.track),
        click('track-menu-change-sound'),
        // The filter shows only for a song with a style (SoundBrowser's songStyle).
        ...(song.genre !== undefined ? [click('sounds-suit-song')] : []),
        { do: 'type', target: t('sound-search'), text: a.soundName },
        click('sound-use', a.soundId),
        { do: 'clickIfShown', target: t('sound-use-anyway'), withinMs: ASK_MS },
      ];
    },
    check: 'exact',
  } satisfies ClickPath<{ track: string; soundId: string; soundName: string }>,
  new_pattern: {
    tool: 'new_pattern',
    how: 'Right-click the track\'s name on the left and choose New pattern.',
    steps: (a: TrackArgs) => [rightClick('track-header', a.track), click('track-menu-new-pattern')],
    check: ((before, after, a) => (partOf(before.song, a.track) === partOf(after.song, a.track) ? `The notes of ${a.track} did not change` : null)) satisfies Check<TrackArgs>,
  } satisfies ClickPath<TrackArgs>,
  /** Without a sound the dialog's "Let Casperaki choose" stays chosen (the sound comes from the song's seed). */
  add_track: {
    tool: 'add_track',
    how: 'Right-click any track\'s name on the left, point at Add track and choose MIDI track…; pick the kind of instrument and its sound, click the sections it should play in, then click Add track.',
    steps: (a: { family: string; sections: readonly string[]; soundId?: string }, song) => {
      const anchor = rowTracks(song)[0];
      if (anchor === undefined) throw new Error('add_track: the song has no track to open the track menu on');
      return [
        rightClick('track-header', anchor),
        { do: 'hover', target: t('track-menu-add-track'), ms: SUBMENU_HOVER_MS },
        click('track-menu-add-midi-track'),
        click('add-track-family', a.family),
        ...(a.soundId !== undefined ? [select('add-track-sound', a.soundId)] : []),
        click('add-track-none'),
        ...a.sections.map((s) => click('add-track-section', s)),
        click('add-track-confirm'),
      ];
    },
    check: 'exact',
  } satisfies ClickPath<{ family: string; sections: readonly string[]; soundId?: string }>,
  remove_track: {
    tool: 'remove_track',
    how: 'Right-click the track\'s name on the left, choose Delete…, then click The whole track.',
    steps: (a: TrackArgs) => [rightClick('track-header', a.track), click('track-menu-delete'), click('delete-whole-track')],
    check: 'exact',
  } satisfies ClickPath<TrackArgs>,
  /** The dialog lists the sung parts (each verse by itself, the other kinds once); with kinds asked, exactly their
   *  parts are ticked. Without a topic the dialog keeps the one the song has. The Lyrics window it opens is closed at
   *  the end (an episode that wants to show the words coming in can wait before the next tool instead). */
  write_lyrics: {
    tool: 'write_lyrics',
    how: 'Right-click the Vocal track\'s name on the left and choose Write lyrics; tick the kinds of section, type what the song is about, click Write lyrics, then Done.',
    steps: (a: { sectionKinds?: readonly string[]; about?: string }, song) => {
      const sung = song.songStructure.map((s) => s.name).filter((n) => hasNotes(song, n, VOCAL));
      // With nothing sung the Studio starts the task without its dialog, and the writer refuses a song with no melody.
      if (sung.length === 0) throw new Error('write_lyrics: the song has no melody to write lyrics for (no Vocal notes)');
      const parts = [...new Set(sung.map(lyricsPartOf))];
      const pick: Step[] = [];
      if (a.sectionKinds !== undefined) {
        const chosen = parts.filter((p) => a.sectionKinds!.includes(typeOfName(p)));
        const missing = a.sectionKinds.filter((k) => !parts.some((p) => typeOfName(p) === k));
        if (missing.length > 0) throw new Error(`write_lyrics: the song sings no ${missing.join(', ')} (sung: ${sung.join(', ')})`);
        pick.push(click('pick-none'), ...chosen.map((p) => click('section-kind', p)));
      }
      return [
        rightClick('track-header', VOCAL),
        click('track-menu-write-lyrics'),
        ...pick,
        ...(a.about !== undefined ? [{ do: 'type', target: t('lyrics-about'), text: a.about } as const] : []),
        click('section-kinds-start'),
        // The Lyrics window opens as the writing starts (the words come in there); Done closes it for the next tool.
        click('lyrics-done'),
      ];
    },
    check: jobQueued('writeLyrics'),
  } satisfies ClickPath<{ sectionKinds?: readonly string[]; about?: string }>,
  sing: {
    tool: 'sing',
    how: 'Right-click the Vocal track\'s name on the left and choose Sing; pick a singer, tick the sections to sing, then click Sing.',
    steps: (a: { sections: readonly string[]; singerId: string }) => [
      rightClick('track-header', VOCAL),
      click('track-menu-sing'),
      click('singer', a.singerId),
      click('pick-none'),
      ...a.sections.map((s) => click('sing-section', s)),
      click('sing-start'),
    ],
    check: jobQueued('sing'),
  } satisfies ClickPath<{ sections: readonly string[]; singerId: string }>,
  /** The Save button shows while the song has unsaved edits. Saving leaves none and does not change the song. */
  save: {
    tool: 'save',
    how: 'Click Save at the top of the screen (the song also saves by itself two seconds after the last change).',
    /** Save shows only while there are unsaved edits: once the autosave (2 s after an edit) has saved them, there is
     *  nothing to click, and the check sees the song saved either way. */
    steps: () => [{ do: 'clickIfShown', target: t('save'), withinMs: ASK_MS }],
    check: ((before, after) => {
      if (after.unsaved) return 'The song still has unsaved edits';
      if (JSON.stringify(after.song) !== JSON.stringify(before.song)) return 'Saving changed the song';
      return null;
    }) satisfies Check<NoArgs>,
  } satisfies ClickPath<NoArgs>,
  /** The Vocal track's Write melody, on a song whose Vocal track is still empty (with a melody shown the Studio asks
   *  which kinds of section first: new_melody changes one kind). */
  write_melody: {
    tool: 'write_melody',
    how: 'Right-click the Vocal track\'s name on the left and choose Write melody.',
    steps: (_a: NoArgs, song) => {
      if (!vocalMelodyHidden(song) && song.songStructure.some((s) => hasNotes(song, s.name, VOCAL))) {
        throw new Error('write_melody: the song shows a melody already, so Write melody would ask which kinds of section to rewrite');
      }
      return [rightClick('track-header', VOCAL), click('track-menu-write-melody')];
    },
    check: 'exact',
  } satisfies ClickPath<NoArgs>,
  /** The Vocal clip's menu in the section: "Change melody" (a new melody for every section of its kind). */
  new_melody: {
    tool: 'new_melody',
    how: 'Right-click the Vocal track\'s clip in the section and choose Change melody: every section of that kind gets the new tune.',
    steps: (a: { section: string }, song) => {
      kindOf(song, a.section);
      return [rightClick('clip', `${VOCAL}/${a.section}`), click('track-menu-change-melody')];
    },
    check: 'exact',
  } satisfies ClickPath<{ section: string }>,
  /** The drum grid of the Drums clip (its menu's Open): one cell per step, in the one bar the grid shows; the first
   *  click asks whether the edit is for this section only or every section of its kind (when it has several). A cell
   *  turns its hit on when it is off and off when it is on, so a cell already as asked throws (checkDrumCells). */
  set_drum_hits: {
    tool: 'set_drum_hits',
    how: 'Right-click the Drums clip in the section and choose Open; in the drum grid, click the cells to add or remove hits (the first click asks whether it is for this section only or all sections of its kind), then press Escape to close.',
    steps: (a: DrumHitArgs, song) => {
      const pitch = DRUM_PITCH[a.drum];
      if (pitch === undefined) throw new Error(`set_drum_hits: no drum part "${a.drum}" (parts: ${Object.keys(DRUM_PITCH).join(', ')})`);
      if (!song.instrumentDefinitions.some((d) => d.name === DRUMS)) throw new Error('set_drum_hits: the song has no Drums track');
      if (a.steps.length === 0) throw new Error('set_drum_hits: no steps given');
      if (a.bars !== undefined && a.bars.length === 0) throw new Error('set_drum_hits: no bars given');
      if (a.bars !== undefined && new Set(a.bars).size !== a.bars.length) throw new Error(`set_drum_hits: a bar is given twice (${a.bars.join(', ')})`);
      return windowsFor(song, a.sections).flatMap((w) => {
        // Every bar at once, or each bar chosen in the grid's bar choice in turn; the window asks which sections the
        // edit is for at the first cell.
        const passes: readonly (number | undefined)[] = a.bars ?? [undefined];
        const clicks = passes.flatMap((bar): Step[] => {
          checkDrumCells(song, w.section, pitch, a.steps, a.on, bar);
          return [...(bar !== undefined ? [select('drum-bar', String(bar))] : []), ...a.steps.map((step) => click('drum-cell', `${pitch}/${step}`))];
        });
        const first = clicks.findIndex((s) => s.do === 'click');
        return [
          rightClick('clip', `${DRUMS}/${w.section}`),
          click('track-menu-open'),
          ...clicks.slice(0, first + 1),
          ...(w.scope !== undefined ? [click(`drum-scope-${w.scope}`)] : []),
          ...clicks.slice(first + 1),
          { do: 'press', target: t('clip-detail'), key: 'Escape' } as const,
        ];
      });
    },
    check: 'exact',
  } satisfies ClickPath<DrumHitArgs>,
  /** The section menu's Transitions window: Remove on the transition, or + Add at its place and the type. The sections
   *  of one kind are done together (All …) when all of them are asked for; others one at a time, picked in the window's
   *  song list. A new transition gets the sound Casperaki picks. With `soundId`, the transition's Sound… picker (after
   *  + Add where it is not there yet): the "Suits this song" filter off, the sound searched by `soundName` and used. */
  set_transition: {
    tool: 'set_transition',
    how: 'Right-click the section\'s name in the bar ruler above the tracks and choose Transitions…; there, + Add puts a transition in, Remove takes one out and Sound… picks its sound; click Done.',
    steps: (a: TransitionArgs, song) => {
      if (a.soundId !== undefined) {
        if (!a.on) throw new Error('set_transition: a sound is given only to a transition switched on');
        if (!a.soundName) throw new Error(`set_transition: the sound's name is needed to search for ${a.soundId} in the Sound… picker`);
      }
      const entryOf = (section: string) => (song.arrangement as unknown as Record<string, { transitions?: Record<string, { placement?: string; soundId?: string }> } | undefined>)[section]?.transitions?.[a.type];
      if (a.soundId !== undefined) {
        const already = a.sections.filter((s) => entryOf(s)?.soundId === a.soundId);
        if (already.length === a.sections.length) throw new Error(`set_transition: the ${a.type} in ${already.join(', ')} plays ${a.soundId} already`);
        const elsewhere = a.sections.flatMap((s) => {
          const tr = entryOf(s);
          return tr !== undefined && tr.placement !== a.placement ? [`${s} is at ${String(tr.placement)}`] : [];
        });
        if (elsewhere.length > 0) throw new Error(`set_transition: the ${a.type} in ${elsewhere.join(', ')}, not at ${a.placement}: its Sound… picker changes it where it is`);
      }
      if (!a.on) {
        // Remove takes the transition out at the place it is: it must be at the place asked.
        const present = a.sections.flatMap((s) => {
          const tr = (song.arrangement as unknown as Record<string, { transitions?: Record<string, { placement?: string }> } | undefined>)[s]?.transitions?.[a.type];
          return tr === undefined ? [] : [{ section: s, placement: tr.placement }];
        });
        if (present.length === 0) throw new Error(`set_transition: none of ${a.sections.join(', ')} has a ${a.type} to remove`);
        const elsewhere = present.filter((p) => p.placement !== a.placement);
        if (elsewhere.length > 0) throw new Error(`set_transition: the ${a.type} in ${elsewhere.map((p) => `${p.section} is at ${String(p.placement)}`).join(', ')}, not at ${a.placement}`);
      }
      const windows = windowsFor(song, a.sections);
      const first = windows[0];
      if (first === undefined) throw new Error('set_transition: no sections given');
      return [
        rightClick('section', first.section),
        click('section-transitions'),
        ...windows.flatMap((w, i) => [
          ...(i > 0 ? [click('transitions-section', w.section)] : []),
          ...(w.scope === 'all' ? [click('transitions-scope', 'all')] : []),
          ...transitionClicks(a, song, w.scope === 'all' ? sameKindOf(song, w.section) : [w.section], entryOf),
        ]),
        click('transitions-done'),
      ];
    },
    check: 'exact',
  } satisfies ClickPath<TransitionArgs>,
  /** The drum window's Fill view (the section's Drums clip → Open → View: Fill): for each kind of cell in turn (in the
   *  order first asked), it is chosen in the Paint list and its cells clicked. The fill is the section's own. */
  set_fill_hits: {
    tool: 'set_fill_hits',
    how: 'Right-click the Drums clip in the section and choose Open, switch View to Fill, choose what a click puts in from the Paint list, click the cells of the fill, then press Escape to close.',
    steps: (a: FillHitArgs, song) => {
      kindOf(song, a.section);
      const payload = (song.arrangement as unknown as Record<string, { instruments?: Record<string, boolean | undefined>; fills?: Record<string, { patterns?: Record<string, Record<string, string>> } | undefined> } | undefined>)[a.section];
      if (payload?.instruments?.[DRUMS] !== true) throw new Error(`set_fill_hits: the drums do not play in ${a.section}, so it has no Drums clip to open`);
      if (a.hits.length === 0) throw new Error('set_fill_hits: no cells given');
      const lanes = payload.fills?.[DRUMS]?.patterns?.[END_FILL_SLOT] ?? {};
      const byCell = new Map<FillCell, Step[]>();
      const seen = new Set<string>();
      for (const h of a.hits) {
        const pitch = DRUM_PITCH[h.drum];
        if (pitch === undefined) throw new Error(`set_fill_hits: no drum part "${h.drum}" (parts: ${Object.keys(DRUM_PITCH).join(', ')})`);
        if (!Number.isInteger(h.step) || h.step < 0 || h.step > 31) throw new Error(`set_fill_hits: a fill has steps 0..31, not ${h.step}`);
        if (FILL_CELLS[h.cell] === undefined) throw new Error(`set_fill_hits: "${String(h.cell)}" is not a fill cell (${Object.keys(FILL_CELLS).join(', ')})`);
        const key = `${pitch}/${h.step}`;
        if (seen.has(key)) throw new Error(`set_fill_hits: ${h.drum} at step ${h.step} is given twice`);
        seen.add(key);
        const now = fillCellOf((lanes[h.drum] ?? '-'.repeat(32))[h.step] ?? '-');
        if (now === undefined) throw new Error(`set_fill_hits: ${a.section}'s end fill has a cell the Fill view does not know for ${h.drum} at step ${h.step}`);
        if (now === h.cell) throw new Error(`set_fill_hits: ${h.drum} at step ${h.step} of ${a.section}'s end fill is ${h.cell} already (a click with that paint would clear it)`);
        byCell.set(h.cell, [...(byCell.get(h.cell) ?? []), click('drum-cell', `fill:${key}`)]);
      }
      return [
        rightClick('clip', `${DRUMS}/${a.section}`),
        click('track-menu-open'),
        click('drum-view', 'fill'),
        ...[...byCell].flatMap(([cell, cells]) => [select('fill-paint', cell), ...cells]),
        { do: 'press', target: t('clip-detail'), key: 'Escape' } as const,
      ];
    },
    check: 'exact',
  } satisfies ClickPath<FillHitArgs>,
  /** Tight/Loose on the first vocal track's header (it switches between the two). */
  set_tightening: {
    tool: 'set_tightening',
    how: 'Click the Tightening button on the Vocal track\'s row on the left.',
    steps: (a: { on: boolean }, song) => {
      if (isTighteningOn(song) === a.on) throw new Error(`set_tightening: the vocals are ${a.on ? 'Tight' : 'Loose'} already`);
      return [click('vocal-tightening')];
    },
    check: 'exact',
  } satisfies ClickPath<{ on: boolean }>,
  /** The Vocal FX window (the Vocal track's menu): each position's Active/Inactive button and Delete act on its playing
   *  alternative (its first when none plays); its alternatives are choices. The assistant tool refuses what the window
   *  cannot do with these (apps/brain/src/assistant/tools.ts vocalFxDecision); so does this path. */
  set_vocal_fx: {
    tool: 'set_vocal_fx',
    how: 'Right-click the Vocal track\'s name on the left and choose Vocal FX…; in the list, make an effect active, choose another one or delete it, then click Done.',
    steps: (a: VocalFxArgs, song) => {
      const { fx, members, playing } = vocalFxPosition(song, a.id);
      const on = fx.muted !== true;
      const refuse = (why: string): never => {
        throw new Error(`set_vocal_fx ${a.decision} on "${a.id}": ${why}`);
      };
      let act: Step[];
      switch (a.decision) {
        case 'approve':
          if (on) refuse('it plays already; the window makes an effect active only from Inactive');
          if (playing === undefined && members[0]!.id === a.id) act = [click('vocal-fx-toggle', a.id), { do: 'clickIfShown', target: t('vocal-fx-make-active-here'), withinMs: ASK_MS }];
          else if (playing !== undefined && playing.vocalFx?.approved === true) act = [click('vocal-fx-choose', a.id)];
          else act = refuse('the window cannot make it active with one control at its position');
          break;
        case 'mute':
          if (!on) refuse('it is muted already');
          act = [click('vocal-fx-toggle', a.id)];
          break;
        case 'unmute':
          if (on || members.length === 1 || members.some((m) => m.vocalFx?.approved === true)) refuse('only a muted alternative at a position with none approved can be chosen');
          act = [click('vocal-fx-choose', a.id)];
          break;
        case 'unapprove':
          act = refuse('the window has no control that only takes back an approval');
          break;
        case 'reject':
          if ((playing ?? (members.length === 1 ? fx : undefined))?.id !== a.id) refuse('Delete acts on the alternative that plays at its position (all of them when none plays)');
          act = [click('vocal-fx-delete', a.id)];
          break;
      }
      return [rightClick('track-header', VOCAL), click('track-menu-vocal-fx'), ...act, click('vocal-fx-done')];
    },
    check: 'exact',
  } satisfies ClickPath<VocalFxArgs>,
  /** Pro mode: the plugin opened from its bus strip in the mixer (the mixer shown), its Pro setting's slider moved by
   *  arrow presses (counted from where it stands), the window closed. The slider moves in steps of PRO_STEP, so the
   *  setting lands on the step nearest the value: the check allows half a step. */
  set_bus_setting: {
    tool: 'set_bus_setting',
    how: 'In the mixer, with Pro mode on (the PRO button), click the plugin on the bus\'s strip, move the setting\'s slider, then close the window.',
    steps: (a: BusSettingArgs) => [click('mixer-insert', `${a.bus}/${a.slot}`), slideTo('pro-param', a.value, String(a.param)), click('device-close')],
    check: ((before, after, a) => {
      if (after.mix === undefined) return `The page has no mix${after.problems.mix !== undefined ? ` (${after.problems.mix})` : ''}`;
      const now = busSettingOf(after.mix, a.bus, a.slot, a.param).value;
      if (Math.abs(now - a.value) > PRO_STEP / 2 + 1e-9) return `${a.bus} slot ${a.slot} setting ${a.param} is ${now}, not ${a.value} (to within half a slider step, ${PRO_STEP / 2})`;
      if (JSON.stringify(after.song) !== JSON.stringify(before.song)) return 'set_bus_setting changed the song';
      return null;
    }) satisfies Check<BusSettingArgs>,
  } satisfies ClickPath<BusSettingArgs>,
  /** Pro mode: the plugin opened from its bus strip in the mixer, the setting's "Back to standard" pressed (it puts the
   *  standard mix's value back exactly, also where it lies between the slider's steps), the window closed. */
  reset_bus_setting: {
    tool: 'reset_bus_setting',
    how: 'In the mixer, with Pro mode on (the PRO button), click the plugin on the bus\'s strip, click Back to standard next to the setting, then close the window.',
    steps: (a: ResetBusSettingArgs) => [click('mixer-insert', `${a.bus}/${a.slot}`), click('pro-param-standard', String(a.setting)), click('device-close')],
    check: ((before, after, a) => {
      if (after.mix === undefined) return `The page has no mix${after.problems.mix !== undefined ? ` (${after.problems.mix})` : ''}`;
      const now = busSettingOf(after.mix, a.bus, a.slot, a.setting);
      if (now.value !== now.standard) return `${a.bus} slot ${a.slot} setting ${a.setting} is ${now.value}, not its standard value ${now.standard}`;
      if (JSON.stringify(after.song) !== JSON.stringify(before.song)) return 'reset_bus_setting changed the song';
      return null;
    }) satisfies Check<ResetBusSettingArgs>,
  } satisfies ClickPath<ResetBusSettingArgs>,
  /** Opens the export window, as the tool says. */
  // A note is drawn as a person draws one (ClipDetail pressDraw): pressed inside its first grid cell (the press takes
  // the cell's start) and let go at its end (the grid line nearest the pointer). The grid is set first: 1/16 when every
  // start and length is on the 16ths, 1/32 otherwise.
  draw_notes: {
    tool: 'draw_notes',
    how: 'Right-click the track\'s clip in the section and choose Open (or Draw notes here in an empty section); pick the grid, then drag in the piano roll to draw each note; for a note between the grid lines, click it and type its exact Start and Length in the note fields; press Escape to close.',
    /** A note on the roll's grid is drawn with one drag. A note whose start or length is off every grid is drawn on the
     *  grid (from the grid step its start falls in, about as long), selected, and its exact start and length typed in the
     *  note properties (one movePartNote, as a drag of it makes). */
    steps: (a: DrawNotesArgs, song) => {
      if (a.notes.length === 0) throw new Error('draw_notes: no notes given');
      const roll = rollPart('draw_notes', song, a.track, a.section);
      const beats = sectionBeats(song, a.section);
      const part = [...roll.part];
      const onGrid = (x: number, perBar: number) => Math.abs(x * (perBar / 4) - Math.round(x * (perBar / 4))) < 1e-9;
      const fits = (n: DrawNotesArgs['notes'][number], g: number) => onGrid(n.start, g) && onGrid(n.duration, g);
      const gridded = a.notes.filter((n) => fits(n, ROLL_GRIDS[ROLL_GRIDS.length - 1]!));
      const grid = ROLL_GRIDS.find((g) => gridded.every((n) => fits(n, g)))!;
      const step = 4 / grid;
      const round6 = (x: number) => Math.round(x * 1e6) / 1e6;
      const drags = a.notes.flatMap((n): Step[] => {
        if (!(n.duration > 0)) throw new Error(`draw_notes: the note at beat ${n.start} lasts ${n.duration} beats`);
        if (n.start < 0) throw new Error(`draw_notes: the note at beat ${n.start} starts before ${a.section}`);
        if (n.start + n.duration > beats + 1e-9) throw new Error(`draw_notes: the note at beat ${n.start} lasting ${n.duration} beats ends at beat ${round6(n.start + n.duration)}, past the end of ${a.section} (beat ${beats})`);
        const exact = fits(n, grid);
        const drawStart = exact ? n.start : Math.floor(n.start / step + 1e-9) * step;
        const drawLength = exact ? n.duration : Math.min(Math.max(step, Math.round(n.duration / step) * step), beats - drawStart);
        // the middle of its first grid cell: clear of a note just before it (a short note is drawn a few pixels wider
        // than its length, and a press on it would take it)
        const from = drawStart + step / 2;
        const covered = noteCovering(part, from, n.midi);
        if (covered) throw new Error(`draw_notes: in ${a.section} the ${a.track} note at ${n.midi} from beat ${covered.start} (${covered.duration} beats) covers beat ${drawStart}, so a press there would take that note: delete it first`);
        const drag: Step = { do: 'dragInRoll', target: t('piano-roll'), from: { beat: from, midi: n.midi }, to: { beat: drawStart + drawLength, midi: n.midi } };
        part.push({ start: n.start, duration: n.duration, midi: n.midi });
        if (exact) return [drag];
        return [
          drag,
          { do: 'clickInRoll', target: t('piano-roll'), at: { beat: drawStart + drawLength / 2, midi: n.midi } },
          { do: 'type', target: t('note-start'), text: String(n.start) },
          { do: 'type', target: t('note-length'), text: String(n.duration) },
          { do: 'press', target: t('note-length'), key: 'Enter' },
        ];
      });
      return [
        ...roll.open,
        click('roll-grid', String(grid)),
        ...drags,
        { do: 'press', target: t('clip-detail'), key: 'Escape' },
      ];
    },
    check: 'exact',
  } satisfies ClickPath<DrawNotesArgs>,
  /** The source clip's Copy part to…: the dialog lists the other sections, none ticked; Bars to copy stays "as many
   *  as fit" unless `bars` is given. The menu item is there only for a clip of a track that takes notes, and disabled
   *  for a part that cannot be written out as notes. */
  /** The Roll panel (the snare roll's "Edit roll…" in the Transitions window): length and steps a bar first (the panel
   *  re-grids the pattern to them, keeping the bars at the roll's end), then each step that still differs from the
   *  pattern asked for, the two snare lists and the rise fields that differ, then Apply. */
  set_roll: {
    tool: 'set_roll',
    how: 'Right-click the section\'s name in the bar ruler above the tracks and choose Transitions…, then Edit roll… on the snare roll; set its length and steps, click the steps, choose the two snare sounds and the rise, click Apply, then Done.',
    steps: (a: RollArgs, song) => {
      const roll = snareRollAt(song, a.section, a.atBar);
      const length = a.lengthInBars ?? roll.lengthInBars;
      const spb = a.stepsPerBar ?? roll.stepsPerBar;
      if ((length !== roll.lengthInBars || spb !== roll.stepsPerBar) && a.pattern === undefined) {
        throw new Error(`set_roll: a new length or steps a bar needs the pattern at that size (${a.section})`);
      }
      const steps: Step[] = [rightClick('section', a.section), click('section-transitions'), click('transition-roll-edit', roll.key)];
      let draft = draftOf(roll);
      if (length !== draft.lengthInBars) {
        steps.push(select('roll-length', String(length)));
        draft = withLength(draft, length);
      }
      if (spb !== draft.stepsPerBar) {
        steps.push(select('roll-steps', String(spb)));
        draft = withSteps(draft, spb);
      }
      if (a.pattern !== undefined) {
        const size = length * spb;
        for (const lane of ROLL_LANES) {
          const want = a.pattern[lane] ?? '0'.repeat(size);
          if (want.length !== size) throw new Error(`set_roll: the ${lane} pattern has ${want.length} steps, but ${length} bars of ${spb} steps are ${size}`);
          for (let i = 0; i < size; i++) if ((want[i] === 'x') !== (draft.lanes[lane][i] === 'x')) steps.push(click('roll-step', `${lane}:${i}`));
        }
      }
      if (a.soundId !== undefined && a.soundId !== draft.soundId) steps.push(select('roll-sound', a.soundId, '1'));
      if (a.soundId2 !== undefined && a.soundId2 !== draft.soundId2) steps.push(select('roll-sound', a.soundId2, '2'));
      if (a.rise !== undefined) {
        const typed = { from: String(a.rise.fromVelocity), semitones: String(a.rise.semitones), to: String(a.rise.toVelocity) };
        for (const key of ['from', 'semitones', 'to'] as const) {
          if (typed[key] !== draft.rise[key]) steps.push({ do: 'type', target: t('roll-rise', key), text: typed[key] });
        }
      }
      return [...steps, click('roll-apply'), click('transitions-done')];
    },
    check: 'exact',
  } satisfies ClickPath<RollArgs>,
  copy_part: {
    tool: 'copy_part',
    how: 'Right-click the track\'s clip in the section to copy from and choose Copy part to…; tick the sections to copy into, then click Copy.',
    steps: (a: CopyPartArgs, song) => {
      const refusal = partTrackRefusal(song, a.track);
      if (refusal) throw new Error(`copy_part: ${refusal.message}`);
      const fromBars = barsOf(song, a.from);
      if (sectionsOf(song)[a.from]?.instruments?.[a.track] !== true) throw new Error(`copy_part: ${a.track} has no clip in ${a.from} to copy from`);
      const view = editablePart(song, a.track, a.from);
      if (view !== undefined && 'readOnly' in view) throw new Error(`copy_part: Copy part to… is disabled on ${a.track} in ${a.from}: ${view.readOnly}`);
      if (a.to.length === 0) throw new Error('copy_part: no section to copy into');
      if (a.bars !== undefined && (!Number.isInteger(a.bars) || a.bars < 1 || a.bars > fromBars)) throw new Error(`copy_part: ${a.from} has ${fromBars} bars: the dialog offers 1 to ${fromBars} bars, not ${a.bars}`);
      for (const s of a.to) {
        if (s === a.from) throw new Error(`copy_part: ${a.from} cannot be ticked: the dialog does not copy a part onto itself`);
        const toBars = barsOf(song, s);
        if (a.bars !== undefined && a.bars > toBars) throw new Error(`copy_part: ${s} has ${toBars} bars, fewer than the ${a.bars} to copy`);
      }
      return [
        rightClick('clip', `${a.track}/${a.from}`),
        click('track-menu-copy-part'),
        ...(a.bars !== undefined ? [select('copy-part-bars', String(a.bars))] : []),
        ...a.to.map((s) => click('copy-part-section', s)),
        click('copy-part-confirm'),
      ];
    },
    check: 'exact',
  } satisfies ClickPath<CopyPartArgs>,
  // Each note clicked in its middle (it is selected) and Delete pressed, one note at a time.
  delete_notes: {
    tool: 'delete_notes',
    how: 'Right-click the track\'s clip in the section and choose Open; in the piano roll, click each note and press Delete; press Escape to close.',
    steps: (a: DeleteNotesArgs, song) => {
      if (a.notes.length === 0) throw new Error('delete_notes: no notes given');
      const roll = rollPart('delete_notes', song, a.track, a.section);
      if (!roll.hasClip) throw new Error(`delete_notes: ${a.track} has no clip in ${a.section}: it plays no notes there`);
      const part = roll.part;
      const picks = a.notes.flatMap((n): Step[] => {
        const matches = part.filter((x) => Math.abs(x.start - n.start) < 1e-9 && x.midi === n.midi);
        const note = matches[0];
        if (!note) throw new Error(`delete_notes: ${a.section} has no ${a.track} note at ${n.midi} starting at beat ${n.start}`);
        if (matches.length > 1) throw new Error(`delete_notes: ${a.section} has ${matches.length} ${a.track} notes at ${n.midi} starting at beat ${n.start}, which cannot be told apart (the edit refuses them too)`);
        const mid = note.start + note.duration / 2;
        const others = part.filter((x) => x !== note && noteCovering([x], mid, n.midi) !== undefined);
        if (others.length > 0) throw new Error(`delete_notes: the ${a.track} note at ${n.midi} from beat ${n.start} lies under another at the same pitch (from beat ${others[0]!.start}): a click cannot tell them apart`);
        return [
          { do: 'clickInRoll', target: t('piano-roll'), at: { beat: mid, midi: n.midi } },
          { do: 'press', target: t('piano-roll'), key: 'Delete' },
        ];
      });
      return [...roll.open, ...picks, { do: 'press', target: t('clip-detail'), key: 'Escape' }];
    },
    check: 'exact',
  } satisfies ClickPath<DeleteNotesArgs>,
  // A note is moved as a person moves one (ClipDetail, a press on a note's middle): the first pixels of a drag decide
  // whether it goes up or down (its pitch) or sideways (its start, by whole grid steps, its length kept, no closer than
  // a grid step to the notes before and after it in the roll's order). A move one drag can make is one drag from the
  // note's middle; any other (pitch and start together, a new length, a start off the grid) is typed in the note fields.
  move_note: {
    tool: 'move_note',
    how: "Open the track's clip in the section, then drag the note to its new place in the piano roll (or click it and type its Start, Length and Pitch in the note fields); press Escape to close.",
    steps: (a: MoveNoteArgs, song) => {
      const roll = rollPart('move_note', song, a.track, a.section);
      if (!roll.hasClip) throw new Error(`move_note: ${a.track} has no clip in ${a.section}: it plays no notes there`);
      const part = roll.part;
      const beats = sectionBeats(song, a.section);
      const { from, to } = a;
      const matches = part.filter((x) => Math.abs(x.start - from.start) < 1e-9 && x.midi === from.midi);
      const note = matches[0];
      if (!note) throw new Error(`move_note: ${a.section} has no ${a.track} note at ${from.midi} starting at beat ${from.start}`);
      if (matches.length > 1) throw new Error(`move_note: ${a.section} has ${matches.length} ${a.track} notes at ${from.midi} starting at beat ${from.start}, which cannot be told apart (the edit refuses them too)`);
      const mid = note.start + note.duration / 2;
      const under = part.filter((x) => x !== note && noteCovering([x], mid, from.midi) !== undefined);
      if (under.length > 0) throw new Error(`move_note: the ${a.track} note at ${from.midi} from beat ${from.start} lies under another at the same pitch (from beat ${under[0]!.start}): a press cannot tell them apart`);
      if (!(to.duration > 0)) throw new Error(`move_note: the note cannot last ${to.duration} beats`);
      if (to.start < 0) throw new Error(`move_note: beat ${to.start} is before ${a.section}`);
      const end = to.start + to.duration;
      if (end > beats + 1e-9) throw new Error(`move_note: the note would end at beat ${Math.round(end * 1e6) / 1e6}, past the end of ${a.section} (beat ${beats})`);
      const other = part.find((x) => x !== note && x.midi === to.midi && x.start < end - 1e-9 && to.start < x.start + x.duration - 1e-9);
      if (other) throw new Error(`move_note: in ${a.section} the ${a.track} note at ${other.midi} from beat ${other.start} (${other.duration} beats) lies where the note would go: move or delete it first`);
      const shift = to.start - note.start;
      const sameStart = Math.abs(shift) < 1e-9;
      const sameLength = Math.abs(to.duration - note.duration) < 1e-9;
      if (sameStart && sameLength && to.midi === note.midi) throw new Error(`move_note: the ${a.track} note at ${from.midi} from beat ${from.start} is there already`);
      const onGrid = (x: number, perBar: number) => Math.abs(x * (perBar / 4) - Math.round(x * (perBar / 4))) < 1e-9;
      // a drag in time: on a grid the roll has, and within the notes before and after it (noteTimeShift)
      const grid = ROLL_GRIDS.find((g) => onGrid(shift, g));
      const i = part.indexOf(note);
      const prev = part[i - 1];
      const next = part[i + 1];
      const fitsInTime = (step: number) => (prev === undefined || to.start >= prev.start + step - 1e-9) && end <= (next === undefined ? beats : next.start + next.duration - step) + 1e-9;
      const dragged = sameLength && (sameStart || (to.midi === note.midi && grid !== undefined && fitsInTime(4 / grid)));
      const moves: Step[] = dragged
        ? [
            click('roll-grid', String(grid ?? ROLL_GRIDS[0])),
            { do: 'dragInRoll', target: t('piano-roll'), from: { beat: mid, midi: note.midi }, to: { beat: mid + shift, midi: to.midi }, takesNote: true, gridBeats: 4 / (grid ?? ROLL_GRIDS[0]) },
          ]
        : [
            { do: 'clickInRoll', target: t('piano-roll'), at: { beat: mid, midi: note.midi } },
            { do: 'type', target: t('note-start'), text: String(to.start) },
            { do: 'type', target: t('note-length'), text: String(to.duration) },
            { do: 'type', target: t('note-pitch'), text: String(to.midi) },
            { do: 'press', target: t('note-pitch'), key: 'Enter' },
          ];
      return [...roll.open, ...moves, { do: 'press', target: t('clip-detail'), key: 'Escape' }];
    },
    check: 'exact',
  } satisfies ClickPath<MoveNoteArgs>,
  /** Export… → MP3 → Make MP3 (the mix renders in the browser, mastered and unmastered) → Download mastered MP3, then
   *  the window is closed. The producer's desk takes the downloaded file as the proof of the export. */
  export_audio: {
    tool: 'export_audio',
    steps: () => [
      click('export'),
      click('export-format', 'mp3'),
      click('export-make'),
      { do: 'waitFor', target: { label: 'export-download-mastered' }, withinMs: EXPORT_MIX_MS },
      click('export-download-mastered'),
      { do: 'press', target: { label: 'export-download-mastered' }, key: 'Escape' },
    ],
    check: 'none',
    how: 'Click Export… at the top right of the screen, choose MP3, click Make MP3, wait for the mix, then click Download mastered MP3.',
  } satisfies ClickPath<NoArgs>,
  /** "+ Add track" → Bring in from another song…: the song picked in the dialog's list by its project id (`project`
   *  must be the id: the list picks by it, and a title is refused before any click), then the Vocals tick and one tick per uploaded track, shown once that song
   *  is read. */
  bring_in_from_song: {
    tool: 'bring_in_from_song',
    how: 'Click + Add track above the tracks and choose Bring in from another song…; choose the song in the From list, tick its vocals and the uploaded tracks to bring in, then click Bring in.',
    steps: (a: BringInArgs) => {
      if (!a.vocals && a.userAudio.length === 0) throw new Error('bring_in_from_song: nothing to bring in (no vocals, no uploaded track)');
      if (!PROJECT_ID.test(a.project)) throw new Error(`bring_in_from_song: "${a.project}" is not a project id (16 hex digits): the dialog's song list is picked by id, so give the id, not the title`);
      const ticks = [...(a.vocals ? [click('bring-in-vocals')] : []), ...a.userAudio.map((name) => click('bring-in-upload', name))];
      const firstTick = ticks[0]!.target;
      return [click('add-track'), click('add-track-bring-in'), select('bring-in-song', a.project), { do: 'waitFor', target: firstTick } as const, ...ticks, click('bring-in-confirm')];
    },
    check: 'exact',
  } satisfies ClickPath<BringInArgs>,
};

/** The windows a finished job's result opens by itself in the Studio, by task kind, and the clicks that close them:
 *  Add vocal FX (started by Sing on a Dance, Bright Pop, Latin or Schlager song) opens its list of effects when its
 *  result goes in (editor/TimelineView.tsx takeJustApplied), and the list covers the page. */
export const JOB_RESULT_CLOSE: Readonly<Record<string, readonly Step[]>> = { vocalFx: [click('vocal-fx-done')] };

/** Tools the producer may use with nothing shown (they only read). */
/** The Pro tools (set_bus_setting, reset_bus_setting, set_track_mix) need Pro mode on before their dry run (the tool
 *  refuses otherwise): the mixer's PRO button, pressed when it is off. */
export const PRO_MODE_ON: readonly Step[] = [click('mixer-pro-off')];
/** The tools that need Pro mode on. */
export const PRO_TOOLS: readonly string[] = ['set_track_mix', 'set_bus_setting', 'reset_bus_setting'];

export const OFF_SCREEN_TOOLS: readonly string[] = [
  'get_song',
  'get_track_options',
  'search_sounds',
  'get_drum_kit',
  'read_guide',
  'explain_chords',
  'explain_melody',
  'explain_section',
  'get_part',
  'get_levels',
  'list_singers',
  'list_jobs',
];

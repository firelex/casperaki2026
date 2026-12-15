// The song assistant's tools: everything the Song tab lets a user do, run on
// the brain's working copy of the open song. Edits reuse the editor's own code
// (arrangement editTrack / addSection / setTransition and the @casperaki/song-edit
// reducer), so the assistant can change exactly what the user can, no more.
// The explaining tools read the song and what the page measured of it (explain.ts).
// Playback and page actions (play, mute, save, undo …) come back as a
// ClientAction the page carries out.

import { addPartNote, addSection, copyPart, copyPartSummary, approveVocalFx, deletePartNotes, editTrack, movePartNote, partNotesOf, newMelody, rapLyricsOf, rejectVocalFx, segmentType, setVocalFxOn, unapproveVocalFx, vocalMelodyShown, writeAdlibs, writeMelody, InstrumentFamilySchema, SECTION_TYPES, setRoll, setTransition, TrackEditError, trackOptions, TRANSITION_TYPES } from '@casperaki/arrangement';
import { applyCommand, DRUM_PITCH, FILL_CELLS, initEditState, type EditCommand, type FillCell } from '@casperaki/song-edit';
import { ACE_INSTRUMENTS, type AIArtifact, genreLabel, genreTempoRange, isBpmInGenreTempoRange, isTighteningOn, seedValue, type Song, SongGenreSchema, tightenedVocals, vocalFxOf, vocalSwitchesAvailable, withLineParts } from '@casperaki/song-schema';
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';

import { drumKitView, transitionState } from '../routes/tracks.js';
import { bringIn, type SavedSongs } from '../edits/bring-in.js';
import { searchSounds, soundCatalog } from '../sounds/soundCatalog.js';
import { explainChords, explainMelody, explainSection, levelsText, partText, type Levels, type Parts } from './explain.js';
import { guideTopics } from './guide.js';
import { busDetail, busSettingAction, MixToolError, mixOverview, SetBusSettingParams, SetTrackMixParams, trackMixAction, type MixSnapshot } from './mixTools.js';
import { songSummary } from './summary.js';
import { cancelJob, checkJob, JOB_LABELS, JobRefused, jobsText, requireSinger, singersText, type JobsContext } from './jobTools.js';
import { LYRICS_ABOUT_MAX, type JobRequest } from '../tasks/tasks.js';
import { CHECK_GROUPS, checkText, MAX_CHECK_GROUPS, type CheckGroup, type CheckResult } from '../render/loudnessCheck.js';

/** What the page does for a tool that is not a song edit. */
export type ClientAction =
  | { kind: 'play'; fromSection?: string }
  | { kind: 'stop' }
  | { kind: 'loop'; section: string }
  | { kind: 'mute' | 'unmute' | 'solo' | 'unsolo'; track: string }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'save' }
  | { kind: 'renameSong'; title: string }
  | { kind: 'export' }
  | { kind: 'openTab'; tab: 'timeline' | 'video' }
  | { kind: 'goTo'; section?: string; bar?: number }
  | { kind: 'revert' }
  | { kind: 'newSong'; genre: string; key: string; bpm: number; seed?: string | number }
  // Pro mode (the mixer's own code applies them; tracks of one type move together)
  | { kind: 'mixTrack'; track: string; levelDb?: number; reverb?: number; delay?: number; chorus?: number; bus?: string | null }
  | { kind: 'busSetting'; bus: string; slot: number; param: number; value: number }
  | { kind: 'resetMix' }
  /** Start a background job on the saved song, as its button does (the page saves first). */
  | { kind: 'startJob'; job: JobRequest; label: string };

/** Every tool result: what happened in plain words, the full new song when it changed, or a page action. */
export interface ToolResult {
  readonly summary: string;
  readonly song?: Song;
  readonly action?: ClientAction;
}

/** A tool's refusal (unknown section, wrong sound …): sent to the model as a tool error it can recover from. */
export class ToolError extends Error {}

type Heard = 'mix' | 'levels' | 'notes';

interface ToolContext {
  song: Song;
  readonly title: string;
  /** Pro mode is on: the mix can be changed, not only read. */
  readonly pro: boolean;
  /** What the page read of the song as it was sent (absent while it is still reading): its mix (the mix tools update
   *  it), the measured track levels and the notes the engine plays. */
  readonly mix?: MixSnapshot | undefined;
  readonly levels?: Levels | undefined;
  readonly parts?: Parts | undefined;
  /** Why the page could not read something. */
  readonly problems?: { readonly mix?: string | undefined; readonly levels?: string | undefined } | undefined;
  /** What the page read that this reply has changed since. */
  stale?: Set<Heard>;
  /** The task manager and singers, for the job tools (absent: they refuse). */
  readonly jobs?: JobsContext | undefined;
  /** The loudness check of this song (render/loudnessCheck.ts; absent: rendering is not set up). */
  readonly loudness?: { run(song: Song, groups: readonly CheckGroup[]): Promise<CheckResult> } | undefined;
  /** The owner's saved songs, for bring_in_from_song (absent: it refuses). */
  readonly songs?: SavedSongs | undefined;
}

interface ToolDef<S extends z.ZodTypeAny> {
  readonly name: string;
  readonly description: string;
  readonly params: S;
  /** Offered only while Pro mode is on. */
  readonly pro?: true;
  run(args: z.infer<S>, ctx: ToolContext): ToolResult | Promise<ToolResult>;
}

const tool = <S extends z.ZodTypeAny>(def: ToolDef<S>) => def;


/** A Pro setting counts as changed (and gets its "Back to standard" button) when it is this far from its standard value
 *  (web ProParams). */
const STANDARD_EPS = 1e-6;

/** The fill cells in words for the model (song-edit FILL_CELLS). */
const FILL_CELL_WORDS: Readonly<Record<FillCell, string>> = {
  hit: 'a hit',
  accent: 'a loud, accented hit',
  soft: 'a soft ghost hit',
  silent: "the drum is silent there, its own pattern muted",
  none: "the fill does nothing there and the drum's own pattern plays",
};

/** A sound's public name for the model's summaries ("Blasting Stomp"), from the library the search uses. */
const soundName = (id: string) => {
  const item = soundCatalog().byId.get(id);
  if (!item) throw new Error(`sound ${id} was accepted by the edit but is not in the sound library`);
  return `"${item.name}"`;
};

/** A sound's name as given with its id must be its name in the library (the producer searches for it by that name). */
const requireSoundName = (id: string, name: string) => {
  const item = soundCatalog().byId.get(id);
  if (!item) throw new ToolError(`There is no sound "${id}".`);
  if (item.name !== name) throw new ToolError(`The sound ${id} is called "${item.name}", not "${name}".`);
};

const sectionNames = (song: Song) => song.songStructure.map((s) => s.name);
const requireSection = (song: Song, name: string) => {
  if (!sectionNames(song).includes(name)) throw new ToolError(`The song has no section "${name}". Sections: ${sectionNames(song).join(', ')}.`);
};
const requireTrack = (song: Song, name: string) => {
  if (!song.instrumentDefinitions.some((d) => d.name === name)) {
    throw new ToolError(`The song has no track "${name}". Tracks: ${song.instrumentDefinitions.map((d) => d.name).join(', ')}.`);
  }
};

/** Run a @casperaki/song-edit command on the song; its refusal becomes a ToolError. */
function songEdit(song: Song, command: EditCommand): Song {
  const next = applyCommand(initEditState(song), command);
  if (next.lastError) throw new ToolError(next.lastError);
  return next.working;
}

/** Run an arrangement edit; its TrackEditError (a refusal with a reason) becomes a ToolError. */
function arrangementEdit<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof Error && err.name === 'TrackEditError') throw new ToolError(err.message);
    throw err;
  }
}

const outdate = (ctx: ToolContext, ...what: Heard[]) => {
  ctx.stale = new Set([...(ctx.stale ?? []), ...what]);
};

const edited = (ctx: ToolContext, song: Song, summary: string): ToolResult => {
  ctx.song = song;
  outdate(ctx, 'mix', 'levels', 'notes');
  return { summary, song };
};

/** What the page read of the song, or a refusal while it is still reading or when it could not. */
function heard<T>(ctx: ToolContext, value: T | undefined, what: Heard): T {
  if (value !== undefined) return value;
  const problem = what === 'levels' ? ctx.problems?.levels : ctx.problems?.mix;
  if (problem) throw new ToolError(`The page could not read the ${what} of this song: ${problem}. Answer without it and tell the user.`);
  throw new ToolError(`The page has no ${what} yet: ${what === 'levels' ? 'they are still being measured' : 'still being read'}. Answer without it, and say the user can ask again in a few seconds.`);
}
const asHeard = (ctx: ToolContext, what: Heard, text: string) => (ctx.stale?.has(what) ? `(From before the changes made in this reply.)\n${text}` : text);

/** An edit the page makes by itself (the brain does not see its result). */
const pageEdit = (ctx: ToolContext, summary: string, action: ClientAction): ToolResult => {
  outdate(ctx, 'mix', 'levels', 'notes');
  return { summary, action };
};

/** The lyric section kinds Write lyrics writes (lyrics/lyricsFirst.ts TYPE_LABELS, without the old "break"). */
const LYRIC_KINDS: Readonly<Record<string, string>> = { verse: 'Verse', preChorus: 'Pre-chorus', chorus: 'Chorus', bridge: 'Bridge' };
/** The instruments Add AI track plays (ad-libs and rap have their own tools). */
const LAYER_INSTRUMENTS = ACE_INSTRUMENTS.filter((i) => i !== 'adlibs' && i !== 'rap') as unknown as [Exclude<(typeof ACE_INSTRUMENTS)[number], 'adlibs' | 'rap'>, ...Exclude<(typeof ACE_INSTRUMENTS)[number], 'adlibs' | 'rap'>[]];

const jobsOf = (ctx: ToolContext): JobsContext => {
  if (!ctx.jobs) throw new ToolError('Jobs (Sing, Write lyrics, AI tracks …) cannot be started from here. Tell the user to use the buttons in the editor.');
  return ctx.jobs;
};

/** A job checked on the song as it is now (with this reply's edits) and handed to the page to start. */
function startJob(ctx: ToolContext, job: JobRequest, what: string): ToolResult {
  const jobs = jobsOf(ctx);
  checkJob(jobs, ctx.song, job);
  const label = JOB_LABELS[job.kind];
  if (!label) throw new Error(`startJob: no label for ${job.kind}`);
  return {
    summary: `Started ${label}: ${what}. It runs in the background and takes a few minutes; the result goes into the song by itself when playback stops (the Tasks menu shows it).`,
    action: { kind: 'startJob', job, label },
  };
}

/** The lead vocal's track (the Studio's LEAD_VOCAL_NAME). */
const VOCAL = 'Vocal';

/** The song as the brain's track-edit route sees it before a vocal edit (routes/tracks.ts: sung lines get their lyric
 *  line parts first), so a dry run gives exactly what the Studio's own control gives. */
const asEdited = (song: Song) => withLineParts(song);

/** Whether the Vocal track has notes in any section. */
const vocalHasNotes = (song: Song) =>
  Object.values(song.arrangement).some((p) => (p.overrides?.[VOCAL]?.bars ?? []).some((b) => Object.values(b.notes ?? {}).some((e) => (e ?? []).length > 0)));

const VOCAL_FX_DECISIONS = ['approve', 'unapprove', 'mute', 'unmute', 'reject'] as const;

/** The vocal-effect decisions as the Vocal FX window makes them (apps/web/src/editor/sequencer/VocalFxWindow.tsx and
 *  vocalFxList.ts): each position (a section's alternatives sharing a group, or one effect) shows Active or Inactive
 *  for its playing alternative (its first when none plays), a Delete button for the same one, and its alternatives as
 *  choices. Decisions the window cannot make with one control are refused, naming what to do instead. */
function vocalFxDecision(song: Song, id: string, decision: (typeof VOCAL_FX_DECISIONS)[number]): Song {
  const all = vocalFxOf(song);
  const fx = all.find((a) => a.id === id);
  if (!fx) throw new ToolError(`The song has no vocal effect "${id}". Its vocal effects: ${all.map((a) => a.id).join(', ') || 'none'}.`);
  if (fx.attachedTo.scope !== 'segment' || fx.vocalFx === undefined) throw new Error(`The vocal effect "${id}" is not an effect on a section`);
  const segment = fx.attachedTo.segment;
  const group = fx.vocalFx.group;
  const members = group === undefined ? [fx] : all.filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === segment && a.vocalFx?.group === group);
  const on = (a: AIArtifact) => a.muted !== true;
  const approved = (a: AIArtifact) => a.vocalFx?.approved === true;
  const playing = members.find(on);
  const edited = asEdited(song);
  switch (decision) {
    case 'approve': {
      if (on(fx)) throw new ToolError(`"${id}" plays already${approved(fx) ? ' and is approved' : ' as a suggestion'}: the Vocal FX window makes an effect active only from Inactive, so mute it first.`);
      const byToggle = playing === undefined && members[0]!.id === id;
      const byChoice = playing !== undefined && approved(playing);
      if (!byToggle && !byChoice) {
        throw new ToolError(
          playing !== undefined
            ? `Another alternative at its position plays ("${playing.id}", a suggestion): mute that one first.`
            : `None of the alternatives at its position plays, and the window's Inactive button makes the first of them ("${members[0]!.id}") active: unmute "${id}" (choose it) instead.`,
        );
      }
      return approveVocalFx(edited, id);
    }
    case 'mute': {
      if (!on(fx)) throw new ToolError(`"${id}" is muted already.`);
      const next = approved(fx) ? unapproveVocalFx(edited, id) : edited;
      return setVocalFxOn(next, all.filter((a) => on(a) && a.id !== id).map((a) => a.id));
    }
    case 'unmute': {
      if (on(fx)) throw new ToolError(`"${id}" plays already.`);
      if (members.length === 1) throw new ToolError(`"${id}" has no alternatives: the window turns it on only by making it active, so use approve.`);
      if (members.some(approved)) throw new ToolError(`An alternative at its position is approved, so choosing "${id}" approves it: use approve.`);
      const ids = new Set(members.map((m) => m.id));
      return setVocalFxOn(edited, all.filter((a) => a.id === id || (on(a) && !ids.has(a.id))).map((a) => a.id));
    }
    case 'unapprove':
      throw new ToolError('The Vocal FX window has no control that only takes back an approval (Inactive takes it back and mutes the effect): use mute.');
    case 'reject': {
      const target = playing ?? (members.length === 1 ? fx : undefined);
      if (target?.id !== id) {
        throw new ToolError(
          playing !== undefined
            ? `Delete removes the alternative that plays at its position ("${playing.id}"), not "${id}".`
            : `None of the alternatives at its position plays, so Delete removes all of them (${members.map((m) => `"${m.id}"`).join(', ')}).`,
        );
      }
      return rejectVocalFx(edited, id);
    }
  }
}

const Placement = z.enum(['beginningOfSegment', 'midSegment', 'endOfSegment']).describe('Where in the section: its start, middle or end.');

export const TOOLS = [
  // ---- reading ----
  tool({
    name: 'get_song',
    description: 'The open song as it is now: style, key, tempo, sections with chords, tracks with their sounds, transitions and the drum kit.',
    params: z.object({}).strict(),
    run: (_a, ctx) => ({ summary: songSummary(ctx.song, ctx.title) }),
  }),
  tool({
    name: 'get_track_options',
    description: 'Each track with its kind and whether its sound can be changed, and per kind the sounds this style offers (name and id).',
    params: z.object({}).strict(),
    run: (_a, ctx) => {
      const o = trackOptions(ctx.song);
      const tracks = Object.entries(o.tracks).map(([name, t]) => `${name}: ${t.family ?? 'not editable'}${t.editable ? '' : ' (fixed)'}`);
      const families = o.families.map((f) => `${f.family} (${f.label}): ${f.sounds.slice(0, 40).map((s) => `"${s.name}" [${s.id}]`).join(', ')}`);
      return { summary: `Tracks:\n${tracks.join('\n')}\nSounds offered per kind:\n${families.join('\n')}` };
    },
  }),
  tool({
    name: 'search_sounds',
    description:
      'Search the sound library by words (name, type, style). Give transition (a transition type) for transition sounds, useAs (a track kind such as keys, bass, pad, guitar, synths) to find sounds for a track, or family for drum hits (kickDrums, snareDrums, clapsSnaps, hiHatsClosed, hiHatsOpen, cymbals, toms, shakers, percussionMisc). Returns names with ids; always use an id from here.',
    params: z
      .object({
        query: z.string().optional().describe('Words to look for, e.g. "warm piano" or "808".'),
        useAs: InstrumentFamilySchema.optional(),
        family: z.string().optional(),
        transition: z.string().optional().describe('A transition type (e.g. riser, downlifter) to list the sounds that transition can play.'),
        style: z.string().optional().describe('A style such as brightPop, edm, latin, urban, ballad, rock.'),
        limit: z.number().int().min(1).max(30).default(12),
      })
      .strict(),
    run: (a) => {
      const found = searchSounds({
        ...(a.family ? { family: a.family } : {}),
        ...(a.useAs ? { useAs: a.useAs } : {}),
        ...(a.transition ? { transition: a.transition } : {}),
        ...(a.query ? { q: a.query } : {}),
        ...(a.style ? { style: a.style } : {}),
        cursor: 0,
        limit: a.limit,
      });
      if (found.items.length === 0) return { summary: 'No sound matches. Try fewer or other words.' };
      return {
        summary: `${found.total} sounds match; the first ${found.items.length}:\n${found.items
          .map((s) => `"${s.name}" [${s.id}] — ${s.familyLabel}, ${s.type}${s.styles.length ? `, ${s.styles.join('/')}` : ''}`)
          .join('\n')}`,
      };
    },
  }),
  tool({
    name: 'get_transitions',
    description: 'The transitions (risers, impacts, reverses, crashes, fills, snare rolls) of one section or all, with their sounds, and the transition types there are.',
    params: z.object({ section: z.string().optional() }).strict(),
    run: (a, ctx) => {
      if (a.section) requireSection(ctx.song, a.section);
      const st = transitionState(ctx.song);
      const secs = Object.entries(st.sections).filter(([name]) => !a.section || name === a.section);
      const types = st.types.map((t) => `${t.type} (${t.label}; ${t.placements.join('/')}${t.swappable ? '' : '; no sound choice'})`);
      return {
        summary: `${secs.map(([name, ts]) => `${name}: ${ts.length ? ts.map((t) => `${t.type} at ${t.placement}${t.soundName ? ` ("${t.soundName}" [${t.soundId ?? 'chosen when played'}])` : ''}`).join(', ') : 'none'}`).join('\n')}\nTypes: ${types.join('; ')}`,
      };
    },
  }),
  tool({
    name: 'get_drum_kit',
    description: 'The drum kit: each drum part (role, e.g. snareDrum1) and the sound it plays.',
    params: z.object({}).strict(),
    run: (_a, ctx) => ({
      summary: arrangementEdit(() => drumKitView(ctx.song))
        .map((k) => `${k.role} (${k.label}, family ${k.family}): ${k.name ? `"${k.name}" [${k.soundId}]` : 'no sound'}${k.overridden ? ' — replaced by the user' : ''}`)
        .join('\n'),
    }),
  }),

  // ---- explaining ----
  tool({
    name: 'read_guide',
    description: `Open topics of the guide to songwriting, production and the Casperaki app. Read the matching topic before explaining a principle or how the app works. Topics: ${guideTopics()
      .map((t) => `${t.id}: ${t.summary}`)
      .join(' ')}`,
    params: z.object({ topics: z.array(z.enum(guideTopics().map((t) => t.id) as [string, ...string[]])).min(1).max(3) }).strict(),
    run: (a) => ({
      summary: guideTopics()
        .filter((t) => a.topics.includes(t.id))
        .map((t) => `# ${t.title}\n${t.text}`)
        .join('\n\n'),
    }),
  }),
  tool({
    name: 'explain_chords',
    description: "The chords of one section or the whole song with their place in the key (Roman numerals), loops, and chords that leave the key. Use it for any question about the harmony.",
    params: z.object({ section: z.string().optional() }).strict(),
    run: (a, ctx) => {
      if (a.section !== undefined) requireSection(ctx.song, a.section);
      return { summary: explainChords(ctx.song, a.section) };
    },
  }),
  tool({
    name: 'explain_melody',
    description: 'The sung melody. With a section: its lines note by note (word, pitch, place in the key, whether it belongs to the chord), which lines repeat, its range. Without: how the sections compare.',
    params: z.object({ section: z.string().optional() }).strict(),
    run: (a, ctx) => {
      if (a.section !== undefined) requireSection(ctx.song, a.section);
      return { summary: explainMelody(ctx.song, a.section) };
    },
  }),
  tool({
    name: 'explain_section',
    description: 'What happens in a section: which tracks play, which joined or left since the section before, filters, fades and pumping, transition sounds and drum fills.',
    params: z.object({ section: z.string() }).strict(),
    run: (a, ctx) => {
      requireSection(ctx.song, a.section);
      return { summary: explainSection(ctx.song, a.section) };
    },
  }),
  tool({
    name: 'get_part',
    description: 'The notes or drum hits a track plays in a section, bar by bar.',
    params: z.object({ track: z.string(), section: z.string(), bars: z.number().int().min(1).max(16).default(4).describe('How many bars from the start of the section.') }).strict(),
    run: (a, ctx) => {
      const recorded = ctx.song.aiArtifacts.some((x) => x.attachedTo.scope !== 'song' && x.attachedTo.instrument === a.track);
      if (!recorded) requireTrack(ctx.song, a.track);
      requireSection(ctx.song, a.section);
      return { summary: asHeard(ctx, 'notes', partText(ctx.song, heard(ctx, ctx.parts, 'notes'), a.track, a.section, a.bars)) };
    },
  }),
  tool({
    name: 'get_levels',
    description: 'How loud each track really is (measured, in dB): in one section, loudest first, or across all sections. Use it before any advice about levels.',
    params: z.object({ section: z.string().optional() }).strict(),
    run: (a, ctx) => {
      if (a.section !== undefined) requireSection(ctx.song, a.section);
      return { summary: asHeard(ctx, 'levels', levelsText(heard(ctx, ctx.levels, 'levels'), a.section)) };
    },
  }),
  tool({
    name: 'get_mix',
    description: "The mix: each track's level, effect sends and the bus it plays through (against the standard), and the buses with their plugins.",
    params: z.object({}).strict(),
    run: (_a, ctx) => ({ summary: asHeard(ctx, 'mix', mixOverview(heard(ctx, ctx.mix, 'mix'), ctx.song.genre)) }),
  }),
  tool({
    name: 'get_bus',
    description: "One bus's plugins: what each does and its settings (index, name, value shown and raw 0-1).",
    params: z.object({ bus: z.string() }).strict(),
    run: (a, ctx) => ({ summary: asHeard(ctx, 'mix', busDetail(heard(ctx, ctx.mix, 'mix'), a.bus)) }),
  }),

  // ---- tracks ----
  tool({
    name: 'change_sound',
    description: "Give a track another sound of its kind (find the id with search_sounds, useAs = the track kind). The part keeps its notes. soundName: the sound's name as search_sounds gives it (on screen the sound is found by its name in the Change sound window).",
    params: z.object({ track: z.string(), soundId: z.string(), soundName: z.string().min(1).optional() }).strict(),
    run: (a, ctx) => {
      requireTrack(ctx.song, a.track);
      if (a.soundName !== undefined) requireSoundName(a.soundId, a.soundName);
      const { song } = arrangementEdit(() => editTrack(ctx.song, { kind: 'changeSound', track: a.track, soundId: a.soundId }));
      return edited(ctx, song, `${a.track} now plays ${soundName(a.soundId)}.`);
    },
  }),
  tool({
    name: 'new_pattern',
    description: 'Write a new part (pattern) for a track, in every section it plays.',
    params: z.object({ track: z.string() }).strict(),
    run: (a, ctx) => {
      requireTrack(ctx.song, a.track);
      const { song } = arrangementEdit(() => editTrack(ctx.song, { kind: 'newPattern', track: a.track }));
      return edited(ctx, song, `${a.track} has a new pattern.`);
    },
  }),
  tool({
    name: 'add_track',
    description: 'Add a track of a kind (keys, bass, pad, guitar, synths, pluckedSynths, popStrings, popBrass) playing in the sections given, optionally with a sound id.',
    params: z.object({ family: InstrumentFamilySchema, sections: z.array(z.string()).min(1), soundId: z.string().optional() }).strict(),
    run: (a, ctx) => {
      for (const s of a.sections) requireSection(ctx.song, s);
      const { song, track } = arrangementEdit(() =>
        editTrack(ctx.song, { kind: 'addTrack', family: a.family, segments: a.sections, ...(a.soundId ? { soundId: a.soundId } : {}) }),
      );
      return edited(ctx, song, `Added the track ${track}, playing in ${a.sections.join(', ')}.`);
    },
  }),
  tool({
    name: 'remove_track',
    description: 'Remove a track from the song.',
    params: z.object({ track: z.string() }).strict(),
    run: (a, ctx) => {
      requireTrack(ctx.song, a.track);
      return edited(ctx, songEdit(ctx.song, { kind: 'removeTrack', track: a.track }), `Removed the track ${a.track}.`);
    },
  }),

  // ---- sections ----
  tool({
    name: 'add_section',
    description: `Add a new section written in the song's style. type is one of ${SECTION_TYPES.join(', ')}. Place it with after or before (a section name) or index (0 = first).`,
    params: z
      .object({
        type: z.enum(SECTION_TYPES as unknown as [string, ...string[]]),
        after: z.string().optional(),
        before: z.string().optional(),
        index: z.number().int().min(0).optional(),
        bars: z.number().int().min(1).max(64).optional(),
      })
      .strict(),
    run: async (a, ctx) => {
      const names = sectionNames(ctx.song);
      const given = [a.after, a.before, a.index].filter((x) => x !== undefined).length;
      if (given !== 1) throw new ToolError('Give exactly one of after, before or index.');
      let index: number;
      if (a.after !== undefined) {
        requireSection(ctx.song, a.after);
        index = names.indexOf(a.after) + 1;
      } else if (a.before !== undefined) {
        requireSection(ctx.song, a.before);
        index = names.indexOf(a.before);
      } else index = a.index!;
      let added: { song: Song; name: string };
      try {
        added = addSection(ctx.song, a.type, index, a.bars);
      } catch (err) {
        if (err instanceof TrackEditError) throw new ToolError(err.message);
        throw err;
      }
      const { song, name } = added;
      return edited(ctx, song, `Added ${name} at position ${index + 1}.`);
    },
  }),
  tool({
    name: 'delete_section',
    description: 'Delete a section.',
    params: z.object({ name: z.string() }).strict(),
    run: (a, ctx) => {
      requireSection(ctx.song, a.name);
      return edited(ctx, songEdit(ctx.song, { kind: 'deleteSegment', segmentName: a.name }), `Deleted ${a.name}.`);
    },
  }),
  tool({
    name: 'rename_section',
    description: 'Rename a section (names must stay unique).',
    params: z.object({ name: z.string(), newName: z.string().min(1).max(40) }).strict(),
    run: (a, ctx) => {
      requireSection(ctx.song, a.name);
      return edited(ctx, songEdit(ctx.song, { kind: 'renameSegment', segmentName: a.name, newName: a.newName }), `Renamed ${a.name} to ${a.newName}.`);
    },
  }),
  tool({
    name: 'duplicate_section',
    description: 'Duplicate a section (the copy follows it).',
    params: z.object({ name: z.string() }).strict(),
    run: (a, ctx) => {
      requireSection(ctx.song, a.name);
      const before = new Set(sectionNames(ctx.song));
      const song = songEdit(ctx.song, { kind: 'duplicateSegment', segmentName: a.name });
      const copy = sectionNames(song).find((n) => !before.has(n));
      return edited(ctx, song, `Duplicated ${a.name}${copy ? ` as ${copy}` : ''}.`);
    },
  }),
  tool({
    name: 'move_section',
    description: 'Move a section to a new position (toIndex, 0 = first).',
    params: z.object({ name: z.string(), toIndex: z.number().int().min(0) }).strict(),
    run: (a, ctx) => {
      requireSection(ctx.song, a.name);
      return edited(ctx, songEdit(ctx.song, { kind: 'moveSegment', segmentName: a.name, targetIndex: a.toIndex }), `Moved ${a.name} to position ${a.toIndex + 1}.`);
    },
  }),
  tool({
    name: 'set_section_bars',
    description: 'Set how many bars a section has.',
    params: z.object({ name: z.string(), bars: z.number().int().min(1).max(64) }).strict(),
    run: (a, ctx) => {
      requireSection(ctx.song, a.name);
      const seg = ctx.song.songStructure.find((x) => x.name === a.name)!;
      const before = seg.lengthInBars ?? seg.bars.length;
      return edited(ctx, songEdit(ctx.song, { kind: 'setBarCount', segmentName: a.name, bars: a.bars }), `Changed ${a.name} from ${before} to ${a.bars} bars.`);
    },
  }),

  // ---- transitions ----
  tool({
    name: 'set_transition',
    description: `Switch a transition on or off in sections, or give it another sound (soundId from search_sounds with transition set to this type). type is one of ${TRANSITION_TYPES.map((t) => t.type).join(', ')}. soundName: the sound's name as search_sounds gives it, with soundId (on screen the sound is found by its name in the Sound… picker).`,
    params: z.object({ sections: z.array(z.string()).min(1), type: z.string(), placement: Placement, on: z.boolean(), soundId: z.string().optional(), soundName: z.string().min(1).optional() }).strict(),
    run: (a, ctx) => {
      for (const s of a.sections) requireSection(ctx.song, s);
      if (a.soundName !== undefined) {
        if (a.soundId === undefined) throw new ToolError('soundName names the sound given as soundId: give soundId too.');
        requireSoundName(a.soundId, a.soundName);
      }
      const song = arrangementEdit(() =>
        setTransition(ctx.song, { segments: a.sections, type: a.type, placement: a.placement, on: a.on, ...(a.soundId ? { soundId: a.soundId } : {}) }),
      );
      return edited(ctx, song, `${a.on ? (a.soundId ? 'Set' : 'Added') : 'Removed'} the ${a.type} ${a.on ? 'in' : 'from'} ${a.sections.join(', ')}.`);
    },
  }),

  tool({
    name: 'set_roll',
    description:
      "Change a section's snare roll (the build-up drum roll before a drop), as the Roll panel in the Transitions window does. Fields left out stay as they are. atBar: the bar the roll runs up to, only for a roll in the middle of a long section (e.g. 9 in a 16-bar drop); left out, the section's roll. lengthInBars: how many bars it lasts, ending where it ends. stepsPerBar: 32 (32nd notes) or 192 (fine enough for triplets). pattern: snareDrum1 and optionally snareDrum2, each a string of 'x' (hit) and '0' (rest), one character a step, lengthInBars × stepsPerBar characters; it replaces the whole pattern (a new length or steps a bar needs a pattern of that size). rise: the hits' velocity goes from fromVelocity to toVelocity (0 to 1) and their pitch up by semitones (a whole number 0 to 24) from the first hit to the last. soundId / soundId2: the snare on each lane (ids from search_sounds with transition edmSnareDrumRoll); setting one keeps the other.",
    params: z
      .object({
        section: z.string(),
        atBar: z.number().int().optional(),
        lengthInBars: z.number().int().min(1).optional(),
        stepsPerBar: z.union([z.literal(32), z.literal(192)]).optional(),
        pattern: z.object({ snareDrum1: z.string(), snareDrum2: z.string().optional() }).strict().optional(),
        rise: z.object({ fromVelocity: z.number(), semitones: z.number(), toVelocity: z.number() }).strict().optional(),
        soundId: z.string().optional(),
        soundId2: z.string().optional(),
      })
      .strict(),
    run: (a, ctx) => {
      requireSection(ctx.song, a.section);
      const song = arrangementEdit(() => setRoll(ctx.song, a));
      const changed = (['lengthInBars', 'stepsPerBar', 'pattern', 'rise', 'soundId', 'soundId2'] as const).filter((k) => a[k] !== undefined);
      return edited(ctx, song, `Changed the snare roll ${a.atBar === undefined ? `of ${a.section}` : `up to bar ${a.atBar} of ${a.section}`}${changed.length > 0 ? ` (${changed.join(', ')})` : ''}.`);
    },
  }),

  // ---- drums ----
  tool({
    name: 'set_drum_sound',
    description: 'Give one drum part (role from get_drum_kit, e.g. snareDrum1) another sound of its kind (id from search_sounds with the matching family), or null for the style\'s own sound.',
    params: z.object({ role: z.string(), soundId: z.string().nullable() }).strict(),
    run: (a, ctx) => {
      const { song } = arrangementEdit(() => editTrack(ctx.song, { kind: 'setDrumSound', role: a.role, soundId: a.soundId }));
      return edited(ctx, song, a.soundId ? `${a.role} now plays ${soundName(a.soundId)}.` : `${a.role} is back to the style's own sound.`);
    },
  }),
  tool({
    name: 'set_drum_hits',
    description: `Turn drum hits on or off in sections, in every bar of them or only in the bars given (the drum grid's bar choice). drum: a part name (${Object.keys(DRUM_PITCH).join(', ')}). steps: positions in 32nd notes from the start of the bar (0 = beat 1, 8 = beat 2, 16 = beat 3, 24 = beat 4). bars: the bars to change, counted from 1 at the start of each section (e.g. [2, 4, 6]); left out, every bar.`,
    params: z.object({ sections: z.array(z.string()).min(1), drum: z.string(), steps: z.array(z.number().int().min(0).max(31)).min(1), on: z.boolean(), bars: z.array(z.number().int().min(1)).min(1).optional() }).strict(),
    run: (a, ctx) => {
      for (const s of a.sections) requireSection(ctx.song, s);
      const pitch = DRUM_PITCH[a.drum];
      if (pitch === undefined) throw new ToolError(`Unknown drum part "${a.drum}". Parts: ${Object.keys(DRUM_PITCH).join(', ')}.`);
      let song = ctx.song;
      for (const step of a.steps) song = songEdit(song, { kind: 'setDrumHit', segments: a.sections, pitch, step, on: a.on, ...(a.bars !== undefined ? { bars: a.bars } : {}) });
      return edited(ctx, song, `${a.on ? 'Added' : 'Removed'} ${a.drum} hits at steps ${a.steps.join(', ')} in ${a.sections.join(', ')}${a.bars !== undefined ? ` (bars ${a.bars.join(', ')} only)` : ''}.`);
    },
  }),

  tool({
    name: 'set_fill_hits',
    description: `Set cells of the drum fill that ends a section (played over its last bar), as the Fill view of the drum window does; the fill is made when the section has none. hits: drum is a part name (${Object.keys(DRUM_PITCH).join(', ')}); step is a position in 32nd notes from the start of the bar (0 = beat 1, 8 = beat 2, 16 = beat 3, 24 = beat 4); cell is what the fill does there: ${Object.entries(FILL_CELL_WORDS).map(([k, w]) => `${k} (${w})`).join(', ')}.`,
    params: z
      .object({
        section: z.string(),
        hits: z.array(z.object({ drum: z.string(), step: z.number().int().min(0).max(31), cell: z.enum(Object.keys(FILL_CELLS) as [FillCell, ...FillCell[]]) }).strict()).min(1),
      })
      .strict(),
    run: (a, ctx) => {
      requireSection(ctx.song, a.section);
      let song = ctx.song;
      for (const h of a.hits) {
        const pitch = DRUM_PITCH[h.drum];
        if (pitch === undefined) throw new ToolError(`Unknown drum part "${h.drum}". Parts: ${Object.keys(DRUM_PITCH).join(', ')}.`);
        song = songEdit(song, { kind: 'setFillCell', segment: a.section, pitch, step: h.step, cell: h.cell });
      }
      return edited(ctx, song, `Set ${a.hits.length} cell${a.hits.length === 1 ? '' : 's'} of the drum fill at the end of ${a.section}.`);
    },
  }),

  tool({
    name: 'draw_notes',
    description:
      'Draw notes on a melodic track (Synths, Keys, Pad, PluckedSynths, Bass, Strings, Brass; not Drums, not the vocal tracks, not guitars or audio tracks) in one section, as the piano roll does: one note per entry, drawn in the order given. start and duration are in beats from the start of the section (4 beats a bar); midi is the MIDI note as the song stores it (60 = middle C; a sound the engine plays an octave higher still stores the written note). A note must end inside the section and must not have the same start and pitch as one already there. A section that played a generated pattern keeps every note it played: the pattern is written out as notes first.',
    params: z.object({ track: z.string(), section: z.string(), notes: z.array(z.object({ start: z.number(), duration: z.number(), midi: z.number().int() }).strict()).min(1) }).strict(),
    run: (a, ctx) => {
      requireSection(ctx.song, a.section);
      requireTrack(ctx.song, a.track);
      const song = arrangementEdit(() => a.notes.reduce((s, n) => addPartNote(s, { track: a.track, section: a.section, start: n.start, duration: n.duration, midi: n.midi }), asEdited(ctx.song)));
      return edited(ctx, song, `Drew ${a.notes.length} note${a.notes.length === 1 ? '' : 's'} on ${a.track} in ${a.section}.`);
    },
  }),
  tool({
    name: 'delete_notes',
    description: 'Delete notes of a melodic track in one section, as selecting them in the piano roll and pressing Delete does. Each note is named by its start (beats from the start of the section) and its MIDI note as the song stores it.',
    params: z.object({ track: z.string(), section: z.string(), notes: z.array(z.object({ start: z.number(), midi: z.number().int() }).strict()).min(1) }).strict(),
    run: (a, ctx) => {
      requireSection(ctx.song, a.section);
      requireTrack(ctx.song, a.track);
      const song = arrangementEdit(() => deletePartNotes(asEdited(ctx.song), { track: a.track, section: a.section, starts: a.notes.map((n) => n.start), midis: a.notes.map((n) => n.midi) }));
      return edited(ctx, song, `Deleted ${a.notes.length} note${a.notes.length === 1 ? '' : 's'} of ${a.track} in ${a.section}.`);
    },
  }),

  tool({
    name: 'move_note',
    description:
      'Move one note of a melodic track (Synths, Keys, Pad, PluckedSynths, Bass, Strings, Brass; not Drums, not the vocal tracks, not guitars or audio tracks) in one section, as dragging it in the piano roll (or typing its Start, Length and Pitch in the note fields) does. from: the note as it is, named by its start (beats from the start of the section, 4 beats a bar) and its MIDI note as the song stores it (60 = middle C). to: where it goes: its new start, its length in beats and its MIDI note. It must end inside the section, and no other note at that pitch may lie where it goes. A section that played a generated pattern keeps every note it played: the pattern is written out as notes first.',
    params: z
      .object({
        track: z.string(),
        section: z.string(),
        from: z.object({ start: z.number(), midi: z.number().int() }).strict(),
        to: z.object({ start: z.number(), duration: z.number(), midi: z.number().int() }).strict(),
      })
      .strict(),
    run: (a, ctx) => {
      requireSection(ctx.song, a.section);
      requireTrack(ctx.song, a.track);
      const before = asEdited(ctx.song);
      const song = arrangementEdit(() => movePartNote(before, { track: a.track, section: a.section, start: a.from.start, midi: a.from.midi, to: a.to }));
      // the edit refuses only a note at the same start and pitch; a note it would lie on (or under) is refused here too,
      // as a press there could not tell the two apart afterwards
      const end = a.to.start + a.to.duration;
      const other = partNotesOf(before, a.track, a.section).find(
        (n) => !(Math.abs(n.start - a.from.start) < 1e-6 && n.midi === a.from.midi) && n.midi === a.to.midi && n.start < end - 1e-6 && a.to.start < n.start + n.duration - 1e-6,
      );
      if (other) {
        throw new ToolError(`In ${a.section} the ${a.track} note at ${other.midi} from beat ${other.start} (${other.duration} beats) lies where the note would go (beat ${a.to.start} to ${end}): move or delete that note first.`);
      }
      return edited(ctx, song, `Moved the ${a.track} note at ${a.from.midi} from beat ${a.from.start} of ${a.section} to ${a.to.midi} at beat ${a.to.start} (${a.to.duration} beats).`);
    },
  }),

  tool({
    name: 'copy_part',
    description:
      'Copy one melodic track\'s part (Synths, Keys, Pad, PluckedSynths, Bass, Strings, Brass; not Drums, the vocal tracks, guitars or audio tracks) from one section into other sections, as "Copy part to…" on its clip does. Each target section gets the first bars of the source as they play (a part played from a generated pattern is copied as the notes it plays), and the track is switched on there. bars: how many bars from the start of the source to copy; left out, as many as the shorter of the source and that target has. A target longer than what is copied keeps the rest of what it played. The copy is kept when the chords change, like notes drawn by hand.',
    params: z.object({ track: z.string(), from: z.string(), to: z.array(z.string()).min(1), bars: z.number().int().min(1).optional() }).strict(),
    run: (a, ctx) => {
      requireSection(ctx.song, a.from);
      for (const s of a.to) requireSection(ctx.song, s);
      requireTrack(ctx.song, a.track);
      const edit = { track: a.track, from: a.from, to: a.to, ...(a.bars !== undefined ? { bars: a.bars } : {}) };
      const song = asEdited(ctx.song);
      return arrangementEdit(() => edited(ctx, copyPart(song, edit), copyPartSummary(song, edit)));
    },
  }),

  tool({
    name: 'bring_in_from_song',
    description:
      'Bring material in from another of the user\'s saved songs, exactly as it is there, as "Bring in from another song…" under "+ Add track" does. vocals: its vocals (the words, the sung melody, the sung takes and their vocal effects, Tight/Loose); they replace this song\'s, and are refused (naming the sections) where this song\'s melody is not that song\'s or the takes would not fit (another tempo or other chords). userAudio: its uploaded tracks to bring in, by track name (the same recording, start and level). project: the song\'s project id (a title works here too, but the Studio\'s song list is picked by id: on screen, give the id).',
    params: z.object({ project: z.string().min(1), vocals: z.boolean(), userAudio: z.array(z.string().min(1)) }).strict(),
    run: (a, ctx) => {
      if (!ctx.songs) throw new ToolError('Songs cannot be brought in from here: the saved songs are not available.');
      const all = ctx.songs.list();
      const byId = all.filter((p) => p.id === a.project);
      const matches = byId.length > 0 ? byId : all.filter((p) => p.title.toLowerCase() === a.project.toLowerCase());
      if (matches.length === 0) throw new ToolError(`The user has no song "${a.project}". Their songs: ${all.map((p) => `"${p.title}" (${p.id})`).join(', ') || 'none'}.`);
      if (matches.length > 1) throw new ToolError(`The user has ${matches.length} songs called "${a.project}": give one of their ids (${matches.map((p) => p.id).join(', ')}).`);
      const from = matches[0]!;
      const song = arrangementEdit(() => bringIn(asEdited(ctx.song), ctx.songs!.load(from.id), { vocals: a.vocals, userAudio: a.userAudio }));
      const what = [...(a.vocals ? ['the vocals'] : []), ...a.userAudio.map((t) => `"${t}"`)];
      return edited(ctx, song, `Brought in ${what.join(', ')} from "${from.title}".`);
    },
  }),

  // ---- the lead vocal (the Vocal track's menu, Tight/Loose and the Vocal FX window) ----
  tool({
    name: 'write_melody',
    description: 'Write the melody on a song whose Vocal track is still empty (new songs start without one): the Vocal track gets the melody the generator chose, in every section.',
    params: z.object({}).strict(),
    run: (_a, ctx) => {
      requireTrack(ctx.song, VOCAL);
      if (vocalMelodyShown(ctx.song) && vocalHasNotes(ctx.song)) {
        throw new ToolError('The song has a melody already: Write melody would ask which kinds of section to rewrite. Use new_melody on a section instead.');
      }
      const song = arrangementEdit(() => writeMelody(asEdited(ctx.song)));
      return edited(ctx, song, 'Wrote the melody on the Vocal track.');
    },
  }),
  tool({
    name: 'new_melody',
    description: 'A new melody for every section of the same kind as this one (a verse changes every verse): the next melody the generator has that changes the lead. The section\'s chords and parts follow it.',
    params: z.object({ section: z.string() }).strict(),
    run: (a, ctx) => {
      requireSection(ctx.song, a.section);
      requireTrack(ctx.song, VOCAL);
      const type = segmentType(a.section);
      const song = arrangementEdit(() => newMelody(asEdited(ctx.song), type).song);
      return edited(ctx, song, `Wrote a new melody for every ${type} section.`);
    },
  }),
  tool({
    name: 'set_tightening',
    description: 'Tight (on) or Loose (off): whether the sung vocals play put on the beat or as they were sung. Only songs whose style puts vocals on the beat have the switch.',
    params: z.object({ on: z.boolean() }).strict(),
    run: (a, ctx) => {
      if (!tightenedVocals(ctx.song.genre)) throw new ToolError(`${ctx.song.genre === undefined ? 'This song' : `The ${genreLabel(ctx.song.genre)} style`} does not put sung vocals on the beat, so it has no Tight/Loose switch.`);
      if (!vocalSwitchesAvailable(ctx.song).tightening) throw new ToolError('No lead take has an as-sung version (Sing again to use this).');
      if (isTighteningOn(ctx.song) === a.on) throw new ToolError(`The vocals are ${a.on ? 'Tight' : 'Loose'} already.`);
      return edited(ctx, songEdit(ctx.song, { kind: 'replaceSong', song: { ...ctx.song, vocals: { tightening: a.on } } }), `The vocals are now ${a.on ? 'Tight (on the beat)' : 'Loose (as sung)'}.`);
    },
  }),
  tool({
    name: 'set_vocal_fx',
    description:
      'Decide on one vocal effect (id from the song\'s vocal-fx artifacts), as the Vocal FX window does: approve (make an inactive effect active: it plays and later Add vocal FX runs keep it), mute (make it inactive; an approved one loses its approval), unmute (choose a muted alternative at a position with several), reject (delete it, and Add vocal FX never suggests it on those words there again). unapprove alone is not a window control.',
    params: z.object({ id: z.string().min(1), decision: z.enum(VOCAL_FX_DECISIONS) }).strict(),
    run: (a, ctx) => edited(ctx, vocalFxDecision(ctx.song, a.id, a.decision), `${a.decision} on the vocal effect ${a.id}: done.`),
  }),

  tool({
    name: 'check_loudness',
    description: `Render the song as it is now, mastered as exported, and measure each section's loudness (LUFS) and peak, compared with the last check of this song (and whether the audio changed at all). groups: up to ${MAX_CHECK_GROUPS} of ${CHECK_GROUPS.join(', ')}, each measured alone (20 seconds more each). sections: only report these.`,
    params: z.object({ sections: z.array(z.string()).min(1).optional(), groups: z.array(z.enum(CHECK_GROUPS)).max(MAX_CHECK_GROUPS).optional() }).strict(),
    run: async (a, ctx) => {
      if (!ctx.loudness) throw new ToolError('Loudness checks are not set up here (the brain cannot render). Say so.');
      for (const s of a.sections ?? []) requireSection(ctx.song, s);
      const result = await ctx.loudness.run(ctx.song, a.groups ?? []);
      return { summary: checkText(result, a.sections) };
    },
  }),

  // ---- jobs (background tasks, started by the page as their buttons start them) ----
  tool({
    name: 'list_singers',
    description: 'The singers the user can sing with: name, id and what the voice is like. Sing needs one of these ids.',
    params: z.object({}).strict(),
    run: (_a, ctx) => ({ summary: singersText(jobsOf(ctx)) }),
  }),
  tool({
    name: 'list_jobs',
    description: "This song's background jobs of the last day (Sing, Write lyrics, AI tracks …): what, its id, running or finished, when, and why it failed.",
    params: z.object({}).strict(),
    run: (_a, ctx) => ({ summary: jobsText(jobsOf(ctx)) }),
  }),
  tool({
    name: 'cancel_job',
    description: 'Stop a running job of this song (its id from list_jobs).',
    params: z.object({ jobId: z.string().min(1) }).strict(),
    run: (a, ctx) => ({ summary: cancelJob(jobsOf(ctx), a.jobId) }),
  }),
  tool({
    name: 'sing',
    description: 'Sing the vocals of these sections with a singer (id from list_singers), replacing their takes; the other sections keep theirs. Needs the melody and lyrics written.',
    params: z.object({ sections: z.array(z.string()).min(1), singerId: z.string().min(1) }).strict(),
    run: (a, ctx) => {
      const jobs = jobsOf(ctx);
      for (const s of a.sections) requireSection(ctx.song, s);
      requireSinger(jobs, a.singerId);
      return startJob(ctx, { kind: 'sing', singerId: a.singerId, sections: a.sections }, `the vocals of ${a.sections.join(', ')}`);
    },
  }),
  tool({
    name: 'write_lyrics',
    description: `Write the lyrics of the sung sections of these kinds (${Object.keys(LYRIC_KINDS).join(', ')}), the others keeping their words; none: every kind. "about": what the song is about, in the user's own words, when they say (otherwise the writer picks a situation). Needs a written melody.`,
    params: z.object({ sectionKinds: z.array(z.enum(Object.keys(LYRIC_KINDS) as [string, ...string[]])).min(1).optional(), about: z.string().trim().min(1).max(LYRICS_ABOUT_MAX).optional() }).strict(),
    run: (a, ctx) =>
      startJob(ctx, { kind: 'writeLyrics', ...(a.sectionKinds ? { types: a.sectionKinds } : {}), ...(a.about ? { about: a.about } : {}) }, a.sectionKinds ? `the ${a.sectionKinds.join(', ')} lyrics` : 'all the lyrics'),
  }),
  tool({
    name: 'write_rap_lyrics',
    description: "Write rap lyrics for these sections in a style (the rapper's voice and flow, e.g. \"fast melodic trap flow, confident\"). The rap itself is the rap tool.",
    params: z.object({ style: z.string().trim().min(1), sections: z.array(z.string()).min(1) }).strict(),
    run: (a, ctx) => {
      for (const s of a.sections) requireSection(ctx.song, s);
      return startJob(ctx, { kind: 'writeRapLyrics', style: a.style, sections: a.sections }, `rap lyrics for ${a.sections.join(', ')}`);
    },
  }),
  tool({
    name: 'add_ai_track',
    description: `Make a new AI-played track with ACE over the song: instrument one of ${LAYER_INSTRUMENTS.join(', ')} (guitar is an acoustic guitar, electricGuitar an electric one); words: its style in a few words (e.g. "warm airy pad, soft attack"); startBar/endBar: only that stretch, in bars from the song's start (end not included), or sectionKinds: only sections of these kinds (verse, chorus …); hears: "song" (plays along to the song as it is) or "chordsAndDrums" (only its chords and drums).`,
    params: z
      .object({
        instrument: z.enum(LAYER_INSTRUMENTS),
        words: z.string().trim().max(200).optional(),
        startBar: z.number().int().min(0).optional(),
        endBar: z.number().int().positive().optional(),
        sectionKinds: z.array(z.string().min(1)).min(1).optional(),
        hears: z.enum(['song', 'chordsAndDrums']),
      })
      .strict(),
    run: (a, ctx) => {
      if ((a.startBar === undefined) !== (a.endBar === undefined)) throw new ToolError('Give both startBar and endBar, or neither.');
      const range = a.startBar !== undefined && a.endBar !== undefined ? { startBar: a.startBar, endBar: a.endBar } : undefined;
      return startJob(
        ctx,
        { kind: 'aceLayer', instrument: a.instrument, hears: a.hears, ...(a.words ? { words: a.words } : {}), ...(range ? { range } : {}), ...(a.sectionKinds ? { sectionKinds: a.sectionKinds } : {}) },
        `an AI ${a.instrument} track${range ? ` in bars ${range.startBar + 1}–${range.endBar}` : a.sectionKinds ? ` in the ${a.sectionKinds.join(', ')} sections` : ''}`,
      );
    },
  }),
  tool({
    name: 'add_adlibs',
    description:
      'Write ad-libs (short calls of 1 to 4 words, e.g. "oh yeah", "come on") on the Ad-libs track over and between the lead singer\'s lines in these sections, in harmony with the lead, and have them sung by a singer of their own (list_singers; best another than the lead\'s). lines: the ad-libs, sung in turn; take: another number gives other notes (default 1).',
    params: z.object({ lines: z.array(z.string().trim().min(1).max(60)).min(1).max(12), sections: z.array(z.string()).min(1), singerId: z.string().min(1), take: z.number().int().min(1).optional() }).strict(),
    run: (a, ctx) => {
      for (const s of a.sections) requireSection(ctx.song, s);
      requireSinger(jobsOf(ctx), a.singerId);
      const song = arrangementEdit(() => writeAdlibs(ctx.song, { lines: a.lines, sections: a.sections, singerId: a.singerId, take: a.take ?? 1 }, jobsOf(ctx).tasks.adlibRange(jobsOf(ctx).ownerId, a.singerId)).song);
      const job = startJob({ ...ctx, song }, { kind: 'adlibs' }, `ad-libs in ${a.sections.join(', ')}`);
      ctx.song = song;
      outdate(ctx, 'mix', 'levels', 'notes');
      return { ...job, song };
    },
  }),
  tool({
    name: 'rap',
    description: "ACE raps these sections with their written rap lyrics (write_rap_lyrics first) in a style (the rapper's voice and flow), on the Rap track.",
    params: z.object({ style: z.string().trim().min(1).max(200), sections: z.array(z.string()).min(1) }).strict(),
    run: (a, ctx) => {
      for (const s of a.sections) requireSection(ctx.song, s);
      const written = rapLyricsOf(ctx.song);
      const missing = a.sections.filter((s) => !written[s]?.some((l) => l.trim()));
      if (missing.length) throw new ToolError(`${missing.join(', ')} ${missing.length === 1 ? 'has' : 'have'} no rap lyrics: write rap lyrics first.`);
      const rapWords = Object.fromEntries(a.sections.map((s) => [s, written[s]!.join('\n')]));
      return startJob(ctx, { kind: 'aceLayer', instrument: 'rap', sections: a.sections, words: a.style, rapWords }, `a rap in ${a.sections.join(', ')}`);
    },
  }),
  tool({
    name: 'add_vocal_fx',
    description: 'Add vocal effects (echoes, stutters, tape stops on chosen words) to the sung lead vocal (any genre); needs a sung lead.',
    params: z.object({}).strict(),
    run: (_a, ctx) => startJob(ctx, { kind: 'vocalFx' }, 'vocal effects'),
  }),
  tool({
    name: 'transcribe_track',
    description: 'Write out the notes of an uploaded or recorded vocal track (the track name).',
    params: z.object({ track: z.string().min(1) }).strict(),
    run: (a, ctx) => startJob(ctx, { kind: 'transcribeTrack', track: a.track }, `the notes of ${a.track}`),
  }),
  tool({
    name: 'clean_track',
    description: 'Clean up an uploaded or recorded track: separate (keep only the voice), dereverb (take out the room), chain (the vocal chain: EQ, compression).',
    params: z.object({ track: z.string().min(1), separate: z.boolean(), dereverb: z.boolean(), chain: z.boolean() }).strict(),
    run: (a, ctx) => {
      if (!a.separate && !a.dereverb && !a.chain) throw new ToolError('Choose at least one step: separate, dereverb or chain.');
      return startJob(ctx, { kind: 'cleanTrack', track: a.track, separate: a.separate, dereverb: a.dereverb, chain: a.chain }, a.track);
    },
  }),

  // ---- the page (playback, saving, undo …) ----
  tool({
    name: 'play',
    description: 'Play the song, from the start or from a section.',
    params: z.object({ fromSection: z.string().optional() }).strict(),
    run: (a, ctx) => {
      if (a.fromSection) requireSection(ctx.song, a.fromSection);
      return { summary: `Playing${a.fromSection ? ` from ${a.fromSection}` : ''}.`, action: { kind: 'play', ...(a.fromSection ? { fromSection: a.fromSection } : {}) } };
    },
  }),
  tool({ name: 'stop', description: 'Stop playback.', params: z.object({}).strict(), run: () => ({ summary: 'Stopped.', action: { kind: 'stop' } }) }),
  tool({
    name: 'loop_section',
    description: 'Loop one section while playing.',
    params: z.object({ section: z.string() }).strict(),
    run: (a, ctx) => {
      requireSection(ctx.song, a.section);
      return { summary: `Looping ${a.section}.`, action: { kind: 'loop', section: a.section } };
    },
  }),
  ...(['mute', 'unmute', 'solo', 'unsolo'] as const).map((kind) =>
    tool({
      name: `${kind}_track`,
      description: { mute: 'Mute a track.', unmute: 'Unmute a track.', solo: 'Solo a track (hear it alone).', unsolo: 'Take a track out of solo.' }[kind],
      params: z.object({ track: z.string() }).strict(),
      run: (a, ctx) => {
        requireTrack(ctx.song, a.track);
        return { summary: `${kind[0]!.toUpperCase()}${kind.slice(1)}d ${a.track}.`.replace('Unsolod', 'Unsoloed').replace('Solod', 'Soloed'), action: { kind, track: a.track } };
      },
    }),
  ),
  tool({ name: 'undo', description: 'Undo the last edit.', params: z.object({}).strict(), run: (_a, ctx) => pageEdit(ctx, 'Undid the last edit.', { kind: 'undo' }) }),
  tool({ name: 'redo', description: 'Redo the edit that was undone.', params: z.object({}).strict(), run: (_a, ctx) => pageEdit(ctx, 'Redid the edit.', { kind: 'redo' }) }),
  tool({ name: 'save', description: 'Save the song (the edits so far).', params: z.object({}).strict(), run: () => ({ summary: 'Saving the song.', action: { kind: 'save' } }) }),
  tool({
    name: 'rename_song',
    description: 'Give the song a new title.',
    params: z.object({ title: z.string().min(1).max(120) }).strict(),
    run: (a) => ({ summary: `Renaming the song to "${a.title}".`, action: { kind: 'renameSong', title: a.title } }),
  }),
  tool({ name: 'export_audio', description: 'Open the export window (WAV, MP3, stems, MIDI, DAW projects).', params: z.object({}).strict(), run: () => ({ summary: 'Opened the export window.', action: { kind: 'export' } }) }),
  tool({
    name: 'go_to',
    description: 'Move the playhead to the start of a section or to a bar (1 = the first), without starting playback.',
    params: z.object({ section: z.string().optional(), bar: z.number().int().min(1).optional() }).strict(),
    run: (a, ctx) => {
      if ((a.section === undefined) === (a.bar === undefined)) throw new ToolError('Give either a section or a bar.');
      if (a.section !== undefined) requireSection(ctx.song, a.section);
      return { summary: `Moved to ${a.section ?? `bar ${a.bar}`}.`, action: { kind: 'goTo', ...(a.section !== undefined ? { section: a.section } : { bar: a.bar! }) } };
    },
  }),
  tool({
    name: 'revert_to_original',
    description: 'Put the song back as it was generated, dropping every edit (the user can undo this).',
    params: z.object({}).strict(),
    run: (_a, ctx) => pageEdit(ctx, 'Put the song back as it was generated.', { kind: 'revert' }),
  }),
  tool({
    name: 'new_song',
    description: `Write a new song and open it (this song stays in the song list). Styles (their names as the user knows them) and their tempo ranges: ${SongGenreSchema.options
      .map((g) => `${g} ("${genreLabel(g)}") ${genreTempoRange(g).min}-${genreTempoRange(g).max}`)
      .join(', ')}.`,
    params: z
      .object({
        genre: SongGenreSchema,
        key: z.string().regex(/^[A-G][#b]?m?$/u).describe('e.g. C, F#, Bbm'),
        bpm: z.number().int(),
        seed: z.string().min(1).optional().describe('The seed under "More options": the same style, key, tempo and seed always give the same song. Without it the song is new each time.'),
      })
      .strict(),
    run: (a) => {
      if (!isBpmInGenreTempoRange(a.genre, a.bpm)) {
        const r = genreTempoRange(a.genre);
        throw new ToolError(`${genreLabel(a.genre)} songs are ${r.min}-${r.max} bpm.`);
      }
      return {
        summary: `Writing a new ${genreLabel(a.genre)} song in ${a.key} at ${a.bpm} bpm${a.seed !== undefined ? ` with the seed ${a.seed}` : ''} and opening it.`,
        action: { kind: 'newSong', genre: a.genre, key: a.key, bpm: a.bpm, ...(a.seed !== undefined ? { seed: seedValue(a.seed) } : {}) },
      };
    },
  }),

  // ---- Pro mode: the mix ----
  tool({
    name: 'set_track_mix',
    pro: true,
    description:
      'Change a track\'s level (against the standard), its reverb / delay / chorus sends, or the group bus it plays through. The standard mix sets these per instrument type, so tracks of the same type change together.',
    params: SetTrackMixParams,
    run: (a, ctx) => {
      const result = trackMixAction(heard(ctx, ctx.mix, 'mix'), a);
      outdate(ctx, 'levels');
      return result;
    },
  }),
  tool({
    name: 'set_bus_setting',
    pro: true,
    description: 'Change one setting of a plugin on a bus (raw value 0-1; see get_bus). It affects every track on that bus.',
    params: SetBusSettingParams,
    run: (a, ctx) => busSettingAction(heard(ctx, ctx.mix, 'mix'), a),
  }),
  tool({
    name: 'reset_bus_setting',
    pro: true,
    description: 'Put one setting of a plugin on a bus back to its standard value, exactly (the setting\'s "Back to standard" button). setting: its index, as get_bus lists it.',
    params: z.object({ bus: z.string(), slot: z.number().int().min(0), setting: z.number().int().min(0) }).strict(),
    run: (a, ctx) => {
      const mix = heard(ctx, ctx.mix, 'mix');
      const bus = mix.buses.find((b) => b.bus === a.bus);
      if (!bus) throw new ToolError(`There is no bus "${a.bus}"; see get_mix.`);
      const plugin = bus.plugins.find((p) => p.slot === a.slot);
      if (!plugin) throw new ToolError(`The ${a.bus} bus has no plugin in slot ${a.slot}; see get_bus.`);
      const param = plugin.params.find((p) => p.index === a.setting);
      if (!param) throw new ToolError(`${plugin.name} on ${a.bus} has no setting ${a.setting}; see get_bus.`);
      if (Math.abs(param.value - param.standard) <= STANDARD_EPS) throw new ToolError(`${plugin.name}'s ${param.name} on the ${a.bus} bus has its standard value already.`);
      const { action } = busSettingAction(mix, { bus: a.bus, slot: a.slot, param: a.setting, value: param.standard });
      outdate(ctx, 'levels');
      return { summary: `${a.bus} bus, ${plugin.name}: ${param.name} back to its standard value (${param.standard} raw). This setting is shared by every track on the bus.`, action };
    },
  }),
  tool({
    name: 'reset_mix',
    pro: true,
    description: 'Put the whole mix back to the standard mix (drops every Pro change of this song).',
    params: z.object({}).strict(),
    run: (_a, ctx) => {
      outdate(ctx, 'mix', 'levels');
      return { summary: 'Reset the mix to the standard mix.', action: { kind: 'resetMix' } };
    },
  }),
  tool({
    name: 'open_tab',
    description: 'Open another tab of the editor: timeline (the song\'s tracks) or video (the music video).',
    params: z.object({ tab: z.enum(['timeline', 'video']) }).strict(),
    run: (a) => ({ summary: `Opened the ${a.tab} tab.`, action: { kind: 'openTab', tab: a.tab } }),
  }),
] as const;

/** The tools as OpenAI-style function definitions for the model. */
export function toolSpecs(pro: boolean) {
  return TOOLS.filter((t) => pro || !('pro' in t && t.pro)).map((t) => {
    const { $schema: _s, ...parameters } = zodToJsonSchema(t.params, { target: 'openApi3' }) as Record<string, unknown>;
    return { type: 'function' as const, function: { name: t.name, description: t.description, parameters } };
  });
}

/** The only tools the production school's tutor may use: all read-only, none changes the song. */
export const SCHOOL_TOOLS = ['get_song', 'read_guide', 'explain_chords', 'explain_melody', 'explain_section'] as const;

export function schoolToolSpecs() {
  return toolSpecs(false).filter((t) => (SCHOOL_TOOLS as readonly string[]).includes(t.function.name));
}

/** Run one tool call on the working song: validated args, a ToolResult, or a ToolError for the model. */
export function runTool(name: string, rawArgs: unknown, ctx: ToolContext): ToolResult | Promise<ToolResult> {
  const def = TOOLS.find((t) => t.name === name);
  if (!def) throw new ToolError(`There is no tool "${name}".`);
  if ('pro' in def && def.pro && !ctx.pro) throw new ToolError('Pro mode is off: the mix can be changed only after the user presses Pro.');
  const parsed = (def.params as z.ZodTypeAny).safeParse(rawArgs ?? {});
  if (!parsed.success) {
    throw new ToolError(`The arguments for ${name} are not valid: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; ')}`);
  }
  try {
    return (def as unknown as ToolDef<z.ZodTypeAny>).run(parsed.data, ctx);
  } catch (err) {
    if (err instanceof MixToolError || err instanceof JobRefused) throw new ToolError(err.message);
    throw err;
  }
}

export type { ToolContext };

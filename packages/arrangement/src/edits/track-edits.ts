// Sequencer track edits: change a track's sound, give it a new pattern, add a
// track. (Removing a track is a client-side edit.)
//
// Edits are recorded in the song's generator block (`generator.params.params
// .trackEdits`) and applied by `orchestrate` right after instrument
// selection: a changed sound replaces the lane's catalog entry, a new
// pattern forks the lane's pattern stream as `lane/<name>#v<n>`, an added
// track appends a lane active in the listed sections. Every lane forks its
// own streams, so an edit never shifts another lane's draws, and replaying
// the generator block reproduces the edited song.
//
// The working song may carry client-side structure edits (sections renamed,
// duplicated, deleted, bar counts changed) that the generator knows nothing
// about. `editTrack` therefore regenerates the song with the edit and
// SPLICES only the edited track into the working song, section by section.

import { createRng } from '@casperaki/music-theory';
import { baseGenre, isMusicProgramSong, loopMetreRefusal, parseSong, timeSignatureOf, type InstrumentDefinition, type SegmentPayload, type Song } from '@casperaki/song-schema';
import { z } from 'zod';

import { segmentType } from '../arrangement-polish/segment-type.js';
import { publicNameOf } from '../catalog/public-names.js';
import { storedMetreOf, type GenerateParams } from '../context.js';
import { orchestrate } from '../orchestrate/index.js';
import { brassPartnerOf, BRASS_WRITER_GENRES, BRASS_WRITER_PARAM } from '../arrangement-polish/brass-writer/index.js';
import { loadValidatedCatalog } from '../catalog/validated-catalog.js';
import { isLoopFamily } from '../catalog/types.js';
import { brassPairOf, brassRoleOf, pairedBrass } from '../selection/brass-pair.js';
import { familySoundPool, LANE_BASE_NAMES, laneFamilyOf, userSoundFor } from '../selection/index.js';
import { InstrumentFamilySchema, type InstrumentFamily } from '../selection/types.js';
import { recordedTrackEdits, TRACK_EDITS_PARAM, type RecordedTrackEdit } from './recorded.js';
import { takenTrackNames } from './user-audio.js';
import { DRUM_ROLES, DRUM_SOUNDS_DETAIL, drumKits, drumSoundEntry, isDrumRole, songDrumSounds } from '../drums/kit.js';

/** Thrown for a request the song cannot take; `status` is the HTTP status to answer with. */
export class TrackEditError extends Error {
  constructor(
    readonly status: 400 | 409,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'TrackEditError';
  }
}

// ---- requests -------------------------------------------------------------------

export const TrackEditRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('changeSound'), track: z.string().min(1), soundId: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('newPattern'), track: z.string().min(1) }).strict(),
  /** A generated track put into sections where it is silent (owner 2026-12-13: Add here), with its own pattern. */
  z.object({ kind: z.literal('addClip'), track: z.string().min(1), segments: z.array(z.string().min(1)).min(1) }).strict(),
  z
    .object({
      kind: z.literal('addTrack'),
      family: InstrumentFamilySchema,
      segments: z.array(z.string().min(1)).min(1),
      soundId: z.string().min(1).optional(),
    })
    .strict(),
  /** Replace one drum of the kit (role e.g. "snareDrum1"); soundId null = the genre's default again. */
  z.object({ kind: z.literal('setDrumSound'), role: z.string().min(1), soundId: z.string().min(1).nullable() }).strict(),
  /** Every drum of the kit at once: the kit a style plays (drumKits), or null = the song's own kit again. */
  z.object({ kind: z.literal('setDrumKit'), kit: z.string().min(1).nullable() }).strict(),
]);
export type TrackEditRequest = z.infer<typeof TrackEditRequestSchema>;

export const FAMILY_LABELS: Readonly<Record<InstrumentFamily, string>> = {
  drums: 'Drums',
  bass: 'Bass',
  keys: 'Keys',
  pad: 'Pads',
  guitar: 'Guitar',
  synths: 'Synths',
  pluckedSynths: 'Plucked synths',
  popStrings: 'Strings',
  popBrass: 'Brass',
  orchestral: 'Orchestral',
};

export interface TrackOptions {
  readonly tracks: Record<string, { family: InstrumentFamily | null; soundId: string | null; editable: boolean }>;
  readonly families: { family: InstrumentFamily; label: string; sounds: { id: string; name: string }[] }[];
}

/** What the sequencer may offer for a song: each track's family and sound, and
 *  per family the sounds the song's genre allows (public names only). */
export function trackOptions(song: Song): TrackOptions {
  const params = generatorParams(song);
  const defs = new Map(song.instrumentDefinitions.map((d) => [d.name, d]));
  const tracks: TrackOptions['tracks'] = {};
  for (const name of trackNames(song)) {
    const family = laneFamilyOf(name) ?? null;
    const def = defs.get(name);
    tracks[name] = {
      family,
      soundId: family && def ? String(def.id) : null,
      editable: family !== null && def !== undefined,
    };
  }
  const families = InstrumentFamilySchema.options
    .map((family) => ({
      family,
      label: FAMILY_LABELS[family],
      // The drum kit follows the genre at lowering time (the engine assembles
      // it per component), so there is no kit to choose: drums list no sounds.
      sounds:
        family === 'drums'
          ? []
          : familySoundPool(family, baseGenre(params.genre)).map((e) => ({ id: e.id, name: publicNameOf(e) })),
    }))
    .filter((f) => f.family === 'drums' || f.sounds.length > 0);
  return { tracks, families };
}

/** Every track name in the song: instrument definitions, then override keys. */
function trackNames(song: Song): string[] {
  const names = new Set(song.instrumentDefinitions.map((d) => d.name));
  for (const payload of Object.values(song.arrangement)) {
    for (const k of Object.keys(payload.instruments ?? {})) names.add(k);
    for (const k of Object.keys(payload.overrides ?? {})) names.add(k);
  }
  return [...names];
}

/** Every name a new track must not take: the tracks, and the tracks of clips (AI layers, uploads, Rap). */
function namesTaken(song: Song): string[] {
  return [...new Set([...trackNames(song), ...takenTrackNames(song)])];
}

/**
 * A song a music program made ("Make song", docs/music-code-studio.md): its parts are the program's notes, not the
 * generator's patterns, so an edit that makes parts again from the generator would replace them with patterns the
 * program never wrote. Refused (409), naming the edit.
 */
export function refuseMusicProgramSong(song: Song, edit: string): void {
  if (!isMusicProgramSong(song)) return;
  throw new TrackEditError(
    409,
    'music_program_song',
    `This song was made by a music program, so its parts are the program's notes, not patterns: ${edit} would make them again from patterns. Change the program and press Make song again.`,
  );
}

/** The generator parameters of a song (409 when it has no generator block). */
export function generatorParams(song: Song): GenerateParams {
  const g = song.generator;
  const block = g?.params as Record<string, unknown> | undefined;
  const seed = g?.seed;
  if (
    !block ||
    typeof block.genre !== 'string' ||
    typeof block.key !== 'string' ||
    typeof block.bpm !== 'number' ||
    (typeof seed !== 'string' && typeof seed !== 'number')
  ) {
    throw new TrackEditError(409, 'missing_generator', 'This song has no generator block, so its tracks cannot be regenerated.');
  }
  const inner = block.params;
  if (inner !== undefined && (typeof inner !== 'object' || inner === null || Array.isArray(inner))) {
    throw new TrackEditError(409, 'bad_generator', 'The song\'s generator params are not an object.');
  }
  return {
    genre: block.genre,
    key: block.key,
    bpm: block.bpm,
    seed,
    ...(storedMetreOf(block) !== undefined ? { timeSignature: storedMetreOf(block)! } : {}),
    ...(inner !== undefined ? { params: inner as Record<string, unknown> } : {}),
  };
}

/**
 * Apply one track edit to the working song: regenerate the song with the edit
 * recorded in its generator block, then splice the edited track into the
 * working song. Returns the new working song and the edited track's name.
 */
export function editTrack(working: Song, op: TrackEditRequest): { song: Song; track: string } {
  if (op.kind === 'changeSound' || op.kind === 'newPattern' || op.kind === 'addClip' || op.kind === 'addTrack') {
    refuseMusicProgramSong(working, { changeSound: 'Change sound', newPattern: 'New pattern', addClip: 'Add here', addTrack: 'Add track' }[op.kind]);
  }
  if ((op.kind === 'changeSound' || op.kind === 'addTrack') && op.soundId !== undefined) refuseLoopOfOtherMetre(working, op.soundId);
  if (op.kind === 'setDrumSound') return setDrumSound(working, op.role, op.soundId);
  if (op.kind === 'setDrumKit') return setDrumKit(working, op.kit);
  const params = generatorParams(working);
  const existing = recordedTrackEdits(params.params);
  if (op.kind === 'addClip') {
    const track = op.track;
    const names = new Set(namesTaken(working));
    const sectionNames = working.songStructure.map((s) => s.name);
    if (!names.has(track)) throw new TrackEditError(400, 'unknown_track', `The song has no track "${track}".`);
    if (!laneFamilyOf(track) || !working.instrumentDefinitions.some((d) => d.name === track)) {
      throw new TrackEditError(400, 'not_editable', `Track "${track}" is not generated from a pattern, so it cannot be put into more sections.`);
    }
    for (const s of op.segments) {
      if (!sectionNames.includes(s)) throw new TrackEditError(400, 'unknown_section', `The song has no section "${s}".`);
      const wa = working.arrangement[s];
      if (wa?.overrides[track] !== undefined || wa?.instruments[track] === true) throw new TrackEditError(400, 'already_there', `${track} already plays in ${s}.`);
    }
    const base = orchestrate(withEdits(params, existing));
    const segments = generatorSections(base, op.segments);
    // the brass writer's pair (Staccato and Legato) goes in together
    const partner = laneFamilyOf(track) === 'popBrass' && params.params?.[BRASS_WRITER_PARAM] === true ? brassPartnerOf(track) : undefined;
    const tracks = partner !== undefined && working.instrumentDefinitions.some((d) => d.name === partner) ? [track, partner] : [track];
    const edits = [...existing, ...tracks.map((t): RecordedTrackEdit => ({ kind: 'addClip', track: t, segments }))];
    const regenerated = orchestrate(withEdits(params, edits));
    const added = new Set(op.segments);
    const spliced = tracks.reduce((song, t) => spliceTrack(song, regenerated, t, added, (s) => added.has(s)), working);
    return { song: withRecorded(working, spliced, params, edits), track };
  }
  if (isBrassPairEdit(working, params, existing, op)) return editBrassPair(working, params, existing, op);
  const names = new Set(namesTaken(working));
  const sectionNames = working.songStructure.map((s) => s.name);

  let recorded: RecordedTrackEdit | undefined;
  let track: string;
  /** For addTrack: the working sections the track plays in. */
  let activation: Set<string> | undefined;

  if (op.kind === 'changeSound' || op.kind === 'newPattern') {
    track = op.track;
    if (!names.has(track)) throw new TrackEditError(400, 'unknown_track', `The song has no track "${track}".`);
    const family = laneFamilyOf(track);
    if (!family || !working.instrumentDefinitions.some((d) => d.name === track)) {
      throw new TrackEditError(400, 'not_editable', `Track "${track}" is not generated from a pattern, so it can only be removed.`);
    }
    if (op.kind === 'changeSound') {
      if (family === 'drums') throw drumKitFixed();
      const sound = soundIn(family, baseGenre(params.genre), op.soundId);
      recorded = { kind: 'changeSound', track, soundId: sound };
    } else {
      const variant = 1 + existing.filter((e) => e.kind === 'newPattern' && e.track === track).length;
      recorded = { kind: 'newPattern', track, variant };
    }
  } else {
    for (const s of op.segments) {
      if (!sectionNames.includes(s)) throw new TrackEditError(400, 'unknown_section', `The song has no section "${s}".`);
    }
    activation = new Set(op.segments);
    if (op.family === 'drums' && op.soundId) throw drumKitFixed();
    const pool = familySoundPool(op.family, baseGenre(params.genre));
    if (op.family !== 'drums' && pool.length === 0) {
      throw new TrackEditError(400, 'no_sounds', `There are no ${FAMILY_LABELS[op.family].toLowerCase()} sounds for this genre.`);
    }
    const base = orchestrate(withEdits(params, existing));
    const generated = new Set(base.instrumentDefinitions.map((d) => d.name));
    if (op.family === 'drums') {
      // The engine plays one drum kit, the "Drums" track. Adding drums to a
      // song whose drum track was removed brings that track back.
      track = LANE_BASE_NAMES.drums;
      if (names.has(track)) throw new TrackEditError(400, 'drums_exist', 'The song already has a drum track; the engine plays one drum kit.');
      if (!generated.has(track)) throw new Error('editTrack: the generator produced no Drums track');
      recorded = undefined;
    } else {
      track = freeLaneName(op.family, new Set([...names, ...generated]));
      const soundId = op.soundId
        ? soundIn(op.family, baseGenre(params.genre), op.soundId)
        : createRng(params.seed).fork(`trackEdit/add/${track}`).pick(pool).id;
      const baseSections = base.songStructure.map((s) => s.name);
      const segments = [
        ...new Set(
          op.segments.map((name) => {
            if (baseSections.includes(name)) return name;
            const sameType = baseSections.find((b) => segmentType(b) === segmentType(name));
            if (!sameType) {
              throw new TrackEditError(400, 'unknown_section_type', `Cannot generate a pattern for section "${name}": the song's generator has no section of that kind.`);
            }
            return sameType;
          }),
        ),
      ];
      recorded = { kind: 'addTrack', track, family: op.family, soundId, segments };
    }
  }

  const edits = recorded ? [...existing, recorded] : existing;
  const regenerated = orchestrate(withEdits(params, edits));
  const spliced = spliceTrack(working, regenerated, track, activation);
  const song = parseSong({
    ...spliced,
    generator: {
      ...working.generator,
      params: {
        ...(working.generator!.params as Record<string, unknown>),
        params: { ...(params.params ?? {}), [TRACK_EDITS_PARAM]: edits },
      },
    },
  });
  return { song, track };
}

/** The generator's sections for working sections (renamed or duplicated ones: the first of the same kind). */
export function generatorSections(base: Song, segments: readonly string[]): string[] {
  const baseSections = base.songStructure.map((s) => s.name);
  return [
    ...new Set(
      segments.map((name) => {
        if (baseSections.includes(name)) return name;
        const sameType = baseSections.find((b) => segmentType(b) === segmentType(name));
        if (!sameType) throw new TrackEditError(400, 'unknown_section_type', `Cannot generate a pattern for section "${name}": the song's generator has no section of that kind.`);
        return sameType;
      }),
    ),
  ];
}

/** The spliced song with `edits` recorded in its generator block. */
function withRecorded(working: Song, spliced: Song, params: GenerateParams, edits: readonly RecordedTrackEdit[]): Song {
  return parseSong({
    ...spliced,
    generator: {
      ...working.generator,
      params: { ...(working.generator!.params as Record<string, unknown>), params: { ...(params.params ?? {}), [TRACK_EDITS_PARAM]: edits } },
    },
  });
}

/** Whether an edit acts on a brass pair (arrangement-polish/brass-writer): brass on a song with the brass writer mark,
 *  or brass added to a song of a genre without a brass style that has no brass yet (it gets the mark), unless the song
 *  opts out (the mark set to false). */
function isBrassPairEdit(working: Song, params: GenerateParams, existing: readonly RecordedTrackEdit[], op: Exclude<TrackEditRequest, { kind: 'setDrumSound' | 'setDrumKit' | 'addClip' }>): boolean {
  const family = op.kind === 'addTrack' ? op.family : laneFamilyOf(op.track);
  if (family !== 'popBrass') return false;
  const mark = params.params?.[BRASS_WRITER_PARAM];
  if (mark === true) return true;
  // A song may opt out (the pattern lab's previews play a brass pattern, apps/brain routes/patterns.ts).
  if (mark === false) return false;
  return (
    op.kind === 'addTrack' &&
    !BRASS_WRITER_GENRES.has(baseGenre(params.genre)) &&
    !working.instrumentDefinitions.some((d) => laneFamilyOf(d.name) === 'popBrass') &&
    // an older single brass track the user added (and perhaps removed) stays recorded: such a song keeps pattern brass
    !existing.some((e) => e.kind === 'addTrack' && e.family === 'popBrass')
  );
}

/**
 * A brass edit on the brass writer's two tracks (docs/superpowers/specs/2026-12-09-brass-writer-design.md, "User track
 * edits"): adding brass adds both "PopBrass" (Staccato) and "PopBrass Long" (the same sound's Legato); a sound change on
 * either moves both; a new pattern redraws both. Both are regenerated and spliced. Returns the stabs track's name.
 */
function editBrassPair(working: Song, params: GenerateParams, existing: readonly RecordedTrackEdit[], op: Exclude<TrackEditRequest, { kind: 'setDrumSound' | 'setDrumKit' | 'addClip' }>): { song: Song; track: string } {
  const genre = baseGenre(params.genre);
  const entries = loadValidatedCatalog().entries;
  const entryOf = (id: string) => {
    const e = entries.find((x) => x.id === id);
    if (!e) throw new TrackEditError(400, 'sound_not_in_family', `Sound ${id} is not a brass sound.`);
    return e;
  };
  /** The pair of a sound, as [Staccato, Legato]; 400 when it has no other recording. */
  const pairOf = (id: string): [string, string] => {
    const e = entryOf(soundIn('popBrass', genre, id));
    if (!pairedBrass(entries).some((p) => p.id === e.id)) {
      throw new TrackEditError(400, 'brass_unpaired', `Brass "${publicNameOf(e)}" has no ${brassRoleOf(e.lowLevel) === 'stabs' ? 'Legato' : 'Staccato'} recording, which brass needs for its long notes.`);
    }
    const other = brassPairOf(e, entries);
    return brassRoleOf(e.lowLevel) === 'stabs' ? [e.id, other.id] : [other.id, e.id];
  };
  const names = new Set(namesTaken(working));
  const marked = { ...(params.params ?? {}), [BRASS_WRITER_PARAM]: true };
  let recorded: RecordedTrackEdit[];
  let stabs: string;
  let activation: Set<string> | undefined;
  if (op.kind === 'changeSound' || op.kind === 'newPattern') {
    if (!names.has(op.track)) throw new TrackEditError(400, 'unknown_track', `The song has no track "${op.track}".`);
    stabs = /^PopBrass Long( \d+)?$/u.test(op.track) ? brassPartnerOf(op.track) : op.track;
    const long = brassPartnerOf(stabs);
    for (const t of [stabs, long]) if (!working.instrumentDefinitions.some((d) => d.name === t)) throw new TrackEditError(400, 'not_editable', `The song's brass has no "${t}" track.`);
    if (op.kind === 'changeSound') {
      const [s, l] = pairOf(op.soundId);
      recorded = [{ kind: 'changeSound', track: stabs, soundId: s }, { kind: 'changeSound', track: long, soundId: l }];
    } else {
      const variant = (t: string) => 1 + existing.filter((e) => e.kind === 'newPattern' && e.track === t).length;
      recorded = [{ kind: 'newPattern', track: stabs, variant: variant(stabs) }, { kind: 'newPattern', track: long, variant: variant(long) }];
    }
  } else {
    const sectionNames = working.songStructure.map((s) => s.name);
    for (const s of op.segments) if (!sectionNames.includes(s)) throw new TrackEditError(400, 'unknown_section', `The song has no section "${s}".`);
    activation = new Set(op.segments);
    const base = orchestrate(withEdits({ ...params, params: marked }, existing));
    const taken = new Set([...names, ...base.instrumentDefinitions.map((d) => d.name)]);
    stabs = freeLaneName('popBrass', taken);
    while (taken.has(brassPartnerOf(stabs))) stabs = freeLaneName('popBrass', new Set([...taken, stabs]));
    const long = brassPartnerOf(stabs);
    const pool = familySoundPool('popBrass', genre).filter((e) => brassRoleOf(e.lowLevel) === 'stabs' && pairedBrass(entries).some((p) => p.id === e.id));
    if (pool.length === 0) throw new TrackEditError(400, 'no_sounds', 'There are no brass sounds with both a Staccato and a Legato recording.');
    const [s, l] = op.soundId ? pairOf(op.soundId) : pairOf(createRng(params.seed).fork(`trackEdit/add/${stabs}`).pick(pool).id);
    const baseSections = base.songStructure.map((x) => x.name);
    const segments = [
      ...new Set(
        op.segments.map((name) => {
          if (baseSections.includes(name)) return name;
          const sameType = baseSections.find((b) => segmentType(b) === segmentType(name));
          if (!sameType) throw new TrackEditError(400, 'unknown_section_type', `Cannot generate a pattern for section "${name}": the song's generator has no section of that kind.`);
          return sameType;
        }),
      ),
    ];
    recorded = [
      { kind: 'addTrack', track: stabs, family: 'popBrass', soundId: s, segments },
      { kind: 'addTrack', track: long, family: 'popBrass', soundId: l, segments },
    ];
  }
  const edits = [...existing, ...recorded];
  const regenerated = orchestrate(withEdits({ ...params, params: marked }, edits));
  const spliced = [stabs, brassPartnerOf(stabs)].reduce((song, t) => spliceTrack(song, regenerated, t, activation), working);
  const song = parseSong({
    ...spliced,
    generator: {
      ...working.generator,
      params: { ...(working.generator!.params as Record<string, unknown>), params: { ...marked, [TRACK_EDITS_PARAM]: edits } },
    },
  });
  return { song, track: stabs };
}

/**
 * Replace one drum of the kit. Only the Drums definition changes (its
 * details.drumSounds), so no part is regenerated; the edit is also recorded
 * so a later regeneration of the Drums track keeps the sound.
 */
function setDrumSound(working: Song, role: string, soundId: string | null): { song: Song; track: string } {
  const params = generatorParams(working);
  const track = LANE_BASE_NAMES.drums;
  const def = working.instrumentDefinitions.find((d) => d.name === track);
  if (!def) throw new TrackEditError(400, 'no_drums', 'The song has no drum track.');
  if (!isDrumRole(role)) throw new TrackEditError(400, 'unknown_drum_role', `Unknown drum "${role}" (one of ${DRUM_ROLES.join(', ')}).`);
  if (soundId !== null) {
    try {
      drumSoundEntry(role, soundId);
    } catch (err) {
      throw new TrackEditError(400, 'sound_not_in_family', err instanceof Error ? err.message : String(err));
    }
  }
  const existing = recordedTrackEdits(params.params).filter((e) => !(e.kind === 'setDrumSound' && e.role === role));
  const edits: RecordedTrackEdit[] = soundId === null ? existing : [...existing, { kind: 'setDrumSound', role, soundId }];
  const sounds = { ...songDrumSounds(working) };
  if (soundId === null) delete sounds[role];
  else sounds[role] = soundId;
  return writeDrumSounds(working, sounds, edits);
}

/**
 * Every drum of the kit at once (owner 2026-12-13: Change sound on the drum track changes the whole kit): the kit the
 * style `kit` plays (drumKits), replacing every drum chosen before; null = the song's own kit again. As with one drum,
 * no part is regenerated. Refused (400): a style with no kit of its own in the list.
 */
function setDrumKit(working: Song, kit: string | null): { song: Song; track: string } {
  const params = generatorParams(working);
  if (!working.instrumentDefinitions.some((d) => d.name === LANE_BASE_NAMES.drums)) throw new TrackEditError(400, 'no_drums', 'The song has no drum track.');
  const others = recordedTrackEdits(params.params).filter((e) => e.kind !== 'setDrumSound');
  if (kit === null) return writeDrumSounds(working, {}, others);
  const chosen = drumKits(params.genre).find((k) => k.kit === kit);
  if (chosen === undefined) throw new TrackEditError(400, 'unknown_kit', `There is no drum kit "${kit}" to choose.`);
  const edits: RecordedTrackEdit[] = [...others, ...Object.entries(chosen.sounds).map(([role, soundId]) => ({ kind: 'setDrumSound' as const, role, soundId }))];
  return writeDrumSounds(working, { ...chosen.sounds }, edits);
}

/** The song with the Drums definition's chosen sounds and the recorded edits replaced. */
function writeDrumSounds(working: Song, sounds: Record<string, string>, edits: readonly RecordedTrackEdit[]): { song: Song; track: string } {
  const params = generatorParams(working);
  const track = LANE_BASE_NAMES.drums;
  const def = working.instrumentDefinitions.find((d) => d.name === track)!;
  const details = { ...(def.details ?? {}) };
  if (Object.keys(sounds).length > 0) details[DRUM_SOUNDS_DETAIL] = sounds;
  else delete details[DRUM_SOUNDS_DETAIL];
  const { details: _old, ...rest } = def;
  const nextDef = Object.keys(details).length > 0 ? { ...rest, details } : rest;
  const song = parseSong({
    ...working,
    instrumentDefinitions: working.instrumentDefinitions.map((d) => (d.name === track ? nextDef : d)),
    generator: {
      ...working.generator,
      params: {
        ...(working.generator!.params as Record<string, unknown>),
        params: withEdits(params, edits).params ?? {},
      },
    },
  });
  return { song, track };
}

export function withEdits(params: GenerateParams, edits: readonly RecordedTrackEdit[]): GenerateParams {
  const inner = { ...(params.params ?? {}) };
  if (edits.length > 0) inner[TRACK_EDITS_PARAM] = edits;
  else delete inner[TRACK_EDITS_PARAM];
  const { params: _drop, ...rest } = params;
  return Object.keys(inner).length > 0 ? { ...rest, params: inner } : rest;
}

/** A loop (a tempo-matched recording) of another metre than the song's cannot go into it: 400 with the words the sound
 *  picker shows. A sound that is no loop, or not in the library, is left to the other checks. */
export function refuseLoopOfOtherMetre(song: Song, soundId: string): void {
  const row = loadValidatedCatalog().byId.get(soundId);
  if (!row || !isLoopFamily(row.family)) return;
  if (row.timeSignature === undefined) throw new Error(`loop ${row.id} (${row.lowLevel} ${String(row.preset)}) has no time signature`);
  const songMetre = timeSignatureOf(song);
  if (row.timeSignature !== songMetre) throw new TrackEditError(400, 'loop_metre', loopMetreRefusal(row.timeSignature, songMetre));
}

function drumKitFixed(): TrackEditError {
  return new TrackEditError(400, 'drum_kit_fixed', 'The drum kit follows the genre; choosing a different kit is not supported yet.');
}

function soundIn(family: InstrumentFamily, genre: string, soundId: string): string {
  if (userSoundFor(family, genre, soundId)) return soundId;
  throw new TrackEditError(400, 'sound_not_in_family', `Sound ${soundId} is not a ${FAMILY_LABELS[family].toLowerCase()} sound.`);
}

/** `Keys`, else `Keys 2`, `Keys 3`, … — the first name not taken. */
function freeLaneName(family: InstrumentFamily, taken: ReadonlySet<string>): string {
  const base = LANE_BASE_NAMES[family];
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}

type Bars = NonNullable<SegmentPayload['overrides'][string]['bars']>;

/** `bars` cut or repeated to `count` bars. */
function fitBars(bars: Bars, count: number): Bars {
  if (bars.length === 0) throw new Error('fitBars: no bars to fit');
  return Array.from({ length: count }, (_, i) => structuredClone(bars[i % bars.length]!));
}

const SIDE_BLOCKS = ['fills', 'mutes', 'signalProcessors'] as const;

/**
 * Copy track `track` from `regenerated` into `working`, section by section.
 * A working section takes the track from the regenerated section of the same
 * name, else from the first regenerated section of the same kind that has it.
 * `activation` (addTrack) says which sections the track plays in; otherwise
 * the working song's own on/off flags stay.
 */
export function spliceTrack(
  working: Song,
  regenerated: Song,
  track: string,
  activation?: ReadonlySet<string>,
  /** Only these working sections take the regenerated track (all when absent). */
  only?: (section: string) => boolean,
): Song {
  const regenDef = regenerated.instrumentDefinitions.find((d) => d.name === track);
  if (!regenDef) throw new Error(`spliceTrack: the regenerated song has no track "${track}"`);
  const hasDef = working.instrumentDefinitions.some((d) => d.name === track);
  const instrumentDefinitions: InstrumentDefinition[] = hasDef
    ? working.instrumentDefinitions.map((d) => (d.name === track ? regenDef : d))
    : insertInGeneratorOrder(working.instrumentDefinitions, regenDef, regenerated.instrumentDefinitions.map((d) => d.name));

  const regenSections = regenerated.songStructure.map((s) => s.name);
  const sourceFor = (name: string): string | undefined => {
    if (regenerated.arrangement[name]?.overrides[track]) return name;
    return regenSections.find((r) => segmentType(r) === segmentType(name) && regenerated.arrangement[r]?.overrides[track]);
  };

  const arrangement: Record<string, SegmentPayload> = {};
  for (const seg of working.songStructure) {
    const wa = working.arrangement[seg.name];
    if (!wa) throw new Error(`spliceTrack: working song has no arrangement for section "${seg.name}"`);
    if (only && !only(seg.name)) {
      arrangement[seg.name] = wa;
      continue;
    }
    const next: SegmentPayload = structuredClone(wa);
    const active = activation ? activation.has(seg.name) : wa.instruments[track] === true || wa.overrides[track] !== undefined;
    if (activation) next.instruments[track] = active;
    if (active) {
      const src = sourceFor(seg.name);
      if (src) {
        const ra = regenerated.arrangement[src]!;
        const ov = ra.overrides[track]!;
        next.overrides[track] = { ...structuredClone(ov), ...(ov.bars ? { bars: fitBars(ov.bars, seg.bars.length) } : {}) };
        for (const block of SIDE_BLOCKS) {
          // a clip muted by hand (Mute clip: mutes[track] = true) stays muted
          if (block === 'mutes' && (wa.mutes as Record<string, unknown> | undefined)?.[track] === true) continue;
          const v = (ra[block] as Record<string, unknown>)[track];
          if (v !== undefined) (next[block] as Record<string, unknown>)[track] = structuredClone(v);
          else delete (next[block] as Record<string, unknown>)[track];
        }
      } else if (activation) {
        throw new TrackEditError(400, 'no_pattern', `No pattern could be generated for "${track}" in section "${seg.name}".`);
      }
    } else if (activation) {
      delete next.overrides[track];
      for (const block of SIDE_BLOCKS) delete (next[block] as Record<string, unknown>)[track];
    }
    arrangement[seg.name] = next;
  }
  return { ...working, instrumentDefinitions, arrangement };
}

/** Insert `def` before the first definition the generator orders after it
 *  (tonal lanes before vocals and the loop, as orchestrate emits them). */
function insertInGeneratorOrder(
  defs: readonly InstrumentDefinition[],
  def: InstrumentDefinition,
  order: readonly string[],
): InstrumentDefinition[] {
  const rank = (name: string) => order.indexOf(name);
  const at = defs.findIndex((d) => rank(d.name) > rank(def.name));
  return at < 0 ? [...defs, def] : [...defs.slice(0, at), def, ...defs.slice(at)];
}

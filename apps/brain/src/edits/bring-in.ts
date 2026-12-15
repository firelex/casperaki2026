// Bring in from another song (Plan 2 Task 5): the vocals or uploaded tracks of another of the owner's saved songs,
// brought into the working song as they are, so takes already sung and recordings already made can be used again.
//
// Vocals: the source's words and how they were sung (the generator params lyrics, lyricRhythms, subPhrases,
// sungMelody, vocalSendLifts, vocalFxRejected, sungAs and lyricLineStarts: VOCAL_PARAMS; and the chosen melodies of the
// parts it sings) replace the working song's, its vocal tracks (and the parts that
// follow the melody) are regenerated in the sections the source sings, and the source's sung takes (soulx-vocal), vocal
// effects (vocal-fx) and Tight/Loose setting (vocals) replace the working song's. Uploads: the source's user-audio
// artifacts named, by reference (the same file, start and level).
//
// Refused, naming the sections, when the working song's melody there is not the source's (another melody variant of
// the section's kind, a melody played in, or vocal lanes that come out different), and when a sung take would be out of
// date after the copy (its section's tempo, chords or lane differ: isTakeFresh).

import { coverUserAudio, generatorParams, melodyVariantsOf, playedMelodyOf, segmentType, spliceVocalSections, takenTrackNames, TrackEditError, VOCAL_FX_REJECTED_PARAM, type GenerateParams } from '@casperaki/arrangement';
import { isTakeFresh, parseSong, userAudioTracks, type AIArtifact, type Song } from '@casperaki/song-schema';

import type { SongsStore } from '../store.js';

/** The generator params that hold a song's words and how they were sung: also what each section was sung as (sungAs:
 *  Sing records it) and where the lyric lines start (lyricLineStarts), so a song that had words written or a section
 *  sung before keeps no record of them (owner 2026-12-15, AI producer episodes). */
export const VOCAL_PARAMS = ['lyrics', 'lyricRhythms', 'subPhrases', 'sungMelody', 'vocalSendLifts', VOCAL_FX_REJECTED_PARAM, 'sungAs', 'lyricLineStarts'] as const;
/** The melodies chosen for the words (Write lyrics chooses them again on a catchy song), by part (a section type, or a
 *  section with words of its own): brought in for the parts the source sings only (a type: every section of it), as
 *  only the sung sections are made again. */
const CHOSEN_MELODIES_PARAM = 'chosenMelodies';
/** The artifacts that come with the vocals. */
const VOCAL_ARTIFACT_KINDS: ReadonlySet<string> = new Set(['soulx-vocal', 'vocal-fx']);

export interface BringInChoice {
  /** The source's vocals (words, sung melody, takes, effects). */
  readonly vocals: boolean;
  /** The source's uploaded tracks to bring in, by track name. */
  readonly userAudio: readonly string[];
}

/** A bring-in that would not land exactly (a different melody, takes that would be out of date). */
export class BringInRefused extends TrackEditError {
  constructor(message: string) {
    super(409, 'bring_in_refused', message);
  }
}

const vocalLanes = (song: Song) => song.instrumentDefinitions.filter((d) => d.instrumentGroup === 'Vocal').map((d) => d.name);

/** A lane's notes as pitches and rhythm (each note's place, pitch and length), words left out. */
function melodyOf(song: Song, section: string, lane: string): string {
  const bars = song.arrangement[section]?.overrides?.[lane]?.bars ?? [];
  return JSON.stringify(
    bars.map((b) =>
      Object.entries(b.notes ?? {})
        .map(([at, events]) => [Number.parseFloat(at), (events ?? []).map((e) => [(e as { note?: unknown }).note ?? null, (e as { duration?: unknown }).duration ?? null])] as const)
        .sort((x, y) => x[0] - y[0]),
    ),
  );
}

/** The sections the source has sung takes in, in song order. */
function sungSectionsOf(source: Song): string[] {
  const sung = new Set(source.aiArtifacts.filter((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment').map((a) => (a.attachedTo as { segment: string }).segment));
  return source.songStructure.map((s) => s.name).filter((n) => sung.has(n));
}

function withVocals(song: Song, source: Song): Song {
  const sung = sungSectionsOf(source);
  if (sung.length === 0) throw new TrackEditError(400, 'no_vocals', 'That song has no sung vocals to bring in.');
  const missing = sung.filter((n) => song.arrangement[n] === undefined);
  if (missing.length > 0) throw new BringInRefused(`This song has no ${missing.join(', ')}, where that song is sung.`);
  const params = generatorParams(song);
  const sourceParams = generatorParams(source);
  const from = sourceParams.params;
  if (from === undefined) throw new Error('bringIn: that song has no generator params (its words and sung melody are kept there)');
  // A melody variant names a melody of one song's generator: it means the same only with the same seed, style, key and
  // tempo (the sections' bars and chords are in the takes' fingerprints, checked below).
  const inputs = (['seed', 'genre', 'key', 'bpm'] as const).filter((k) => String(params[k]) !== String(sourceParams[k]));
  if (inputs.length > 0) {
    throw melodyRefusal(sung, `this song was generated with another ${inputs.join(', ')} (${inputs.map((k) => `${String(params[k])} here, ${String(sourceParams[k])} there`).join('; ')})`);
  }
  // The melody there must be the source's: the same melody variant of each sung kind, and no melody played in.
  const variants = melodyVariantsOf(params.params);
  const sourceVariants = melodyVariantsOf(from);
  const played = playedMelodyOf(params.params);
  const differs = new Set(sung.filter((n) => variantOf(variants, segmentType(n)) !== variantOf(sourceVariants, segmentType(n)) || played[n] !== undefined));
  if (differs.size > 0) throw melodyRefusal(sung.filter((n) => differs.has(n)));
  const inner: Record<string, unknown> = { ...params.params };
  for (const key of VOCAL_PARAMS) {
    if (from[key] !== undefined) inner[key] = from[key];
    else delete inner[key];
  }
  const singing = new Set(sung);
  // A part is sung when it is a sung section, or a section type (not itself a section's name) whose every section in
  // the song is sung: only sung sections are made again, so a type part with a section left unsung keeps this song's.
  const names = song.songStructure.map((s) => s.name);
  const sections = new Set(names);
  const sungPart = (part: string) => {
    if (singing.has(part)) return true;
    if (sections.has(part)) return false;
    const ofType = names.filter((n) => segmentType(n) === part);
    return ofType.length > 0 && ofType.every((n) => singing.has(n));
  };
  const ownChosen = (inner[CHOSEN_MELODIES_PARAM] ?? {}) as Record<string, unknown>;
  const sourceChosen = (from[CHOSEN_MELODIES_PARAM] ?? {}) as Record<string, unknown>;
  const chosen = {
    ...Object.fromEntries(Object.entries(ownChosen).filter(([part]) => !sungPart(part))),
    ...Object.fromEntries(Object.entries(sourceChosen).filter(([part]) => sungPart(part))),
  };
  if (Object.keys(chosen).length > 0) inner[CHOSEN_MELODIES_PARAM] = chosen;
  else delete inner[CHOSEN_MELODIES_PARAM];
  const next: GenerateParams = { ...params, params: inner };
  const spliced = spliceVocalSections(song, next, (n) => singing.has(n));
  // The vocal lanes must come out as the source's (pitches and rhythm) where it sings.
  const lanes = vocalLanes(source);
  const off = sung.filter((n) => lanes.some((lane) => melodyOf(spliced, n, lane) !== melodyOf(source, n, lane)));
  if (off.length > 0) throw melodyRefusal(off);
  const brought = source.aiArtifacts.filter((a) => VOCAL_ARTIFACT_KINDS.has(a.kind));
  const { vocals: _own, ...rest } = spliced;
  const out = parseSong({
    ...rest,
    aiArtifacts: [...spliced.aiArtifacts.filter((a) => !VOCAL_ARTIFACT_KINDS.has(a.kind)), ...brought],
    ...(source.vocals !== undefined ? { vocals: source.vocals } : {}),
  });
  const stale = brought.filter((a) => a.kind === 'soulx-vocal' && !isTakeFresh(out, a)).map(takeName);
  if (stale.length > 0) {
    throw new BringInRefused(`The sung takes would be out of date in this song (its tempo, chords or vocal lanes differ there): ${stale.join(', ')}.`);
  }
  return out;
}

const melodyRefusal = (sections: readonly string[], why?: string) =>
  new BringInRefused(
    why === undefined
      ? `This song's melody differs from that song's in ${sections.join(', ')}: its takes were sung to that melody. Choose the same melody there first (Change melody).`
      : `This song's melody differs from that song's in ${sections.join(', ')}: ${why}, so its melodies are not that song's.`,
  );

/** A section kind's melody variant: no entry is the generator's own melody, variant 0 (variants are positive,
 *  melody-variants.ts MelodyVariantsSchema; Change melody counts on from 0, edits/vocal-edits.ts rewriteMelody and
 *  newMelody). */
const variantOf = (variants: Readonly<Record<string, number>>, type: string): number => variants[type] ?? 0;

const takeName = (a: AIArtifact) => (a.attachedTo.scope === 'segment' ? `${a.attachedTo.segment} (${a.attachedTo.instrument})` : a.id);

function withUploads(song: Song, source: Song, names: readonly string[]): Song {
  const available = userAudioTracks(source);
  const taken = takenTrackNames(song);
  const picked = names.map((name) => {
    const a = available.find((x) => x.attachedTo.instrument === name);
    if (!a) throw new TrackEditError(400, 'no_upload', `That song has no uploaded track "${name}". Its uploaded tracks: ${available.map((x) => x.attachedTo.instrument).join(', ') || 'none'}.`);
    if (taken.has(name)) throw new TrackEditError(400, 'track_name_taken', `This song has a track named "${name}" already.`);
    return a;
  });
  if (new Set(names).size !== names.length) throw new TrackEditError(400, 'duplicate_upload', `An uploaded track is named twice: ${names.join(', ')}.`);
  // in the source's order, whatever order they were named in (the dialog ticks them in its list's order)
  const ordered = available.filter((a) => picked.includes(a));
  return coverUserAudio(parseSong({ ...song, aiArtifacts: [...song.aiArtifacts, ...ordered] }));
}

/** The song with the source's vocals and/or uploaded tracks brought in, exactly as they are in the source. */
export function bringIn(song: Song, source: Song, choice: BringInChoice): Song {
  if (!choice.vocals && choice.userAudio.length === 0) throw new TrackEditError(400, 'nothing_to_bring_in', 'Choose the vocals or an uploaded track to bring in: nothing was chosen.');
  const voiced = choice.vocals ? withVocals(song, source) : song;
  return choice.userAudio.length > 0 ? withUploads(voiced, source, choice.userAudio) : voiced;
}

/** The owner's saved song of a project (by its id, or a version's song id); undefined when the owner has none. */
export function savedSongOf(store: Pick<SongsStore, 'findProject' | 'get'>, ownerId: string, key: string): Song | undefined {
  const project = store.findProject(ownerId, key);
  if (project === undefined) return undefined;
  const stored = store.get(project.songId);
  if (stored === undefined) throw new Error(`The project ${project.id} points at the song ${project.songId}, which is not stored`);
  return stored.song;
}

/** The owner's saved songs for the assistant's bring_in_from_song: listed by id and title, loaded by project id. */
export function savedSongsOf(store: Pick<SongsStore, 'findProject' | 'get' | 'listProjects'>, ownerId: string): SavedSongs {
  return {
    list: () => store.listProjects(ownerId).map((p) => ({ id: p.id, title: p.title })),
    load: (id) => {
      const song = savedSongOf(store, ownerId, id);
      if (song === undefined) throw new Error(`The owner has no saved song ${id}`);
      return song;
    },
  };
}

export interface SavedSongs {
  list(): readonly { readonly id: string; readonly title: string }[];
  load(id: string): Song;
}

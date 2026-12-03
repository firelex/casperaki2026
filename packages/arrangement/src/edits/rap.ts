// Rap like singing (docs/superpowers/specs/2026-11-28-rap-like-singing-design.md): the rap's words per section, kept
// in the generator settings beside the sung words (`rapLyrics`); which sections have rap; sung takes muted where
// there is rap (lead and backing), and any take muted or unmuted by hand.

import {
  ACE_LAYER_KIND,
  aceInstrumentOfTrack,
  parseSong,
  SUNG_TAKE_KINDS,
  VOCAL_FX_KIND,
  type AIArtifact,
  type Song,
} from '@casperaki/song-schema';
import { z } from 'zod';

import { createRng } from '@casperaki/music-theory';

import { SECTION_FILLS_PARAM } from '../arrangement-polish/fills.js';
import { generatorContext, recipeLessons } from '../context.js';
import { orchestrate } from '../orchestrate/index.js';
import { SECTION_DRUM_STYLES_PARAM } from '../patterns/drums.js';
import { generatorParams, spliceTrack } from './track-edits.js';

export const RAP_LYRICS_PARAM = 'rapLyrics';

const RapLyricsSchema = z.record(z.string(), z.array(z.string()));

/** The rap's words per section (section name → lines); empty when none were written. */
export function rapLyricsOf(song: Song): Record<string, string[]> {
  const inner = (song.generator?.params as { params?: Record<string, unknown> } | undefined)?.params;
  const raw = inner?.[RAP_LYRICS_PARAM];
  if (raw === undefined) return {};
  const parsed = RapLyricsSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`the song's ${RAP_LYRICS_PARAM} are not section → lines: ${parsed.error.message}`);
  return parsed.data;
}

/** The song with these sections' rap words (other sections keep theirs). A section getting rap words for the first
 *  time may get the recipe's rap drums (`rapDrums`, GenreRecipe.lessons.rap); the rap is then made over them. */
export function applyRapLyrics(song: Song, lyrics: Readonly<Record<string, readonly string[]>>, opts: { rapDrums?: boolean } = {}): Song {
  const before = rapLyricsOf(song);
  const out: Record<string, string[]> = { ...before };
  for (const [section, lines] of Object.entries(lyrics)) {
    if (!song.songStructure.some((s) => s.name === section)) throw new Error(`applyRapLyrics: the song has no section "${section}"`);
    const kept = lines.map((l) => l.trim()).filter((l) => l.length > 0);
    if (kept.length === 0) throw new Error(`applyRapLyrics: ${section} has no lines`);
    out[section] = kept;
  }
  const block = generatorParams(song) as { params?: Record<string, unknown> };
  const withWords = parseSong({
    ...song,
    generator: {
      ...song.generator,
      params: { ...(song.generator!.params as Record<string, unknown>), params: { ...(block.params ?? {}), [RAP_LYRICS_PARAM]: out } },
    },
  });
  const fresh = Object.keys(lyrics).filter((s) => before[s] === undefined);
  return opts.rapDrums === false ? withWords : withRapDrums(withWords, fresh);
}

/** The recipe's lessons for rapped sections (owner 2026-12-02 on Casper Pop's rap: "a trap hi-hat ... the one from the
 *  verse", a lighter fill), each a coin per section: its drums drawn again from the rap styles, its mid fill a light
 *  figure. Only those sections' drums and bass change (an 808 bass follows the kick). Sections given their own drum
 *  styles or fills keep them. */
function withRapDrums(song: Song, sections: readonly string[]): Song {
  if (sections.length === 0) return song;
  const params = generatorParams(song);
  const rap = recipeLessons(generatorContext(params))?.rap;
  if (!rap) return song;
  const inner: Record<string, unknown> = { ...(params.params ?? {}) };
  const styles = { ...(inner[SECTION_DRUM_STYLES_PARAM] as Record<string, unknown> | undefined) };
  const fills = { ...(inner[SECTION_FILLS_PARAM] as Record<string, unknown> | undefined) };
  const changed = new Set<string>();
  for (const s of sections) {
    const coin = createRng(`${String(params.seed)}:lessons/rap/${s}`);
    if (styles[s] === undefined && coin.next() < rap.share) {
      styles[s] = [coin.pick(rap.drumStyles)];
      changed.add(s);
    }
    if (fills[s] === undefined && coin.next() < rap.fillShare) {
      fills[s] = { patternMiddleOfSegment: { figure: rap.fill.figure, beats: rap.fill.beats, take: coin.int(1, 9) } };
      changed.add(s);
    }
  }
  if (changed.size === 0) return song;
  const next = { ...params, params: { ...inner, [SECTION_DRUM_STYLES_PARAM]: styles, [SECTION_FILLS_PARAM]: fills } };
  const regenerated = orchestrate(next);
  let out: Song = { ...song, generator: { ...song.generator!, params: { ...(song.generator!.params as Record<string, unknown>), params: next.params } } };
  for (const track of ['Drums', 'Bass']) {
    if (out.instrumentDefinitions.some((d) => d.name === track)) out = spliceTrack(out, regenerated, track, undefined, (s) => changed.has(s));
  }
  return parseSong(out);
}

/** A clip on a rap track ("Rap", or "ACE Rap" on songs rapped before 2026-11-28), muted or not. */
export const isRapClip = (a: AIArtifact): boolean => a.kind === ACE_LAYER_KIND && a.attachedTo.scope === 'segment' && aceInstrumentOfTrack(a.attachedTo.instrument ?? '') === 'rap';
const isSungTake = (a: AIArtifact) => (SUNG_TAKE_KINDS as readonly string[]).includes(a.kind) && a.attachedTo.scope === 'segment';
const segmentOf = (a: AIArtifact) => (a.attachedTo.scope === 'segment' ? a.attachedTo.segment : undefined);

/** The sections with a rap clip that plays (not muted), in song order. */
export function rapSections(song: Song): string[] {
  const rapped = new Set(song.aiArtifacts.filter((a) => isRapClip(a) && a.muted !== true).map(segmentOf));
  return song.songStructure.map((s) => s.name).filter((n) => rapped.has(n));
}

/** The song with the sung takes (every track) muted in those of `sections` that have rap. */
export function muteUnderRap(song: Song, sections: readonly string[]): Song {
  const rapped = new Set(rapSections(song).filter((s) => sections.includes(s)));
  if (rapped.size === 0) return song;
  return parseSong({ ...song, aiArtifacts: song.aiArtifacts.map((a) => (isSungTake(a) && rapped.has(segmentOf(a)!) ? { ...a, muted: true } : a)) });
}

/** The song with every take of `track` in `segment` muted or unmuted (unmuted: no `muted` field). Vocal-fx patches share a take's section and track but keep their own ticks. */
export function setTakesMuted(song: Song, track: string, segment: string, muted: boolean): Song {
  const hit = (a: AIArtifact) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === segment && a.attachedTo.instrument === track && a.kind !== VOCAL_FX_KIND;
  if (!song.aiArtifacts.some(hit)) throw new Error(`setTakesMuted: ${track} has no take in ${segment}`);
  return parseSong({
    ...song,
    aiArtifacts: song.aiArtifacts.map((a) => {
      if (!hit(a)) return a;
      const { muted: _old, ...rest } = a;
      return muted ? { ...rest, muted: true } : rest;
    }),
  });
}

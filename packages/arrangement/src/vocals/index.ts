// The vocal melody: the precedent dispatcher's notes, marked at their phrase ends (`buildVocalScaffolding`, the legacy
// `Lyricist._extractMelodyFromSong` walk: endOfPhrase on the last note of every bar). Until lyrics are written the
// notes carry no words (owner 2026-11-28: "just leave out the lyrics until we've written them"; the phrase bank's
// stand-in lines, two per section type, were looped over the busier melodies and broken mid-word). Written lyrics,
// lyrics written first and a sung melody put words on their sections.
//
// Determinism: ONE rng fork (`ctx.rng.fork('vocals')`), used by the precedent dispatcher only.

import { CHORDS_PARAM } from '../chords/index.js';
import { beatsPerBar, chordAtBeat, ChordSymbolSchema, type SongStructure, type TimeSignature } from '@casperaki/song-schema';
import { parseChord } from '@casperaki/music-theory';

import { recipeLessons, type GeneratorContext } from '../context.js';
import {
  BACKING_OFFSET_1,
  BACKING_OFFSET_2,
  generateBackings,
} from './backing.js';
import { userChorusOf, userChorusPrecedent } from '../hum/user-chorus.js';
import { chordsOf, songMelodies, usesCatchy, type ChosenMelodies, type ChosenMelody } from './catchy/choose.js';
import { register } from './catchy/cost.js';
import { isCatchy } from './catchy/params.js';
import { isMetreSong } from './catchy/metre-melody.js';
import { drapeOnRhythm, expandMergedToSegmentIn, selectMergedPrecedent, type MergedPrecedent } from './precedents.js';
import { JOINED_LEAPS_PARAM, mendJoinedLeaps } from './catchy/profile-rules.js';
import { lyricRhythmsOf } from './lyric-rhythms.js';
import { recutAsPrecedent } from './recut.js';
import { buildVocalScaffolding } from './scaffolding.js';
import { buildContour } from './contour.js';
import { LEGACY_INDEX_TO_MIDI, MAX_NOTE, MIN_NOTE } from './range.js';
import { clashes, LONG_BEATS } from './catchy/repair.js';
import { fitHeldNotesToChords, fitRange, keyOffsetFromC, mergedChordBars, refitNonChorus, sectionTransposition, transposeChordSymbol } from './fit.js';
import { markPhraseEnds } from './syllabify.js';
import { attachSungMelodyIn, playedMelodyOf, sungMelodyOf } from './sung-melody.js';
import { attachWrittenLyricsIn, heldNotesOf, lyricLineStartsOf, writtenLyricsOf } from './written-lyrics.js';
import { melodyVariantsOf } from './melody-variants.js';
import type { VocalBar, VocalResult, VocalSegment } from './types.js';
import { formatBarBeat } from '@casperaki/music-theory';
import { BarBeatSchema, MidiNoteSchema, type Segment, type VocalNoteEvent } from '@casperaki/song-schema';

const SUPPORTED_GENRES = new Set([
  'ballad',
  'brightPop',
  'edm',
  'latin',
  'organicVibes',
  'rock',
  'schlager',
  'urban',
  'children',
]);

const PHRASE_SEGMENT_PREFIXES = ['chorus', 'preChorus', 'bridge', 'verse'] as const;
/** Whether a section is sung: the phrase sections, but not a recipe's drop (EDM, Bubblegum: the voice there is chopped
 *  from the chorus, brain sing/dropChops.ts; owner 2026-12-02, as in both reference songs). */
function isSungSegment(ctx: GeneratorContext, name: string): boolean {
  if (ctx.recipe?.drop && baseType(name) === ctx.recipe.drop.sectionType) return false;
  // A recipe lesson's sung break (EDM: the sung bridge before the last chorus).
  if (baseType(name) === 'break' && recipeLessons(ctx)?.sungBreak) return true;
  return PHRASE_SEGMENT_PREFIXES.some((p) => name.startsWith(p));
}

/** The section type whose melodies a sung section takes: a sung break is sung as a bridge. */
const melodyType = (type: string): string => (type === 'break' ? 'bridge' : type);

function baseType(name: string): string {
  const m = /^[A-Za-z]+/u.exec(name);
  return m ? m[0]! : name;
}

/** The vocals only (see `writeVocals`, which also returns the sung sections' new chords). */
export function generateVocalMelody(ctx: GeneratorContext, structure: SongStructure): VocalResult {
  return writeVocals(ctx, structure).vocals;
}

/**
 * The vocal melody, lyrics and backings, and the song structure with every
 * sung section's chords replaced by the chords of the melody it borrows, all
 * in the song's key (see fit.ts). The rest of the song is written over these.
 */
export function writeVocals(
  ctx: GeneratorContext,
  structure: SongStructure,
): { vocals: VocalResult; structure: SongStructure; melodies: ChosenMelodies } {
  const rng = ctx.rng.fork('vocals');
  const keyOffset = keyOffsetFromC(ctx.params.key);

  if (!SUPPORTED_GENRES.has(ctx.params.genre)) {
    throw new Error(
      `generateVocalMelody: unsupported genre "${ctx.params.genre}" — supported: ${[...SUPPORTED_GENRES].join(', ')}`,
    );
  }

  // Phase 1 — vocal melody from precedents (Step 17b, unchanged).
  const selected = sectionMelodies(ctx, structure, rng);
  const lyricRhythms = lyricRhythmsOf(ctx.params.params);
  const skeleton: VocalSegment[] = [];
  const sung = new Map<string, { merged: MergedPrecedent; type: string }>();
  const laidOn = new Map<string, MergedPrecedent>();
  for (const segment of structure) {
    if (!isSungSegment(ctx, segment.name)) continue;
    const segmentType = baseType(segment.name);
    let merged = selected.get(segmentType);
    if (!merged) continue;
    // Lyrics first: the type's melody laid on the rhythm its words bent (lyric-rhythms.ts); the draws are unchanged,
    // so nothing else moves.
    // A section with words of its own ("verse2") has its own recut; the others share their type's.
    const part = segment.name in lyricRhythms ? segment.name : segmentType;
    const recut = lyricRhythms[part];
    if (recut) {
      if (!laidOn.has(part)) {
        const draped = drapeOnRhythm(recutAsPrecedent(recut), merged.melodic, merged.properties.maxNote);
        // A note the singer's range moved an octave can leap from its neighbour: mended (joinedLeaps mark, fresh songs).
        laidOn.set(part, ctx.params.params?.[JOINED_LEAPS_PARAM] === true ? withJoinedLeapsMended(draped) : draped);
      }
      merged = laidOn.get(part)!;
    }
    sung.set(segment.name, { merged, type: segmentType });
  }


  // Sung sections take the borrowed melody's chords, moved into the key; a recipe's chord loop keeps its own chords
  // (the melody is fitted to them instead).
  const recipeLoop = ctx.recipe?.chordLoop !== undefined || ctx.recipe?.chordLoopChoices !== undefined;
  // A catchy song's sections keep their progressions too, but a hummed chorus keeps the chords found for it.
  // A three-four or six-eight song's melodies are all chosen on its metre's profile (metre-melody.ts), so it keeps its
  // chords as a catchy song does.
  const chosen = isCatchy(ctx) || isMetreSong(ctx);
  const keepsChords = (type: string) => recipeLoop || (chosen && !(type === 'chorus' && userChorusOf(ctx.params.params)));
  // Chords given for a section (the CHORDS_PARAM, a song's chords kept while its arrangement is made again) stay.
  const given = ctx.params.params?.[CHORDS_PARAM] as Record<string, unknown> | undefined;
  const takesMelodyChords = (name: string, type: string) => !keepsChords(type) && given?.[name] === undefined;
  // A section shorter than its borrowed melody (a hummed 8-bar chorus in a shorter chorus) that takes the melody's
  // chords sings the melody's first bars over them (this path failed before 2026-12-20: its chords had holes). One
  // keeping its own chords is laid as it always was (a melody longer than the section lays no notes there), so those
  // songs stay as they are.
  const laidMerged = (segment: Segment, s: { merged: MergedPrecedent; type: string }) =>
    takesMelodyChords(segment.name, s.type) ? firstBarsOf(ctx.timeSignature, s.merged, segment.bars.length) : s.merged;
  const sungStructure: SongStructure = structure.map((segment) => {
    const s = sung.get(segment.name);
    if (!s || !takesMelodyChords(segment.name, s.type)) return segment;
    const chordBars = mergedChordBars(s.merged, segment.bars.length);
    return {
      ...segment,
      bars: segment.bars.map((bar, i) => ({ ...bar, chords: chordBars[i]!.map((c) => transposeChordSymbol(c, keyOffset)) })),
    };
  });
  const hummed = [...sung].find(([, s]) => s.type === 'chorus');
  const hummedSection = hummed ? sungStructure.find((s) => s.name === hummed[0])! : undefined;
  const hummedSegment = hummed && hummedSection && chosen ? buildSegmentSkeleton(ctx.timeSignature, hummedSection, laidMerged(hummedSection, hummed[1]), 'chorus', keyOffset, false) : undefined;
  const melodies = chosenFor(ctx, sungStructure, hummedSegment);
  for (const segment of sungStructure) {
    const type = baseType(segment.name);
    if (isSungSegment(ctx, segment.name) && usesCatchy(ctx, type)) {
      const melody = melodies[segment.name] ?? melodies[type];
      if (!melody) throw new Error(`generateVocalMelody: no melody was chosen for ${segment.name}`);
      skeleton.push(chosenSegment(ctx.timeSignature, segment, melody, chordsOf(ctx.timeSignature, sungStructure.find((s) => isSungSegment(ctx, s.name) && baseType(s.name) === type)!.bars)));
      continue;
    }
    const s = sung.get(segment.name);
    if (s) skeleton.push(buildSegmentSkeleton(ctx.timeSignature, segment, laidMerged(segment, s), s.type, keyOffset, keepsChords(s.type), recipeLessons(ctx)?.melodyMaxNote?.[s.type as keyof NonNullable<NonNullable<NonNullable<GeneratorContext['recipe']>['lessons']>['melodyMaxNote']>]));
  }

  // Phase 2 — the phrase ends (lyric scaffolding); no words until lyrics are written (owner 2026-11-28).
  const skeletonResult: VocalResult = { segments: skeleton };
  const bankResult = markPhraseEnds(skeletonResult, buildVocalScaffolding(skeletonResult, ctx.timeSignature));
  // Written lyrics (generator params `lyrics`, see written-lyrics.ts) replace the phrase bank's words in their
  // sections.
  const written = writtenLyricsOf(ctx.params.params);
  const lineStarts = lyricLineStartsOf(ctx.params.params);
  const heldNotes = heldNotesOf(ctx.params.params);
  for (const name of Object.keys(written)) {
    if (!bankResult.segments.some((s) => s.segmentName === name)) throw new Error(`written lyrics: the song has no sung section "${name}"`);
  }
  // The sung melody (generator params `sungMelody`, see sung-melody.ts) replaces the lead's notes and words in its
  // sections; the chords stay the precedent's.
  const sungMelody = sungMelodyOf(ctx.params.params);
  for (const name of Object.keys(sungMelody)) {
    if (!bankResult.segments.some((s) => s.segmentName === name)) throw new Error(`sung melody: the song has no sung section "${name}"`);
  }
  // The played melody (params `playedMelody`, played in from a MIDI keyboard) is a section's lead the same way, and wins
  // over the sung and the written one; a section with both a played and a sung melody is an error (it has one lead).
  const playedMelody = playedMelodyOf(ctx.params.params);
  for (const name of Object.keys(playedMelody)) {
    if (!bankResult.segments.some((s) => s.segmentName === name)) throw new Error(`played melody: the song has no sung section "${name}"`);
    if (name in sungMelody) throw new Error(`the section ${name} has both a played melody and a sung melody`);
  }
  const leadResult: VocalResult = {
    segments: bankResult.segments.map((s) =>
      playedMelody[s.segmentName]
        ? attachSungMelodyIn(ctx.timeSignature, s, playedMelody[s.segmentName]!)
        : sungMelody[s.segmentName]
        ? attachSungMelodyIn(ctx.timeSignature, s, sungMelody[s.segmentName]!)
        : written[s.segmentName]
          ? attachWrittenLyricsIn(ctx.timeSignature, s, written[s.segmentName]!, s.segmentName in lyricRhythms || baseType(s.segmentName) in lyricRhythms, lineStarts[s.segmentName], heldNotes[s.segmentName])
          : s,
    ),
  };

  // Phase 3 — deterministic backing vocal generator (Step 17d).
  // Two lanes: -4 (Backing vocals 1) and +4 (Backing vocals 2). The
  // generator is pure over the lead + chord stream and consumes no rng
  // draws (legacy: MelodyClass._getBackingVocals is fully deterministic
  // given the lead).
  const backings = generateBackings(leadResult, sungStructure, { pitchOffset: BACKING_OFFSET_1, timeSignature: ctx.timeSignature });
  const backings2 = generateBackings(leadResult, sungStructure, { pitchOffset: BACKING_OFFSET_2, timeSignature: ctx.timeSignature });

  return {
    vocals: {
      ...leadResult,
      ...(backings.length > 0 && { backings }),
      ...(backings2.length > 0 && { backings2 }),
    },
    structure: sungStructure,
    melodies,
  };
}

/** The song's chosen melodies (catchy/choose.ts); none for a song made before them. */
function chosenFor(ctx: GeneratorContext, structure: SongStructure, hummed: VocalSegment | undefined): ChosenMelodies {
  if (!isCatchy(ctx) && !isMetreSong(ctx)) return {};
  const notes = hummed?.bars.flatMap((b) => Object.values(b.notes).flatMap((evs) => evs!.map((e) => ({ midi: e.note as number }))));
  return songMelodies(ctx, structure.filter((s) => isSungSegment(ctx, s.name)).map((s) => ({ name: s.name, type: baseType(s.name), bars: s.bars })), notes ? register(notes) : undefined);
}

/** The chosen melody laid over a section, repeated as any melody is; a section on other chords than the first of its type
 *  moves its held notes onto them. */
const EVERY_NOTE: ReadonlySet<number> = new Set(Array.from({ length: 12 }, (_, i) => i));

function chosenSegment(ts: TimeSignature, segment: Segment, melody: ChosenMelody, chosenOver: (beat: number) => string): VocalSegment {
  const key = (b: number) => (Number.isInteger(b) ? `${b}.0` : String(b));
  // A pickup (notes before the pattern: recut.ts sectionPickups) goes before each time the pattern starts: in bar 0 at
  // its negative beat, and at the end of the bar before a repeat, where the note it runs into is cut short.
  const pickup = melody.notes.filter((n) => n.start < 0);
  // A section shorter than its tune (a verse added at 8 bars to a song of 16-bar verses) sings the tune's first bars.
  const tuneBars = Math.min(melody.bars, segment.bars.length);
  const per = beatsPerBar(ts);
  const end = tuneBars * per;
  const body = expandMergedToSegmentIn(
    ts,
    { properties: { start: 0, end: tuneBars }, melody: Object.fromEntries(melody.notes.filter((n) => n.start >= 0 && n.start < end).map((n) => [key(n.start), [{ midi: n.midi, duration: Math.min(n.duration, end - n.start) }]])) },
    segment.bars.length,
  );
  const repeats = Array.from({ length: Math.floor(segment.bars.length / tuneBars) }, (_, i) => i * tuneBars);
  const pickups = repeats.flatMap((at) => pickup.map((n) => (at === 0 ? { barIndex: 0, beat: n.start } : { barIndex: at - 1, beat: per + n.start })).map((b, k) => ({ ...b, midi: pickup[k]!.midi, duration: pickup[k]!.duration })));
  const sorted = [...body, ...pickups].sort((a, b) => a.barIndex * per + a.beat - (b.barIndex * per + b.beat));
  const laid = sorted.map((n, i) => {
    const next = sorted[i + 1];
    const room = next ? next.barIndex * per + next.beat - (n.barIndex * per + n.beat) : Infinity;
    return n.duration > room ? { ...n, duration: room } : n;
  });
  const chordAt = (i: number) => {
    const chords = segment.bars[laid[i]!.barIndex]!.chords;
    // a pickup in bar 0 is heard over its first chord
    const chord = chords.length > 0 ? chordAtBeat(ts, chords, Math.max(0, laid[i]!.beat)) : undefined;
    if (!chord) throw new Error(`generateVocalMelody: no chord in bar ${laid[i]!.barIndex} of ${segment.name}`);
    return chord;
  };
  // Chosen over the first such section's chords (`chosenOver`): a note on the same chord stays as it was, so a tune comes
  // back; on another, a long note or one that clashes moves.
  const sameChord = (i: number) => chordAt(i) === chosenOver((laid[i]!.barIndex * per + laid[i]!.beat) % (melody.bars * per));
  const fitted = fitHeldNotesToChords(laid.map((n) => n.midi), laid.map((n) => n.duration), chordAt);
  const midis = fitted.map((m, i) => (sameChord(i) || !clashes({ start: i, duration: laid[i]!.duration, midi: laid[i]!.midi }, chordAt, EVERY_NOTE, LONG_BEATS) ? laid[i]!.midi : m));
  const bars: VocalBar[] = segment.bars.map(() => ({ notes: {} }));
  laid.forEach((n, i) => {
    bars[n.barIndex]!.notes[BarBeatSchema.parse(formatBarBeat(n.beat))] = [{ type: 'vocalNote', note: MidiNoteSchema.parse(midis[i]!), duration: n.duration }];
  });
  return { segmentName: segment.name, bars };
}

/** Builds a segment with note pitches+durations from a merged precedent but
 *  no lyric metadata yet. The lyric attach pass fills `fullWord` +
 *  `vocaloidPhonemes` + `endOfPhrase` from the syllable bank. */
/** The note of `symbol`'s chord nearest under `note` that is at or under `ceiling`. */
function nearestChordToneUnder(symbol: string, note: number, ceiling: number): number {
  const chord = parseChord(symbol);
  const pcs = new Set(chord.intervals.map((iv) => (((chord.root + iv) % 12) + 12) % 12));
  for (let m = Math.min(note - 1, ceiling); m > ceiling - 12; m--) if (pcs.has(((m % 12) + 12) % 12)) return m;
  throw new Error(`generateVocalMelody: no note of ${symbol} within an octave under ${ceiling}`);
}

/** The borrowed melody as a section of `bars` bars sings it: whole, or, in a section shorter than the melody (a hummed
 *  8-bar chorus in a shorter chorus), its first `bars` bars, a note running past them cut at their end (as
 *  mergedChordBars lays its chords, and chosenSegment a tune). */
function firstBarsOf(ts: TimeSignature, merged: MergedPrecedent, bars: number): MergedPrecedent {
  const { start, end } = merged.properties;
  if (bars >= end - start) return merged;
  const span = bars * beatsPerBar(ts);
  const melody = Object.fromEntries(
    Object.entries(merged.melody)
      .filter(([beat]) => Number.parseFloat(beat) < span)
      .map(([beat, entries]) => [beat, entries.map((e) => ({ ...e, duration: Math.min(e.duration, span - Number.parseFloat(beat)) }))]),
  );
  return { ...merged, properties: { ...merged.properties, end: start + bars }, melody };
}

/** `lessonCeiling`: a recipe lesson's highest note for the section type (EDM's pre-chorus and chorus, owner 2026-12-03:
 *  "I'd like the voice not to go so high"): the melody is placed and fitted under it instead. */
function buildSegmentSkeleton(ts: TimeSignature, segment: Segment, merged: MergedPrecedent, kind: string, keyOffset: number, onChordLoop: boolean, lessonCeiling?: number): VocalSegment {
  // Sanity check chord stream (kept from 17b; surfaces missing brain chords
  // as a typed error rather than a vocal-side crash).
  for (let i = 0; i < segment.bars.length; i++) {
    const bar = segment.bars[i]!;
    const symbol = bar.chords[0];
    if (!symbol) {
      throw new Error(
        `generateVocalMelody: segment "${segment.name}" bar ${i} has no chord`,
      );
    }
    ChordSymbolSchema.parse(symbol);
    parseChord(symbol);
  }

  const bars: VocalBar[] = segment.bars.map(() => ({ notes: {} }));
  const laid = expandMergedToSegmentIn(ts, merged, segment.bars.length).sort(
    (a, b) => a.barIndex - b.barIndex || a.beat - b.beat,
  );
  // Into the key, at the octave where the kind's peak fits the range; other
  // kinds than the chorus are re-fitted and smoothed (fit.ts).
  // The ceiling is the one the melody was placed with when that is above the default (hooks: hooks.maxNote), so a
  // hook is not dropped an octave below the range; legacy entries (maxNote at or below MAX_NOTE) are unchanged.
  const ceiling = lessonCeiling ?? Math.max(MAX_NOTE, merged.properties.maxNote);
  const shift = sectionTransposition(merged.properties.melodyMaxNote, keyOffset, ceiling);
  let midis = laid.map((ev) => ev.midi + shift);
  const chordAt = (i: number) => {
    const ev = laid[i]!;
    const chords = segment.bars[ev.barIndex]?.chords;
    const chord = chords && chords.length > 0 ? chordAtBeat(ts, chords, ev.beat) : undefined;
    if (!chord) throw new Error(`generateVocalMelody: no chord under the note at bar ${ev.barIndex} beat ${ev.beat} of ${segment.name}`);
    return chord;
  };
  if (kind !== 'chorus') {
    midis = refitNonChorus(midis, kind, lessonCeiling ?? merged.properties.maxNote, chordAt, keyOffset);
  } else if (Math.min(...midis) < MIN_NOTE) {
    // The key is fixed (legacy moved the whole song so the chorus peak sat on
    // the top note): when that leaves chorus notes under the range, re-fit
    // its octaves within the range, preferring high notes.
    midis = fitRange(midis, 'highNotes', ceiling);
  }
  // Over a recipe's chord loop (not the melody's own chords), its held notes move onto the chords.
  if (onChordLoop) midis = fitHeldNotesToChords(midis, laid.map((ev) => ev.duration), chordAt);
  // Under a lesson's ceiling, a note still above it moves down to the nearest note of its chord at or under the ceiling;
  // the rest of the melody stays as it is (owner 2026-12-03: "keep the full melodic patterns but change them if they're
  // out of range").
  if (lessonCeiling !== undefined) midis = midis.map((m, i) => (m > lessonCeiling ? nearestChordToneUnder(chordAt(i), m, lessonCeiling) : m));
  const events = laid.map((ev, i) => ({ ...ev, midi: midis[i]! }));

  for (const ev of events) {
    if (ev.barIndex < 0 || ev.barIndex >= bars.length) continue;
    const bar = bars[ev.barIndex]!;
    const evt: VocalNoteEvent = {
      type: 'vocalNote',
      // Legacy note-table index → MIDI (range.ts).
      note: MidiNoteSchema.parse(ev.midi + LEGACY_INDEX_TO_MIDI),
      duration: ev.duration,
    };
    const key = BarBeatSchema.parse(formatBarBeat(ev.beat));
    const existing = bar.notes[key];
    if (existing) existing.push(evt);
    else bar.notes[key] = [evt];
  }
  return { segmentName: segment.name, bars };
}

/**
 * The melody chosen for each sung section type (by its first section), before any lyrics-first rhythm is laid under
 * it: the precedent selection, a new melody's own stream (melody variants), a hummed chorus. `rng` is the vocals
 * stream (`ctx.rng.fork('vocals')`), consumed exactly as before. Undefined for a type the banks have no melody for.
 */
export function sectionMelodies(ctx: GeneratorContext, structure: SongStructure, rng: ReturnType<GeneratorContext['rng']['fork']>): Map<string, MergedPrecedent | undefined> {
  // A user chorus (hum to song: params.params.userChorus) takes the chorus's place.
  const cachedBySegmentType = new Map<string, MergedPrecedent | undefined>();
  const userChorus = userChorusOf(ctx.params.params);
  const melodyVariants = melodyVariantsOf(ctx.params.params);
  const simpleHooks = recipeLessons(ctx)?.simpleHooks;
  const melodyBanks = recipeLessons(ctx)?.melodyBanks;
  if (userChorus) cachedBySegmentType.set('chorus', userChorusPrecedent(ctx.timeSignature, userChorus, ctx.params.key));
  for (const segment of structure) {
    if (!isSungSegment(ctx, segment.name)) continue;
    const segmentType = baseType(segment.name);
    if (cachedBySegmentType.has(segmentType) || usesCatchy(ctx, segmentType)) continue;
    let merged: MergedPrecedent | undefined;
    {
      const select = (from: typeof rng) =>
        selectMergedPrecedent({
          desiredPatternLength: segment.bars.length,
          segmentType: melodyType(segmentType),
          genre: ctx.params.genre,
          tempo: ctx.params.bpm,
          rng: from,
          ...(simpleHooks ? { simpleHooks } : {}),
          ...(melodyBanks?.[segmentType as keyof typeof melodyBanks] ? { melodyBanks: melodyBanks[segmentType as keyof typeof melodyBanks] } : {}),
        });
      merged = select(rng);
      // A new melody (Change melody): the type's own stream picks it; the shared draw above still happens, so no
      // other section's melody moves.
      const variant = melodyVariants[segmentType];
      if (variant !== undefined) merged = select(ctx.rng.fork(`vocals/melody/${segmentType}#v${variant}`));
      cachedBySegmentType.set(segmentType, merged);
    }
  }
  return cachedBySegmentType;
}

/** A laid melody with its joined leaps mended (profile-rules.ts mendJoinedLeaps), each note keeping its beat. */
function withJoinedLeapsMended(m: MergedPrecedent): MergedPrecedent {
  const beats = Object.keys(m.melody).sort((a, b) => parseFloat(a) - parseFloat(b));
  const notes = beats.map((beat) => {
    const n = m.melody[beat]![0];
    if (!n) throw new Error(`vocals: no note at beat ${beat} of a laid melody`);
    return { start: parseFloat(beat), duration: n.duration, midi: n.midi };
  });
  const mended = mendJoinedLeaps(notes);
  const melody = Object.fromEntries(beats.map((beat, i) => [beat, m.melody[beat]!.map((n, k) => (k === 0 ? { ...n, midi: mended[i]!.midi } : n))]));
  const midis = mended.map((n) => n.midi);
  return { ...m, melody, properties: { ...m.properties, melodyFirstNote: midis[0]!, melodyLastNote: midis[midis.length - 1]!, melodyMinNote: Math.min(...midis), melodyMaxNote: Math.max(...midis) } };
}

// Bass — legacy SM (Simple/Manual) pattern bank lowered into typed brain
// note events. Replaces the Phase 3-step 6 hand-authored root-pulse with
// a faithful slice of the legacy SMBassPatternGeneratorClass + per-genre
// SM banks (see docs/53v).
//
// For every segment that includes Bass in its activity table:
//   1. Fork `ctx.rng.fork('patterns/bass')` (step 6 determinism contract:
//      every family owns its own salt so adding/removing a family or a
//      generator step never shifts another family's stream).
//   2. Resolve the genre → SM style → pattern list via `bank-index.json`.
//   3. Deterministically pick one 2-bar pattern.
//   4. Walk the pattern's `[position, duration, semitoneOffset]` hits.
//      For every segment bar that aligns with the pattern bar (modulo
//      `patternBars`), look up the chord at `(bar, floor(beat))`, take
//      its root in MIDI octave `rootMidiOctave`, add `semitoneOffset`,
//      and emit a `type: 'note'` event.
//
// The chord lookup mirrors the legacy
// `Tools.getChordBaseNote(chords[bar][Math.floor(hit)])` — i.e. the
// first chord of the *beat* the hit lands on, not the first chord of
// the bar. SM patterns can therefore harmonically follow on-beat chord
// changes inside a bar.

import { createRng, parseChord, parseKey, scalePitchClasses, type ParsedChord } from '@casperaki/music-theory';
import { beatsPerBar, chordAtBeat, FOUR_FOUR, MidiNoteSchema, timeSignatureOf, type Segment } from '@casperaki/song-schema';

import { recipeLessons, type GeneratorContext } from '../context.js';
import { authoredBassStylesFor, BASS_BEATS_PER_LEGACY_BAR, chordRelativeSelection, describeBassBank, selectBassPattern, type BassPattern } from './bass-bank.js';
import { metreBassBars, selectMetreStyle } from './tonal-metre.js';
import { bassPreviewFromParams } from './proposals.js';
import { nearestRootDelta } from './pad.js';
import { segmentType } from '../arrangement-polish/segment-type.js';
import {
  select808BassPattern,
  selectHeldBassPattern,
  selectHipHopBassPattern,
  selectRealBassPattern,
  type RealBassSelection,
} from './bass-generators.js';
import { addNoteEvent, emptyBarPattern } from './shared.js';
import { selectFittingBass } from './bass-fit.js';
import type { BarPattern, FamilyPattern, InstrumentFamily } from './types.js';

/** The generator param naming sections whose bass plays the 808 line (a note on every kick, held to the next) besides
 *  the recipe's section types (owner 2026-12-02 on a Casperaki Pop bridge: "Not 100% on the bass line in the bridge"). */
export const BASS_808_SECTIONS_PARAM = 'bass808Sections';

/** The generator param naming sections whose bass holds each bar's root the whole bar (selectHeldBassPattern). */
export const BASS_HELD_SECTIONS_PARAM = 'bassHeldSections';

export function bassHeldSection(ctx: Pick<GeneratorContext, 'params'>, sectionName: string): boolean {
  const raw = ctx.params.params?.[BASS_HELD_SECTIONS_PARAM];
  if (raw === undefined) return false;
  if (!Array.isArray(raw) || !raw.every((x) => typeof x === 'string')) throw new Error(`params.${BASS_HELD_SECTIONS_PARAM}: a list of section names expected`);
  return raw.includes(sectionName);
}

/** Whether the section's bass holds each bar's root: named in BASS_HELD_SECTIONS_PARAM, or of a section type the
 *  recipe's lessons hold (songs made with them). */
export function bassHeldHere(ctx: Pick<GeneratorContext, 'params' | 'recipe'>, sectionName: string): boolean {
  if (bassHeldSection(ctx, sectionName)) return true;
  const held = recipeLessons(ctx)?.bassHeld;
  const type = segmentType(sectionName);
  // One coin per song and section type (every bridge alike), from its own stream.
  return held !== undefined && held.sectionTypes.includes(type) && createRng(`${String(ctx.params.seed)}:lessons/bass-held/${type}`).next() < held.share;
}

export function bass808Section(ctx: Pick<GeneratorContext, 'params'>, sectionName: string): boolean {
  const raw = ctx.params.params?.[BASS_808_SECTIONS_PARAM];
  if (raw === undefined) return false;
  if (!Array.isArray(raw) || !raw.every((x) => typeof x === 'string')) throw new Error(`params.${BASS_808_SECTIONS_PARAM}: a list of section names expected`);
  return raw.includes(sectionName);
}

export function generateBassPattern(
  ctx: GeneratorContext,
  segment: Segment,
  activity: readonly InstrumentFamily[],
  drumPattern: FamilyPattern | undefined,
  /** Every chord root the song uses (all sections): the octave lift is decided on where the line really lands. */
  songChordRoots: ReadonlySet<number>,
): FamilyPattern | undefined {
  if (!activity.includes('bass')) return undefined;
  // Three-four and six-eight: the metre bank's lines (tonal-metre.ts); the styles below are four-beat bars.
  if (ctx.timeSignature !== FOUR_FOUR) return generateMetreBassPattern(ctx, segment, songChordRoots);
  if (ctx.recipe?.pushedBass?.sectionTypes.includes(segmentType(segment.name)) && !bassPreviewFromParams(ctx.params.params)) return pushedBass(segment);
  const rng = ctx.rng.fork('patterns/bass');

  // to-do #2 — real generator dispatch (legacy genre -> style -> generator):
  // SimpleBass / edmSimple / edmComplex / Library / HipHop. `urban` derives a
  // legato bass from the segment's drum pattern (HipHopBass); without one (no
  // drums this segment) it falls back to the orphan SM bank.
  const songKey = parseKey(ctx.params.key);
  const scale = songKey.mode;
  const keyPitchClasses = scalePitchClasses(songKey);
  let real: RealBassSelection | null = null;
  // Pattern lab: a preview forces the proposed patterns.
  const preview = bassPreviewFromParams(ctx.params.params);
  if (preview?.timeSignature !== undefined) throw new Error(`the pattern lab previews a ${preview.timeSignature} bass line; this song is in ${FOUR_FOUR}`);
  // Approved Casperaki-written styles join the genre's legacy styles. The
  // draw only happens when a genre has some, so other songs are unchanged.
  const authored = preview ? [] : authoredBassStylesFor(ctx.params.genre);
  const useAuthored = authored.length > 0 && rng.next() < authored.length / (authored.length + 1);
  // A recipe's 808 sections hold a note from kick to kick (no draw: the other sections' draws stay as they were).
  const is808 = !preview && (ctx.recipe?.bass808?.sectionTypes.includes(segmentType(segment.name)) === true || bass808Section(ctx, segment.name));
  // A recipe's fitted bass (EDM): library and club lines in one pool, kept when they sit with this section's kick
  // (bass-fit.ts); one draw per section type, so repeated sections play the same line.
  const fitted = !preview && !is808 && !bassHeldHere(ctx, segment.name) ? ctx.recipe?.bassLines?.[segmentType(segment.name) as keyof NonNullable<typeof ctx.recipe.bassLines>] : undefined;
  const held = !preview && bassHeldHere(ctx, segment.name);
  if (held) {
    real = selectHeldBassPattern();
  } else if (is808) {
    if (!drumPattern) throw new Error(`generateBassPattern: ${segment.name} plays an 808 bass but has no drums`);
    real = select808BassPattern(drumPattern);
  } else if (fitted) {
    real = selectFittingBass(ctx.rng.fork(`patterns/bass/fit/${segmentType(segment.name)}`), ctx.params.genre, scale, fitted, drumPattern, ctx.recipe?.bassFit ?? 'club');
  } else if (preview) {
    real = { mode: 'chordRelative', ...chordRelativeSelection(rng, 'preview', preview.patterns) };
  } else if (useAuthored) {
    const style = rng.pick(authored);
    real = { mode: 'chordRelative', ...chordRelativeSelection(rng, style.styleName, style.patterns) };
  } else if (ctx.params.genre === 'urban' && drumPattern) {
    real = selectHipHopBassPattern(rng, drumPattern, rng.pick([1, 2, 3] as const));
  } else {
    real = selectRealBassPattern(rng, ctx.params.genre, scale);
  }
  const selection: RealBassSelection =
    real ?? {
      mode: 'chordRelative',
      ...selectBassPattern(rng, ctx.params.genre),
    };

  return renderBass(selection, segment, songChordRoots, keyPitchClasses, BASS_BEATS_PER_LEGACY_BAR, (segBarIdx, beat) => {
    const chordsThisBar = segment.bars[segBarIdx]!.chords;
    return chordsThisBar[Math.floor(beat)] ?? chordsThisBar[0];
  });
}

/**
 * A section's bass in three-four or six-eight: a line of the metre bank (tonal-metre.ts) for the song's base genre, or
 * a pattern-lab preview in the song's metre, or the root held a bar (held sections), with the common-time rules of the
 * line's octave and its fit to each chord; every note on the chord of its pulse. One line per section type. A recipe's
 * pushed, 808 and fitted lines are four-beat and do not apply; a section given the 808 line by hand is refused.
 */
function generateMetreBassPattern(ctx: GeneratorContext, segment: Segment, songChordRoots: ReadonlySet<number>): FamilyPattern {
  const ts = ctx.timeSignature;
  if (bass808Section(ctx, segment.name)) throw new Error(`params.${BASS_808_SECTIONS_PARAM}.${segment.name}: the 808 bass follows four-beat kicks and cannot play in a ${ts} song`);
  const rng = ctx.rng.fork('patterns/bass');
  const keyPitchClasses = scalePitchClasses(parseKey(ctx.params.key));
  const preview = bassPreviewFromParams(ctx.params.params);
  const pick = (styleName: string, patterns: readonly BassPattern[]): RealBassSelection => {
    const patternIndex = rng.fork(`metre/${segmentType(segment.name)}`).int(0, patterns.length - 1);
    const pattern = patterns[patternIndex]!;
    return { mode: 'chordRelative', styleName, patternIndex, pattern, patternBars: metreBassBars(ts, pattern), rootMidiOctave: describeBassBank().rootMidiOctave };
  };
  let selection: RealBassSelection;
  if (preview) {
    if (timeSignatureOf(preview) !== ts) throw new Error(`the pattern lab previews a ${timeSignatureOf(preview)} bass line; this song is in ${ts}`);
    selection = pick('preview', preview.patterns);
  } else if (bassHeldHere(ctx, segment.name)) {
    selection = pick('held', [[[0, beatsPerBar(ts), 0]]]);
  } else {
    const style = selectMetreStyle(rng, 'bass', ctx.params.genre, ts);
    if (style.kind !== 'bassPatterns') throw new Error(`the bass lane drew the ${style.kind} style "${style.style}"`);
    selection = pick(style.style, style.patterns);
  }
  return renderBass(selection, segment, songChordRoots, keyPitchClasses, beatsPerBar(ts), (segBarIdx, beat) => chordAtBeat(ts, segment.bars[segBarIdx]!.chords, beat));
}

/** The selected line over the section's bars of `beatsInBar` beats, each note on `chordAt` its bar and beat. */
function renderBass(
  selection: RealBassSelection,
  segment: Segment,
  songChordRoots: ReadonlySet<number>,
  keyPitchClasses: readonly number[],
  beatsInBar: number,
  chordAt: (segBarIdx: number, beat: number) => string | undefined,
): FamilyPattern {
  const bars: BarPattern[] = segment.bars.map(() => emptyBarPattern());

  // Casperaki rules (owner, 2026-11-22; not in the legacy), decided once per
  // song on the C-template line moved to the song's own chord roots (so the
  // line keeps one octave in every section):
  // - When many of its notes (over 15%) would fall below E1 (MIDI 28, a
  //   bass's lowest string), the whole line plays an octave higher (again if
  //   needed): a low line, not a line with stray high notes.
  // - The few notes still below E1 then go up an octave on their own: they
  //   land inside the line's register.
  // - Sub basses (edmSimple, written in octave 1 on purpose) keep their
  //   register, floored at C1 (MIDI 24).
  const sub = selection.styleName === 'edmSimple';
  if (songChordRoots.size === 0) throw new Error('generateBassPattern: the song has no chords');
  const roots = [...songChordRoots];
  const template = templateNotes(selection);
  const shareBelow = (lift: number) =>
    template.length === 0
      ? 0
      : template.reduce((n, t) => n + roots.filter((r) => t.midi + nearestRootDelta(r - t.root) + lift < LOWEST_BASS_STRING).length, 0) /
        (template.length * roots.length);
  let lift = 0;
  while (!sub && shareBelow(lift) > LOW_SHARE_TO_LIFT_LINE) lift += 12;
  const floor = sub ? SUB_BASS_FLOOR : LOWEST_BASS_STRING;
  const floorSub = (pitch: number) => {
    let p = pitch;
    while (p < floor) p += 12;
    return p;
  };

  // Absolute (edmComplex / Library) — chord-independent MIDI events repeated
  // modulo the pattern's bar count across the segment.
  if (selection.mode === 'absolute') {
    const barRoots = absoluteBarRoots(selection.events);
    for (let segBarIdx = 0; segBarIdx < bars.length; segBarIdx++) {
      const patternBar = segBarIdx % selection.patternBars;
      for (const ev of selection.events) {
        if (ev.bar !== patternBar) continue;
        // Legacy bank lines are C-template lines (no chords reach the bass
        // generator: BassPatternGeneratorClass.js:77-84) sent as plain notes,
        // which the engine moves from C to each chord's root the nearest way
        // (Tonal.h getSimpleNote). So the line follows the chords.
        const chordSymbol = chordAt(segBarIdx, ev.beat);
        if (!chordSymbol) throw new Error(`generateBassPattern: segment "${segment.name}" bar ${segBarIdx} has no chords`);
        // Re-rooted per bar: the bar's own root (its first note) moves to the
        // chord root the nearest way, so a line that walks its own chords
        // follows the song's instead (see templateNotes).
        const chord = parseChord(chordSymbol);
        let pitch = floorSub(fitBassNote(ev.midi + nearestRootDelta(chord.root - barRoots.get(ev.bar)!), chord, keyPitchClasses) + lift);
        while (pitch < 0) pitch += 12;
        while (pitch > 127) pitch -= 12;
        const note = MidiNoteSchema.parse(pitch);
        addNoteEvent(bars[segBarIdx]!, ev.beat, { type: 'note', note, duration: ev.duration });
      }
    }
    return { bars: bars.map(oneNotePerBeat) };
  }

  // Chord-relative (SimpleBass / edmSimple / SM fallback).
  const rootBaseMidi = (selection.rootMidiOctave + 1) * 12;

  for (const [position, duration, semitoneOffset] of selection.pattern) {
    if (position < 0) continue;
    const patternBar = Math.floor(position / beatsInBar);
    const beat = position - patternBar * beatsInBar;
    if (beat < 0 || beat >= beatsInBar) continue;
    for (let segBarIdx = 0; segBarIdx < bars.length; segBarIdx++) {
      if (segBarIdx % selection.patternBars !== patternBar) continue;
      const chordSymbol = chordAt(segBarIdx, beat);
      if (!chordSymbol) {
        throw new Error(
          `generateBassPattern: segment "${segment.name}" bar ${segBarIdx} has no chords`,
        );
      }
      // Legacy builds the hit on its default all-C template ('C' + octave +
      // offset) and the engine moves the plain note from C to the chord root
      // the nearest way (-5..+6), not upwards: roots G..B sit below C.
      const chord = parseChord(chordSymbol);
      const raw = floorSub(fitBassNote(rootBaseMidi + nearestRootDelta(chord.root) + semitoneOffset, chord, keyPitchClasses) + lift);
      // Clamp into MidiNote range. SM patterns can use offsets like
      // `-5` / `+7` / `+12` that, combined with extreme chord roots,
      // would theoretically push out of [0, 127]. Octave-shift back in
      // by 12 until it fits; the legacy code wraps via a similar
      // chromatic table fallback (see SMBassPatternGeneratorClass's
      // Tools.notes lookup).
      let pitch = raw;
      while (pitch < 0) pitch += 12;
      while (pitch > 127) pitch -= 12;
      const note = MidiNoteSchema.parse(pitch);
      addNoteEvent(bars[segBarIdx]!, beat, {
        type: 'note',
        note,
        duration,
      });
    }
  }

  return { bars: bars.map(oneNotePerBeat) };
}

const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** The lowest note of the pushed sub bass (C1); its notes sit in C1..B1. */
const PUSHED_BASS_LOW = 24;
/** The pushed note starts a 16th after the 4th beat of the bar before. */
const PUSH_AT = 3.25;
/** And holds to just before beat 2 of its own bar (measured in "Heart to Break"). */
const PUSHED_HOLD_PAST_DOWNBEAT = 1.75;

/**
 * A recipe's pushed sub bass (Casperaki Pop – Bubblegum, owner 2026-12-02, after "Heart to Break"; docs/70): one
 * note a bar on the chord's root in octave 1, pushed in a 16th after beat 4 of the bar before and held into beat 2,
 * then silent. The section's first bar starts on its downbeat; its last bar pushes nothing (the next section is its own).
 */
function pushedBass(segment: Segment): FamilyPattern {
  const rootOf = (barIdx: number) => {
    const chord = segment.bars[barIdx]!.chords[0];
    if (!chord) throw new Error(`pushedBass: segment "${segment.name}" bar ${barIdx} has no chords`);
    return MidiNoteSchema.parse(PUSHED_BASS_LOW + mod12(parseChord(chord).root));
  };
  const bars: BarPattern[] = segment.bars.map(() => emptyBarPattern());
  if (bars.length === 0) return { bars };
  addNoteEvent(bars[0]!, 0, { type: 'note', note: rootOf(0), duration: PUSHED_HOLD_PAST_DOWNBEAT });
  for (let i = 0; i + 1 < bars.length; i++) {
    addNoteEvent(bars[i]!, PUSH_AT, { type: 'note', note: rootOf(i + 1), duration: BASS_BEATS_PER_LEGACY_BAR - PUSH_AT + PUSHED_HOLD_PAST_DOWNBEAT });
  }
  return { bars };
}

/**
 * Fits a bank note, already moved from its template root to the chord's root,
 * to the chord itself. Casperaki rule (owner, 2026-11-24), not in the legacy:
 * bank lines are written over C (major or minor, by the song's key), and the
 * legacy moved them to each chord's root only, so every minor chord in a major
 * song got a major third (C# over Am) and every bluesy line a flat seventh out
 * of the key (Eb over F in C major).
 * - A third becomes the chord's third (minor or major); on a suspended chord,
 *   its suspended note.
 * - A seventh becomes the chord's seventh; on a chord without one, the seventh
 *   that is in the key, or else the root an octave up.
 * - A fifth becomes the chord's fifth (diminished, perfect or augmented).
 * - Any other note outside both the chord and the key moves a semitone or two
 *   to the nearest note in the key (a chord tone first, then the lower one).
 * Roots, chord tones and passing notes in the key stay where they are.
 */
export function fitBassNote(pitch: number, chord: ParsedChord, keyPitchClasses: readonly number[]): number {
  const tones = new Set(chord.intervals.map(mod12));
  const inKey = (p: number) => keyPitchClasses.includes(mod12(p));
  const interval = mod12(pitch - chord.root);
  const to = (target: number) => pitch + (target - interval);
  if (interval === 3 || interval === 4) {
    const third = [3, 4, 5, 2].find((t) => tones.has(t));
    if (third !== undefined) return to(third);
  } else if (interval === 10 || interval === 11) {
    const seventh = [10, 11].find((t) => tones.has(t)) ?? [10, 11].find((t) => inKey(chord.root + t));
    return to(seventh ?? 12);
  } else if (interval >= 6 && interval <= 8) {
    const fifth = [7, 6, 8].find((t) => tones.has(t));
    if (fifth !== undefined) return to(fifth);
  }
  if (tones.has(interval) || inKey(pitch)) return pitch;
  for (const d of [1, 2]) {
    const near = [pitch - d, pitch + d].filter(inKey);
    const pick = near.find((p) => tones.has(mod12(p - chord.root))) ?? near[0];
    if (pick !== undefined) return pick;
  }
  throw new Error(`fitBassNote: no note of the key within two semitones of MIDI ${pitch} (chord ${chord.raw})`);
}

/**
 * A bass plays one note at a time: where several notes start on the same beat
 * (bank lines carry 1/16 grace notes stacked on a long note, and duplicates),
 * keep the longest (ties: the lowest). Casperaki data rule, not in the legacy.
 */
function oneNotePerBeat(bar: BarPattern): BarPattern {
  const notes: BarPattern['notes'] = {};
  for (const [beat, events] of Object.entries(bar.notes)) {
    if (!events) continue;
    if (events.length <= 1) {
      notes[beat as keyof typeof notes] = events;
      continue;
    }
    const best = [...events].sort((a, b) => {
      const da = (a as { duration?: number }).duration ?? 0;
      const db = (b as { duration?: number }).duration ?? 0;
      return db - da || Number((a as { note?: number }).note) - Number((b as { note?: number }).note);
    })[0]!;
    notes[beat as keyof typeof notes] = [best];
  }
  return { ...bar, notes };
}

/**
 * Each bar's own root in a bank line: the pitch class of the lowest note at
 * the bar's first hit. Half the Library lines walk their own chords (a bar on
 * C, a bar on A …); the legacy moved every note from C to the song chord, which
 * shifted those bars twice. Re-rooting each bar keeps one-chord lines exactly
 * as the legacy played them and makes walking lines follow the song's chords.
 */
function absoluteBarRoots(events: readonly { bar: number; beat: number; midi: number }[]): Map<number, number> {
  const first = new Map<number, { beat: number; midi: number }>();
  for (const e of events) {
    const cur = first.get(e.bar);
    if (!cur || e.beat < cur.beat || (e.beat === cur.beat && e.midi < cur.midi)) first.set(e.bar, { beat: e.beat, midi: e.midi });
  }
  return new Map([...first].map(([bar, f]) => [bar, ((f.midi % 12) + 12) % 12]));
}

/** E1: the lowest string of a (4-string) bass. */
const LOWEST_BASS_STRING = 28;
/** C1: the lowest note a sub bass plays. */
const SUB_BASS_FLOOR = 24;
/** Share of a line's notes below E1 above which the whole line goes up an octave. */
const LOW_SHARE_TO_LIFT_LINE = 0.15;

/** The bass line's notes on its template, each with the root it is moved from (C, or its bar's own root for bank lines). */
function templateNotes(selection: RealBassSelection): { midi: number; root: number }[] {
  if (selection.mode === 'absolute') {
    const barRoots = absoluteBarRoots(selection.events);
    return selection.events.map((e) => ({ midi: e.midi, root: barRoots.get(e.bar)! }));
  }
  const base = (selection.rootMidiOctave + 1) * 12;
  return selection.pattern.filter(([position]) => position >= 0).map(([, , offset]) => ({ midi: base + offset, root: 0 }));
}

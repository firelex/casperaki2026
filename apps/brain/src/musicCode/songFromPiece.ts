// A music program's notes as a Casperaki song ("Make song", docs/music-code-studio.md; casperaki64 docs/music-code.md
// section 5.2). The program ran once in the page's Web Worker and sent its MusicPiece; this turns it into a normal
// song: its sections, a track for each loop's sound, one Drums track on one kit, plain notes with their velocities.
//
// What a song cannot hold is never dropped quietly: every loss is a line of the report the child sees, and anything
// that would make the song wrong as a whole (two drum kits, a metre songs do not have) is refused with a sentence.
import { DRUM_SOUNDS_DETAIL, drumKit, emptySong, instrumentDefinitionFromCatalog, LANE_BASE_NAMES, tonicChord, type InstrumentFamily } from '@casperaki/arrangement';
import { beatKey } from '@casperaki/song-edit';
import {
  FOUR_FOUR,
  genreLabel,
  MUSIC_PROGRAM_GENERATOR,
  MUSIC_PROGRAM_PARAM,
  parseSong,
  pulsesPerBar,
  sectionTypeOfName,
  type InstrumentDefinition,
  type MusicProgramParams,
  type Song,
  type TimeSignature,
} from '@casperaki/song-schema';
import { TICKS_PER_BEAT, type MusicPiece } from '@casperaki/song-script';

import { studioLibrary } from './studioSounds.js';

/** A piece the song cannot be made from; the message is for the child. */
export class MusicSongError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MusicSongError';
  }
}

/** What the song holds of the program, and what it could not keep. */
export interface MusicSongReport {
  readonly kept: readonly string[];
  readonly lost: readonly string[];
}

export interface MusicSongOptions {
  /** The song's style (a genre): its mix, and its drum kit when the program names none. */
  readonly style: string;
  /** The song's key, as the Make song panel gives it ("C", "Am"). */
  readonly key: string;
  /** The program's text, kept in the song so it can be made again. */
  readonly code: string;
}

/** The music library's drum names -> the General MIDI notes song drums are written as (the engine's kit lanes). */
export const DRUM_NOTES: Readonly<Record<string, number>> = {
  kick: 36, kick2: 35, snare: 38, snare2: 40, clap: 39, snap: 31, hat: 42, hat2: 44, openhat: 46, ride: 51,
  crash: 49, crash2: 57, shaker: 70, tom1: 50, tom2: 47, tom3: 43,
};

/** Song drums sit on the engines' fine grid: 48 steps a beat (20 ticks of the music library's 960). */
const DRUM_STEP_TICKS = TICKS_PER_BEAT / 48;
/** Velocity of a note at volume 1 (an accent, 1.4, is 127 at most). */
const FULL_VELOCITY = 100;
/** A section of the song when the program has no arrangement: 8 bars, as an empty song's. */
const PART_BARS = 8;
const DRUMS = LANE_BASE_NAMES.drums;

const q = (s: string) => `'${s}'`;
const list = (xs: readonly string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function metreOf(beatsPerBar: number): TimeSignature {
  if (beatsPerBar === 4) return FOUR_FOUR;
  if (beatsPerBar === 3) return '3/4';
  throw new MusicSongError(`a Casperaki song has 4 or 3 beats a bar, and this program has ${beatsPerBar} (beats_per_bar(${beatsPerBar})); use beats_per_bar(4) or beats_per_bar(3)`);
}

interface SongSection {
  readonly name: string;
  readonly start: number; // first bar (from 1)
  readonly bars: number;
}

/** The song's sections: the arrangement's (names made unique), else parts of 8 bars. */
function sectionsOf(piece: MusicPiece, kept: string[], lost: string[]): SongSection[] {
  const out: SongSection[] = [];
  if (piece.arrangement) {
    if (piece.arrangement.repeat) lost.push(`the arrangement goes round (repeat = true): the song plays it once, ${plural(piece.bars, 'bar', 'bars')}`);
    const used = new Set<string>();
    let start = 1;
    for (const s of piece.arrangement.sections) {
      let name = s.name.trim();
      if (name === '') throw new MusicSongError('a section of the arrangement has no name; give every section one, as in { "intro", 8, { "drums" } }');
      if (used.has(name)) {
        let n = 2;
        while (used.has(`${name} ${n}`)) n++;
        kept.push(`the arrangement has two sections called ${q(name)}: the second is ${q(`${name} ${n}`)} in the song (a song's sections each have their own name)`);
        name = `${name} ${n}`;
      }
      used.add(name);
      out.push({ name, start, bars: s.bars });
      start += s.bars;
    }
    kept.push(`sections from the arrangement: ${out.map((s) => `${s.name} (${s.bars})`).join(', ')}`);
    return out;
  }
  for (let start = 1, n = 1; start <= piece.bars; start += PART_BARS, n++) {
    out.push({ name: `part${n}`, start, bars: Math.min(PART_BARS, piece.bars - start + 1) });
  }
  kept.push(`the program has no arrangement: ${plural(piece.bars, 'bar', 'bars')}, in sections of up to ${PART_BARS} bars (${out.map((s) => s.name).join(', ')})`);
  return out;
}

interface Track {
  readonly name: string;
  readonly family: InstrumentFamily | 'drums';
  readonly definition: InstrumentDefinition;
}

/** Loudness of a note as a MIDI velocity. */
function velocityOf(volume: number): number {
  return Math.max(1, Math.min(127, Math.round(volume * FULL_VELOCITY)));
}

export function songFromPiece(piece: MusicPiece, o: MusicSongOptions): { song: Song; report: MusicSongReport } {
  const kept: string[] = [];
  const lost: string[] = [];
  const ts = metreOf(piece.beatsPerBar);
  const per = piece.beatsPerBar;
  const barTicks = per * TICKS_PER_BEAT;
  const lib = studioLibrary();
  // The tempo as the song keeps it: to the hundredth (16.16 numbers hold 124.5 as 124.49999).
  const bpm = Math.round(piece.bpm * 100) / 100;
  kept.push(piece.tempoUnset ? `tempo ${bpm}: the program sets none, and the music library plays at ${bpm} then` : `tempo ${bpm}`);
  if (ts !== FOUR_FOUR) kept.push(`${per} beats a bar (a ${ts} song)`);
  const sections = sectionsOf(piece, kept, lost);
  const total = sections.reduce((n, s) => n + s.bars, 0);
  if (total !== piece.bars) throw new Error(`songFromPiece: the sections add up to ${total} bars, the piece has ${piece.bars}`);
  const sectionAt = (bar: number) => sections.find((s) => bar >= s.start && bar < s.start + s.bars);

  // Tracks: one for each loop and sound it plays notes with, named as the engine routes them (Bass, Keys, Keys 2 ...).
  const tracks = new Map<string, Track>(); // `${loop}\n${sound}` -> track
  const taken = new Set<string>();
  const trackOrder: string[] = [];
  const laneName = (family: InstrumentFamily) => {
    const base = LANE_BASE_NAMES[family];
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
  };
  for (const n of piece.notes) {
    if (n.kind !== 'note') continue;
    const k = `${n.loop}\n${n.sound}`;
    if (tracks.has(k)) continue;
    const hit = lib.byName.get(n.sound);
    if (!hit) throw new MusicSongError(`the studio has no sound called ${q(n.sound)} (loop ${q(n.loop)})`);
    const name = laneName(hit.family);
    taken.add(name);
    trackOrder.push(name);
    tracks.set(k, { name, family: hit.family, definition: instrumentDefinitionFromCatalog(name, hit.entry) });
    const how = n.asked.startsWith('studio.') ? n.sound : `${n.asked}, which in the studio is ${n.sound}`;
    kept.push(`loop ${q(n.loop)} is the track ${name}: ${how}`);
  }

  // Drums: every drum loop on the one Drums track, with one kit.
  const drumNotes = piece.notes.filter((n) => n.kind === 'drum');
  let drumsDefinition: InstrumentDefinition | undefined;
  if (drumNotes.length > 0) {
    const kitsByLoop = new Map<string, Set<string>>();
    for (const n of drumNotes) {
      if (n.kit === null) continue;
      (kitsByLoop.get(n.kit) ?? kitsByLoop.set(n.kit, new Set()).get(n.kit)!).add(n.loop);
    }
    if (kitsByLoop.size > 1) {
      const asks = [...kitsByLoop.entries()].map(([kit, loops]) => `studio.kit.${kit} (${list([...loops].map(q))})`);
      throw new MusicSongError(`a song plays one drum kit, but the loops ask for ${list(asks)}: give every drum loop the same kit`);
    }
    const drumLoops = [...new Set(drumNotes.map((n) => n.loop))];
    const kitName = kitsByLoop.size === 1 ? [...kitsByLoop.keys()][0]! : undefined;
    let sounds: Readonly<Record<string, string>> | undefined;
    let kickGenre = o.style;
    if (kitName !== undefined) {
      const kit = lib.kits.get(kitName);
      if (!kit) throw new MusicSongError(`the studio has no drum kit called ${q(kitName)}`);
      sounds = kit.sounds;
      kickGenre = kit.kit;
      const without = drumLoops.filter((l) => !kitsByLoop.get(kitName)!.has(l));
      kept.push(`the drums (${list(drumLoops.map(q))}) are the track ${DRUMS}, on the kit studio.kit.${kitName}`);
      if (without.length > 0) kept.push(`${list(without.map(q))} ${without.length === 1 ? 'names' : 'name'} no kit, so ${without.length === 1 ? 'it plays' : 'they play'} the song's one kit too`);
    } else {
      kept.push(`the drums (${list(drumLoops.map(q))}) are the track ${DRUMS}, on the kit of the song's style, ${genreLabel(o.style)}`);
    }
    const kick = drumKit(kickGenre).find((s) => s.role === 'bassDrum1')?.entry;
    if (!kick) throw new Error(`songFromPiece: the ${kickGenre} kit has no kick drum`);
    const def = instrumentDefinitionFromCatalog(DRUMS, kick);
    drumsDefinition = sounds ? { ...def, details: { [DRUM_SOUNDS_DETAIL]: { ...sounds } } } : def;
    trackOrder.unshift(DRUMS);
    const loud = [...new Set(drumNotes.filter((n) => n.volume !== 1).map((n) => n.loop))];
    if (loud.length > 0) {
      lost.push(`how loud the drums are (volume, accents, fades) in ${list(loud.map(q))}: song drums are on or off, every hit as loud as the style plays it`);
    }
  }

  // The notes, bar by bar.
  type Event = { type: 'note'; note: number; duration?: number; velocity?: number };
  const bars = new Map<string, Map<number, Map<string, Event[]>>>(); // track -> bar -> beat key -> events
  const put = (track: string, bar: number, key: string, ev: Event) => {
    const t = bars.get(track) ?? bars.set(track, new Map()).get(track)!;
    const b = t.get(bar) ?? t.set(bar, new Map()).get(bar)!;
    (b.get(key) ?? b.set(key, []).get(key)!).push(ev);
  };
  const songEnd = piece.bars * barTicks;
  let afterEnd = 0;
  let cut = 0;
  let moved = 0;
  let doubled = 0;
  const drumSeen = new Set<string>();
  for (const n of piece.notes) {
    if (n.bar > piece.bars) {
      afterEnd++;
      continue;
    }
    const at = (n.bar - 1) * barTicks + n.tick;
    if (n.kind === 'drum') {
      const pitch = DRUM_NOTES[n.sound];
      if (pitch === undefined) throw new Error(`songFromPiece: the drum ${n.sound} has no note`);
      const step = Math.round(n.tick / DRUM_STEP_TICKS);
      if (step * DRUM_STEP_TICKS !== n.tick) moved++;
      // A step rounded to the end of its bar belongs to the next bar's first step.
      const global = (n.bar - 1) * barTicks + step * DRUM_STEP_TICKS;
      if (global >= songEnd) {
        afterEnd++;
        continue;
      }
      const bar = Math.floor(global / barTicks) + 1;
      const key = beatKey(((global % barTicks) / DRUM_STEP_TICKS) / 48);
      const id = `${bar}|${key}|${pitch}`;
      if (drumSeen.has(id)) {
        doubled++;
        continue;
      }
      drumSeen.add(id);
      put(DRUMS, bar, key, { type: 'note', note: pitch });
      continue;
    }
    const track = tracks.get(`${n.loop}\n${n.sound}`)!;
    let length = n.length;
    if (at + length > songEnd) {
      length = songEnd - at;
      cut++;
    }
    put(track.name, n.bar, beatKey(n.tick / TICKS_PER_BEAT), { type: 'note', note: n.pitch!, duration: length / TICKS_PER_BEAT, velocity: velocityOf(n.volume) });
  }
  if (tracks.size > 0) kept.push(`notes with their loudness: volume 1 is velocity ${FULL_VELOCITY}, an accent ${Math.min(127, Math.round(1.4 * FULL_VELOCITY))}, fades step by step`);
  if (afterEnd > 0) lost.push(`${plural(afterEnd, 'note', 'notes')} after the end of the song (bar ${piece.bars + 1} on)`);
  if (cut > 0) lost.push(`${plural(cut, 'note', 'notes')} still sounding at the end of the song ${cut === 1 ? 'was' : 'were'} cut short there`);
  if (moved > 0) lost.push(`${plural(moved, 'drum hit', 'drum hits')} between the steps of the song's drum grid (48 a beat, as swing or quintuplets make them) moved to the nearest step`);
  if (doubled > 0) lost.push(`${plural(doubled, 'drum hit', 'drum hits')} at the same moment as the same drum of another loop ${doubled === 1 ? 'plays' : 'play'} once`);

  // Settings a song does not keep, per loop.
  const settingWords: [keyof MusicPiece['settings'][number], string][] = [
    ['attack', 'attack'], ['release', 'release'], ['pan', 'pan'], ['cutoff', 'cutoff'], ['reverb', 'reverb'], ['echo', 'echo'], ['chorus', 'chorus'], ['echoTime', 'echo_time'],
  ];
  const usedByLoop = new Map<string, Set<string>>();
  for (const n of piece.notes) {
    const s = piece.settings[n.settings];
    if (!s) throw new Error(`songFromPiece: a note names settings ${n.settings}, which the piece does not have`);
    for (const [k, word] of settingWords) {
      if (s[k] !== null) (usedByLoop.get(n.loop) ?? usedByLoop.set(n.loop, new Set()).get(n.loop)!).add(word);
    }
  }
  for (const [loop, used] of usedByLoop) {
    const envelope = ['attack', 'release'].filter((w) => used.has(w));
    const mix = ['pan', 'reverb', 'echo', 'chorus', 'echo_time'].filter((w) => used.has(w));
    if (envelope.length > 0) lost.push(`${list(envelope)} in loop ${q(loop)}: a song plays every note with its instrument's own start and fade`);
    if (mix.length > 0) lost.push(`${list(mix)} in loop ${q(loop)}: a song made from a program starts with its style's mix (Pro mode changes the mix by hand)`);
    if (used.has('cutoff')) lost.push(`cutoff in loop ${q(loop)}: a song has no filter of its own on a track`);
  }
  for (const r of piece.reports) lost.push(`the music library reported: ${r}`);
  if (piece.drawsPictures) lost.push('the pictures (_draw and _update): a song keeps only the music');

  // The song.
  const base = emptySong({ genre: o.style, key: o.key, bpm, seed: piece.seed, timeSignature: ts });
  // Every bar holds the key's own chord on every pulse: the engine plays a track's notes only over chords (with none,
  // building the mix fails), though notes it is given as plain notes sound exactly as written, whatever the chord.
  const tonic = tonicChord(o.key);
  const barChords = Array.from({ length: pulsesPerBar(ts) }, () => tonic);
  kept.push(`chords: the program has none, so every bar holds the key's own chord (${tonic}); the notes play exactly as written, and the chord tools (change chords, new pattern) see only that chord`);
  const definitions = new Map<string, InstrumentDefinition>();
  if (drumsDefinition) definitions.set(DRUMS, drumsDefinition);
  for (const t of tracks.values()) definitions.set(t.name, t.definition);
  if (definitions.size === 0) throw new MusicSongError('the program played no notes in the song, so there is nothing to make a song of (are its loops silent in every section?)');
  const arrangement: Song['arrangement'] = {};
  for (const sec of sections) {
    const instruments: Record<string, boolean> = {};
    const overrides: Record<string, { bars: { notes: Record<string, Event[]> }[] }> = {};
    for (const track of definitions.keys()) {
      const byBar = bars.get(track);
      const secBars = Array.from({ length: sec.bars }, (_, i) => {
        const b = byBar?.get(sec.start + i);
        return { notes: b ? Object.fromEntries(b) : {} };
      });
      const plays = secBars.some((b) => Object.keys(b.notes).length > 0);
      instruments[track] = plays;
      if (plays) overrides[track] = { bars: secBars };
    }
    arrangement[sec.name] = { instruments, overrides, fills: {}, mutes: {}, signalProcessors: {}, transitions: {} } as Song['arrangement'][string];
  }
  const program: MusicProgramParams = { code: o.code, seed: piece.seed, bars: piece.bars };
  const baseParams = base.generator!.params as Record<string, unknown>;
  const song = parseSong({
    ...base,
    songStructure: sections.map((s) => ({ name: s.name, type: sectionTypeOfName(s.name) ?? 'part', bars: Array.from({ length: s.bars }, () => ({ chords: [...barChords] })) })),
    arrangement,
    instrumentDefinitions: [...definitions.values()],
    trackOrder: trackOrder.filter((t) => definitions.has(t)),
    generator: { name: MUSIC_PROGRAM_GENERATOR, seed: piece.seed, params: { ...baseParams, params: { [MUSIC_PROGRAM_PARAM]: program } } },
  });
  return { song, report: { kept, lost } };
}

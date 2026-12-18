// Measuring a genre's melody profile from its real songs (melody-profile.ts). Run by scripts/melody-profile/build-
// profile.ts into data/vocals/profiles/<genre>.json; never at generation time (the generator reads the file).

import { parseChord } from '@casperaki/music-theory';

import { TYPE_TO_SEGMENT, type Precedent } from '../precedents.js';
import { LEGACY_INDEX_TO_MIDI } from '../range.js';
import { SUNG_TYPES, type SungType } from './habits.js';
import { lineEndings, notesByLine, precedentNotes, type MelodyNote } from './measure.js';
import { ENDING_ROLES, MelodyProfileSchema, type ChordFunction, type EndingRole, type MelodyProfile, type TypeProfileData } from './melody-profile.js';
import { barCell, cellKey, profileBank, cellWindows, chordFunction, endingRole, formOf, JUMP_AFTERS, JUMP_PLACES, jumpMeasures, pitchMeasures, shapeMeasures } from './profile-rules.js';

const EPS = 1e-6;
const LINE_BEATS = 8;
const PICKUP_BEATS = 1;
const HELD_BEATS = 1.5;
const BREATH = 0.5;
/** Bar rhythms sung this often are the bank's common ones; this often, a song may draw them. */
const COMMON_CELL = 10;
const SONG_CELL = 3;
/** A pattern is in the cell library when this many different songs sing it. */
const CELL_SONGS = 2;
/** Lifts (semitones) up to this are level or lower; from HIGH_LIFT they are high. */
const LEVEL_LIFT = 1;
const HIGH_LIFT = 7;
const SIXTEENTH_SHARE = 0.01;

const meanSd = (xs: readonly number[]) => {
  if (xs.length === 0) throw new Error('profile: no values to measure');
  const mean = xs.reduce((a, x) => a + x, 0) / xs.length;
  return { mean, sd: Math.max(0.05, Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / xs.length)) };
};

/** A precedent's notes with its lead-in (a lead-in note starts before 0). */
function withLeadIn(p: Precedent): MelodyNote[] {
  const from = p.properties.start * 4;
  return Object.entries(p.melody)
    .map(([beat, [n]]) => ({ start: Number.parseFloat(beat) - from, duration: n!.duration, midi: n!.midi + LEGACY_INDEX_TO_MIDI }))
    .filter((n) => n.start >= -PICKUP_BEATS - EPS && n.start < (p.properties.end - p.properties.start) * 4)
    .sort((a, b) => a.start - b.start);
}

const chordAtOf = (p: Precedent) => (beat: number): string | undefined => p.chords[`${(Math.floor(beat + EPS) + p.properties.start * 4).toFixed(1)}`]?.chord;
const titleOf = (p: Precedent) => p.properties.source.title ?? p.properties.name ?? String(p.id);
const typeOf = (p: Precedent): SungType | undefined => TYPE_TO_SEGMENT[p.properties.type ?? ''] as SungType | undefined;

function measureType(bank: readonly Precedent[], type: SungType, tonic: number): TypeProfileData {
  const own = bank.filter((p) => typeOf(p) === type);
  if (own.length === 0) throw new Error(`profile: the bank has no ${type}`);
  const targets = own.map((p) => shapeMeasures(precedentNotes(p).notes, precedentNotes(p).bars));
  const counts: number[] = [];
  let moves = 0;
  let huge = 0;
  let across = 0;
  let acrossBig = 0;
  const places = { start: 0, mid: 0, end: 0 };
  const afters = { stepBack: 0, leapBack: 0, same: 0, onward: 0, none: 0 };
  const forms: ({ from: number; whole: boolean } | null)[][] = [];
  const lineLengths: number[] = [];
  const endings: { last: Partial<Record<ChordFunction, Partial<Record<EndingRole, number>>>>; other: Partial<Record<ChordFunction, Partial<Record<EndingRole, number>>>> } = { last: {}, other: {} };
  for (const p of own) {
    const { notes, bars } = precedentNotes(p);
    const m = jumpMeasures(notes, bars);
    counts.push((m.jumps * 8) / bars);
    moves += m.moves;
    huge += m.huge;
    across += m.across;
    acrossBig += m.acrossBig;
    for (const k of JUMP_PLACES) places[k] += m.places[k];
    for (const k of JUMP_AFTERS) afters[k] += m.afters[k];
    for (let g = 0; g + 8 <= bars; g += 8) forms.push(formOf(notes, g / 2).map((x) => x ?? null));
    const lines = notesByLine(notes, bars).filter((l) => l.length > 0);
    const perLine = Math.round(lines.reduce((a, l) => a + l.length, 0) / lines.length);
    if (perLine >= 5 && perLine <= 10) lineLengths.push(perLine);
    const chordAt = chordAtOf(p);
    const ends = lineEndings(notes, bars);
    ends.forEach(({ note }, i) => {
      const symbol = chordAt(note.start);
      if (!symbol) return;
      const row = ((endings[i === ends.length - 1 ? 'last' : 'other'][chordFunction(symbol, tonic)] ??= {}));
      const role = endingRole(note.midi, symbol);
      row[role] = (row[role] ?? 0) + 1;
    });
  }
  const total = places.start + places.mid + places.end;
  if (total === 0) throw new Error(`profile: the bank's ${type} sections have no jumps`);
  return {
    targets,
    jumps: {
      jumps: { mean: meanSd(counts).mean, sd: Math.max(1, meanSd(counts).sd) },
      huge: huge / moves,
      acrossBig: across === 0 ? 0 : acrossBig / across,
      places: Object.fromEntries(JUMP_PLACES.map((k) => [k, places[k] / total])) as Record<'start' | 'mid' | 'end', number>,
      afters: Object.fromEntries(JUMP_AFTERS.map((k) => [k, afters[k] / total])) as Record<(typeof JUMP_AFTERS)[number], number>,
    },
    forms,
    lineLengths,
    endings: endings as TypeProfileData['endings'],
  };
}

/** The bank with every song that has chorus sections and no verse given each chorus again as a verse (its id marked). */
function withLoneTunesAsVerses(bank: readonly Precedent[]): Precedent[] {
  const typesOf = new Map<string, Set<string | undefined>>();
  for (const p of bank) (typesOf.get(titleOf(p)) ?? typesOf.set(titleOf(p), new Set()).get(titleOf(p))!).add(typeOf(p));
  const lone = (p: Precedent) => typeOf(p) === 'chorus' && !typesOf.get(titleOf(p))!.has('verse');
  return [...bank, ...bank.filter(lone).map((p) => ({ ...p, id: `${String(p.id)}~verse`, properties: { ...p.properties, type: 'Verse' } }))];
}

/** A genre's profile, measured from its banks merged (profileBank; in C: every entry's key); `style` is the genre's own
 *  melody style (null: the standard Catchy hook). */
export function buildProfile(genre: string, banks: readonly string[], style: string | null): MelodyProfile {
  if (style === '') throw new Error('profile: no melody style named');
  const bankId = banks.join(' + ');
  const bank = profileBank(banks);
  // Children (Task 7 review ruling): a nursery song with one tune only (transcribed as a lone Chorus) is sung as verses in
  // the app (structure/genre-forms.ts childrenTuneAsVerses), so its tune is measured as a verse too: in the verse's
  // section measures only (the lifts and the whole-bank habits count each section once).
  const verseBank = genre === 'children' ? withLoneTunesAsVerses(bank) : bank;
  if (bank.some((p) => p.properties.key !== undefined && p.properties.key !== 'C')) throw new Error(`profile: the bank ${bankId} is not all in C`);
  const tonic = parseChord('C').root;

  // Lifts: each song's first chorus over its first verse (average pitch).
  const first = new Map<string, Partial<Record<SungType, Precedent>>>();
  for (const p of bank) {
    const t = typeOf(p);
    if (t) (first.get(titleOf(p)) ?? first.set(titleOf(p), {}).get(titleOf(p))!)[t] ??= p;
  }
  const mean = (p: Precedent) => {
    const ns = precedentNotes(p).notes;
    return ns.reduce((a, n) => a + n.midi, 0) / ns.length;
  };
  const lifts = [...first.values()].filter((s) => s.verse && s.chorus).map((s) => mean(s.chorus!) - mean(s.verse!));
  if (lifts.length === 0) throw new Error(`profile: no song of ${bankId} has a verse and a chorus`);
  const share = (f: (x: number) => boolean) => lifts.filter(f).length / lifts.length;

  // Rhythm and pitch habits over every section.
  let lines = 0;
  let pickups = 0;
  let held = 0;
  let heldOn = 0;
  let notesAll = 0;
  let sixteenths = 0;
  const cells = new Map<string, number>();
  let bars = 0;
  const strong: number[] = [];
  const step: number[] = [];
  const third: number[] = [];
  for (const p of bank) {
    const notes = withLeadIn(p);
    const length = p.properties.end - p.properties.start;
    for (let line = 1; line * 2 < length; line++) {
      const at = line * LINE_BEATS;
      const f = notes.find((n) => n.start >= at - PICKUP_BEATS - EPS);
      if (!f || f.start >= at + LINE_BEATS - EPS) continue;
      lines++;
      if (f.start < at - EPS) pickups++;
    }
    const own = notes.filter((n) => n.start >= 0);
    notesAll += own.length;
    sixteenths += own.filter((n) => n.duration <= 0.25 + EPS).length;
    own.forEach((n, i) => {
      if (n.duration < HELD_BEATS - EPS) return;
      const next = own[i + 1];
      held++;
      if (next && Math.floor((next.start + PICKUP_BEATS) / LINE_BEATS) === Math.floor((n.start + PICKUP_BEATS) / LINE_BEATS) && next.start - (n.start + n.duration) < BREATH) heldOn++;
    });
    for (let b = 0; b < length; b++) {
      const cell = barCell(own, b);
      if (!cell) continue;
      bars++;
      cells.set(cell, (cells.get(cell) ?? 0) + 1);
    }
    const m = pitchMeasures(own, chordAtOf(p));
    if (m.strongChordTone !== undefined) strong.push(m.strongChordTone);
    if (m.step !== undefined) step.push(m.step);
    if (m.third !== undefined) third.push(m.third);
  }
  const notesOf = (cell: string) => cell.split(' ').map((note) => {
    const [s, d] = note.split(':').map(Number) as [number, number];
    return `${Math.round(s * 4)}:${Math.round(d * 4)}`;
  });
  const commonCellNotes = [...new Set([...cells].filter(([, n]) => n >= COMMON_CELL).flatMap(([c]) => notesOf(c)))].sort();
  const songCellPool = [...cells].filter(([, n]) => n >= SONG_CELL).sort((a, b) => (a[0] < b[0] ? -1 : 1));

  // Cells: four-note patterns two or more songs share, and how much of a song's melody they make (the song itself left
  // out of the library it is measured against).
  const songsOf = new Map<string, Set<string>>();
  const windowsOf = bank.map((p) => ({ song: titleOf(p), windows: cellWindows(precedentNotes(p).notes, precedentNotes(p).bars) }));
  for (const { song, windows } of windowsOf) for (const w of windows) (songsOf.get(w) ?? songsOf.set(w, new Set()).get(w)!).add(song);
  const library = [...songsOf].filter(([, s]) => s.size >= CELL_SONGS).sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1));
  const libraryShares = windowsOf.filter((x) => x.windows.length > 0).map(({ song, windows }) => windows.filter((w) => { const s = songsOf.get(w)!; return s.size - (s.has(song) ? 1 : 0) >= CELL_SONGS - 1 && [...s].some((x) => x !== song); }).length / windows.length);

  const profile = {
    $description: `Melody profile of ${genre}, measured from the precedent banks "${bankId}" (its own melody style: ${style ?? 'the standard Catchy hook'}) by scripts/melody-profile/build-profile.ts (src/vocals/catchy/profile-build.ts). Do not edit by hand: run the script.`,
    genre,
    banks: [...banks],
    style,
    sixteenths: sixteenths / notesAll >= SIXTEENTH_SHARE,
    lifts: { levelOrLower: share((x) => x <= LEVEL_LIFT), up: share((x) => x > LEVEL_LIFT && x < HIGH_LIFT), high: share((x) => x >= HIGH_LIFT) },
    rhythm: { pickups: pickups / lines, midHolds: heldOn / held, commonCellNotes, songCellPool },
    pitch: { strongChordTone: meanSd(strong), step: meanSd(step), third: meanSd(third) },
    // A bank without a pre-chorus or a bridge (the nursery songs) leaves the type out; verse and chorus are needed.
    types: Object.fromEntries(SUNG_TYPES.filter((t) => t === 'verse' || t === 'chorus' || bank.some((p) => typeOf(p) === t)).map((t) => [t, measureType(t === 'verse' ? verseBank : bank, t, tonic)])),
    cells: {
      library: library.map(([key, s]) => {
        const [iv, du] = key.split('|');
        return { intervals: iv!.split(',').map(Number), durations: du!.split(',').map(Number), songs: s.size };
      }),
      libraryShare: meanSd(libraryShares),
    },
  };
  return MelodyProfileSchema.parse(profile);
}

export { cellKey, ENDING_ROLES };

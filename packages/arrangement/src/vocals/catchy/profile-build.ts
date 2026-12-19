// Measuring a genre's melody profile from its real songs (melody-profile.ts). Run by scripts/melody-profile/build-
// profile.ts into data/vocals/profiles/<genre>.json; never at generation time (the generator reads the file). The three-four
// and 6/8 profiles (metre-profile.ts) are measured the same way on their metre's bars and on the line their songs
// sing (buildMetreProfile, scripts/melody-profile/build-metre-profiles.ts).

import { parseChord } from '@casperaki/music-theory';
import { beatsPerBar, beatsPerPulse, lineBeats } from '@casperaki/song-schema';

import { TYPE_TO_SEGMENT, type Precedent } from '../precedents.js';
import { LEGACY_INDEX_TO_MIDI } from '../range.js';
import { SUNG_TYPES, type SungType } from './habits.js';
import { COMMON_TIME_GRID, lineEndingsOn, metreGrid, notesByLineOn, precedentNotesOn, type MelodyGrid, type MelodyNote } from './measure.js';
import { ENDING_ROLES, MelodyProfileSchema, MetreMelodyProfileSchema, type ChordFunction, type EndingRole, type MelodyProfile, type MetreMelodyProfile, type TypeProfileData } from './melody-profile.js';
import { METRE_PROFILES, metreProfileBank, type MetreProfileId } from './metre-profile.js';
import { barCellOn, cellKey, profileBank, cellWindowsOn, chordFunction, endingRole, formOfOn, JUMP_AFTERS, JUMP_PLACES, jumpMeasuresOn, pitchMeasuresOn, shapeMeasuresOn } from './profile-rules.js';

const EPS = 1e-6;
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

/** How a bank is measured: the grid of its bars and lines, how many lines make one line form (four in common time), and
 *  whether a pre-chorus or bridge whose sections sing no jump is measured without jumps (`jumps: null`; the metre banks'
 *  few songs: Say Something's one three-four bridge sings none) rather than an error (common time). */
interface Measuring {
  readonly grid: MelodyGrid;
  readonly formLines: number;
  readonly jumplessTypes: boolean;
}
const COMMON_TIME: Measuring = { grid: COMMON_TIME_GRID, formLines: 4, jumplessTypes: false };
type MeasuredType = Omit<TypeProfileData, 'jumps'> & { readonly jumps: TypeProfileData['jumps'] | null };

/** A precedent's notes with a lead-in of up to `lead` beats (a lead-in note starts before 0). */
function withLeadIn(grid: MelodyGrid, p: Precedent, lead: number): MelodyNote[] {
  const from = p.properties.start * grid.barBeats;
  return Object.entries(p.melody)
    .map(([beat, [n]]) => ({ start: Number.parseFloat(beat) - from, duration: n!.duration, midi: n!.midi + LEGACY_INDEX_TO_MIDI }))
    .filter((n) => n.start >= -lead - EPS && n.start < (p.properties.end - p.properties.start) * grid.barBeats)
    .sort((a, b) => a.start - b.start);
}

/** The chord under a beat: the bank keeps one chord a beat (common time) or a pulse (three-four and six-eight: grid.chordBeats). */
const chordAtOf = (grid: MelodyGrid, p: Precedent) => (beat: number): string | undefined =>
  p.chords[`${(Math.floor(beat / grid.chordBeats + EPS) * grid.chordBeats + p.properties.start * grid.barBeats).toFixed(1)}`]?.chord;
/** A section with no words (a piano solo, convert.py RHYTHM_ONLY): it teaches the rhythm habits only. */
const rhythmOnly = (p: Precedent) => p.properties['rhythmOnly'] === true;
const titleOf = (p: Precedent) => p.properties.source.title ?? p.properties.name ?? String(p.id);
const typeOf = (p: Precedent): SungType | undefined => TYPE_TO_SEGMENT[p.properties.type ?? ''] as SungType | undefined;

function measureType(bank: readonly Precedent[], type: SungType, tonic: number, { grid, formLines, jumplessTypes }: Measuring): MeasuredType {
  const own = bank.filter((p) => typeOf(p) === type);
  if (own.length === 0) throw new Error(`profile: the bank has no ${type}`);
  const targets = own.map((p) => shapeMeasuresOn(grid, precedentNotesOn(grid, p).notes, precedentNotesOn(grid, p).bars));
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
    const { notes, bars } = precedentNotesOn(grid, p);
    const m = jumpMeasuresOn(grid, notes, bars);
    counts.push((m.jumps * 8) / bars);
    moves += m.moves;
    huge += m.huge;
    across += m.across;
    acrossBig += m.acrossBig;
    for (const k of JUMP_PLACES) places[k] += m.places[k];
    for (const k of JUMP_AFTERS) afters[k] += m.afters[k];
    // Groups of formLines lines (8 bars in common time).
    const groupBars = (formLines * grid.lineBeats) / grid.barBeats;
    for (let g = 0; g + groupBars <= bars; g += groupBars) forms.push(formOfOn(grid, notes, (g * grid.barBeats) / grid.lineBeats, formLines).map((x) => x ?? null));
    const lines = notesByLineOn(grid, notes, bars).filter((l) => l.length > 0);
    const perLine = Math.round(lines.reduce((a, l) => a + l.length, 0) / lines.length);
    if (perLine >= 5 && perLine <= 10) lineLengths.push(perLine);
    const chordAt = chordAtOf(grid, p);
    const ends = lineEndingsOn(grid, notes, bars);
    ends.forEach(({ note }, i) => {
      const symbol = chordAt(note.start);
      if (!symbol) return;
      const row = ((endings[i === ends.length - 1 ? 'last' : 'other'][chordFunction(symbol, tonic)] ??= {}));
      const role = endingRole(note.midi, symbol);
      row[role] = (row[role] ?? 0) + 1;
    });
  }
  const total = places.start + places.mid + places.end;
  const jumpless = total === 0 && (type === 'preChorus' || type === 'bridge') && jumplessTypes;
  if (total === 0 && !jumpless) throw new Error(`profile: the bank's ${type} sections have no jumps`);
  return {
    targets,
    jumps: jumpless ? null : {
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

/** The measures of a merged bank (in C: every entry's key) on `m`'s grid: everything a profile holds but its names. */
function measureBank(bank: readonly Precedent[], verseBank: readonly Precedent[], bankId: string, m: Measuring) {
  const { grid } = m;
  if (bank.some((p) => p.properties.key !== undefined && p.properties.key !== 'C')) throw new Error(`profile: the bank ${bankId} is not all in C`);
  const tonic = parseChord('C').root;

  // Lifts: each song's first chorus over its first verse (average pitch).
  const first = new Map<string, Partial<Record<SungType, Precedent>>>();
  for (const p of bank) {
    const t = typeOf(p);
    if (t) (first.get(titleOf(p)) ?? first.set(titleOf(p), {}).get(titleOf(p))!)[t] ??= p;
  }
  const mean = (p: Precedent) => {
    const ns = precedentNotesOn(grid, p).notes;
    return ns.reduce((a, n) => a + n.midi, 0) / ns.length;
  };
  const lifts = [...first.values()].filter((s) => s.verse && s.chorus).map((s) => mean(s.chorus!) - mean(s.verse!));
  if (lifts.length === 0) throw new Error(`profile: no song of ${bankId} has a verse and a chorus`);
  const share = (f: (x: number) => boolean) => lifts.filter(f).length / lifts.length;

  // Rhythm habits over every section; pitch habits over the sung ones (a section without words teaches rhythm only).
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
    const notes = withLeadIn(grid, p, PICKUP_BEATS);
    const length = p.properties.end - p.properties.start;
    for (let line = 1; line * grid.lineBeats < length * grid.barBeats; line++) {
      const at = line * grid.lineBeats;
      const f = notes.find((n) => n.start >= at - PICKUP_BEATS - EPS);
      if (!f || f.start >= at + grid.lineBeats - EPS) continue;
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
      if (next && Math.floor((next.start + PICKUP_BEATS) / grid.lineBeats) === Math.floor((n.start + PICKUP_BEATS) / grid.lineBeats) && next.start - (n.start + n.duration) < BREATH) heldOn++;
    });
    for (let b = 0; b < length; b++) {
      const cell = barCellOn(grid, own, b);
      if (!cell) continue;
      bars++;
      cells.set(cell, (cells.get(cell) ?? 0) + 1);
    }
    if (rhythmOnly(p)) continue;
    const pm = pitchMeasuresOn(grid, own, chordAtOf(grid, p));
    if (pm.strongChordTone !== undefined) strong.push(pm.strongChordTone);
    if (pm.step !== undefined) step.push(pm.step);
    if (pm.third !== undefined) third.push(pm.third);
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
  const windowsOf = bank.filter((p) => !rhythmOnly(p)).map((p) => ({ song: titleOf(p), windows: cellWindowsOn(grid, precedentNotesOn(grid, p).notes, precedentNotesOn(grid, p).bars) }));
  for (const { song, windows } of windowsOf) for (const w of windows) (songsOf.get(w) ?? songsOf.set(w, new Set()).get(w)!).add(song);
  const library = [...songsOf].filter(([, s]) => s.size >= CELL_SONGS).sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1));
  const libraryShares = windowsOf.filter((x) => x.windows.length > 0).map(({ song, windows }) => windows.filter((w) => { const s = songsOf.get(w)!; return s.size - (s.has(song) ? 1 : 0) >= CELL_SONGS - 1 && [...s].some((x) => x !== song); }).length / windows.length);

  // A bank without a pre-chorus or a bridge (the nursery songs) leaves the type out; verse and chorus are needed.
  const sung = SUNG_TYPES.filter((t) => t === 'verse' || t === 'chorus' || bank.some((p) => typeOf(p) === t));
  const types = Object.fromEntries(sung.map((t) => [t, measureType(t === 'verse' ? verseBank : bank, t, tonic, m)]));
  const jumpless = sung.filter((t) => types[t]!.jumps === null);
  return {
    jumplessNotes: jumpless.map((t) => `${t}: its sections (${[...new Set(bank.filter((p) => typeOf(p) === t).map(titleOf))].join(', ')}) sing no jump of a fourth or more inside a line, so it has no jump measures (jumps: null)`),
    sixteenths: sixteenths / notesAll >= SIXTEENTH_SHARE,
    lifts: { levelOrLower: share((x) => x <= LEVEL_LIFT), up: share((x) => x > LEVEL_LIFT && x < HIGH_LIFT), high: share((x) => x >= HIGH_LIFT) },
    rhythm: { pickups: pickups / lines, midHolds: heldOn / held, commonCellNotes, songCellPool },
    pitch: { strongChordTone: meanSd(strong), step: meanSd(step), third: meanSd(third) },
    types,
    cells: {
      library: library.map(([key, s]) => {
        const [iv, du] = key.split('|');
        return { intervals: iv!.split(',').map(Number), durations: du!.split(',').map(Number), songs: s.size };
      }),
      libraryShare: meanSd(libraryShares),
    },
  };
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
  const profile = {
    $description: `Melody profile of ${genre}, measured from the precedent banks "${bankId}" (its own melody style: ${style ?? 'the standard Catchy hook'}) by scripts/melody-profile/build-profile.ts (src/vocals/catchy/profile-build.ts). Do not edit by hand: run the script.`,
    genre,
    banks: [...banks],
    style,
    ...(({ jumplessNotes: _never, ...measures }) => measures)(measureBank(bank, verseBank, bankId, COMMON_TIME)),
  };
  return MelodyProfileSchema.parse(profile);
}

// ---- three-four and six-eight ----

/** The 8-bar section samples a line form is measured in (convert.py: every section's first 8 bars). */
const SAMPLE_BARS = 8;

/**
 * The lengths (beats) of a sung section's lines, measured from where its phrases end: a line ends at the section's last
 * note, at a note followed by a breath (a rest of BREATH or more; the rest goes to the next line), or at a held note: one
 * of a pulse or longer, at least as long as the note before it and longer than the note after it, joined to the note
 * before it (a note after a rest starts a line), more than a bar after the last line end. A line runs from the last line
 * end (the section's first note, its pickup included) to its own end. A short note in the section's last beat is the
 * next section's pickup and is not measured.
 */
export function lineLengthsOf(notes: readonly MelodyNote[], bars: number, grid: MelodyGrid, pulse: number): number[] {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const last = sorted.at(-1);
  const ns = sorted.length > 1 && last && last.start >= bars * grid.barBeats - 1 - EPS && last.duration <= 1 + EPS ? sorted.slice(0, -1) : sorted;
  if (ns.length === 0) throw new Error('profile: a section without notes has no lines');
  const out: number[] = [];
  let from = ns[0]!.start;
  ns.forEach((n, i) => {
    const prev = ns[i - 1];
    const next = ns[i + 1];
    const end = n.start + n.duration;
    const joined = prev !== undefined && n.start - (prev.start + prev.duration) < BREATH - EPS;
    const ends =
      !next ||
      next.start - end >= BREATH - EPS ||
      (joined && n.duration >= pulse - EPS && n.duration >= prev.duration - EPS && n.duration > next.duration + EPS && end - from > grid.barBeats + EPS);
    if (!ends) return;
    out.push(end - from);
    from = end;
  });
  return out;
}

/** The metre profiles whose verses also measure a lone chorus as a verse (the children's songs, as buildProfile). */
const LONE_TUNES_AS_VERSES: ReadonlySet<MetreProfileId> = new Set(['children-3-4', 'children-6-8']);

/** A three-four or six-eight profile (metre-profile.ts METRE_PROFILES), measured from its metre banks merged: the phrases
 *  its songs sing (lineLengthsOf over the sung sections, recorded in `line`), then every common-time measure on the
 *  metre's bars and the plan's line (lineBeats: four bars of three-four, two of six-eight). The phrase measure finds
 *  sub-phrases, not lyric lines (review ruling 2026-12-19: it gives a median of 5 beats on common-time banks whose lines
 *  are 8, and in three-four it cuts the four-bar lines at their mid-line held note: My Bonnie, Lavender's Blue,
 *  Rock-a-bye, Silent Night, Clementine), so it never sets the line; the profile notes where the two differ. */
export function buildMetreProfile(id: MetreProfileId): MetreMelodyProfile {
  const source = METRE_PROFILES[id];
  if (!source) throw new Error(`profile: no metre profile "${String(id)}"`);
  const ts = source.timeSignature;
  const bankId = source.banks.join(' + ');
  const bank = metreProfileBank(source.banks);
  const barGrid = metreGrid(ts, 1);
  const measured = bank.filter((p) => !rhythmOnly(p)).flatMap((p) => lineLengthsOf(withLeadIn(barGrid, p, barGrid.barBeats), p.properties.end - p.properties.start, barGrid, beatsPerPulse(ts)));
  const sorted = [...measured].sort((a, b) => a - b);
  const medianBeats = sorted.length % 2 === 1 ? sorted[(sorted.length - 1) / 2]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2;
  const measuredBars = Math.max(1, Math.round(medianBeats / barGrid.barBeats));
  const lineBars = lineBeats(ts) / beatsPerBar(ts);
  const grid = metreGrid(ts, lineBars);
  const lineNote =
    measuredBars === lineBars
      ? `line: ${lineBars} bars (${grid.lineBeats} beats), the plan's line; the measured phrases agree (median ${medianBeats} beats)`
      : `line: ${lineBars} bars (${grid.lineBeats} beats), the plan's line (review ruling 2026-12-19); the measured phrases (median ${medianBeats} beats, ${measuredBars} bars) are sub-phrases inside these lines, cut at the held note in a line's middle, as the same measure gives 5 beats on common-time banks whose lines are 8`;
  const formLines = Math.min(4, Math.floor((SAMPLE_BARS * grid.barBeats) / grid.lineBeats));
  if (formLines < 2) throw new Error(`profile ${id}: lines of ${lineBars} bars leave fewer than two lines in an ${SAMPLE_BARS}-bar sample: no line form to measure`);
  const verseBank = LONE_TUNES_AS_VERSES.has(id) ? withLoneTunesAsVerses(bank) : bank;
  const profile = {
    $description: `Melody profile of the ${ts} songs "${id}", measured from the metre banks "${bankId}" (data/vocals/precedents/metre) by scripts/melody-profile/build-metre-profiles.ts (src/vocals/catchy/profile-build.ts buildMetreProfile). Do not edit by hand: run the script.`,
    genre: id,
    banks: [...source.banks],
    style: null,
    timeSignature: ts,
    line: { beats: meanSd(measured), medianBeats, measuredBars, bars: lineBars },
    ...(({ jumplessNotes, ...measures }) => ({ notes: [lineNote, ...jumplessNotes], ...measures }))(measureBank(bank, verseBank, bankId, { grid, formLines, jumplessTypes: true })),
  };
  return MetreMelodyProfileSchema.parse(profile);
}

export { cellKey, ENDING_ROLES };

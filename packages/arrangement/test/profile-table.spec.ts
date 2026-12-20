// The standing table per genre with a melody profile (docs/superpowers/specs/2026-12-08-melody-rules-distilled-design.md):
// its real songs against fresh songs of ours, after their words are written, measure by measure. Each row allows the
// gap measured when the profile came in (2026-12-08, 48 songs) plus a margin for the spread of 16 songs: a change that
// widens a gap fails here, whichever genre it was made for. A genre with a profile gets a row set below.

import { readdirSync } from 'node:fs';

import { parseChord } from '@casperaki/music-theory';
import type { Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { applyLyricsFirst, childrenTuneSyllables, freshGenerateParams, generatorParams, lyricsFirstParts, orchestrate } from '../src/index.js';
import { lineEndings, precedentNotes, type MelodyNote } from '../src/vocals/catchy/measure.js';
import { loadProfile, PROFILES_DIR, type MelodyProfile } from '../src/vocals/catchy/melody-profile.js';
import { bankSections, chordFunction, endingRole, formOf, jumpMeasures, pitchMeasures } from '../src/vocals/catchy/profile-rules.js';
import { keyOffsetFromC } from '../src/vocals/fit.js';

const SONGS = 16;
const LYRICS = [
  {
    chorus: ['If I could be boss for a day', "I'd tell everyone what to say", 'But I keep my mouth shut and smile', 'If I could be boss in some way'],
    verse: ['I was at the coffee shop', 'You were in the corner spot', 'I was trying not to stare', 'You were looking pretty hot', 'Then you looked up and you smiled', 'I felt like a little child', 'I just turned and walked away', "But I'm feeling kinda wild"],
  },
  {
    chorus: ['Dance with me under the summer moon', 'Hold me close and sing me a tune', 'Every night I am dreaming of you', 'Dance with me, my heart is in bloom'],
    verse: ['Saw you standing by the sea', 'Golden light on you and me', 'Every wave was calling out', 'Telling me where I should be', 'Now the stars are shining bright', 'Hold my hand and hold me tight', 'Never let this feeling go', 'We will dance into the night'],
  },
];

const TODDLER_WORDS = ['clap', 'your', 'hands', 'the', 'duck', 'says', 'quack', 'big', 'red', 'ball', 'jump', 'up', 'high', 'and', 'spin', 'round'];

interface Section {
  readonly song: number;
  readonly type: 'verse' | 'chorus';
  readonly bars: number;
  readonly notes: MelodyNote[];
  readonly chordAt: (beat: number) => string | undefined;
  readonly tonic: number;
}

function ourSections(genre: string): Section[] {
  const out: Section[] = [];
  const keys = ['C', 'D', 'E', 'F', 'G', 'A', 'Bb', 'Eb'];
  for (let i = 0; i < SONGS; i++) {
    const key = keys[i % keys.length]!;
    const base = orchestrate(freshGenerateParams({ genre, key, bpm: 110 + ((i * 7) % 25), seed: `profile-table-${i}`, timeSignature: '4/4' }));
    const set = LYRICS[i % LYRICS.length]!;
    // A children's song is written to its tune, one syllable a note (children-words.ts; Task 7): words of that many
    // syllables a line; the others take the adult lyrics above.
    const tunes = genre === 'children' ? childrenTuneSyllables(base) : undefined;
    const toddler = (n: number, k: number) => Array.from({ length: n }, (_, j) => TODDLER_WORDS[(k + j) % TODDLER_WORDS.length]!).join(' ');
    const song: Song = applyLyricsFirst(base, Object.fromEntries(lyricsFirstParts(generatorParams(base)).map((p, q) => [p.part, tunes ? tunes[p.type]!.map((n, k) => toddler(n, q + k)) : Array.from({ length: p.lines }, (_, k) => (p.type === 'chorus' ? set.chorus : set.verse)[k % (p.type === 'chorus' ? 4 : 8)]!)])));
    const seen = new Set<string>();
    // A children's song's lone tune is sung as verses (structure/genre-forms.ts childrenTuneAsVerses) but transcribed as a
    // Chorus in the real songs: measured as a chorus here, like with like.
    const loneTune = genre === 'children' && !song.songStructure.some((s) => s.name.startsWith('chorus'));
    for (const s of song.songStructure) {
      const named = s.name.replace(/[0-9]+$/u, '');
      const type = loneTune && named === 'verse' ? 'chorus' : named;
      if ((type !== 'verse' && type !== 'chorus') || seen.has(type)) continue;
      const bars = song.arrangement[s.name]?.overrides?.['Vocal']?.bars ?? [];
      const notes = bars.flatMap((b, j) => Object.entries(b.notes ?? {}).flatMap(([k, evs]) => (evs ?? []).filter((e) => e.type === 'vocalNote').map((e) => ({ start: j * 4 + Number.parseFloat(k), duration: (e as { duration: number }).duration, midi: (e as { note: number }).note })))).sort((a, b) => a.start - b.start);
      if (notes.length === 0) continue;
      seen.add(type);
      out.push({ song: i, type, bars: s.bars.length, notes, chordAt: (b) => { const bar = s.bars[Math.floor(b / 4)]; return bar ? bar.chords[Math.min(bar.chords.length - 1, Math.floor(b % 4))] : undefined; }, tonic: keyOffsetFromC(key) });
    }
  }
  return out;
}

function bankOf(profile: MelodyProfile): Section[] {
  let song = 0;
  const titles = new Map<string, number>();
  return (['verse', 'chorus'] as const).flatMap((type) =>
    bankSections(profile, type).map((p) => {
      const title = p.properties.source.title ?? p.properties.name ?? String(p.id);
      if (!titles.has(title)) titles.set(title, song++);
      const { notes, bars } = precedentNotes(p);
      return { song: titles.get(title)!, type, bars, notes, chordAt: (b: number) => p.chords[`${(Math.floor(b + 1e-6) + p.properties.start * 4).toFixed(1)}`]?.chord, tonic: parseChord('C').root };
    }),
  );
}

const mean = (xs: readonly number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;

/** The table's measures of a set of sections. */
function measures(secs: readonly Section[]): Record<string, number> {
  const notes = secs.flatMap((s) => s.notes.filter((n) => n.start >= 0));
  const share = (f: (n: MelodyNote) => boolean) => notes.filter(f).length / notes.length;
  const lines = secs.flatMap((s) => Array.from({ length: Math.floor(s.bars / 2) - 1 }, (_, k) => {
    const at = (k + 1) * 8;
    const first = s.notes.find((n) => n.start >= at - 1);
    return first && first.start < at + 8 ? first.start < at : undefined;
  })).filter((x): x is boolean => x !== undefined);
  const pitch = secs.map((s) => pitchMeasures(s.notes, s.chordAt));
  const jumps = secs.map((s) => jumpMeasures(s.notes, s.bars));
  const jumped = jumps.reduce((a, m) => a + m.jumps, 0);
  const choruses = secs.filter((s) => s.type === 'chorus' && s.bars >= 8);
  const cells = (s: Section) => new Set(Array.from({ length: s.bars }, (_, b) => s.notes.filter((n) => n.start >= b * 4 && n.start < b * 4 + 4).map((n) => `${n.start - b * 4}:${n.duration}`).join(' ')).filter(Boolean));
  const pairs: number[] = [];
  for (let i = 0; i < choruses.length; i++) for (let j = i + 1; j < choruses.length; j++) {
    if (choruses[i]!.song === choruses[j]!.song) continue;
    const a = cells(choruses[i]!);
    const b = cells(choruses[j]!);
    pairs.push([...a].filter((x) => b.has(x)).length / new Set([...a, ...b]).size);
  }
  const ends = secs.flatMap((s) => lineEndings(s.notes, s.bars).flatMap(({ note }) => {
    const chord = s.chordAt(note.start);
    return chord ? [{ fn: chordFunction(chord, s.tonic), role: endingRole(note.midi, chord) }] : [];
  }));
  return {
    pickups: mean(lines.map(Number)),
    sixteenths: share((n) => n.duration <= 0.25),
    quarters: share((n) => n.duration === 1),
    strongChordTones: mean(pitch.flatMap((m) => (m.strongChordTone === undefined ? [] : [m.strongChordTone]))),
    steps: mean(pitch.flatMap((m) => (m.step === undefined ? [] : [m.step]))),
    onwardAfterJump: jumps.reduce((a, m) => a + m.afters.onward, 0) / Math.max(1, jumped),
    hugeMoves: jumps.reduce((a, m) => a + m.huge, 0) / jumps.reduce((a, m) => a + m.moves, 0),
    chorusRepeats: mean(choruses.map((s) => Number(formOf(s.notes).some((x) => x !== undefined)))),
    sharedChorusBars: mean(pairs),
    endsOnTonicRoot: ends.filter((e) => e.fn === 'I' && e.role === 'root').length / ends.length,
    endsOnDominant: ends.filter((e) => e.fn === 'V').length / ends.length,
  };
}

/** Per genre with a profile: the largest gap each measure may have from the genre's real songs. */
const ALLOWED: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  schlager: {
    // 0.35 since 2026-12-09: half the repair's charge for going on after a jump (every genre now carries on as often
    // as its real songs) costs Schlager 0.02 of pickups, measured over 48 songs.
    pickups: 0.35,
    sixteenths: 0.02,
    // since 2026-12-11 lyrics keep the melody (owner), so words no longer pick a melody nearer the real songs: measured 0.093 over 16 songs.
    quarters: 0.12,
    strongChordTones: 0.1,
    // since 2026-12-11 lyrics keep the melody (owner), so words no longer pick a melody nearer the real songs: measured 0.127 over 16 songs.
    steps: 0.15,
    onwardAfterJump: 0.08,
    hugeMoves: 0.03,
    // Over the real songs by the owner's rule (CHORUS_MUST_REPEAT); 0.52 since 2026-12-09 (16 songs' spread).
    chorusRepeats: 0.52,
    // 0.09 since 2026-12-12 (word pairs kept together): 16 songs measured a gap of 0.082; over 48 songs 0.070 → 0.071.
    sharedChorusBars: 0.09,
    endsOnTonicRoot: 0.1,
    endsOnDominant: 0.15,
  },
  // Bright pop from its transcribed songs merged with the Dr. Luke bank since 2026-12-10 (126 sections). Gaps over 48
  // fresh songs: pickups 0.49 (0.62 in one 16-song run, hence 0.65), sixteenths 0.07, strong-beat chord notes 0.06,
  // ends on the dominant 0.12, the rest 0.03 or under; each row the gap plus 0.08, at least the Dr. Luke row's.
  brightPop: {
    pickups: 0.65,
    sixteenths: 0.18,
    quarters: 0.08,
    // since 2026-12-11 lyrics keep the melody (owner), so words no longer pick a melody nearer the real songs: measured 0.174 over 16 songs.
    strongChordTones: 0.2,
    steps: 0.15,
    onwardAfterJump: 0.15,
    hugeMoves: 0.03,
    // 0.5 since 2026-12-11: with the stress pushes (recut.ts STRESS_PUSHES_PARAM) a chorus line takes an earlier line's
    // rhythm only where its own stresses fit it (owner: "we don't want wrong stresses"), so fewer choruses repeat.
    // since 2026-12-11 lyrics keep the melody's shape and the words choose only its rhythm (owner): measured 0.517 over 16 songs.
    // 0.61 since 2026-12-12 (word pairs kept together, word-links.ts): over 48 songs 0.333 → 0.292 of choruses repeat
    // (Dance 0.375 → 0.417, Urban unchanged): a draw swing of 2 choruses; 16 songs measured a gap of 0.579.
    chorusRepeats: 0.61,
    sharedChorusBars: 0.08,
    endsOnTonicRoot: 0.1,
    endsOnDominant: 0.25,
  },
  // The other genres from their transcribed real songs (2026-12-09, Sheet Music Direct; 16 fresh songs): each row is the
  // gap measured when the profile came in plus 0.08, at least the Bright pop row's floor.
  ballad: {
    pickups: 0.63,
    sixteenths: 0.23,
    quarters: 0.13,
    strongChordTones: 0.15,
    steps: 0.15,
    onwardAfterJump: 0.17,
    hugeMoves: 0.1,
    chorusRepeats: 0.46,
    sharedChorusBars: 0.1,
    endsOnTonicRoot: 0.12,
    endsOnDominant: 0.25,
  },
  edm: {
    // since 2026-12-11 lyrics keep the melody (owner), so words no longer pick a melody nearer the real songs: measured 0.595 over 16 songs.
    pickups: 0.63,
    sixteenths: 0.16,
    quarters: 0.1,
    strongChordTones: 0.19,
    steps: 0.15,
    onwardAfterJump: 0.15,
    hugeMoves: 0.09,
    // 0.5 since 2026-12-11: with the stress pushes (recut.ts STRESS_PUSHES_PARAM) a chorus line takes an earlier line's
    // rhythm only where its own stresses fit it (owner: "we don't want wrong stresses"), so fewer choruses repeat.
    // since 2026-12-11 lyrics keep the melody's shape and the words choose only its rhythm (owner): measured 0.534 over 16 songs.
    chorusRepeats: 0.58,
    sharedChorusBars: 0.12,
    endsOnTonicRoot: 0.15,
    endsOnDominant: 0.25,
  },
  latin: {
    pickups: 0.5,
    sixteenths: 0.14,
    quarters: 0.1,
    strongChordTones: 0.15,
    steps: 0.15,
    onwardAfterJump: 0.15,
    hugeMoves: 0.09,
    chorusRepeats: 0.31,
    sharedChorusBars: 0.12,
    endsOnTonicRoot: 0.1,
    endsOnDominant: 0.25,
  },
  organicVibes: {
    pickups: 0.53,
    sixteenths: 0.2,
    quarters: 0.09,
    strongChordTones: 0.15,
    steps: 0.15,
    onwardAfterJump: 0.18,
    hugeMoves: 0.1,
    // 0.5 since 2026-12-11: with the stress pushes (recut.ts STRESS_PUSHES_PARAM) a chorus line takes an earlier line's
    // rhythm only where its own stresses fit it (owner: "we don't want wrong stresses"), so fewer choruses repeat.
    chorusRepeats: 0.5,
    sharedChorusBars: 0.13,
    endsOnTonicRoot: 0.14,
    endsOnDominant: 0.25,
  },
  rock: {
    pickups: 0.69,
    sixteenths: 0.12,
    quarters: 0.15,
    strongChordTones: 0.15,
    steps: 0.15,
    onwardAfterJump: 0.17,
    hugeMoves: 0.1,
    // since 2026-12-11 lyrics keep the melody (owner), so words no longer pick a melody nearer the real songs: measured 0.344 over 16 songs.
    chorusRepeats: 0.38,
    sharedChorusBars: 0.11,
    endsOnTonicRoot: 0.17,
    endsOnDominant: 0.25,
  },
  // The children's nursery songs (2026-12-18, 19 songs; 16 fresh songs under the adult lyrics above): each row the gap
  // measured then plus 0.08, at least the other genres' floors. Quarters (real 0.51, ours 0.12), chorus repeats (0.85,
  // 0.43) and shared chorus bars (0.26, 0.06) are the widest gaps: the toddler rules redraw pitches, not rhythms.
  children: {
    pickups: 0.29,
    sixteenths: 0.17,
    quarters: 0.47,
    strongChordTones: 0.15,
    steps: 0.15,
    onwardAfterJump: 0.15,
    hugeMoves: 0.09,
    chorusRepeats: 0.5,
    sharedChorusBars: 0.29,
    endsOnTonicRoot: 0.19,
    endsOnDominant: 0.25,
  },
  urban: {
    // 0.5 since 2026-12-11: the stress pushes cost Urban 0.002 over 0.47 (a pickup lands a weak syllable on a push).
    pickups: 0.5,
    sixteenths: 0.34,
    quarters: 0.11,
    strongChordTones: 0.15,
    steps: 0.15,
    onwardAfterJump: 0.15,
    hugeMoves: 0.1,
    // 0.5 since 2026-12-11: with the stress pushes a chorus line takes an earlier line's rhythm only where its own
    // stresses fit it (owner: "we don't want wrong stresses").
    chorusRepeats: 0.5,
    sharedChorusBars: 0.12,
    endsOnTonicRoot: 0.1,
    endsOnDominant: 0.25,
  },
};

const genres = readdirSync(PROFILES_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/u, ''));

describe('the melody profiles\' standing table', () => {
  it('every genre with a profile has its rows here', () => {
    expect(genres.sort()).toEqual(Object.keys(ALLOWED).sort());
  });

  for (const genre of genres) {
    it(`${genre}: fresh songs stay as close to the real songs as when the profile came in`, () => {
      const profile = loadProfile(genre)!;
      const theirs = measures(bankOf(profile));
      const ours = measures(ourSections(genre));
      const rows = Object.keys(theirs).map((k) => ({ measure: k, real: +theirs[k]!.toFixed(3), ours: +ours[k]!.toFixed(3), allowed: ALLOWED[genre]![k]! }));
      console.table(rows);
      for (const r of rows) expect(Math.abs(r.ours - r.real), `${genre} ${r.measure}: real ${r.real}, ours ${r.ours}`).toBeLessThanOrEqual(r.allowed);
    }, 600_000);
  }
});

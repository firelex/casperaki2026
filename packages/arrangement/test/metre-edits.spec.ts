// Studio edits in 3/4 and 6/8 (task 10 of docs/superpowers/plans/2026-12-19-three-four-six-eight): New melody, New
// rhythm, piano-roll note edits, Copy melody, ad-libs, the stand-in and preview piano, AI and hummed melodies, played
// melodies, empty songs and the school songs keep every note inside its bar of the song's metre.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

// The refusal path of New melody and Write melody (409 no_other_melody) is proven on an empty melody bank: while
// `bank.empty` is set, every edit's request for another chorus melody finds none (NoMelodyError, as chooseMelody throws
// when every shape is dropped), however many melodies the real banks hold. Generation (choose.ts songMelodies) is not
// touched.
const bank = vi.hoisted(() => ({ empty: false }));
vi.mock('../src/vocals/catchy/choose.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/vocals/catchy/choose.js')>();
  return {
    ...real,
    chooseMelody: (r: Parameters<typeof real.chooseMelody>[0]) => {
      if (bank.empty && r.type === 'chorus' && r.not !== undefined) throw new real.NoMelodyError(r.type, 'catchy: no chorus melody (the test empties the bank)');
      return real.chooseMelody(r);
    },
  };
});

/** `fn` run with the melody bank empty (above). */
function withEmptyBank<T>(fn: () => T): T {
  bank.empty = true;
  try {
    return fn();
  } finally {
    bank.empty = false;
  }
}
import {
  ADLIBS_TRACK,
  beatsPerBar,
  currentLines,
  laneSungNotes,
  lineFingerprint,
  sectionFingerprintForLines,
  type AIArtifact,
  FOUR_FOUR,
  leadSungNotes,
  loopMetreRefusal,
  parseSong,
  pulsesPerBar,
  STAND_IN_PIANO_TRACK,
  timeSignatureOf,
  type Song,
  type TimeSignature,
} from '@casperaki/song-schema';

import {
  addLeadNote,
  addSection,
  addUserAudioTrack,
  applyLyricsFirst,
  copyLeadMelody,
  drumExerciseSong,
  emptySong,
  fitAiSection,
  generatorParams,
  lyricsFirstParts,
  newMelody,
  newRhythm,
  notesAsPiano,
  orchestrate,
  pianoExerciseSong,
  pitchAt,
  playedMelodyOf,
  TrackEditError,
  refitLyrics,
  setLeadMelody,
  setLeadPitch,
  setLeadTiming,
  setTransition,
  tileNotes,
  wordlessMelodyAsPiano,
  writeAdlibs,
  writeMelody,
} from '../src/index.js';
import { freshParamsOfGenre } from '../src/context.js';
import { recordParams } from '../src/edits/vocal-edits.js';
import { chosenMelodiesOf } from '../src/vocals/catchy/choose.js';

const EPS = 1e-6;
const LEAD = 'Vocal';
const WORDS = ['sing it out tonight', 'under city lights', 'hold me till the end', 'here we go again', 'dancing in the rain', 'calling out your name'];

/** A test song as the fixture holds it (no generator: hand-made bars). */
function fixture(file: string): Song {
  const path = fileURLToPath(new URL(`../../song-schema/test/fixtures/metre/${file}`, import.meta.url));
  return parseSong(JSON.parse(readFileSync(path, 'utf8')));
}

/** A Studio song generated in the fixture's genre, key, tempo and metre: the edits regenerate from its generator block,
 *  so its sections are the generator's (the fixtures are hand-made and have none). */
function generatedLike(file: string, genre: string, ts: TimeSignature): Song {
  const f = fixture(file);
  return orchestrate(freshParamsOfGenre({ genre, key: f.key, bpm: f.bpm, seed: `metre-edits-${file}`, timeSignature: ts, allowAnyMetre: true }));
}

/** The song with its melody written and words on it (lyrics first), as a Studio song is before Sing. */
function worded(song: Song): Song {
  const melodied = writeMelody(song);
  // each part its own words (a verse's are its own), so the verses sing different melodies
  const lyrics = Object.fromEntries(lyricsFirstParts(generatorParams(melodied)).map((p, k) => [p.part, Array.from({ length: p.lines }, (_, i) => WORDS[(i + k) % WORDS.length]!)]));
  return applyLyricsFirst(melodied, lyrics);
}

/** Every note of `track` in every section: its bar, its beat key and where it ends (beats from the section start). */
function notesOf(song: Song, track: string): { section: string; bar: number; beat: number; end: number; bars: number }[] {
  const per = beatsPerBar(timeSignatureOf(song));
  const out: { section: string; bar: number; beat: number; end: number; bars: number }[] = [];
  for (const seg of song.songStructure) {
    const bars = song.arrangement[seg.name]?.overrides?.[track]?.bars;
    if (!bars) continue;
    bars.forEach((b, bar) => {
      for (const [k, evs] of Object.entries(b.notes ?? {})) {
        for (const e of evs ?? []) {
          const beat = Number.parseFloat(k);
          out.push({ section: seg.name, bar, beat, end: bar * per + beat + ((e as { duration?: number }).duration ?? 0), bars: seg.bars.length });
        }
      }
    });
  }
  return out;
}

/** Every note of `track` starts inside its bar of the song's metre (a pickup only before the first bar) and the lane
 *  has no bar past its section's. */
function expectInsideBars(song: Song, track: string, ts: TimeSignature): void {
  expect(song.timeSignature).toBe(ts);
  const notes = notesOf(song, track);
  expect(notes.length).toBeGreaterThan(0);
  for (const n of notes) {
    expect(n.beat, `${track} ${n.section} bar ${n.bar}`).toBeLessThan(beatsPerBar(ts) - EPS);
    if (n.bar > 0) expect(n.beat).toBeGreaterThanOrEqual(0);
    expect(n.bar).toBeLessThan(n.bars);
  }
}

const CASES = [
  { name: 'waltz', file: 'waltz-3-4.json', genre: 'ballad', ts: '3/4' as const },
  { name: 'jig', file: 'jig-6-8.json', genre: 'brightPop', ts: '6/8' as const },
];

describe.each(CASES)('Studio edits on a $ts song like the $name', ({ file, genre, ts }) => {
  const per = beatsPerBar(ts);
  const song = worded(generatedLike(file, genre, ts));
  const verseBeats = song.songStructure.find((s) => s.name === 'verse1')!.bars.length * per;

  it('the worded song sings in its metre', () => {
    expectInsideBars(song, LEAD, ts);
  });

  it('New melody keeps every lead note inside its bar', () => {
    expectInsideBars(newMelody(song, 'verse').song, LEAD, ts);
  });

  it('New melody on the chorus, with no other melody to offer (the bank emptied), is refused (409 no_other_melody)', () => {
    let err: unknown;
    try {
      withEmptyBank(() => newMelody(song, 'chorus'));
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(TrackEditError);
    expect((err as TrackEditError).status).toBe(409);
    expect((err as TrackEditError).code).toBe('no_other_melody');
    expect((err as TrackEditError).message).toBe('No other chorus melody fits this song.');
    // and with the bank as it is, it finds one
    expect(timeSignatureOf(newMelody(song, 'chorus').song)).toBe(ts);
  });

  it('Write melody on a song whose chorus has no other melody (the bank emptied) is refused (409 no_other_melody)', () => {
    const fresh = generatedLike(file, genre, ts);
    let err: unknown;
    try {
      withEmptyBank(() => writeMelody(writeMelody(fresh)));
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(TrackEditError);
    expect((err as TrackEditError).status).toBe(409);
    expect((err as TrackEditError).code).toBe('no_other_melody');
    expect((err as TrackEditError).message).toBe('No other chorus melody changes this song.');
  });

  it('New rhythm keeps every lead note inside its bar', () => {
    expectInsideBars(newRhythm(song, 'chorus'), LEAD, ts);
  });

  it('a piano-roll pitch edit, a shortened note and a drawn note keep every note inside its bar', () => {
    const first = leadSungNotes(song, 'verse1').notes[0]!;
    expectInsideBars(setLeadPitch(song, { section: 'verse1', start: first.start, midi: first.midi + 1 }), LEAD, ts);
    const last = leadSungNotes(song, 'verse1').notes.at(-1)!;
    expectInsideBars(setLeadTiming(song, { section: 'verse1', start: last.start, to: last.start, duration: Math.min(last.duration, 0.25) }), LEAD, ts);
    const notes = leadSungNotes(song, 'verse1').notes;
    const gap = notes.findIndex((n, i) => notes[i + 1] !== undefined && notes[i + 1]!.start - (n.start + n.duration) >= 0.5 - EPS);
    if (gap >= 0) {
      const at = notes[gap]!.start + notes[gap]!.duration;
      expectInsideBars(addLeadNote(song, { section: 'verse1', start: at, duration: 0.25, midi: 64 }), LEAD, ts);
    }
  });

  it(`a played-in note moved past the section's end (${verseBeats} beats) is refused, one moved to it kept`, () => {
    const played = setLeadMelody(song, { sections: ['verse1'], notes: [{ start: 0, duration: 1, midi: 60 }, { start: 2, duration: 1, midi: 62 }] });
    expect(() => setLeadTiming(played, { section: 'verse1', start: 2, to: verseBeats - 0.5, duration: 1 })).toThrow(/outside/u);
    expectInsideBars(setLeadTiming(played, { section: 'verse1', start: 2, to: verseBeats - 1, duration: 1 }), LEAD, ts);
  });

  it(`a played-in melody may fill the ${verseBeats}-beat section, not run past it`, () => {
    const notes = Array.from({ length: verseBeats }, (_, i) => ({ start: i, duration: 1, midi: 60 + (i % 5) }));
    expectInsideBars(setLeadMelody(song, { sections: ['verse1'], notes }), LEAD, ts);
    expect(() => setLeadMelody(song, { sections: ['verse1'], notes: [...notes, { start: verseBeats, duration: 1, midi: 60 }] })).toThrow(new RegExp(`${verseBeats} beats long`, 'u'));
  });

  it('ad-libs sit inside the bars of the metre, never past their section', () => {
    const sections = song.songStructure.map((s) => s.name).filter((n) => leadSungNotes(song, n).notes.length > 0);
    const out = writeAdlibs(song, { lines: ['oh yeah', 'come on', 'hey'], sections, singerId: 'u-test', take: 1 }, { low: 55, high: 84 }).song;
    expectInsideBars(out, ADLIBS_TRACK, ts);
    for (const n of notesOf(out, ADLIBS_TRACK)) expect(n.end).toBeLessThanOrEqual(n.bars * per + EPS);
  });

  it('the stand-in piano plays the lead inside the bars of the metre', () => {
    expectInsideBars(wordlessMelodyAsPiano(song), STAND_IN_PIANO_TRACK, ts);
    expectInsideBars(wordlessMelodyAsPiano(fixture(file)), STAND_IN_PIANO_TRACK, ts);
  });

  it('a take with one out-of-date line: the stand-in piano plays only that line, at its beats of the metre', () => {
    const seg = song.songStructure.map((x) => x.name).find((n) => (song.arrangement[n]?.overrides?.[LEAD]?.bars ?? []).length > 0 && currentLines(song, n).length >= 2)!;
    const lines = currentLines(song, seg);
    const take = {
      id: 'lines', kind: 'soulx-vocal', modelId: 'soulx', modelVersion: 'v1',
      conditioning: { hashes: [sectionFingerprintForLines(song, seg, LEAD)] },
      output: { uri: 'vocal-take:x.ogg', sha256: 'a'.repeat(64) },
      attachedTo: { scope: 'segment', segment: seg, instrument: LEAD },
      lines: lines.map((l, index) => ({ index, startBeat: l.startBeat, endBeat: l.endBeat, fingerprint: lineFingerprint(l.notes), fitTo: l.fitTo, uri: 'vocal-take:y.wav', sha256: 'b'.repeat(64), startSample: 0, sampleRate: 24000 })),
      gainDb: 0,
      singerId: 's1',
    } as unknown as AIArtifact;
    const taken = structuredClone({ ...song, aiArtifacts: [take] });
    // raise every note of line 1 a tone, so that line alone is out of date
    const from = lines[0]!.notes.length;
    const line1 = laneSungNotes(song, seg, LEAD).slice(from, from + lines[1]!.notes.length);
    const starts = new Set(line1.map((n) => n.start));
    const bars = taken.arrangement[seg]!.overrides[LEAD]!.bars as unknown as { notes?: Record<string, { type: string; note: number }[]> }[];
    bars.forEach((b, bi) => {
      for (const [k, evs] of Object.entries(b.notes ?? {})) for (const e of evs) if (e.type === 'vocalNote' && starts.has(bi * per + Number.parseFloat(k))) e.note += 2;
    });
    const out = wordlessMelodyAsPiano(taken);
    const played = (out.arrangement[seg]!.overrides[STAND_IN_PIANO_TRACK]!.bars as unknown as { notes?: Record<string, { note: number }[]> }[])
      .flatMap((b, bi) => Object.entries(b.notes ?? {}).flatMap(([k, evs]) => evs.map((e) => [bi * per + Number.parseFloat(k), e.note])));
    expect(played.length).toBeGreaterThan(0);
    expect(played).toEqual(line1.map((n) => [n.start, n.midi + 2]));
    expectInsideBars(out, STAND_IN_PIANO_TRACK, ts);
  });

  it('a preview piano part (Learn) puts its notes in the bars of the metre', () => {
    const f = fixture(file);
    const one = parseSong({ ...f, songStructure: [f.songStructure[0]!], arrangement: { [f.songStructure[0]!.name]: f.arrangement[f.songStructure[0]!.name]! } });
    const out = notesAsPiano(one, [{ pitch: 60, start: 0, length: 1 }, { pitch: 62, start: per, length: 1 }, { pitch: 64, start: per + 1.5, length: 1 }]).song;
    const placed = notesOf(out, 'Keys').map((n) => [n.bar, n.beat]);
    expect(placed).toEqual([[0, 0], [1, 0], [1, 1.5]]);
  });

  it('the AI melody and a hummed melody repeat at the bar lines of the metre', () => {
    const notes = [{ start: 0, duration: 1, midi: 60 }, { start: per, duration: 1, midi: 62 }];
    expect(tileNotes(ts, notes, 2, 4).map((n) => n.start)).toEqual([0, per, 2 * per, 3 * per]);
    const chords = Array.from({ length: 2 }, () => Array.from({ length: pulsesPerBar(ts) }, () => 'C'));
    expect(fitAiSection(ts, { chords, vocal: notes }, 4).vocal.map((n) => n.start)).toEqual([0, per, 2 * per, 3 * per]);
  });

  it('a percussion fill or build-up (a four-four loop) is refused with the loop-metre message', () => {
    for (const type of ['percussionBreaksFills', 'percussionBreaksBuildups']) {
      expect(() => setTransition(song, { type, placement: 'midSegment', segments: ['verse1'], on: true })).toThrow(loopMetreRefusal(FOUR_FOUR, ts));
      expect(() => setTransition(fixture(file), { type, placement: 'midSegment', segments: ['verse1'], on: true })).toThrow(loopMetreRefusal(FOUR_FOUR, ts));
    }
  });
});

describe.each(CASES)('Copy melody on a $ts song like the $name', ({ file, genre, ts }) => {
  const song = worded(generatedLike(file, genre, ts));

  it('every verse2 note takes the verse1 pitch sounding at its beat, every note inside its bar', () => {
    // verse2 played in on its own rhythm, every note on one pitch, so the copy has pitches to change
    const notes = leadSungNotes(song, 'verse2').notes.map((n) => ({ start: n.start, duration: n.duration, midi: 50 }));
    const played = setLeadMelody(song, { sections: ['verse2'], notes });
    const before = refitLyrics(played, ['verse2']).song;
    const out = copyLeadMelody(before, { section: 'verse1' });
    expectInsideBars(out, LEAD, ts);
    // the copy takes verse1's stored melody repeated over the section at its bar lines (bars of the metre)
    const melody = chosenMelodiesOf(generatorParams(before).params)['verse1']!;
    const sectionBeats = out.songStructure.find((s) => s.name === 'verse1')!.bars.length * beatsPerBar(ts);
    const from: { start: number; duration: number; midi: number }[] = [];
    for (let at = 0; at < sectionBeats - EPS; at += melody.bars * beatsPerBar(ts)) for (const n of melody.notes) from.push({ ...n, start: at + n.start });
    const copied = playedMelodyOf(generatorParams(out).params)['verse2']!;
    expect(copied.length).toBe(notes.length);
    for (const n of copied) expect(n.midi, `verse2 note at beat ${n.start}`).toBe(pitchAt(from, n.start));
  });
});

describe.each(CASES)('Copy melody from a pattern shorter than its section, on a $ts song like the $name', ({ file, genre, ts }) => {
  // the melody written, no words yet: the stored melody can be cut without the words having to fit it
  const song = writeMelody(generatedLike(file, genre, ts));

  it('the source pattern repeats at the bar lines of the metre', () => {
    const per = beatsPerBar(ts);
    const params = generatorParams(song);
    const chosen = chosenMelodiesOf(params.params);
    const part = 'verse1' in chosen ? 'verse1' : 'verse';
    const melody = chosen[part]!;
    expect(melody.bars).toBe(song.songStructure.find((x) => x.name === 'verse1')!.bars.length);
    // verse1's stored melody cut to its first half, so it repeats once over the section
    const half = melody.bars / 2;
    const short = { ...melody, bars: half, notes: melody.notes.filter((n) => n.start >= 0 && n.start + n.duration <= half * per + EPS) };
    expect(short.notes.length).toBeGreaterThan(0);
    const cut = recordParams(song, { ...params, params: { ...(params.params ?? {}), chosenMelodies: { ...chosen, [part]: short } } });
    // verse2 played in on one note a beat, every note on one pitch, so the copy has pitches to change
    const beats = song.songStructure.find((x) => x.name === 'verse2')!.bars.length * per;
    const notes = Array.from({ length: beats }, (_, k) => ({ start: k, duration: 1, midi: 50 }));
    const out = copyLeadMelody(setLeadMelody(cut, { sections: ['verse2'], notes }), { section: 'verse1' });
    const copied = playedMelodyOf(generatorParams(out).params)['verse2']!;
    const repeated = [...short.notes, ...short.notes.map((n) => ({ ...n, start: n.start + half * per }))];
    expect(copied).toHaveLength(beats);
    for (const n of copied) expect(n.midi, `verse2 note at beat ${n.start}`).toBe(pitchAt(repeated, n.start));
    // the second half takes the repeat: at least one of its notes differs from what a 4-beat repeat would give
    const wrong = [...short.notes, ...short.notes.map((n) => ({ ...n, start: n.start + half * 4 }))];
    expect(copied.some((n) => pitchAt(wrong, n.start) !== n.midi)).toBe(true);
  });
});

describe('empty songs in every metre', () => {
  it('an edm song in 6/8: two chords a bar, its metre stored, and it grows by 6/8 bars', () => {
    const song = emptySong({ genre: 'edm', key: 'A', bpm: 120, seed: 'empty-68', timeSignature: '6/8' });
    expect(song.timeSignature).toBe('6/8');
    expect((song.generator!.params as { timeSignature?: string }).timeSignature).toBe('6/8');
    // a 6/8 bar needs a chord a pulse: the key's tonic on both
    for (const bar of song.songStructure[0]!.bars) expect(bar.chords).toEqual(['A', 'A']);
    expect(emptySong({ genre: 'edm', key: 'F#m', bpm: 120, seed: 'empty-34', timeSignature: '3/4' }).songStructure[0]!.bars[0]!.chords).toEqual(['F#m', 'F#m', 'F#m']);
    // 8 bars of 6/8 at 120 bpm are 12 s: a 13 s upload needs a second section (16 s in four-four would hold it)
    const grown = addUserAudioTrack(song, { track: 'Backing', group: 'synths', startSec: 0, sha256: 'e'.repeat(64), durationSeconds: 13, lufs: -24 });
    expect(grown.songStructure.map((s) => s.name)).toEqual(['part1', 'part2']);
    expect(grown.timeSignature).toBe('6/8');
    for (const bar of grown.songStructure[1]!.bars) expect(bar.chords).toEqual(['A', 'A']);
  });

  it('a Casperaki Techno empty song in 3/4 or 6/8 is refused a written section (its four-four loops make no such song), typed; in 4/4 it takes one', () => {
    for (const ts of ['3/4', '6/8'] as const) {
      const song = emptySong({ genre: 'casperakiTechno', key: 'Am', bpm: 130, seed: `empty-techno-${ts}`, timeSignature: ts });
      expect(() => addSection(song, 'verse', 1)).toThrow(TrackEditError);
      expect(() => addSection(song, 'verse', 1)).toThrow(`Techno is made from four-four loops, so this ${ts} song cannot have sections written for it.`);
    }
    const common = emptySong({ genre: 'casperakiTechno', key: 'Am', bpm: 130, seed: 'empty-techno-44', timeSignature: FOUR_FOUR });
    expect(addSection(common, 'verse', 1).song.songStructure).toHaveLength(2);
  });

  it('a four-four empty song stores no metre', () => {
    const song = emptySong({ genre: 'brightPop', key: 'A', bpm: 120, seed: 'empty-1', timeSignature: FOUR_FOUR });
    expect('timeSignature' in song).toBe(false);
    expect('timeSignature' in (song.generator!.params as object)).toBe(false);
  });
});

describe('school songs', () => {
  it('a 3/4 piano exercise is a 3/4 song: three chords a bar, its notes in 3-beat bars', () => {
    const { song } = pianoExerciseSong({ bpm: 90, meter: 3, notes: [{ pitch: 60, start: 0, length: 3 }, { pitch: 62, start: 3, length: 3 }, { pitch: 64, start: 7, length: 1 }] });
    expect(song.timeSignature).toBe('3/4');
    expect(song.songStructure[0]!.bars).toHaveLength(3);
    for (const bar of song.songStructure[0]!.bars) expect(bar.chords).toHaveLength(3);
    expect(notesOf(song, 'Keys').map((n) => [n.bar, n.beat])).toEqual([[0, 0], [1, 0], [2, 1]]);
  });

  it('the exercise cap is 256 beats in both meters, in bars only in four-four', () => {
    expect(() => pianoExerciseSong({ bpm: 90, meter: 4, notes: [{ pitch: 60, start: 255, length: 2 }] })).toThrow('notes[0] ends at beat 257: an exercise is at most 64 bars (256 beats).');
    expect(() => pianoExerciseSong({ bpm: 90, meter: 3, notes: [{ pitch: 60, start: 255, length: 2 }] })).toThrow('notes[0] ends at beat 257: an exercise is at most 256 beats.');
    expect(() => pianoExerciseSong({ bpm: 90, meter: 3, notes: [{ pitch: 60, start: 254, length: 2 }] })).not.toThrow();
  });

  it('a 4/4 piano exercise stores no metre', () => {
    const { song } = pianoExerciseSong({ bpm: 90, meter: 4, notes: [{ pitch: 60, start: 0, length: 3 }] });
    expect('timeSignature' in song).toBe(false);
  });

  it('a drum exercise stays a four-four song', () => {
    const song = drumExerciseSong({ bpm: 100, bars: 2, hits: [{ pitch: 36, start: 0 }, { pitch: 38, start: 4 }] });
    expect('timeSignature' in song).toBe(false);
    expect(notesOf(song, 'Drums').map((n) => [n.bar, n.beat])).toEqual([[0, 0], [1, 0]]);
  });
});

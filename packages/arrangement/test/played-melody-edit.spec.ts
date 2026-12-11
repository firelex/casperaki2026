// setLeadMelody: the lead melody of some sections played in from a MIDI keyboard (spec 2026-12-11-midi-keyboard-note-entry),
// and how Sing, Transcribe, Write melody and word edits treat a played section.
import { describe, expect, it } from 'vitest';

import { isTakeFresh, type Song } from '@casperaki/song-schema';

import { applyLyricsFirst, applySungVocals, applyWrittenLyrics, editLyricSyllables, newMelody, newRhythm, orchestrate, refitLyrics, setLeadMelody, setLyricLines, sungSections, TrackEditError, writeMelody, writtenLyricsOf, type SungTake } from '../src/index.js';

const PARAMS = { genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' } as const;
const LYRICS = {
  verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
  preChorus: ['Now I am walking fast', 'Hoping this will last', 'Do not wait for me', 'I am already past'],
  chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
  bridge: ['Turn the corner lose the map', 'I do not want it back', 'Maybe it is nothing', 'But I like it like that'],
};

/** The lead's notes in a section, in time order. */
const lead = (song: Song, section: string) =>
  song.arrangement[section]!.overrides['Vocal']!.bars!.flatMap((b, bi) =>
    Object.entries(b.notes ?? {}).flatMap(([beat, evs]) =>
      (evs ?? [])
        .filter((e) => e.type === 'vocalNote')
        .map((e) => {
          const n = e as { note: number; duration: number; fullWord?: string; vocaloidPhonemes?: string[] };
          return { start: bi * 4 + Number.parseFloat(beat), midi: n.note, duration: n.duration, word: n.fullWord, phonemes: n.vocaloidPhonemes };
        }),
    ),
  ).sort((a, b) => a.start - b.start);
const inner = (song: Song) => song.generator!.params.params as Record<string, Record<string, unknown> | undefined>;

const NOTES = [
  { start: 0, duration: 1, midi: 64 },
  { start: 1, duration: 1, midi: 65 },
  { start: 2, duration: 2, midi: 67 },
  { start: 4, duration: 2, midi: 69 },
];
const take = (segment: string, track: string, n: string): SungTake => ({
  segment, track, kind: 'yue2-vocal', sha256: n.repeat(64), durationSeconds: 8, modelId: 'm-a-p/YuE2-3B', modelVersion: 'v1', seed: 1,
});

const base = orchestrate(PARAMS);
const helloWorld = orchestrate({
  ...PARAMS,
  params: {
    sungMelody: {
      chorus1: [
        { start: 0, duration: 1, midi: 60, word: 'Hel-', phonemes: ['hh', 'ah0'] },
        { start: 1, duration: 1, midi: 62, word: 'lo', phonemes: ['l', 'ow1'] },
        { start: 2, duration: 2, midi: 64, word: 'world', phonemes: ['w', 'er1', 'l', 'd'] },
      ],
    },
  },
});
const written = applyLyricsFirst(base, LYRICS);

const refused = (f: () => unknown, code: string) => {
  let caught: unknown;
  try {
    f();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(TrackEditError);
  expect((caught as TrackEditError).status).toBe(400);
  expect((caught as TrackEditError).code).toBe(code);
};

describe('setLeadMelody', () => {
  it('writes the notes as the lead of every listed section', () => {
    const out = setLeadMelody(base, { sections: ['chorus1', 'chorus2'], notes: NOTES });
    for (const s of ['chorus1', 'chorus2']) {
      expect(lead(out, s).map((n) => [n.start, n.midi, n.duration])).toEqual(NOTES.map((n) => [n.start, n.midi, n.duration]));
      expect(inner(out).playedMelody![s]).toEqual(NOTES);
    }
    expect(lead(out, 'chorus3')).toEqual(lead(base, 'chorus3'));
  });

  it('setLeadMelody leaves the lyrics alone', () => {
    const out = setLeadMelody(written, { sections: ['chorus1', 'chorus2', 'chorus3'], notes: NOTES });
    expect(inner(out).lyrics).toEqual(inner(written).lyrics);
    expect(inner(out).lyricRhythms).toEqual(inner(written).lyricRhythms);
    for (const n of lead(out, 'chorus1')) expect([n.word, n.phonemes]).toEqual([undefined, undefined]);
    expect(inner(out).playedMelody!.chorus1).toEqual(NOTES);
  });

  it("a section's sung melody goes when a melody is played in", () => {
    const out = setLeadMelody(helloWorld, { sections: ['chorus1'], notes: NOTES });
    expect(inner(out).sungMelody).toBeUndefined();
    for (const n of lead(out, 'chorus1')) expect(n.word).toBeUndefined();
  });

  it('a section without lyrics takes notes without words', () => {
    const out = setLeadMelody(base, { sections: ['chorus1'], notes: NOTES });
    for (const n of lead(out, 'chorus1')) expect(n.word).toBeUndefined();
    expect(inner(out).playedMelody!.chorus1).toEqual(NOTES);
  });

  it('refuses overlapping notes', () => {
    refused(() => setLeadMelody(base, { sections: ['chorus1'], notes: [{ start: 0, duration: 2, midi: 60 }, { start: 1, duration: 1, midi: 62 }] }), 'notes_overlap');
  });

  it('refuses a note past the section end', () => {
    refused(() => setLeadMelody(base, { sections: ['chorus1'], notes: [{ start: 31, duration: 2, midi: 60 }] }), 'note_outside');
  });

  it('refuses sections of different types', () => {
    refused(() => setLeadMelody(base, { sections: ['chorus1', 'verse1'], notes: NOTES }), 'mixed_types');
  });

  it("the edited section's sung takes go stale", () => {
    const sung = applySungVocals(base, { melody: {}, takes: [take('chorus1', 'Vocal', 'a')] });
    const t = sung.aiArtifacts[0]!;
    const edited = setLeadMelody(sung, { sections: ['chorus1'], notes: NOTES });
    expect(isTakeFresh(sung, t)).toBe(true);
    expect(isTakeFresh(edited, edited.aiArtifacts[0]!)).toBe(false);
  });
});

describe('refitLyrics', () => {
  const three = setLeadMelody(written, { sections: ['chorus1', 'chorus2', 'chorus3'], notes: NOTES.slice(0, 3) });

  // The written-lyrics path spells "every day" on three notes E- vry Day (written-lyrics.spec: "every" is sung ev-ry).
  it('refitLyrics puts the lyrics on the played notes in order', () => {
    const lyrics = applyWrittenLyrics(three, { chorus1: ['every day', ...LYRICS.chorus.slice(1)] });
    // Words typed in the Lyrics window change only the recorded lyrics: the played notes have none yet.
    for (const n of lead(lyrics, 'chorus1')) expect(n.word).toBeUndefined();
    const { song, dropped } = refitLyrics(lyrics, ['chorus1', 'chorus2']);
    for (const s of ['chorus1', 'chorus2']) {
      expect(lead(song, s).map((n) => [n.word, n.phonemes?.join(' ')])).toEqual([['E-', 'eh1'], ['vry', 'v r iy0'], ['Day', 'd ey1']]);
      expect(lead(song, s).map((n) => [n.start, n.midi, n.duration])).toEqual(NOTES.slice(0, 3).map((n) => [n.start, n.midi, n.duration]));
    }
    for (const n of lead(song, 'chorus3')) expect(n.word).toBeUndefined();
    expect(dropped).toBeGreaterThan(0);
    expect(inner(song).lyrics).toEqual(inner(lyrics).lyrics);
  });

  it('refitLyrics reports dropped syllables', () => {
    const one = setLeadMelody(written, { sections: ['chorus1'], notes: NOTES });
    // The chorus is 23 syllables as the written-lyrics path sings them on few notes.
    const { song, dropped, spare } = refitLyrics(one, ['chorus1']);
    expect(lead(song, 'chorus1').map((n) => n.word)).toEqual(['You', 'Got-', 'ta', 'Feel']);
    expect(dropped).toBe(19);
    expect(spare).toBe(0);
    const roomy = setLeadMelody(written, { sections: ['chorus1'], notes: Array.from({ length: 30 }, (_, i) => ({ start: i, duration: 1, midi: 60 })) });
    const fitted = refitLyrics(roomy, ['chorus1']);
    expect(fitted.dropped).toBe(0);
    expect(fitted.spare).toBe(7);
    expect(lead(fitted.song, 'chorus1').filter((n) => n.word !== undefined)).toHaveLength(23);
    expect(lead(fitted.song, 'chorus1').slice(23).map((n) => n.word)).toEqual(Array(7).fill(undefined));
  });

  it('refitLyrics refuses a section that is not played', () => {
    const one = setLeadMelody(written, { sections: ['chorus1'], notes: NOTES });
    refused(() => refitLyrics(one, ['chorus1', 'chorus2']), 'not_played');
  });

  it('New melody after a played section with refitted words succeeds', () => {
    const { song } = refitLyrics(setLeadMelody(written, { sections: ['chorus1', 'chorus2', 'chorus3'], notes: NOTES }), ['chorus1', 'chorus2', 'chorus3']);
    const out = newMelody(song, 'chorus').song;
    expect(inner(out).playedMelody).toBeUndefined();
    expect(sungSections(out).find((x) => x.name === 'chorus1')!.words.map((w) => w.toLowerCase())).toEqual(LYRICS.chorus.map((l) => l.toLowerCase()));
  });
});

describe('the other vocal edits and a played section', () => {
  const edited = setLeadMelody(written, { sections: ['chorus1', 'chorus2', 'chorus3'], notes: NOTES });
  const sungNotes = [
    { start: 0, duration: 1, midi: 63, word: 'You', phonemes: ['y', 'uw1'] },
    { start: 1, duration: 1, midi: 65, word: 'got-', phonemes: ['g', 'aa1'] },
  ];
  const sung = { melody: { chorus1: sungNotes }, takes: [take('chorus1', 'Vocal', 'b')] };

  it('Sing keeps the played melody', () => {
    const out = applySungVocals(edited, sung, { keepWritten: true });
    expect(inner(out).playedMelody!.chorus1).toEqual(inner(edited).playedMelody!.chorus1);
    expect(inner(out).sungAs!.chorus1).toEqual(sungNotes);
    expect(lead(out, 'chorus1')).toEqual(lead(edited, 'chorus1'));
  });

  it('Transcribe replaces it', () => {
    const out = applySungVocals(edited, sung, {});
    expect(inner(out).sungMelody!.chorus1).toEqual(sungNotes);
    expect(inner(out).playedMelody).not.toHaveProperty('chorus1');
    expect(inner(out).playedMelody).toHaveProperty('chorus2');
  });

  it('Write melody for that type drops it', () => {
    const out = writeMelody(edited, ['chorus']);
    expect(inner(out).playedMelody).toBeUndefined();
  });

  it('note-by-note words on a played section change only the played notes', () => {
    // Four notes in two bars: fewer lyric lines than the written chorus has, and no line count is judged.
    const two = setLeadMelody(written, { sections: ['chorus1', 'chorus2'], notes: NOTES });
    const out = editLyricSyllables(two, 'chorus1', ['Hel-', 'lo', '-', 'world']);
    for (const s of ['chorus1', 'chorus2']) {
      const after = lead(out, s);
      expect(after.map((n) => [n.start, n.midi, n.duration])).toEqual(NOTES.map((n) => [n.start, n.midi, n.duration]));
      expect(after.map((n) => n.word)).toEqual(['Hel-', 'lo', '-', 'world']);
      expect(after[2]!.phonemes).toEqual(after[1]!.phonemes);
      for (const n of after) expect(n.phonemes!.length).toBeGreaterThan(0);
    }
    expect(inner(out).lyrics).toEqual(inner(two).lyrics);
    expect(inner(out).lyricRhythms).toEqual(inner(two).lyricRhythms);
    // chorus3 is not played: it keeps its written melody and words.
    expect(lead(out, 'chorus3')).toEqual(lead(two, 'chorus3'));
  });

  it('a word that does not split over its notes is refused', () => {
    refused(() => editLyricSyllables(edited, 'chorus1', ['Hello', 'big', 'wide', 'world']), 'syllable_split');
  });

  it('the Lyrics window changes only the recorded lyrics: played notes keep their own words', () => {
    const lines = ['Hold me now', ...LYRICS.chorus.slice(1)];
    const out = setLyricLines(edited, 'chorus1', lines);
    expect(writtenLyricsOf(inner(out) as Record<string, unknown>).chorus1).toEqual(lines);
    expect(lead(out, 'chorus1')).toEqual(lead(edited, 'chorus1'));
    // the recorded words fit the written melody under the played one, so New rhythm (which drops it) still works
    const rhythm = newRhythm(out, 'chorus');
    expect(sungSections(rhythm).find((x) => x.name === 'chorus1')!.words.map((w) => w.toLowerCase())).toEqual(lines.map((l) => l.toLowerCase()));
  });

  it('words in fewer lines than the written melody has are refused (400)', () => {
    refused(() => setLyricLines(edited, 'chorus1', ['Hold me now', 'Never let me go away from here tonight my love']), 'line_count');
  });
});

describe('Write lyrics never drops the played melody of a section it was given no words for', () => {
  const one = setLeadMelody(written, { sections: ['chorus1'], notes: NOTES });

  it('applyWrittenLyrics for another chorus', () => {
    const out = applyWrittenLyrics(one, { chorus2: LYRICS.chorus });
    expect(inner(out).playedMelody!.chorus1).toEqual(inner(one).playedMelody!.chorus1);
    expect(lead(out, 'chorus1')).toEqual(lead(one, 'chorus1'));
  });

  it('applyLyricsFirst for the type keeps the played notes', () => {
    const out = applyLyricsFirst(one, { chorus: ['Hold me', ...LYRICS.chorus.slice(1)] });
    expect(lead(out, 'chorus1')).toEqual(lead(one, 'chorus1'));
  });
});

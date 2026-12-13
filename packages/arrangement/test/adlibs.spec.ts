// Ad-libs sung by SoulX (docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md): the phrases the app writes on the
// "Ad-libs" lane. Owner 2026-12-13: "Ad-libs should generally overlap with the singing voice, not just sing in the
// breaks. The melody needs to work with the main melody of course."
import { describe, expect, it } from 'vitest';
import { parseChord } from '@casperaki/music-theory';
import { ADLIBS_TRACK, adlibsOf, isTakeFresh, laneSungNotes, leadSungNotes, parseSong, type AdlibsSettings, type Song } from '@casperaki/song-schema';

import { applyAdlibTakes, applyLyricsFirst, applySungVocals, orchestrate, removeAdlibs, sungSections, TrackEditError, writeAdlibs, type SungTake } from '../src/index.js';

const LYRICS = {
  verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
  preChorus: ['Now I am walking fast', 'Hoping this will last', 'Do not wait for me', 'I am already past'],
  chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
  bridge: ['Turn the corner lose the map', 'I do not want it back', 'Maybe it is nothing', 'But I like it like that'],
};
const song = applyLyricsFirst(orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' }), LYRICS);
const choruses = sungSections(song).map((s) => s.name).filter((n) => n.startsWith('chorus'));
const settings: AdlibsSettings = { lines: ['oh yeah', 'come on', 'take me home', 'hey'], sections: choruses, singerId: 'u-test', take: 1 };
const written = writeAdlibs(song, settings);

/** The ad-lib notes of a section (beats from its start), each with the phrase it ends. */
const adlibs = (s: Song, section: string) => laneSungNotes(s, section, ADLIBS_TRACK);
const lead = (s: Song, section: string) => leadSungNotes(s, section).notes;
const EPS = 1e-6;
const overlaps = (a: { start: number; duration: number }, b: { start: number; duration: number }) => a.start < b.start + b.duration - EPS && b.start < a.start + a.duration - EPS;
const CONSONANT = new Set([3, 4, 7, 8, 9, 12, 15, 16]);

describe('writeAdlibs', () => {
  it('writes ad-libs into every chosen chorus, most phrases over the lead\'s singing', () => {
    expect(written.empty).toEqual([]);
    let over = 0;
    let all = 0;
    for (const c of choruses) {
      const notes = adlibs(written.song, c);
      expect(notes.length, c).toBeGreaterThan(0);
      // a phrase: notes straight after one another (its notes are sung without a gap)
      const phrases: (typeof notes)[] = [];
      for (const n of notes) {
        const last = phrases.at(-1)?.at(-1);
        if (last && Math.abs(last.start + last.duration - n.start) < EPS) phrases.at(-1)!.push(n);
        else phrases.push([n]);
      }
      for (const ph of phrases) {
        all++;
        if (ph.some((n) => lead(written.song, c).some((l) => overlaps(n, l)))) over++;
      }
    }
    expect(over / all).toBeGreaterThan(0.5);
  });

  it('every ad-lib note against every lead note sounding with it is a third, fifth, sixth or octave (3, 4, 7, 8, 9, 12, 15 or 16 semitones), above the lead', () => {
    for (const c of choruses) {
      for (const n of adlibs(written.song, c)) {
        for (const l of lead(written.song, c).filter((x) => overlaps(n, x))) {
          expect(CONSONANT.has(n.midi - l.midi), `${c} beat ${n.start}: ad-lib ${n.midi} over lead ${l.midi}`).toBe(true);
        }
      }
    }
  });

  it('every ad-lib note sits on a note of the chord under it', () => {
    for (const c of choruses) {
      const section = written.song.songStructure.find((s) => s.name === c)!;
      for (const n of adlibs(written.song, c)) {
        const chord = parseChord(section.bars[Math.floor(n.start / 4)]!.chords[Math.floor(n.start % 4)]!);
        const pcs = chord.intervals.map((i) => (chord.root + i) % 12);
        expect(pcs, `${c} beat ${n.start}`).toContain(((n.midi % 12) + 12) % 12);
      }
    }
  });

  it('sings the lines given, phrase by phrase, every phrase ending its own', () => {
    const words = choruses.flatMap((c) => adlibs(written.song, c).map((n) => n.word.replace(/-$/u, '').toLowerCase()));
    expect(words.join(' ')).toMatch(/oh yeah|come on|take me home|hey/u);
  });

  it('the same settings give the same notes; another take gives other notes', () => {
    const again = writeAdlibs(song, settings);
    const other = writeAdlibs(song, { ...settings, take: 2 });
    const all = (s: Song) => choruses.map((c) => adlibs(s, c));
    expect(all(again.song)).toEqual(all(written.song));
    expect(all(other.song)).not.toEqual(all(written.song));
  });

  it('takes verses too, and refuses a section the lead does not sing, naming it', () => {
    const verse = sungSections(song).find((s) => s.name.startsWith('verse'))!.name;
    expect(writeAdlibs(song, { ...settings, sections: [verse] }).empty).toEqual([]);
    expect(() => writeAdlibs(song, { ...settings, sections: ['intro'] })).toThrow(/intro/u);
  });

  it('an unknown word is refused, naming it', () => {
    expect(() => writeAdlibs(song, { ...settings, lines: ['oh zorblax'] })).toThrow(TrackEditError);
    expect(() => writeAdlibs(song, { ...settings, lines: ['oh zorblax'] })).toThrow(/zorblax/iu);
  });

  it('keeps its settings on the song, and removeAdlibs takes the lane and the settings away', () => {
    expect(adlibsOf(written.song)).toEqual(settings);
    parseSong(written.song);
    const removed = removeAdlibs(written.song);
    expect(adlibsOf(removed)).toBeUndefined();
    expect(removed.instrumentDefinitions.some((d) => d.name === ADLIBS_TRACK)).toBe(false);
    expect(Object.values(removed.arrangement).some((a) => a.overrides[ADLIBS_TRACK] !== undefined || a.instruments[ADLIBS_TRACK] !== undefined)).toBe(false);
    expect(removed.arrangement).toEqual(song.arrangement);
  });
});

const take = (segment: string, track: string, n: string): SungTake => ({
  segment, track, kind: 'soulx-vocal', sha256: n.repeat(64), durationSeconds: 8, modelId: 'soulx-singer', modelVersion: 'v1', seed: 1,
});
const adlibTakes = (s: Song) => s.aiArtifacts.filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.instrument === ADLIBS_TRACK);

describe('ad-lib takes', () => {
  const sung = applyAdlibTakes(written.song, choruses.map((c) => take(c, ADLIBS_TRACK, 'a')));

  it('applyAdlibTakes replaces only Ad-libs takes and they are fresh', () => {
    expect(adlibTakes(sung).length).toBe(choruses.length);
    for (const a of adlibTakes(sung)) expect(isTakeFresh(sung, a)).toBe(true);
    const again = applyAdlibTakes(sung, [take(choruses[0]!, ADLIBS_TRACK, 'b')]);
    expect(adlibTakes(again).length).toBe(choruses.length);
    expect(adlibTakes(again).find((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === choruses[0])!.output.sha256).toBe('b'.repeat(64));
    expect(() => applyAdlibTakes(sung, [take(choruses[0]!, 'Vocal', 'c')])).toThrow(/Ad-libs/u);
  });

  it("Sing's result (partial or full) leaves the Ad-libs takes in place", () => {
    const melody = Object.fromEntries(choruses.map((c) => [c, lead(sung, c).map((n) => ({ start: n.start, duration: n.duration, midi: n.midi }))]));
    const full = applySungVocals(sung, { melody, takes: choruses.map((c) => take(c, 'Vocal', 'd')) });
    expect(adlibTakes(full).length).toBe(choruses.length);
    const partial = applySungVocals(sung, { melody: { [choruses[0]!]: melody[choruses[0]!]! }, takes: [take(choruses[0]!, 'Vocal', 'e')] }, { partial: true });
    expect(adlibTakes(partial).length).toBe(choruses.length);
  });
});

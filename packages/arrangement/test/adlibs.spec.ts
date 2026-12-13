// Ad-libs sung by SoulX (docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md): the phrases the app writes on the
// "Ad-libs" lane. Owner 2026-12-13: "Ad-libs should generally overlap with the singing voice, not just sing in the
// breaks. The melody needs to work with the main melody of course."
import { describe, expect, it } from 'vitest';
import { parseChord } from '@casperaki/music-theory';
import { ACE_LAYER_KIND, ADLIBS_TRACK, adlibsOf, isTakeFresh, laneSungNotes, leadSungNotes, parseSong, type AdlibsSettings, type Song } from '@casperaki/song-schema';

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
/** The ad-lib singer's range (MIDI): a voice around the lead's. */
const RANGE = { low: 60, high: 79 };
const written = writeAdlibs(song, settings, RANGE);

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

  it('sings through the whole melody, not only in its breaks: an ad-lib sounds for most of the time the lead sings', () => {
    // owner 2026-12-13: "the ad libs need to sing over the whole melody not just in breaks"
    for (const take of [1, 2, 3]) {
      const out = writeAdlibs(song, { ...settings, take }, RANGE).song;
      for (const c of choruses) {
        const l = lead(out, c);
        const a = adlibs(out, c);
        let sung = 0;
        let covered = 0;
        for (let t = l[0]!.start; t < l.at(-1)!.start + l.at(-1)!.duration; t += 0.25) {
          if (!l.some((n) => n.start <= t + EPS && t < n.start + n.duration - EPS)) continue;
          sung++;
          if (a.some((n) => n.start <= t + EPS && t < n.start + n.duration - EPS)) covered++;
        }
        expect(covered / sung, `take ${take} ${c}`).toBeGreaterThan(0.6);
      }
    }
  });

  it('repeats the lines when there are not enough words to cover the melody', () => {
    // owner 2026-12-13: "If there's not enough words, we need to repeat them."
    const out = writeAdlibs(song, { ...settings, lines: ['oh yeah'] }, RANGE).song;
    for (const c of choruses) {
      // a phrase ends where the next note does not follow straight on
      const notes = adlibs(out, c);
      const phrases = notes.filter((n, i) => notes[i + 1] === undefined || notes[i + 1]!.start > n.start + n.duration + EPS).length;
      expect(phrases, c).toBeGreaterThanOrEqual(4);
    }
  });

  it('every ad-lib note against every lead note sounding with it is a third, fifth, sixth or octave (3, 4, 7, 8, 9, 12, 15 or 16 semitones), within the singer\'s range', () => {
    for (const c of choruses) {
      for (const n of adlibs(written.song, c)) {
        for (const l of lead(written.song, c).filter((x) => overlaps(n, x))) {
          expect(CONSONANT.has(Math.abs(n.midi - l.midi)), `${c} beat ${n.start}: ad-lib ${n.midi} with lead ${l.midi}`).toBe(true);
        }
        expect(n.midi, `${c} beat ${n.start}`).toBeGreaterThanOrEqual(RANGE.low);
        expect(n.midi, `${c} beat ${n.start}`).toBeLessThanOrEqual(RANGE.high);
      }
    }
  });

  it('every ad-lib note sits on a note of every chord it sounds over', () => {
    for (const take of [1, 2, 3, 4]) {
    const out = writeAdlibs(song, { ...settings, take }, RANGE).song;
    for (const c of choruses) {
      const section = out.songStructure.find((s) => s.name === c)!;
      for (const n of adlibs(out, c)) {
        // every chord the note sounds over, not only the one it starts on
        for (let b = Math.floor(n.start); b < n.start + n.duration - EPS; b++) {
          const chord = parseChord(section.bars[Math.floor(b / 4)]!.chords[b % 4]!);
          const pcs = chord.intervals.map((i) => (chord.root + i) % 12);
          expect(pcs, `take ${take} ${c} beat ${n.start} (held over beat ${b})`).toContain(((n.midi % 12) + 12) % 12);
        }
      }
    }
    }
  });

  it('a singer lower than the lead sings under it, in harmony and in range', () => {
    const low = { low: 40, high: 55 };
    const out = writeAdlibs(song, settings, low).song;
    let n = 0;
    for (const c of choruses) {
      for (const a of adlibs(out, c)) {
        n++;
        expect(a.midi).toBeGreaterThanOrEqual(low.low);
        expect(a.midi).toBeLessThanOrEqual(low.high);
        for (const l of lead(out, c).filter((x) => overlaps(a, x))) expect(CONSONANT.has(l.midi - a.midi), `${c} beat ${a.start}: ad-lib ${a.midi} under lead ${l.midi}`).toBe(true);
      }
    }
    expect(n).toBeGreaterThan(0);
  });

  it('sings the lines given, phrase by phrase, every phrase ending its own', () => {
    const words = choruses.flatMap((c) => adlibs(written.song, c).map((n) => n.word.replace(/-$/u, '').toLowerCase()));
    expect(words.join(' ')).toMatch(/oh yeah|come on|take me home|hey/u);
  });

  it('the same settings give the same notes; another take gives other notes', () => {
    const again = writeAdlibs(song, settings, RANGE);
    const other = writeAdlibs(song, { ...settings, take: 2 }, RANGE);
    const all = (s: Song) => choruses.map((c) => adlibs(s, c));
    expect(all(again.song)).toEqual(all(written.song));
    expect(all(other.song)).not.toEqual(all(written.song));
  });

  it('takes verses too, and refuses a section the lead does not sing, naming it', () => {
    const verse = sungSections(song).find((s) => s.name.startsWith('verse'))!.name;
    expect(writeAdlibs(song, { ...settings, sections: [verse] }, RANGE).empty).toEqual([]);
    expect(() => writeAdlibs(song, { ...settings, sections: ['intro'] }, RANGE)).toThrow(/intro/u);
  });

  it('an unknown word is refused, naming it', () => {
    expect(() => writeAdlibs(song, { ...settings, lines: ['oh zorblax'] }, RANGE)).toThrow(TrackEditError);
    expect(() => writeAdlibs(song, { ...settings, lines: ['oh zorblax'] }, RANGE)).toThrow(/zorblax/iu);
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

  it('a change to the lead under them makes their take out of date (they may clash with it now); other sections stay fresh', () => {
    const c = choruses[0]!;
    const changed = structuredClone(sung) as Song;
    const bars = (changed.arrangement[c]!.overrides['Vocal'] as { bars: { notes: Record<string, { note: number }[]> }[] }).bars;
    const first = Object.values(bars.find((b) => Object.keys(b.notes).length > 0)!.notes)[0]![0]!;
    first.note += 2;
    const fresh = (s: Song, seg: string) => isTakeFresh(s, adlibTakes(s).find((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === seg)!);
    expect(fresh(changed, c)).toBe(false);
    for (const o of choruses.slice(1)) expect(fresh(changed, o)).toBe(true);
  });

  it("Sing's result (partial or full) leaves the Ad-libs takes in place", () => {
    const melody = Object.fromEntries(choruses.map((c) => [c, lead(sung, c).map((n) => ({ start: n.start, duration: n.duration, midi: n.midi }))]));
    const full = applySungVocals(sung, { melody, takes: choruses.map((c) => take(c, 'Vocal', 'd')) });
    expect(adlibTakes(full).length).toBe(choruses.length);
    const partial = applySungVocals(sung, { melody: { [choruses[0]!]: melody[choruses[0]!]! }, takes: [take(choruses[0]!, 'Vocal', 'e')] }, { partial: true });
    expect(adlibTakes(partial).length).toBe(choruses.length);
  });

  /** An Ad-libs clip made by the old ACE ad-libs (before 2026-12-13). */
  const aceClip = (segment: string) => ({
    id: `${ACE_LAYER_KIND}:${segment}:${ADLIBS_TRACK}:ffffffff`, kind: ACE_LAYER_KIND, modelId: 'ace-step', modelVersion: 'lego', seed: 1, prompt: 'ad-libs',
    conditioning: { hashes: ['0'.repeat(64)] }, output: { uri: `vocal-take:${'f'.repeat(64)}.ogg`, sha256: 'f'.repeat(64), durationSeconds: 8 },
    attachedTo: { scope: 'segment' as const, segment, instrument: ADLIBS_TRACK },
  });

  it('removing the ad-libs (Remove ad-libs, or deleting the Ad-libs track) leaves nothing of them: lane, settings, sung and old ACE clips', () => {
    // owner 2026-12-13: "I deleted the ad libs after singing, but the menu still said Edit"
    const withAce = parseSong({ ...sung, aiArtifacts: [...sung.aiArtifacts, aceClip(choruses[0]!)] });
    const removed = removeAdlibs(withAce);
    expect(adlibsOf(removed)).toBeUndefined();
    expect(adlibTakes(removed)).toEqual([]);
    expect(removed.arrangement).toEqual(song.arrangement);
  });

  it('deleting the ad-libs in some sections removes them there only; the last section gone removes them all', () => {
    const [first, ...others] = choruses;
    const one = removeAdlibs(sung, [first!]);
    expect(adlibsOf(one)!.sections).toEqual(others);
    expect(adlibs(one, first!)).toEqual([]);
    expect(adlibTakes(one).map((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment)).toEqual(others);
    for (const c of others) expect(adlibs(one, c)).toEqual(adlibs(sung, c));
    for (const a of adlibTakes(one)) expect(isTakeFresh(one, a)).toBe(true);
    const all = removeAdlibs(one, others);
    expect(adlibsOf(all)).toBeUndefined();
    expect(all.arrangement).toEqual(song.arrangement);
  });

  it('new ad-libs replace old ACE ad-libs on the track, so the two never play together', () => {
    const withAce = parseSong({ ...song, aiArtifacts: [...song.aiArtifacts, aceClip(choruses[0]!)] });
    expect(writeAdlibs(withAce, settings, RANGE).song.aiArtifacts.some((a) => a.kind === ACE_LAYER_KIND)).toBe(false);
  });
});

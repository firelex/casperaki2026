// The drop chops as "It Ain't Me" does them (owner 2026-12-03): a riff of neighbouring scale notes and a beat gate.
import { describe, expect, it } from 'vitest';

import { createRng } from '@casperaki/music-theory';
import { leadSungNotes, sectionStartSec } from '@casperaki/song-schema';
import { linesOf } from '@casperaki/song-schema/vocal-fx-moments';
import { applyLyricsFirst, freshGenerateParams, generatorParams, lyricsFirstParts, orchestrate, SUNG_MELODY_PARAM, writeMelody } from '@casperaki/arrangement';

import { CHOP_POST_SEC, CHOP_PRE_SEC, consonantLeadSec, riffInMetre, withConsonants, chopPreset, chopSyllables, gate, heldSyllables, chopsLowpass, lowpass, nearestChordNote, pingPong, renderChops, riffNotes, type ChopOptions } from '../src/sing/dropChops.js';

describe('drop chops', () => {
  it('the riff takes four neighbouring notes of the song\'s scale around the sung pitch', () => {
    expect(riffNotes('Am', 62)).toEqual([60, 62, 64, 65]); // C4 D4 E4 F4, the reference's riff
    expect(riffNotes('A', 61)).toEqual([59, 61, 62, 64]); // B3 C#4 D4 E4
  });

  it('on chord notes, a riff note moves to the nearest note of the chord under it, a tie going down', () => {
    expect(nearestChordNote(62, 'C')).toBe(60); // D4 between C4 and E4
    expect(nearestChordNote(65, 'C')).toBe(64); // F4 to E4
    expect(nearestChordNote(69, 'Am')).toBe(69); // A4 is in it
    expect(nearestChordNote(66, 'A7')).toBe(67); // F#4 to G4, the seventh
  });

  it('the gate cuts the first 16th of every beat by about 18 dB and leaves the rest', () => {
    const spb = 0.5;
    const out = new Float32Array(44100).fill(1);
    gate(out, spb, 0);
    const at = (sec: number) => out[Math.round(sec * 44100)]!;
    expect(20 * Math.log10(at(0.06))).toBeCloseTo(-18, 0);
    expect(at(0.3)).toBe(1);
    expect(20 * Math.log10(at(0.56))).toBeCloseTo(-18, 0);
  });
});

// Owner 2026-12-13: a chorus turned into vocal chops (Turn into vocal chops): its own chops over it alone.
describe('a section turned into vocal chops', () => {
  const written = applyLyricsFirst(orchestrate({ genre: 'schlager', key: 'C', bpm: 120, seed: 'lines', params: { catchyMelodies: true } }), {
    verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
    chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
  });
  const chorus = written.songStructure.find((s) => s.name.startsWith('chorus'))!;
  // as sung: its written notes recorded as the sung melody (what Sing records)
  const gen = written.generator as unknown as { params: { params: Record<string, unknown> } };
  const song = { ...written, generator: { ...gen, params: { ...gen.params, params: { ...gen.params.params, [SUNG_MELODY_PARAM]: { [chorus.name]: leadSungNotes(written, chorus.name).notes } } } } } as unknown as typeof written;
  // a stand-in take: a tone over the whole song
  const take = new Float32Array(44100 * 240).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / 44100));
  const held = heldSyllables(song, chorus.name);
  const opts = (over: Partial<ChopOptions> = {}): ChopOptions => ({ pick: chopPreset(song, held, 'line'), variation: 0, stutter: true, blips: 'some', lowpassHz: null, delay: null, gapsOnly: false, ...over });
  const render = (over: Partial<ChopOptions> = {}) => {
    const r = renderChops(song, take, chorus.name, [chorus], createRng('t'), opts(over));
    if (typeof r === 'string') throw new Error(r);
    return r;
  };
  /** The rendered chops' samples (left channel) as floats. */
  const samples = (wav: Buffer) => {
    const out = new Float32Array((wav.length - 44) / 4);
    for (let i = 0; i < out.length; i++) out[i] = wav.readInt16LE(44 + i * 4) / 32768;
    return out;
  };

  it("every word lands on its beat, however much lead-in its chop has (owner 2026-12-13: after a rebuild every chop was early)", () => {
    // a take silent but for a burst where each word starts: in the chops each burst must start on a beat (a chop's tail
    // may touch the next burst's first sample, so onsets closer than 0.35 s are one)
    const bursts = new Float32Array(44100 * 240);
    for (const h of held) for (let i = 0; i < 0.03 * 44100; i++) bursts[Math.round(h.fromSec * 44100) + i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 44100);
    const r = renderChops(song, bursts, chorus.name, [chorus], createRng('t'), opts({ stutter: false, blips: 'none', rhythm: 'beats', delay: null, lowpassHz: null, overlap: false }));
    if (typeof r === 'string') throw new Error(r);
    const x = samples(r.wav);
    const beat = 60 / song.bpm;
    const onsets: number[] = [];
    for (let i = 1; i < x.length; i++) if (Math.abs(x[i]!) > 0.02 && (onsets.length === 0 || i / 44100 - onsets.at(-1)! > 0.35)) onsets.push(i / 44100);
    expect(onsets.length).toBeGreaterThan(8);
    for (const t of onsets) expect(Math.abs(t - Math.round(t / beat) * beat), `a word at ${t.toFixed(3)} s`).toBeLessThan(0.008);
  });

  it('plays over the section alone, from its start to its end, and is not silent', () => {
    const r = render();
    expect(r.startSec).toBeCloseTo(sectionStartSec(song, chorus.name), 6);
    expect(r.frames / 44100).toBeCloseTo((chorus.bars.length * 4 * 60) / song.bpm, 3);
    expect(r.wav.length).toBeGreaterThan(44 + r.frames * 4 - 1);
  });

  // owner 2026-12-13: "where I can remove or mute individual chops" (docs/superpowers/specs/2026-12-13-chop-by-chop-design.md)
  describe('single chops', () => {
    const plain = { stutter: false, blips: 'none' as const };
    const energy = (wav: Buffer, from: number, to: number) => {
      const x = samples(wav);
      let e = 0;
      for (let i = Math.max(0, Math.round(from * 44100)); i < Math.min(x.length, Math.round(to * 44100)); i++) e += x[i]! * x[i]!;
      return e;
    };

    it('lists every chop it placed: a key, where it plays in the clip and how long, its word', () => {
      const r = render(plain);
      expect(r.chops.length).toBeGreaterThan(8);
      expect(new Set(r.chops.map((c) => c.key)).size).toBe(r.chops.length);
      for (const c of r.chops) {
        expect(c.atSec).toBeGreaterThanOrEqual(0);
        expect(c.atSec + c.lengthSec).toBeLessThanOrEqual(r.frames / 44100 + 1e-6);
        expect(c.word.length).toBeGreaterThan(0);
      }
      expect(r.chops.map((c) => c.atSec)).toEqual([...r.chops.map((c) => c.atSec)].sort((a, b) => a - b));
      expect(render(plain).chops).toEqual(r.chops);
    });

    it('a removed chop is silent and gone from the list; a muted one is silent and still listed; the others keep their level', () => {
      const full = render(plain);
      const c = full.chops[4]!;
      const removed = render({ ...plain, removed: [c.key] });
      const muted = render({ ...plain, muted: [c.key] });
      expect(removed.chops.map((x) => x.key)).not.toContain(c.key);
      expect(muted.chops.map((x) => x.key)).toContain(c.key);
      // its middle (away from its neighbours' edges) goes quiet
      const mid = [c.atSec + 0.25 * c.lengthSec, c.atSec + 0.75 * c.lengthSec] as const;
      expect(energy(removed.wav, ...mid)).toBeLessThan(0.05 * energy(full.wav, ...mid));
      expect(energy(muted.wav, ...mid)).toBeLessThan(0.05 * energy(full.wav, ...mid));
      // a chop well before it plays exactly as before: taking one out does not make the rest louder
      const early = full.chops[1]!;
      const span = [early.atSec + 0.25 * early.lengthSec, early.atSec + 0.75 * early.lengthSec] as const;
      expect(energy(removed.wav, ...span)).toBeCloseTo(energy(full.wav, ...span), 6);
    });
  });

  // owner 2026-12-13: the overlap into the next word "was actually quite nice"; "switch this individually on each chop"
  it('a chop switched to run into the next word is cut differently; the chops before it play as they did', () => {
    // a take that differs everywhere (a noise), so a different cut sounds different
    let seed = 1;
    const noise = new Float32Array(44100 * 240).map(() => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.6);
    const cut = (over: Partial<ChopOptions>) => {
      const r = renderChops(song, noise, chorus.name, [chorus], createRng('t'), opts({ stutter: false, blips: 'none', rhythm: 'beats', ...over }));
      if (typeof r === 'string') throw new Error(r);
      return { ...r, x: samples(r.wav) };
    };
    const clean = cut({ overlap: false });
    const c = clean.chops[5]!;
    const one = cut({ overlap: false, overlapFlip: [c.key] });
    const span = (r: typeof clean, from: number, to: number) => Array.from(r.x.slice(Math.round(from * 44100), Math.round(to * 44100)));
    expect(span(one, 0, clean.chops[4]!.atSec)).toEqual(span(clean, 0, clean.chops[4]!.atSec));
    expect(span(one, c.atSec, c.atSec + c.lengthSec)).not.toEqual(span(clean, c.atSec, c.atSec + c.lengthSec));
    // the whole section running into the next word, but that chop clean: the same as before for it alone
    const all = cut({ overlap: true });
    const allButOne = cut({ overlap: true, overlapFlip: [c.key] });
    expect(span(all, c.atSec, c.atSec + c.lengthSec)).not.toEqual(span(allButOne, c.atSec, c.atSec + c.lengthSec));
  });

  it("'line': one line's held syllables in the order sung, the line with the title's words; 'pair': two held words", () => {
    const line = chopSyllables(song, chorus.name, 'line');
    expect(line.length).toBeGreaterThan(1);
    // in order, every one held (half a beat or longer: shorter ones made clipped blips, owner 2026-12-13)
    expect(line.map((x) => x.fromSec)).toEqual([...line.map((x) => x.fromSec)].sort((a, b) => a - b));
    expect(Math.min(...line.map((x) => (x.lengthSec * song.bpm) / 60))).toBeGreaterThanOrEqual(0.4);
    // titled after a held word of another line: that line
    const other = chopSyllables({ ...song, title: 'zzz' }, chorus.name, 'pair');
    const pair = chopSyllables(song, chorus.name, 'pair');
    expect(pair).toHaveLength(2);
    expect(new Set(pair.map((x) => x.word.toLowerCase())).size).toBe(2);
    expect(other).toEqual(pair);
    const lastWord = chopSyllables(song, chorus.name, 'pair')[0]!.word;
    expect(chopSyllables({ ...song, title: lastWord }, chorus.name, 'line').some((x) => x.word === lastWord)).toBe(true);
  });

  it('a verse that is not sung has no held syllable to chop', () => {
    const verse = song.songStructure.find((s) => s.name.startsWith('verse'))!;
    expect(heldSyllables(song, verse.name)).toEqual([]);
  });

  // Owner 2026-12-13: "more creative control" over the chops.
  it('sings the syllables picked, refusing one the section does not hold', () => {
    expect(() => render({ pick: [held.length] })).toThrow(/no syllable/u);
    expect(samples(render({ pick: [0] }).wav).some((v) => v !== 0)).toBe(true);
  });

  it('another variation is another riff; the same options make the same chops', () => {
    expect(render().wav.equals(render().wav)).toBe(true);
    const r = (variation: number) => renderChops(song, take, chorus.name, [chorus], createRng(`t:${variation}`), opts({ variation }));
    expect((r(1) as { wav: Buffer }).wav.equals((r(2) as { wav: Buffer }).wav)).toBe(false);
  });

  it('the stutter off leaves the beats uncut; the gaps only version is silent where the lead sings', () => {
    expect(render({ stutter: false }).wav.equals(render().wav)).toBe(false);
    const gaps = samples(render({ gapsOnly: true, stutter: false }).wav);
    const line = linesOf(song).find((l) => l.segment === chorus.name)!;
    const spb = 60 / song.bpm;
    const mid = Math.round(((line.notes[0]!.start + line.sungEnds.at(-1)!) / 2) * spb * 44100);
    expect(gaps.slice(mid - 2000, mid + 2000).every((v) => v === 0)).toBe(true);
  });

  it('the delay repeats the chops on the beat, left then right, each quieter', () => {
    const spb = 0.5;
    const click = new Float32Array(44100 * 3);
    click[0] = 1;
    const [l, r] = pingPong(click, spb, '1/8');
    const peakNear = (x: Float32Array, sec: number) => Math.max(...x.slice(Math.round(sec * 44100) - 50, Math.round(sec * 44100) + 50).map(Math.abs));
    expect(peakNear(l, 0.25)).toBeGreaterThan(0.05);
    expect(peakNear(r, 0.25)).toBe(0);
    expect(peakNear(r, 0.5)).toBeGreaterThan(0);
    expect(peakNear(r, 0.5)).toBeLessThan(peakNear(l, 0.25));
    expect(render({ delay: '3/16' }).wav.equals(render().wav)).toBe(false);
  });

  it('an octave lower sings the riff at half the pitch, a fifth lower or higher a fifth away (owner 2026-12-13); chord notes sing other pitches than scale notes', () => {
    // the dry chops' pitch, from how often the signal crosses zero (the stand-in take is one tone)
    const crossings = (over: Partial<ChopOptions>) => {
      const x = samples(render({ stutter: false, blips: 'none', ...over }).wav);
      let n = 0;
      for (let i = 1; i < x.length; i++) if (x[i - 1]! < 0 !== x[i]! < 0 && Math.abs(x[i]!) + Math.abs(x[i - 1]!) > 1e-3) n++;
      return n;
    };
    const sung = crossings({ octave: 0 });
    // (the ambience's tails add crossings of their own: a rough measure)
    expect(crossings({ octave: -1 }) / sung).toBeGreaterThan(0.45);
    expect(crossings({ octave: -1 }) / sung).toBeLessThan(0.65);
    expect(crossings({ octave: 1 }) / sung).toBeGreaterThan(1.5); // played twice as fast, a short syllable runs out sooner
    expect(crossings({ octave: 1 }) / sung).toBeLessThan(2.2);
    expect(crossings({}) ).toBe(sung);
    // a fifth lower or higher (owner 2026-12-13, in place of the octave): about 2^(-7/12) = 0.67, or 1.5 times, the
    // notes snapped to the scale and chords
    expect(crossings({ fifth: -1 }) / sung).toBeGreaterThan(0.55);
    expect(crossings({ fifth: -1 }) / sung).toBeLessThan(0.8);
    expect(crossings({ fifth: 1 }) / sung).toBeGreaterThan(1.2);
    expect(crossings({ fifth: 1 }) / sung).toBeLessThan(1.7);
    expect(samples(render({ notes: 'chord' }).wav)).not.toEqual(samples(render({ notes: 'scale' }).wav));
  });

  it('a simpler rhythm (owner 2026-12-13): every beat, or beats 1 and 3, starting on the first beat', () => {
    const spb = 60 / song.bpm;
    // the chops' level per 16th: loud just after the beats they start on
    const level = (over: Partial<ChopOptions>) => {
      const x = samples(render({ stutter: false, blips: 'none', ...over }).wav);
      const n = Math.round((spb / 4) * 44100);
      return Array.from({ length: Math.floor(x.length / n) }, (_, k) => Math.sqrt(x.slice(k * n, (k + 1) * n).reduce((a, v) => a + v * v, 0) / n));
    };
    // the syncopated riff enters on the and of beat 1 (its third 16th): the first 16th is silent
    expect(level({ rhythm: 'riff' })[0]!).toBeLessThan(0.001);
    for (const rhythm of ['beats', 'halves'] as const) {
      // a note on the first beat
      expect(level({ rhythm })[0]!, rhythm).toBeGreaterThan(0.01);
      expect(samples(render({ rhythm }).wav)).not.toEqual(samples(render({ rhythm: 'riff' }).wav));
    }
    expect(samples(render({}).wav)).toEqual(samples(render({ rhythm: 'riff' }).wav));
  });

  it('the low-pass filter takes the highs away and keeps the lows', () => {
    const tone = (hz: number) => new Float32Array(44100).map((_, i) => Math.sin((2 * Math.PI * hz * i) / 44100));
    const rms = (x: Float32Array) => Math.sqrt(x.slice(4410).reduce((a, v) => a + v * v, 0) / (x.length - 4410));
    const high = tone(8000);
    const low = tone(200);
    lowpass(high, 1000);
    lowpass(low, 1000);
    expect(20 * Math.log10(rms(high) / Math.SQRT1_2)).toBeLessThan(-30);
    expect(20 * Math.log10(rms(low) / Math.SQRT1_2)).toBeGreaterThan(-0.5);
  });
});


describe('the chops low-pass below 1 kHz (owner 2026-12-13: "a true low-pass filter effect, which means going below 1khz")', () => {
  const sine = (hz: number) => Float32Array.from({ length: 44100 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / 44100));
  const peakAfter = (x: Float32Array) => x.subarray(22050).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  it('250 and 500 Hz are steep (24 dB an octave): a 2 kHz tone all but gone', () => {
    const at250 = sine(2000);
    chopsLowpass(at250, 250);
    expect(peakAfter(at250)).toBeLessThan(0.002);
    const at500 = sine(2000);
    chopsLowpass(at500, 500);
    expect(peakAfter(at500)).toBeLessThan(0.01);
  });
  it('a tone under the cutoff passes', () => {
    const low = sine(100);
    chopsLowpass(low, 500);
    expect(peakAfter(low)).toBeGreaterThan(0.9);
  });
  it('1 kHz and up stay as they were (12 dB an octave)', () => {
    const a = sine(4000);
    const b = sine(4000);
    chopsLowpass(a, 1000);
    lowpass(b, 1000);
    expect(a).toEqual(b);
  });
});

describe("a chop's consonants never reach into the next or last sung word (owner 2026-12-13: 'shots' heard twice, high then low: 'dirty chops')", () => {
  const s = { fromSec: 1, lengthSec: 0.25, midi: 60, word: 'the' };
  it('with room around it: its consonant margins whole', () => {
    expect(withConsonants({ ...s, prevEndSec: 0, nextStartSec: 3 })).toMatchObject({ fromSec: 1 - CHOP_PRE_SEC, lengthSec: 0.25 + CHOP_PRE_SEC + CHOP_POST_SEC });
  });
  it("the tail runs up to the next word's first sound (owner 2026-12-13: 'cut a bit tightly ... extend until the next phoneme')", () => {
    // a vowel on the beat: up to the beat
    const v = withConsonants({ ...s, prevEndSec: 0, nextStartSec: 1.3, nextLeadSec: 0 });
    expect(v.fromSec + v.lengthSec).toBeCloseTo(1.3, 9);
    // "shots": its "sh" starts before the beat
    const c = withConsonants({ ...s, prevEndSec: 0, nextStartSec: 1.3, nextLeadSec: consonantLeadSec(['sh', 'aa1', 't', 's']) });
    expect(c.fromSec + c.lengthSec).toBeCloseTo(1.3 - consonantLeadSec(['sh', 'aa1', 't', 's']), 9);
  });
  it('the next word sung straight after it: its own vowel is kept up to the next word\'s first sound', () => {
    const c = withConsonants({ ...s, prevEndSec: 0, nextStartSec: 1.25, nextLeadSec: consonantLeadSec(['t', 'uw1']) });
    expect(c.fromSec + c.lengthSec).toBeCloseTo(1.25 - consonantLeadSec(['t', 'uw1']), 9);
  });
  it('a lead-in where the last word ended', () => {
    expect(withConsonants({ ...s, prevEndSec: 0.98, nextStartSec: 3, nextLeadSec: 0 }).fromSec).toBeCloseTo(0.98, 9);
  });
  it("a word's first sound starts before its beat by its consonants: none for a vowel, a little for a stop, more for a hiss, more again for a cluster", () => {
    expect(consonantLeadSec(['ay1'])).toBe(0);
    expect(consonantLeadSec(['t', 'uw1'])).toBeGreaterThan(0);
    expect(consonantLeadSec(['sh', 'aa1'])).toBeGreaterThan(consonantLeadSec(['t', 'uw1']));
    expect(consonantLeadSec(['s', 'n', 'ae1', 'k'])).toBeGreaterThan(consonantLeadSec(['s', 'ah1']));
    expect(consonantLeadSec(['s', 't', 'r', 'iy1'])).toBeLessThanOrEqual(CHOP_PRE_SEC * 2);
  });
  it("each held syllable knows where its neighbours are sung, short ones too", () => {
    const written = applyLyricsFirst(orchestrate({ genre: 'schlager', key: 'C', bpm: 120, seed: 'lines', params: { catchyMelodies: true } }), {
      verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
      chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
    });
    const chorus = written.songStructure.find((x) => x.name.startsWith('chorus'))!;
    const gen = written.generator as unknown as { params: { params: Record<string, unknown> } };
    const sung = { ...written, generator: { ...gen, params: { ...gen.params, params: { ...gen.params.params, [SUNG_MELODY_PARAM]: { [chorus.name]: leadSungNotes(written, chorus.name).notes } } } } } as unknown as typeof written;
    const held = heldSyllables(sung, chorus.name);
    expect(held.length).toBeGreaterThan(2);
    for (const h of held) {
      if (h.nextStartSec !== undefined) expect(h.nextStartSec).toBeGreaterThanOrEqual(h.fromSec + h.lengthSec - 1e-9);
      if (h.nextStartSec !== undefined) expect(h.nextLeadSec).toBeGreaterThanOrEqual(0);
      if (h.prevEndSec !== undefined) expect(h.prevEndSec).toBeLessThanOrEqual(h.fromSec + 1e-9);
    }
    expect(held.filter((h) => h.nextStartSec !== undefined).length).toBeGreaterThan(held.length / 2);
  });
});

// Metre (task 14 of docs/superpowers/plans/2026-12-19-three-four-six-eight): a bar of 3/4 or 6/8 holds 12 sixteenths;
// the riff keeps the onsets that fall inside it, bar by bar, so no chop lands past its bar.
describe('chops on the waltz stay inside bars', () => {
  it('the riff in a bar of 12 sixteenths keeps its onsets inside each bar; in 4/4 it is as it was', () => {
    expect(riffInMetre(12, [2, 10, 14, 18, 26, 30])).toEqual([2, 10, 14, 22]);
    expect(riffInMetre(12, [0, 4, 8, 12, 16, 20, 24, 28])).toEqual([0, 4, 8, 12, 16, 20]);
    expect(riffInMetre(16, [2, 3, 10, 14, 18, 26, 28, 30])).toEqual([2, 3, 10, 14, 18, 26, 28, 30]);
  });

  const melodied = writeMelody(orchestrate(freshGenerateParams({ genre: 'ballad', key: 'C', bpm: 96, seed: 'chops-waltz', timeSignature: '3/4', allowAnyMetre: true })));
  const chorusName = melodied.songStructure.find((s) => s.name.startsWith('chorus'))!.name;
  const WORDS = ['You gotta feel it now', 'Take me home tonight', 'Maybe I was wrong', 'Hold me till the light'];
  const written = applyLyricsFirst(melodied, Object.fromEntries(lyricsFirstParts(generatorParams(melodied)).map((p) => [p.part, Array.from({ length: p.lines }, (_, i) => WORDS[i % WORDS.length]!)])));
  const chorus = written.songStructure.find((s) => s.name === chorusName)!;
  const gen = written.generator as unknown as { params: { params: Record<string, unknown> } };
  const song = { ...written, generator: { ...gen, params: { ...gen.params, params: { ...gen.params.params, [SUNG_MELODY_PARAM]: { [chorus.name]: leadSungNotes(written, chorus.name).notes } } } } } as unknown as typeof written;
  const held = heldSyllables(song, chorus.name);

  it('every beat of a waltz bar takes a chop, three a bar, and each word starts on its beat inside the bar', () => {
    const bursts = new Float32Array(44100 * 240);
    for (const h of held) for (let i = 0; i < 0.03 * 44100; i++) bursts[Math.round(h.fromSec * 44100) + i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 44100);
    const r = renderChops(song, bursts, chorus.name, [chorus], createRng('t'), { pick: chopPreset(song, held, 'line'), variation: 0, stutter: false, blips: 'none', lowpassHz: null, delay: null, gapsOnly: false, rhythm: 'beats', overlap: false });
    if (typeof r === 'string') throw new Error(r);
    const beat = 60 / song.bpm;
    expect(r.frames / 44100).toBeCloseTo((chorus.bars.length * 3 * 60) / song.bpm, 3);
    // a chop a beat: three a bar over the riff's bars (every two bars)
    expect(r.chops.length).toBe(Math.floor(chorus.bars.length / 2) * 6);
    for (const c of r.chops) {
      const onset = Math.round((c.atSec + 0.2) / beat - 0.2 / beat);
      const [, bar, i] = c.key.split(':').map(Number) as [number, number, number];
      expect(Math.floor(i / 3), c.key).toBeLessThan(2);
      expect(c.atSec, c.key).toBeLessThan((bar + 2) * 3 * beat);
      expect(onset, c.key).toBeGreaterThanOrEqual(bar * 3 - 1);
    }
  });

  it('the syncopated riff: no chop starts past the two bars it plays in', () => {
    const take = new Float32Array(44100 * 240).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / 44100));
    const r = renderChops(song, take, chorus.name, [chorus], createRng('t'), { pick: chopPreset(song, held, 'line'), variation: 0, stutter: true, blips: 'none', lowpassHz: null, delay: null, gapsOnly: false, rhythm: 'riff' });
    if (typeof r === 'string') throw new Error(r);
    const beat = 60 / song.bpm;
    for (const c of r.chops) {
      const bar = Number(c.key.split(':')[1]);
      expect(c.atSec, c.key).toBeLessThan((bar + 2) * 3 * beat);
      expect(c.atSec + c.lengthSec, c.key).toBeLessThanOrEqual((bar + 2) * 3 * beat + 0.2);
    }
  });
});

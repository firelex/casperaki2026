// The song assistant's explanations of the open song: the chords in their key, the sung melody against key and chords,
// what a section does, what a track plays and how loud it is. Plain text for the model, from the song itself and from
// what the page measured (apps/web/src/editor/songFacts.ts).

import { LEAD_VOCAL_TRACK } from '@casperaki/arrangement';
import { computeSignalProcessor } from '@casperaki/engine-adapter';
import { parseChord, parseNoteString, scalePitchClasses } from '@casperaki/music-theory';
import { beatsPerBar, timeSignatureOf, userAudioTracks, userAudioWindow, VOCAL_FX_KIND, type Song, type TimeSignature } from '@casperaki/song-schema';
import { z } from 'zod';

import { spellingOf, type KeySpelling } from './spelling.js';


export const LevelsSchema = z.array(
  z.object({ track: z.string(), sections: z.array(z.object({ section: z.string(), rmsDb: z.number().nullable(), peakDb: z.number().nullable() })) }),
);
export type Levels = z.infer<typeof LevelsSchema>;

export const PartsSchema = z.array(
  z.object({ track: z.string(), notes: z.array(z.tuple([z.number(), z.number(), z.number().int()])), hits: z.array(z.tuple([z.string(), z.number()])) }),
);
export type Parts = z.infer<typeof PartsSchema>;

const MAJOR_NUMERALS = ['I', 'bII', 'II', 'bIII', 'III', 'IV', '#IV', 'V', 'bVI', 'VI', 'bVII', 'VII'] as const;
const MINOR_NUMERALS = ['I', 'bII', 'II', 'III', '#III', 'IV', '#IV', 'V', 'VI', '#VI', 'VII', '#VII'] as const;
const DEGREES = { major: MAJOR_NUMERALS, minor: MINOR_NUMERALS };
/** Chord types music-theory's parseChord does not know, that songs use: their notes above the root. */
const MORE_CHORDS: Readonly<Record<string, readonly number[]>> = { sus: [0, 5, 7], '5': [0, 7], '11': [0, 4, 7, 10, 14, 17] };

interface KeyedChord {
  /** The chord's name as written in the key. */
  readonly symbol: string;
  readonly numeral: string;
  /** Its notes: pitch class to name. */
  readonly tones: ReadonlyMap<number, string>;
}

function keyedChord(symbol: string, spelling: KeySpelling): KeyedChord {
  const { key } = spelling;
  const chord = parseChord(symbol);
  const suffix = /^[A-Ga-g][#b]?([^/]*)/u.exec(symbol)![1]!;
  const intervals = chord.quality === 'unknown' ? MORE_CHORDS[suffix] : chord.intervals;
  if (!intervals) throw new Error(`the assistant does not know the chord type "${suffix}" of ${symbol}`);
  const minor = intervals.includes(3);
  const degree = DEGREES[key.mode][(chord.root - key.tonic + 12) % 12]!;
  const tail = suffix === 'm' || suffix === 'min' ? '' : suffix.replace(/^m(?!aj)(in)?/u, '');
  const bass = chord.bass === undefined ? '' : ` (${spelling.note(chord.bass)} in the bass)`;
  return {
    symbol: `${spelling.note(chord.root)}${suffix}${chord.bass === undefined ? '' : `/${spelling.note(chord.bass)}`}`,
    numeral: `${minor ? degree.replace(/[IV]+/u, (n) => n.toLowerCase()) : degree}${tail}${bass}`,
    tones: new Map([
      ...(chord.bass === undefined ? [] : [[chord.bass, spelling.note(chord.bass)] as const]),
      ...intervals.map((i) => [(chord.root + i) % 12, spelling.chordNote(chord.root, i, intervals.includes(6))] as const),
    ]),
  };
}

/** A chord's place in the key: "vi7" for Am7 in C; a minor key's chords are counted on the minor scale. */
export function romanNumeral(symbol: string, key: string): string {
  return keyedChord(symbol, spellingOf(key)).numeral;
}

type Segment = Song['songStructure'][number];
const barsOf = (seg: Segment) => seg.lengthInBars ?? seg.bars.length;
const chordsOf = (bar: Segment['bars'][number]) => bar.chords.filter((c, i) => i === 0 || c !== bar.chords[i - 1]).map(String);
const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

export function explainChords(song: Song, section?: string): string {
  const spelling = spellingOf(song.key);
  const { key } = spelling;
  const respelled = new Map<string, string>();
  const scale = new Set(scalePitchClasses(key));
  const outside = new Map<string, string>();
  const lines = song.songStructure
    .filter((s) => section === undefined || s.name === section)
    .map((seg) => {
      const bars = seg.bars.map(chordsOf);
      const size = [1, 2, 4, 8].find((n) => n < bars.length && bars.every((b, i) => b.join(' ') === bars[i % n]!.join(' ')));
      const chords = bars.map((b) =>
        b.map((symbol) => {
          const c = keyedChord(symbol, spelling);
          if (c.symbol !== symbol) respelled.set(symbol, c.symbol);
          const foreign = [...c.tones].filter(([t]) => !scale.has(t)).map(([, name]) => name);
          if (foreign.length) outside.set(symbol, `- ${c.symbol} (${c.numeral}) has notes from outside the key: ${foreign.join(', ')}.`);
          return c;
        }),
      );
      return `- ${seg.name} (${count(barsOf(seg), 'bar')}): ${chords.map((b) => b.map((c) => c.symbol).join(' ')).join(' | ')}\n  in the key: ${chords.map((b) => b.map((c) => c.numeral).join(' ')).join(' | ')}${size ? `\n  a ${size}-bar loop` : ''}`;
    });
  return [
    `Key: ${spelling.name}. Numerals count the chord's root on the ${key.mode} scale; small letters are minor chords. One entry per bar.`,
    ...lines,
    ...(respelled.size ? [`The Song tab writes some of these chords another way: ${[...respelled].map(([stored, name]) => `${name} as ${stored}`).join(', ')}.`] : []),
    outside.size ? ['Chords that leave the key:', ...outside.values()].join('\n') : 'Every chord stays in the key.',
  ].join('\n');
}

interface SungNote {
  readonly start: number;
  readonly length: number;
  readonly midi: number;
  readonly word: string;
  readonly endOfPhrase: boolean;
}

/** The notes sung in a section (a shortened section keeps the rest of its melody, which does not play). */
function sungNotes(song: Song, section: string): SungNote[] {
  const seg = song.songStructure.find((s) => s.name === section)!;
  const per = beatsPerBar(timeSignatureOf(song));
  return (song.arrangement[section]?.overrides[LEAD_VOCAL_TRACK]?.bars ?? [])
    .flatMap((bar, b) =>
      Object.entries(bar.notes ?? {}).flatMap(([beat, events]) =>
        (events ?? []).flatMap((e) =>
          e.type === 'vocalNote'
            ? [{
                start: b * per + Number(beat),
                length: e.duration ?? 0,
                midi: typeof e.note === 'number' ? e.note : parseNoteString(e.note).midi,
                word: e.fullWord ?? '',
                endOfPhrase: e.endOfPhrase === true,
              }]
            : [],
        ),
      ),
    )
    .filter((n) => n.start < barsOf(seg) * per)
    .sort((a, b) => a.start - b.start);
}

/** The lines of a melody: a line ends at a marked phrase end or before a rest of a beat or more. */
function linesOf(notes: readonly SungNote[]): SungNote[][] {
  const lines: SungNote[][] = [];
  notes.forEach((n, i) => {
    const before = notes[i - 1];
    if (!before || before.endOfPhrase || n.start - (before.start + before.length) >= 1) lines.push([]);
    lines.at(-1)!.push(n);
  });
  return lines;
}

/** A beat's place in its bar, counted from 1 in quarter notes (`per` beats a bar: 4, or 3 in three-four and six-eight); a
 *  pickup (a negative beat) is in bar 0, the bar before the section. */
const beatOf = (per: number, start: number) => String(Number((((start % per) + per) % per + 1).toFixed(2)));
const placeIn = (per: number, start: number) => `bar ${Math.floor(start / per) + 1} beat ${beatOf(per, start)}`;
const range = (notes: readonly SungNote[]) => {
  const pitches = notes.map((n) => n.midi);
  return { low: Math.min(...pitches), high: Math.max(...pitches) };
};

export function explainMelody(song: Song, section?: string): string {
  const spelling = spellingOf(song.key);
  if (section === undefined) {
    const lines = song.songStructure.map((s) => {
      const notes = sungNotes(song, s.name);
      if (!notes.length) return `- ${s.name}: no sung melody`;
      const { low, high } = range(notes);
      const sung = notes.reduce((sum, n) => sum + n.length, 0);
      return `- ${s.name}: ${spelling.midi(low)} to ${spelling.midi(high)}, ${(notes.length / barsOf(s)).toFixed(1)} notes a bar, an average note ${(sung / notes.length).toFixed(2)} beats long`;
    });
    return ['The sung melody per section (lowest to highest note, how busy it is):', ...lines, 'Ask for one section to see its notes.'].join('\n');
  }
  const notes = sungNotes(song, section);
  if (!notes.length) return `${section} has no sung melody.`;
  const seg = song.songStructure.find((s) => s.name === section)!;
  const per = beatsPerBar(timeSignatureOf(song));
  const place = (start: number) => placeIn(per, start);
  // a bar's chords spread evenly over it (a chord a pulse of the metre, or fewer in common time). A pickup (a note at a
  // negative beat, sung before the section's first bar) sounds over the last bar of the section before it; a first
  // section's pickup, with no bar before it, over the section's first chord (as the engine plays it: chord index 0)
  const before = song.songStructure[song.songStructure.indexOf(seg) - 1];
  const chordAt = (start: number) => {
    if (start < 0 && before !== undefined) {
      const last = before.bars.at(-1);
      const chord = last?.chords[Math.min(last.chords.length - 1, Math.floor(((per + start) / per) * last.chords.length))];
      if (chord === undefined) throw new Error(`${before.name} has no chord in its last bar under the pickup of ${section} at beat ${start}`);
      return keyedChord(String(chord), spelling);
    }
    if (start < 0) {
      const first = seg.bars[0]?.chords[0];
      if (first === undefined) throw new Error(`${section} has no chord in its first bar under its pickup`);
      return keyedChord(String(first), spelling);
    }
    const bar = seg.bars[Math.floor(start / per)];
    const chord = bar?.chords[Math.min(bar.chords.length - 1, Math.floor(((start % per) / per) * bar.chords.length))];
    if (chord === undefined) throw new Error(`${section} has no chord under its melody at ${place(start)}`);
    return keyedChord(String(chord), spelling);
  };
  const lines = linesOf(notes);
  const tune = (l: readonly SungNote[]) => l.map((n) => n.midi).join();
  const rhythm = (l: readonly SungNote[]) => l.map((n) => `${(n.start % per) + (Math.floor(n.start / per) - Math.floor(l[0]!.start / per)) * per}`).join();
  const text = lines.map((l, i) => {
    const same = lines.findIndex((m) => tune(m) === tune(l));
    const beat = lines.findIndex((m) => rhythm(m) === rhythm(l));
    const back = same < i ? ` (the same notes as line ${same + 1}${beat === same ? ', in the same rhythm' : ''})` : beat < i ? ` (the rhythm of line ${beat + 1}, with other notes)` : '';
    const sung = l.map((n) => `${n.word || '(no word)'} ${spelling.midi(n.midi)} (${spelling.degree(n.midi)} of the key, ${chordAt(n.start).tones.has(n.midi % 12) ? 'in the chord' : 'not in the chord'})`);
    return `Line ${i + 1}, from ${place(l[0]!.start)}${back}: ${sung.join(', ')}`;
  });
  const { low, high } = range(notes);
  const moves = notes.slice(1).map((n, i) => Math.abs(n.midi - notes[i]!.midi));
  const top = notes.find((n) => n.midi === high)!;
  return [
    `The sung melody of ${section} (key ${spelling.name}):`,
    ...text,
    `From ${spelling.midi(low)} to ${spelling.midi(high)}, ${count(high - low, 'semitone')}; the highest note first comes at ${place(top.start)}${top.word ? ` on "${top.word}"` : ''}.`,
    `From one note to the next: ${count(moves.filter((m) => m === 0).length, 'repeat')}, ${count(moves.filter((m) => m > 0 && m <= 2).length, 'step')}, ${count(moves.filter((m) => m > 2).length, 'jump')}.`,
  ].join('\n');
}

interface Point {
  readonly value: number;
}

/** What a track's automation does in a section, in words. */
function movement(block: Record<string, unknown>, bars: number, bpm: number, ts: TimeSignature): string[] {
  const written = typeof block.type === 'string' ? computeSignalProcessor({ tag: block.type, segmentLengthInBars: bars, tempo: bpm, timeSignature: ts }) : null;
  const curve = (name: 'lowPassFilter' | 'volume') => (Array.isArray(block[name]) ? block[name] : (written?.[name] ?? [])) as Point[];
  const out: string[] = [];
  const filter = curve('lowPassFilter').map((p) => p.value);
  if (filter.length) {
    const [from, to] = [filter[0]!, filter.at(-1)!];
    const steady = filter.slice(0, -1).every((v) => v === from) && filter.length > 2;
    out.push(steady ? `a low-pass filter keeps it dark (cut above ${Math.round(from)} Hz)` : `its low-pass filter ${to > from ? 'opens' : 'closes'} across the section (${Math.round(from)} to ${Math.round(to)} Hz)`);
  }
  const volume = curve('volume').map((p) => p.value);
  if (volume.length) {
    const [least, most] = [Math.min(...volume), Math.max(...volume)];
    const POINTS_A_BEAT = 4; // a pump's volume curve has a point every sixteenth
    if (volume.length >= bars * beatsPerBar(ts) * POINTS_A_BEAT) out.push(`it ducks by up to ${Math.round(most - least)} dB on the beat and swells back (a pump that makes room for the kick)`);
    else if (least === most) out.push(`it plays ${Math.abs(Math.round(least))} dB ${least < 0 ? 'quieter' : 'louder'} here`);
    else out.push(`its volume moves from ${Math.round(volume[0]!)} to ${Math.round(volume.at(-1)!)} dB against its fader`);
  }
  return out;
}

const PLACES: Readonly<Record<string, string>> = { beginningOfSegment: 'at the start', midSegment: 'in the middle', endOfSegment: 'at the end' };

/** The tracks heard in a section: those with something written or a loop there, and recorded ones (sung takes, rap, AI
 *  and uploaded tracks) that are not muted. */
function playing(song: Song, section: string): string[] {
  const payload = song.arrangement[section];
  const { from, to } = span(song, section);
  const takes = new Map<string, boolean>();
  for (const a of song.aiArtifacts) {
    const at = a.attachedTo;
    if (at.scope !== 'segment' || at.segment !== section || !at.instrument || a.kind === VOCAL_FX_KIND) continue;
    takes.set(at.instrument, takes.get(at.instrument) === true || a.muted !== true);
  }
  for (const a of userAudioTracks(song)) {
    const start = (a.attachedTo.startSec * song.bpm) / 60;
    if (a.muted !== true && start < to && start + (userAudioWindow(a).lengthSec * song.bpm) / 60 > from) takes.set(a.attachedTo.instrument, true);
  }
  const written = Object.entries(payload?.instruments ?? {}).flatMap(([track, on]) => {
    const part = payload?.overrides[track];
    const sounds = !part || (part.bars ?? []).some((b) => Object.values(b.notes ?? {}).some((e) => e?.length)) || payload?.fills[track] !== undefined;
    return on && sounds && takes.get(track) !== false ? [track] : [];
  });
  return [...new Set([...written, ...[...takes].flatMap(([track, heard]) => (heard ? [track] : []))])].sort();
}

export function explainSection(song: Song, section: string): string {
  const index = song.songStructure.findIndex((s) => s.name === section);
  const seg = song.songStructure[index]!;
  const before = song.songStructure[index - 1];
  const now = playing(song, section);
  const was = before ? playing(song, before.name) : [];
  const joined = now.filter((t) => !was.includes(t));
  const left = was.filter((t) => !now.includes(t));
  const payload = song.arrangement[section];
  const moves = Object.entries(payload?.signalProcessors ?? {}).flatMap(([track, block]) => movement(block, barsOf(seg), song.bpm, timeSignatureOf(song)).map((m) => `- ${track}: ${m}`));
  const transitions = Object.entries((payload?.transitions ?? {}) as Record<string, { type?: string; placement?: string }>).map(([tag, t]) => `${t.type ?? tag} ${PLACES[t.placement ?? ''] ?? ''}`.trim());
  const fills = Object.keys(payload?.fills ?? {});
  return [
    `${section}: ${count(barsOf(seg), 'bar')}, number ${index + 1} of ${song.songStructure.length} sections.`,
    `Playing: ${now.join(', ') || 'nothing'}.`,
    before ? `Joining since ${before.name}: ${joined.join(', ') || 'none'}. Leaving: ${left.join(', ') || 'none'}.` : 'It opens the song.',
    moves.length ? ['How the sound moves:', ...moves].join('\n') : 'No filter or volume movement.',
    `Transition sounds: ${transitions.join(', ') || 'none'}.${fills.length ? ` Fills: ${fills.join(', ')}.` : ''}`,
  ].join('\n');
}

/** Where a section starts and ends, in beats from the song start. */
function span(song: Song, section: string): { from: number; to: number } {
  const per = beatsPerBar(timeSignatureOf(song));
  let from = 0;
  for (const s of song.songStructure) {
    const to = from + barsOf(s) * per;
    if (s.name === section) return { from, to };
    from = to;
  }
  throw new Error(`the song has no section "${section}"`);
}

/** A humanly played start put back on the beat's grid: 16ths, then triplets, then 32nds and 16th triplets. */
function onGrid(start: number): number {
  for (const [steps, reach] of [[4, 0.045], [3, 0.045]] as const) {
    const near = Math.round(start * steps) / steps;
    if (Math.abs(near - start) <= reach) return near;
  }
  const [a, b] = [Math.round(start * 8) / 8, Math.round(start * 6) / 6];
  return Math.abs(a - start) <= Math.abs(b - start) ? a : b;
}

export function partText(song: Song, parts: Parts, track: string, section: string, bars: number): string {
  const { from, to } = span(song, section);
  const per = beatsPerBar(timeSignatureOf(song));
  const spelling = spellingOf(song.key);
  const part = parts.find((p) => p.track === track);
  const inside = (start: number) => start >= from && start < to;
  const notes = (part?.notes ?? []).map(([start, length, midi]) => [onGrid(start), length, midi] as const).filter(([start]) => inside(start));
  const hits = part?.hits.filter(([, start]) => inside(start)) ?? [];
  if (!notes.length && !hits.length) return `${track} plays nothing in ${section} that is written as notes (it is silent there, or plays a recording).`;
  const total = (to - from) / per;
  const lines: string[] = [];
  for (let b = 0; b < Math.min(bars, total); b++) {
    const here = (start: number) => Math.floor((start - from) / per) === b;
    const chords = new Map<number, { pitches: string[]; length: number }>();
    for (const [start, length, midi] of notes) {
      if (!here(start)) continue;
      const c = chords.get(start) ?? { pitches: [], length };
      c.pitches.push(spelling.midi(midi));
      chords.set(start, c);
    }
    const drums = new Map<string, string[]>();
    for (const [drum, start] of hits) if (here(start)) drums.set(drum, [...(drums.get(drum) ?? []), beatOf(per, start - from)]);
    const played = [
      ...[...chords].map(([start, c]) => `beat ${beatOf(per, start - from)} ${c.pitches.join('+')} (${count(Number(c.length.toFixed(2)), 'beat')})`),
      ...[...drums].map(([drum, beats]) => `${drum} on ${beats.join(', ')}`),
    ];
    lines.push(`bar ${b + 1}: ${played.join('; ') || 'rests'}`);
  }
  return [`${track} in ${section}${total > bars ? ` (the first ${bars} of ${total} bars)` : ''}, as the engine plays it:`, ...lines].join('\n');
}

/** This far (dB) under the loudest track, on average and at its peaks, a track is covered by the others. */
const COVERED_DB = 25;

const dB = (v: number) => `${v < 0 ? '−' : ''}${Math.abs(v)} dB`;

export function levelsText(levels: Levels, section?: string): string {
  const note = "Average level (RMS) after the track's fader, before its bus effects and the master. The average counts the gaps between notes. The ear hears the same level of bass as quieter than of voice or guitar, so compare a track with itself and with similar tracks first.";
  if (section === undefined) {
    return [note, ...levels.map((t) => `- ${t.track}: ${t.sections.map((s) => `${s.section} ${s.rmsDb === null ? 'silent' : dB(s.rmsDb)}`).join(', ')}`)].join('\n');
  }
  const here = levels
    .flatMap((t) => t.sections.flatMap((s) => (s.section === section && s.rmsDb !== null && s.peakDb !== null ? [{ track: t.track, rms: s.rmsDb, peak: s.peakDb }] : [])))
    .sort((a, b) => b.rms - a.rms);
  if (!here.length) return `No level was measured in ${section}.`;
  const topPeak = Math.max(...here.map((t) => t.peak));
  const covered = (t: (typeof here)[number]) => here[0]!.rms - t.rms > COVERED_DB && topPeak - t.peak > COVERED_DB;
  return [
    note,
    `In ${section}, loudest first:`,
    ...here.map(
      (t, i) =>
        `- ${t.track} ${dB(t.rms)}, peaks at ${dB(t.peak)}${i ? `, ${Number((here[0]!.rms - t.rms).toFixed(1))} dB under the loudest` : ''}${covered(t) ? '. It can hardly be heard among the others: a weakness of this mix, worth turning up in clear steps (5 dB or more at first)' : ''}`,
    ),
  ].join('\n');
}

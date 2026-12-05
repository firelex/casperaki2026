// The Schlager bank's sections (data/vocals/precedents/mlDataRaw-schlager.json, 28 songs, every one in C major) in the
// form hooktheory.py writes for the Hooktheory songs, for build-styles.ts and build-endings.ts to measure the Schlager
// melody style (docs/superpowers/specs/2026-12-05-phrase-endings-and-sub-phrases-design.md).
import { parseChord } from '@casperaki/music-theory';

import type { SungType } from '../../src/vocals/catchy/habits.js';
import { precedentNotes, type MelodyNote } from '../../src/vocals/catchy/measure.js';
import { loadPrecedentBank } from '../../src/vocals/precedents.js';

export interface StyleSection {
  readonly style: string;
  readonly song: string;
  readonly type: SungType | 'any';
  readonly minor: boolean;
  readonly bars: number;
  readonly notes: MelodyNote[];
  readonly chords: { readonly start: number; readonly end: number; readonly root: number; readonly intervals: number[] }[];
  readonly tonic: number;
  readonly bpm: number;
}

const TYPES: Readonly<Record<string, SungType | 'any'>> = { Verse: 'verse', 'Pre-chorus': 'preChorus', Prechorus: 'preChorus', Chorus: 'chorus', Bridge: 'any' };

export function schlagerSections(): StyleSection[] {
  return loadPrecedentBank('schlager').flatMap((p) => {
    const kind = p.properties.type;
    if (kind === 'Intro') return [];
    const type = TYPES[kind];
    if (!type) throw new Error(`schlager: section type "${kind}" of ${p.id} is not known`);
    if (p.properties.key !== 'C') throw new Error(`schlager: ${p.id} is in ${p.properties.key}, the bank is all in C major`);
    const { notes, bars } = precedentNotes(p);
    const offset = p.properties.start * 4;
    const beats = Object.entries((p as unknown as { chords: Record<string, { chord: string }> }).chords)
      .map(([at, c]) => ({ at: parseFloat(at) - offset, symbol: c.chord }))
      .filter((c) => c.at >= 0 && c.at < bars * 4)
      .sort((a, b) => a.at - b.at);
    const chords: StyleSection['chords'] = [];
    for (const [i, b] of beats.entries()) {
      const end = beats[i + 1]?.at ?? bars * 4;
      const last = chords.at(-1);
      const c = parseChord(b.symbol);
      if (last && beats[i - 1]!.symbol === b.symbol) chords[chords.length - 1] = { ...last, end };
      else chords.push({ start: b.at, end, root: c.root, intervals: [...c.intervals] });
    }
    const tempo = Number(p.properties.tempo);
    if (!Number.isFinite(tempo) || tempo <= 0) throw new Error(`schlager: ${p.id} has no tempo`);
    return [{ style: 'schlager', song: String(p.properties.name), type, minor: false, bars, notes, chords, tonic: 0, bpm: tempo }];
  });
}

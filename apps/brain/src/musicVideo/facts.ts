// What the music video writer is told about a song (docs/superpowers/plans/2026-11-29-music-video-shot-list.md):
// the title, genre and tempo, and every section in order with its bars, its length, its sung lines (each at the bar
// and beat it starts on, counted from the section's start) and its rap lines.

import { rapLyricsOf, rapSections } from '@casperaki/arrangement';
import { beatsPerBar, timeSignatureOf, type Song, type TimeSignature } from '@casperaki/song-schema';

import { lyricLinesWithWords } from '../video/videoInput.js';

export interface MusicVideoSection {
  /** The song's own section name (e.g. "chorus1"). */
  readonly name: string;
  /** Song bars, 0-based: the section runs from fromBar up to (not including) toBar. */
  readonly fromBar: number;
  readonly toBar: number;
  readonly bars: number;
  readonly seconds: number;
  /** The sung lines, at the bar (0-based from the section's start) and beat each starts on. */
  readonly lines: readonly { text: string; bar: number; beat: number }[];
  readonly rapLines: readonly string[];
  /** Whether the section is rapped (a rap take plays there, or it is marked for rap). */
  readonly rapped?: boolean;
}

export interface MusicVideoFacts {
  readonly title: string;
  readonly genre?: string;
  readonly bpm: number;
  /** Quarter-note beats in a bar: 4, or 3 in three-four and six-eight. */
  readonly beatsPerBar: number;
  readonly timeSignature: TimeSignature;
  readonly sections: readonly MusicVideoSection[];
}

export function musicVideoFacts(song: Song, title: string): MusicVideoFacts {
  const ts = timeSignatureOf(song);
  const per = beatsPerBar(ts);
  const secPerBeat = 60 / song.bpm;
  const lines = lyricLinesWithWords(song);
  const rap = rapLyricsOf(song);
  const rapped = new Set(rapSections(song));
  let bar = 0;
  const sections = song.songStructure.map((seg) => {
    const bars = seg.lengthInBars ?? seg.bars.length;
    const fromBar = bar;
    bar += bars;
    const inside = lines
      .map((l) => ({ text: l.text, beats: l.startSeconds / secPerBeat - fromBar * per }))
      .filter((l) => l.beats >= -1e-6 && l.beats < bars * per - 1e-6)
      .map((l) => {
        // Down to a sixteenth (a quarter of a beat): where a cut may go.
        const SIXTEENTHS_A_BEAT = 4;
        const q = Math.floor(Math.max(0, l.beats) * SIXTEENTHS_A_BEAT + 1e-6) / SIXTEENTHS_A_BEAT;
        return { text: l.text, bar: Math.floor(q / per), beat: q % per };
      });
    return { name: seg.name, fromBar, toBar: fromBar + bars, bars, seconds: Math.round(bars * per * secPerBeat * 10) / 10, lines: inside, rapLines: rap[seg.name] ?? [], rapped: rapped.has(seg.name) };
  });
  return { title, ...(song.genre ? { genre: song.genre } : {}), bpm: song.bpm, beatsPerBar: per, timeSignature: ts, sections };
}

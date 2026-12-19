// What the song assistant is told of how the song sounds (sent with every message; the brain's assistant/explain.ts
// reads it): every track's measured level per section, and the notes and drum hits the engine plays.

import type { LaneMixOverride } from '@casperaki/song-schema/schemas';

import type { LaneMeters } from '../audio/livePlayer';
import type { EngineEvents } from '../audio/resolveNotes';
import { trackOfLane } from '../audio/vocalLanes';
import type { SeqSection } from './sequencerModel';

export interface TrackLevels {
  readonly track: string;
  /** Average (RMS) and peak level in dB after the fader, before the bus; null where the track is silent. */
  readonly sections: readonly { readonly section: string; readonly rmsDb: number | null; readonly peakDb: number | null }[];
}

export interface TrackPart {
  readonly track: string;
  /** [start, length, MIDI note]: beats from the song start. */
  readonly notes: readonly (readonly [number, number, number])[];
  /** [drum, start]: beats from the song start. */
  readonly hits: readonly (readonly [string, number])[];
}

/** Below this (dB) a track counts as silent in a section. */
const SILENT_DB = -80;
const round = (v: number, digits: number) => Number(v.toFixed(digits));
const db = (v: number) => {
  const d = 20 * Math.log10(v);
  return d > SILENT_DB ? round(d, 1) : null;
};

type Trims = Readonly<Record<string, Pick<LaneMixOverride, 'volumeDb'>>>;

/** The measured levels, with the faders where they are now: a Pro-mode change does not measure again. `trims`: each
 *  lane's fader change when measured and now. */
export function levelsBySection(
  meters: Pick<LaneMeters, 'names' | 'binSec' | 'done' | 'peaks' | 'rms'>,
  sections: readonly Pick<SeqSection, 'name' | 'startBar' | 'bars'>[],
  bpm: number,
  /** The song's beats a bar (the model's beatsPerBar). */
  beatsPerBar: number,
  trims: { readonly measured: Trims; readonly now: Trims },
): TrackLevels[] {
  const { rms } = meters;
  if (!meters.done || !rms) throw new Error('The track levels are not finished measuring.');
  const secPerBar = (beatsPerBar * 60) / bpm;
  const tracks = [...new Set(meters.names.map(trackOfLane))];
  return tracks.map((track) => {
    const lanes = meters.names.flatMap((n, i) => (trackOfLane(n) === track ? [i] : []));
    return {
      track,
      sections: sections.map((s) => {
        const from = Math.round((s.startBar * secPerBar) / meters.binSec);
        const to = Math.round(((s.startBar + s.bars) * secPerBar) / meters.binSec);
        let energy = 0;
        let peak = 0;
        for (const i of lanes) {
          const lane = meters.names[i]!;
          const gain = 10 ** (((trims.now[lane]?.volumeDb ?? 0) - (trims.measured[lane]?.volumeDb ?? 0)) / 20);
          const bins = rms[i]!.subarray(from, to);
          if (bins.length) energy += bins.reduce((sum, v) => sum + (v * gain) ** 2, 0) / bins.length;
          for (const v of meters.peaks[i]!.subarray(from, to)) peak = Math.max(peak, v * gain);
        }
        return { section: s.name, rmsDb: db(Math.sqrt(energy)), peakDb: db(peak) };
      }),
    };
  });
}

/** The engine's notes and hits per song track (the engine splits some: "Bass-long", "Guitar(1)"). A strummed guitar's
 *  notes ("Guitar(strums)") are numbers of recorded chords, not pitches: each is a stroke of the chord at that moment.
 *  Fret noises are left out. */
export function partsOf(events: EngineEvents, tracks: readonly string[]): TrackPart[] {
  return tracks.flatMap((track) => {
    const all = events.tracks.filter((t) => !t.name.endsWith('(fret noises)')).filter((t) => t.name === track || t.name.startsWith(`${track}-`) || t.name.startsWith(`${track}(`));
    const strums = all.filter((t) => t.name.endsWith('(strums)'));
    const own = all.filter((t) => !strums.includes(t));
    const notes = own
      .flatMap((t) => t.notes.map((n) => [round(n.start, 3), round(n.length, 3), n.pitch] as const))
      .sort((a, b) => a[0] - b[0] || a[2] - b[2]);
    const strokes = strums.flatMap((t) => t.notes.map((n) => ['chord strum', round(n.start, 3)] as const));
    const hits = [...own.flatMap((t) => t.hits.map((h) => [h.drum, round(h.start, 3)] as const)), ...strokes].sort((a, b) => a[1] - b[1]);
    return notes.length || hits.length ? [{ track, notes, hits }] : [];
  });
}

// The dropout (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R4): a vocal-fx artifact of mode `band`, with no audio
// of its own. The whole band drops out from the chosen word to the next section's start: every instrument the engine
// can automate that is not a vocal lane (isVocalLane) gets volume automation, silent over the span with
// DROPOUT_FADE_SEC fades (down over the fade before the word, back up over the fade before the next section, full on
// its downbeat).
//
// How the engine reads it (apps/web/wasm/engine: Resolver.h resolveAutomation, Mixer.h applyLaneAutomation; the native
// casperaki_render is the same code): arrangement[segment].signalProcessors[<instrument name>].volume[] points (seconds
// from that segment's start, dB) become one curve per instrument, attached to every lane whose base name is the
// instrument's. The curve is a dB offset multiplied into the lane BEFORE its mute, solo and Pro-mode trim (the lane
// group's gain ramp), so a dropout can never unmute or raise a lane. It is unity before its first point, holds its last
// value after its last, and is interpolated in Tracktion fader-position space (MixTables.h dbToFaderPos), not in dB.
//
// One curve per lane: the dropout is ADDED (in dB) onto the curve the lane already has (a fade-in or fade-out from the
// brain's signalProcessors, held after its end), evaluated across the whole song, so it only ever lowers. The combined
// points are then split back into the sections they fall in.
//
// Not reached (coordinator's ruling: no engine change): the transition samples, which all play on the one shared
// "Sample Transitions FX" track (no instrument's name), and the noise risers (self-contained lanes): they keep playing
// under a dropout, a riser into the chorus over the dropped band.

import { DROPOUT_FADE_SEC } from '@casperaki/song-schema/vocal-fx-moments';
import { isVocalFxPlaying, isVocalLane, sectionStartSec, vocalFxOf, type Song } from '@casperaki/song-schema';

export { DROPOUT_FADE_SEC };

/** The engine's silence (dB): Tracktion's fader position 0 (MixTables.h dbToFaderPos). */
export const SILENT_DB = -100;

/** The instrument type the engine cannot automate: the transition samples' shared track (see above). The noise risers
 *  are no instrument at all (the engine builds them from a section's transitions), so they never reach this list. */
const NOT_REACHED: ReadonlySet<string> = new Set(['transitionSample']);

/** The engine's block (apps/web/wasm/engine/src/audio/Render.h: blockSize 128 frames at sampleRate 44100, the WASM
 *  player's too): a lane's automation gain is evaluated once per block, at the block's start, and held through it.
 *  Change these with the engine. */
export const ENGINE_BLOCK_FRAMES = 128;
export const ENGINE_SAMPLE_RATE = 44100;
export const ENGINE_BLOCK_SEC = ENGINE_BLOCK_FRAMES / ENGINE_SAMPLE_RATE;

/** A volume point in song time (seconds from the song's start, dB). */
export interface VolPoint {
  readonly t: number;
  readonly db: number;
}

/** MixTables.h dbToFaderPos. */
const faderPos = (db: number) => (db > SILENT_DB ? Math.exp((db - 6) / 20) : 0);
/** The dB of a fader position (the inverse; position 0 is SILENT_DB). */
const dbOfFaderPos = (pos: number) => (pos > 0 ? Math.max(SILENT_DB, 20 * Math.log(pos) + 6) : SILENT_DB);

/** A curve's value (dB) at song time `t`, as the engine evaluates it (Mixer.h evalVolumeGain): 0 dB before the first
 *  point, the last value held after the last, in between interpolated in fader-position space; coincident points jump. */
export function evalVolumeDb(points: readonly VolPoint[], t: number): number {
  if (points.length === 0 || t < points[0]!.t) return 0;
  if (t >= points.at(-1)!.t) return points.at(-1)!.db;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (t >= a.t && t < b.t) return dbOfFaderPos(faderPos(a.db) + ((t - a.t) / (b.t - a.t)) * (faderPos(b.db) - faderPos(a.db)));
  }
  return points.at(-1)!.db;
}

/** The playing dropouts of the song (ticked, their take there, unmuted and fresh: isVocalFxPlaying) as spans in song
 *  time, sorted. Errors name two that overlap (the rules never place them so: clashWith). */
export function dropoutSpans(song: Song): { id: string; startSec: number; endSec: number }[] {
  const spans = vocalFxOf(song)
    .filter((f) => {
      if (f.vocalFx === undefined) throw new Error(`engine-adapter: the vocal-fx artifact "${f.id}" has no vocalFx`);
      return f.vocalFx.mode === 'band' && isVocalFxPlaying(song, f);
    })
    .map((f) => {
      if (f.attachedTo.scope !== 'segment') throw new Error(`engine-adapter: the dropout "${f.id}" is not attached to a section`);
      const at = sectionStartSec(song, f.attachedTo.segment);
      const startSec = at + f.vocalFx!.startSec;
      const endSec = at + f.vocalFx!.endSec;
      if (endSec - startSec < DROPOUT_FADE_SEC + ENGINE_BLOCK_SEC) throw new Error(`engine-adapter: the dropout "${f.id}" lasts ${(endSec - startSec).toFixed(3)} s, less than its ${DROPOUT_FADE_SEC} s fade back in and the engine block before the next section`);
      return { id: f.id, startSec, endSec };
    })
    .sort((a, b) => a.startSec - b.startSec);
  for (let i = 1; i < spans.length; i++) {
    if (spans[i]!.startSec - DROPOUT_FADE_SEC < spans[i - 1]!.endSec) throw new Error(`engine-adapter: the dropouts "${spans[i - 1]!.id}" and "${spans[i]!.id}" overlap`);
  }
  return spans;
}

/** The dropouts as one volume curve: 0 dB, down to silence over the fade before each start, silent until the fade,
 *  back to 0 dB one engine block (ENGINE_BLOCK_SEC) before its end, so the block holding the next section's downbeat,
 *  whose gain is evaluated at its start, plays at full level. */
function dropoutCurve(spans: readonly { startSec: number; endSec: number }[]): VolPoint[] {
  return spans.flatMap((s) => [
    { t: s.startSec - DROPOUT_FADE_SEC, db: 0 },
    { t: s.startSec, db: SILENT_DB },
    { t: s.endSec - ENGINE_BLOCK_SEC - DROPOUT_FADE_SEC, db: SILENT_DB },
    { t: s.endSec - ENGINE_BLOCK_SEC, db: 0 },
  ]);
}

/** A lane's curve with the dropouts' curve added onto it (dB, floored at silence): its own points, each lowered by the
 *  dropouts' value there, and the dropouts' points, each at the lane's value there lowered by theirs. Where the lane's
 *  curve starts after a dropout point, a unity point is put just before its first (the engine plays unity before a
 *  curve's first point and jumps there: the combined curve must too). The result is never above the lane's curve. */
export function combineVolume(own: readonly VolPoint[], dropouts: readonly VolPoint[]): VolPoint[] {
  if (dropouts.length === 0) return [...own];
  const base: VolPoint[] = own.length > 0 && dropouts[0]!.t < own[0]!.t ? [{ t: own[0]!.t, db: 0 }, ...own] : [...own];
  const add = (db: number, t: number) => Math.max(SILENT_DB, db + evalVolumeDb(dropouts, t));
  const out: VolPoint[] = base.map((p) => ({ t: p.t, db: add(p.db, p.t) }));
  for (const d of dropouts) {
    if (base.some((p) => p.t === d.t)) continue;
    const point = { t: d.t, db: add(evalVolumeDb(base, d.t), d.t) };
    const at = out.findIndex((p) => p.t > d.t);
    if (at < 0) out.push(point);
    else out.splice(at, 0, point);
  }
  return out;
}

type Block = { type?: string; lowPassFilter?: unknown[]; volume?: { pointIn32ndNotes: number; pointInSeconds: number; value: number }[]; [k: string]: unknown };
type Arrangement = Record<string, { signalProcessors: Record<string, unknown> }>;

/**
 * Writes the song's playing dropouts into the engine arrangement (in place): for every emitted instrument the engine can
 * automate that is not a vocal lane, its volume points across the song combined with the dropouts' (combineVolume) and
 * split back into the sections they fall in (a point on a section boundary goes to the section it starts). A section's
 * existing block keeps its type and low-pass filter; a section with none gets `{ type: 'dropout', volume }`. No playing
 * dropout: nothing changes. Returns what it did, for a diagnostic.
 */
export function applyDropouts(
  song: Song,
  arrangement: Arrangement,
  instruments: readonly { readonly filename: string; readonly json: unknown }[],
): { spans: { id: string; startSec: number; endSec: number }[]; lanes: string[]; notReached: string[] } {
  const spans = dropoutSpans(song);
  if (spans.length === 0) return { spans, lanes: [], notReached: [] };
  const dropouts = dropoutCurve(spans);
  const sections = song.songStructure.map((s) => ({ name: s.name, start: sectionStartSec(song, s.name) }));
  const beatsPerSec = song.bpm / 60;
  const lanes: string[] = [];
  const notReached: string[] = [];
  for (const inst of instruments) {
    const json = inst.json as { name?: unknown; type?: unknown };
    const { name, type } = json;
    if (typeof name !== 'string' || typeof type !== 'string') throw new Error(`engine-adapter: the emitted instrument ${inst.filename} has no name or type`);
    if (isVocalLane(song, name)) continue;
    if (NOT_REACHED.has(type)) {
      notReached.push(name);
      continue;
    }
    if (lanes.includes(name)) continue;
    lanes.push(name);
    const own: VolPoint[] = sections.flatMap((s) => {
      const block = arrangement[s.name]?.signalProcessors[name] as Block | undefined;
      return (block?.volume ?? []).map((p) => ({ t: s.start + p.pointInSeconds, db: p.value }));
    });
    const combined = combineVolume(own, dropouts);
    for (const [i, s] of sections.entries()) {
      const next = sections[i + 1]?.start ?? Number.POSITIVE_INFINITY;
      const here = combined.filter((p) => (i === 0 || p.t >= s.start) && p.t < next);
      const seg = arrangement[s.name];
      if (seg === undefined) throw new Error(`engine-adapter: the engine arrangement has no section "${s.name}"`);
      const block = seg.signalProcessors[name] as Block | undefined;
      if (here.length === 0 && block?.volume === undefined) continue;
      const volume = here.map((p) => ({ pointIn32ndNotes: (p.t - s.start) * beatsPerSec * 8, pointInSeconds: p.t - s.start, value: p.db }));
      seg.signalProcessors[name] = block === undefined ? { type: 'dropout', volume } : { ...block, volume };
    }
  }
  return { spans, lanes, notReached };
}

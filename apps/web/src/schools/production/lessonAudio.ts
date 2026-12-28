// A production lesson's sound: its song loaded once on the detail player (patternPlayer) under `production:<songId>`,
// with the mix of the part playing (an example's A or B, or the pupil's practice settings) applied live: every lane's
// fader trim, the muted set and the solo set. The mix is applied whenever it changes and again whenever the player
// reports the song loaded (a load builds a new engine, which starts from the song's standard mix). A lesson with knobs
// (knobs.ts) also has each knob's setting applied: a send level per lane, or plugin parameters on a bus, planned from the
// mix the engine resolves for the song while the lesson is prepared.

import type { Song } from '@casperaki/song-schema';
import { sectionStartSec } from '@casperaki/song-schema/vocal-fx';
import { beatsPerBar, timeSignatureOf } from '@casperaki/song-schema/time-signature';

import type { PlaybackPayload } from '../../api/playback';
import { livePlayer, patternPlayer, type LiveState, type LoopRange } from '../../audio/livePlayer';
import { trackOfLane } from '../../audio/vocalLanes';
import { knobOf } from './check';
import { knobId, MASTER, planKnobs, pluginParams, sendDb, type KnobPlan, type KnobKind, type KnobRef } from './knobs';
import type { MixSettings, ProductionLesson } from './lesson';

/** The player key of a lesson song: one load per song, whatever the lesson or the part playing. */
export const lessonKey = (songId: string): string => `production:${songId}`;

/** Every lane a lesson names: in its examples' mixes, its steps' starting mixes, controls and rules (a knob on the
 *  whole song, MASTER, names no lane). */
export function lessonLanes(lesson: ProductionLesson): string[] {
  const lanes = new Set<string>();
  const ofMix = (m: MixSettings) => {
    for (const l of Object.keys(m.trims)) lanes.add(l);
    for (const l of m.muted) lanes.add(l);
    for (const l of m.solo) lanes.add(l);
    for (const l of Object.keys(m.knobs ?? {})) lanes.add(l);
  };
  for (const e of lesson.examples) {
    ofMix(e.a.mix);
    ofMix(e.b.mix);
  }
  for (const s of lesson.practice) {
    ofMix(s.start);
    for (const c of s.controls) lanes.add(c.lane);
    for (const r of s.rules) lanes.add(r.lane);
    for (const r of s.knobRules ?? []) lanes.add(r.lane);
  }
  lanes.delete(MASTER);
  return [...lanes];
}

/** Every knob a lesson names: in its controls, knob rules and mixes, each once. */
export function lessonKnobs(lesson: ProductionLesson): KnobRef[] {
  const out = new Map<string, KnobRef>();
  const add = (lane: string, knob: KnobKind) => out.set(knobId({ lane, knob }), { lane, knob });
  const ofMix = (m: MixSettings) => {
    for (const [lane, ks] of Object.entries(m.knobs ?? {})) for (const k of Object.keys(ks) as KnobKind[]) add(lane, k);
  };
  for (const e of lesson.examples) {
    ofMix(e.a.mix);
    ofMix(e.b.mix);
  }
  for (const s of lesson.practice) {
    ofMix(s.start);
    for (const c of s.controls) if (c.kind === 'knob') add(c.lane, c.knob);
    for (const r of s.knobRules ?? []) add(r.lane, r.knob);
  }
  return [...out.values()];
}

/** The loop of a song section (seconds; its bars in the song's metre, as the engine places sections); with `through`,
 *  on to the end of that later section. */
export function sectionLoop(song: Song, section: string, through?: string): LoopRange {
  const endOf = (name: string) => {
    const s = song.songStructure.find((x) => x.name === name);
    if (!s) throw new Error(`The lesson song has no section "${name}".`);
    return sectionStartSec(song, name) + (s.bars.length * beatsPerBar(timeSignatureOf(song)) * 60) / song.bpm;
  };
  const end = endOf(section);
  const start = sectionStartSec(song, section);
  if (through === undefined) return { start, end };
  const last = endOf(through);
  if (last <= end) throw new Error(`The loop from "${section}" runs through "${through}", which does not come after it.`);
  return { start, end: last };
}

/** What in the lesson the song cannot give (sections it names that the song does not have), one line each. */
export function lessonSongProblems(lesson: ProductionLesson, song: Song): string[] {
  const have = new Set(song.songStructure.map((s) => s.name));
  const parts = [...lesson.examples, ...lesson.practice];
  const named = [...new Set(parts.flatMap((p) => (p.through === undefined ? [p.section] : [p.section, p.through])))];
  const missing = named.filter((n) => !have.has(n)).map((n) => `The lesson song has no section "${n}" (its sections: ${[...have].join(', ')}).`);
  if (missing.length) return missing;
  const order = song.songStructure.map((s) => s.name);
  return parts
    .filter((p) => p.through !== undefined && order.indexOf(p.through) <= order.indexOf(p.section))
    .map((p) => `The loop from "${p.section}" runs through "${p.through}", which does not come after it.`);
}

/**
 * An engine lane's fader trim under `mix` (dB, 0 = the song's standard mix): its own when the mix names it, else its
 * track's when it is a vocal track's wet lane (a track's lanes move together, as on the Studio mixer's strip), else 0.
 */
export function laneTrim(mix: MixSettings, lane: string): number {
  if (lane in mix.trims) return mix.trims[lane]!;
  const track = trackOfLane(lane);
  if (track !== lane && track in mix.trims) return mix.trims[track]!;
  return 0;
}

/**
 * The lesson's parts the loaded song has no lane for. A part is there when an engine lane has its name, or when it is a
 * sung track whose takes play only on its wet lanes ("Vocal wet", "Vocal wet+chorus"): the engine gives such a track
 * no lane of its own name, and its fader, mute and solo reach those lanes (laneTrim, laneGains).
 */
export function missingLanes(lessonLanes: readonly string[], engineLanes: readonly string[]): string[] {
  return lessonLanes.filter((l) => !engineLanes.some((e) => e === l || trackOfLane(e) === l));
}

export class LessonAudio {
  private laneProblem: string | undefined;
  /** How each knob reaches the engine, once the lesson is prepared (only for a lesson with knobs). */
  private plans: Map<string, KnobPlan> | undefined;
  private prev: Pick<LiveState, 'key' | 'status'> = { key: undefined, status: 'idle' };
  private readonly listeners = new Set<() => void>();

  constructor(
    readonly key: string,
    /** Every lane the lesson names (lessonLanes). */
    private readonly lanes: readonly string[],
    private readonly fetchPayload: (signal: AbortSignal) => Promise<PlaybackPayload>,
    /** The mix heard until hear() or play() names another. */
    private heard: MixSettings,
    /** Every knob the lesson names (lessonKnobs); a lesson of volume 1 has none. */
    private readonly knobs: readonly KnobRef[] = [],
  ) {}

  /** The lesson opens: one thing plays at a time (the song player pauses). Returns the close: the lesson's sound stops
   *  and the player is left clean (no mutes, solos, loop or listening level of the lesson). */
  open(): () => void {
    void livePlayer.pause();
    this.prev = patternPlayer.getState();
    const off = patternPlayer.subscribe((st) => this.onState(st));
    return () => {
      off();
      if (patternPlayer.getState().key === this.key) patternPlayer.stop();
      patternPlayer.clearMixState();
      patternPlayer.setOutputGainDb(0);
    };
  }

  /** Get the lesson's song ready on page load, so Play only starts the engine: resolves when it is, rejects when it
   *  cannot be. `progress` hears the sounds fetched so far. */
  async prepare(progress: (done: number, total: number) => void): Promise<void> {
    await patternPlayer.prepareAndWait(this.key, this.fetchPayload, progress);
    if (this.knobs.length === 0) return;
    // The knobs need the song's mix: each part's bus and sends, and the plugins on the buses.
    this.plans = planKnobs(this.knobs, await patternPlayer.mixOf(this.key, this.fetchPayload));
    if (patternPlayer.isLoaded(this.key)) this.apply();
  }

  /** Why the lesson cannot be played on this song (a lane the song does not have), once the song has loaded. */
  problem(): string | undefined {
    return this.laneProblem;
  }

  /** The parts that share a knob's plugin with its part (their bus), once prepared; undefined before, or for a send. */
  sharedWith(lane: string, knob: KnobKind): readonly string[] | undefined {
    const p = this.plans?.get(knobId({ lane, knob }));
    return p?.kind === 'plugin' ? p.sharedWith : undefined;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The mix to hear: applied now when the song is loaded, else when it is. */
  hear(mix: MixSettings): void {
    this.heard = mix;
    if (patternPlayer.isLoaded(this.key)) this.apply();
  }

  /** Play `loop` (looping) with `mix`; the song loads first when it is not loaded. Call from a click (browsers start
   *  audio only after one). */
  play(loop: LoopRange, mix: MixSettings): void {
    void livePlayer.pause();
    this.hear(mix);
    patternPlayer.setLoopRange(loop);
    patternPlayer.setLooping(true);
    void patternPlayer.play(this.key, this.fetchPayload);
  }

  stop(): void {
    void patternPlayer.pause();
  }

  private onState(st: LiveState): void {
    const was = this.prev;
    this.prev = { key: st.key, status: st.status };
    const loadedNow = st.key === this.key && st.status !== 'loading' && st.status !== 'idle' && st.status !== 'error';
    const loadedBefore = was.key === this.key && was.status !== 'loading' && was.status !== 'idle' && was.status !== 'error';
    if (!loadedNow || loadedBefore) return;
    const missing = missingLanes(this.lanes, st.laneNames);
    this.laneProblem = missing.length
      ? `The lesson names ${missing.map((l) => `"${l}"`).join(', ')}, which the song does not have (its lanes: ${st.laneNames.join(', ')}).`
      : undefined;
    for (const fn of this.listeners) fn();
    this.apply();
  }

  private apply(): void {
    if (this.laneProblem) {
      // The lesson cannot be heard as written: stop rather than play a mix it did not ask for.
      void patternPlayer.pause();
      return;
    }
    const mix = this.heard;
    const { laneNames, muted } = patternPlayer.getState();
    for (const lane of laneNames) patternPlayer.proMix(this.key, { laneTrim: { lane, db: laneTrim(mix, lane) } });
    for (const lane of muted) if (!mix.muted.includes(lane)) patternPlayer.setMuted(lane, false);
    for (const lane of mix.muted) if (!muted.includes(lane)) patternPlayer.setMuted(lane, true);
    patternPlayer.setSoloLanes(mix.solo);
    if (this.knobs.length === 0) return;
    if (!this.plans) {
      // Loaded before the knobs were planned (prepare has not finished, or failed and says why): play nothing the
      // lesson did not ask for. prepare() applies the mix once they are planned.
      void patternPlayer.pause();
      return;
    }
    for (const k of this.knobs) {
      const plan = this.plans.get(knobId(k));
      if (!plan) throw new Error(`LessonAudio: the knob ${knobId(k)} was not planned`);
      const steps = knobOf(mix, k.lane, k.knob);
      if (plan.kind === 'send') {
        const db = sendDb(plan.standardDb, steps);
        for (const lane of plan.lanes) patternPlayer.proMix(this.key, { laneSend: { lane, bus: plan.bus, db } });
      } else {
        for (const p of pluginParams(plan.knob, plan.std, steps)) patternPlayer.proMix(this.key, { busParam: { bus: plan.bus, slot: plan.slot, index: p.index, value: p.value } });
      }
    }
  }
}

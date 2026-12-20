// A production lesson's sound: its song loaded once on the detail player (patternPlayer) under `production:<songId>`,
// with the mix of the part playing (an example's A or B, or the pupil's practice settings) applied live: every lane's
// fader trim, the muted set and the solo set. The mix is applied whenever it changes and again whenever the player
// reports the song loaded (a load builds a new engine, which starts from the song's standard mix).

import type { Song } from '@casperaki/song-schema';
import { sectionStartSec } from '@casperaki/song-schema/vocal-fx';
import { beatsPerBar, timeSignatureOf } from '@casperaki/song-schema/time-signature';

import type { PlaybackPayload } from '../../api/playback';
import { livePlayer, patternPlayer, type LiveState, type LoopRange } from '../../audio/livePlayer';
import { trackOfLane } from '../../audio/vocalLanes';
import type { MixSettings, ProductionLesson } from './lesson';

/** The player key of a lesson song: one load per song, whatever the lesson or the part playing. */
export const lessonKey = (songId: string): string => `production:${songId}`;

/** Every lane a lesson names: in its examples' mixes, its steps' starting mixes, controls and rules. */
export function lessonLanes(lesson: ProductionLesson): string[] {
  const lanes = new Set<string>();
  const ofMix = (m: MixSettings) => {
    for (const l of Object.keys(m.trims)) lanes.add(l);
    for (const l of m.muted) lanes.add(l);
    for (const l of m.solo) lanes.add(l);
  };
  for (const e of lesson.examples) {
    ofMix(e.a.mix);
    ofMix(e.b.mix);
  }
  for (const s of lesson.practice) {
    ofMix(s.start);
    for (const c of s.controls) lanes.add(c.lane);
    for (const r of s.rules) lanes.add(r.lane);
  }
  return [...lanes];
}

/** The loop of a song section (seconds; its bars in the song's metre, as the engine places sections). */
export function sectionLoop(song: Song, section: string): LoopRange {
  const s = song.songStructure.find((x) => x.name === section);
  if (!s) throw new Error(`The lesson song has no section "${section}".`);
  const start = sectionStartSec(song, section);
  return { start, end: start + (s.bars.length * beatsPerBar(timeSignatureOf(song)) * 60) / song.bpm };
}

/** What in the lesson the song cannot give (sections it names that the song does not have), one line each. */
export function lessonSongProblems(lesson: ProductionLesson, song: Song): string[] {
  const have = new Set(song.songStructure.map((s) => s.name));
  const named = [...new Set([...lesson.examples.map((e) => e.section), ...lesson.practice.map((s) => s.section)])];
  return named.filter((n) => !have.has(n)).map((n) => `The lesson song has no section "${n}" (its sections: ${[...have].join(', ')}).`);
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
  private prev: Pick<LiveState, 'key' | 'status'> = { key: undefined, status: 'idle' };
  private readonly listeners = new Set<() => void>();

  constructor(
    readonly key: string,
    /** Every lane the lesson names (lessonLanes). */
    private readonly lanes: readonly string[],
    private readonly fetchPayload: (signal: AbortSignal) => Promise<PlaybackPayload>,
    /** The mix heard until hear() or play() names another. */
    private heard: MixSettings,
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
  prepare(progress: (done: number, total: number) => void): Promise<void> {
    return patternPlayer.prepareAndWait(this.key, this.fetchPayload, progress);
  }

  /** Why the lesson cannot be played on this song (a lane the song does not have), once the song has loaded. */
  problem(): string | undefined {
    return this.laneProblem;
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
  }
}

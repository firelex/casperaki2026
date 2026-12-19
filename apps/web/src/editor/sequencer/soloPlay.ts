// Solo in the detail view (MIDI keyboard note entry, Task 9, spec 2026-12-11): on, Play plays the open track alone (its
// pattern song, on the detail window's own player), as the view always did; off, the rest of the song plays with it as
// backing, the way the Studio plays the song (the song's player, the same uploaded tracks and sung takes), looping the
// section from the cursor. So the lead melody can be played in from a MIDI keyboard over the backing.

import { useState } from 'react';

import type { LivePlayer, LoopRange } from '../../audio/livePlayer';
import { click } from '../../audio/recorder';
import type { LeadRecorder } from './useLeadEntry';

type Fetch = Parameters<LivePlayer['play']>[1];

/** Where the choice is remembered in this browser (between visits). */
export const SOLO_STORAGE = 'casperaki.clipDetail.solo';

/** The stored Solo choice. Never chosen: on (the view played the track alone before Solo existed). */
export function readSolo(store: Pick<Storage, 'getItem'>): boolean {
  const v = store.getItem(SOLO_STORAGE);
  if (v === null) return true;
  if (v === 'on') return true;
  if (v === 'off') return false;
  throw new Error(`The stored Solo setting (${SOLO_STORAGE}) is "${v}", not "on" or "off".`);
}

export function writeSolo(store: Pick<Storage, 'setItem'>, on: boolean): void {
  store.setItem(SOLO_STORAGE, on ? 'on' : 'off');
}

/** Scale notes only (owner 2026-12-11): where the choice is remembered in this browser. */
export const SCALE_ONLY_STORAGE = 'casperaki.clipDetail.scaleOnly';

/** The stored choice. Never chosen: off (keys are played as pressed). */
export function readScaleOnly(store: Pick<Storage, 'getItem'>): boolean {
  const v = store.getItem(SCALE_ONLY_STORAGE);
  if (v === null || v === 'off') return false;
  if (v === 'on') return true;
  throw new Error(`The stored Scale notes only setting (${SCALE_ONLY_STORAGE}) is "${v}", not "on" or "off".`);
}

export function writeScaleOnly(store: Pick<Storage, 'setItem'>, on: boolean): void {
  store.setItem(SCALE_ONLY_STORAGE, on ? 'on' : 'off');
}

/** The detail view's Scale notes only, remembered in this browser. */
export function useScaleOnly(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => readScaleOnly(window.localStorage));
  const set = (next: boolean) => {
    writeScaleOnly(window.localStorage, next);
    setOn(next);
  };
  return [on, set];
}

/** The detail view's Solo, remembered in this browser. */
export function useSolo(): [boolean, (on: boolean) => void] {
  const [solo, setSolo] = useState(() => readSolo(window.localStorage));
  const set = (on: boolean) => {
    writeSolo(window.localStorage, on);
    setSolo(on);
  };
  return [solo, set];
}

/** Whether the detail view plays the track alone: Solo on; Learn (it plays the part on the grand, at the practice
 *  tempo: a render of the part alone); drums (the view loops the one bar the engine repeats, not the section). */
export function playsAlone(s: { solo: boolean; learn: boolean; drums: boolean }): boolean {
  return s.solo || s.learn || s.drums;
}

/** What the detail view's Play loops: seconds into the pattern song on the detail player, or seconds into the whole
 *  song on the song's player. */
export type DetailPlan = { player: 'pattern'; from: number; to: number } | { player: 'song'; from: number; to: number };

/** Play beats `fromBeat`–`toBeat` of the section shown (beats from its start): alone, in the pattern song (which
 *  starts at the section, at `patternSecondsPerBar`); with the song, at the section's place in the whole song. */
export function detailPlan(p: {
  alone: boolean;
  fromBeat: number;
  toBeat: number;
  sectionStartBar: number;
  patternSecondsPerBar: number;
  songSecondsPerBar: number;
  /** The song's beats a bar (the model's beatsPerBar). */
  beatsPerBar: number;
}): DetailPlan {
  if (!(p.fromBeat >= 0 && p.toBeat > p.fromBeat)) throw new Error(`detailPlan: beats ${p.fromBeat}-${p.toBeat} are not a range to play`);
  if (p.alone) {
    const spb = p.patternSecondsPerBar / p.beatsPerBar;
    return { player: 'pattern', from: p.fromBeat * spb, to: p.toBeat * spb };
  }
  const spb = p.songSecondsPerBar / p.beatsPerBar;
  const at = p.sectionStartBar * p.songSecondsPerBar;
  return { player: 'song', from: at + p.fromBeat * spb, to: at + p.toBeat * spb };
}

/**
 * The song's player as lent to the detail view (Solo off; rulings R25 and fix round 1 of Task 9: the view leaves the
 * timeline and the mixer as they were). The view acts on the song's player (pauses it, reports it as its own playback)
 * only once it started it itself, a Play or a take: then the timeline's loop (range and looping) is put aside, and it
 * is put back when the song is given back (the view closes, Solo goes on).
 */
export class SongLoan {
  private saved: { loopRange: LoopRange | undefined; looping: boolean; position: number; loaded: boolean } | undefined;
  /** The song the view last played (key and fetch): what is loaded again when a take dropped the timeline's song. */
  private cue: { key: string; fetch: Fetch } | undefined;
  private readonly listeners = new Set<() => void>();

  /** Whether the view started the song's player and has not given it back. */
  lent(): boolean {
    return this.saved !== undefined;
  }

  /** The view starts the song's player with `cue` (the song it plays): the timeline's loop and playhead are put aside
   *  (the first time only; nothing loaded: the playhead was at the start). */
  borrow(player: Pick<LivePlayer, 'getState' | 'position'>, cue: { key: string; fetch: Fetch }): void {
    this.cue = cue;
    if (this.saved) return;
    const st = player.getState();
    const loaded = st.key !== undefined;
    this.saved = { loopRange: st.loopRange, looping: st.looping, position: loaded ? player.position() : 0, loaded };
    this.changed();
  }

  /** The view is done with the song: it stops what it started and puts the timeline's loop and playhead back (the
   *  playhead last: the loop put back must not leave it at the loop's start). Not lent: nothing. A song the timeline
   *  had loaded that a take dropped (the view closed in the count-in: the waiting engine is stopped; review
   *  2026-12-11) is loaded again, held silent and paused, so the playhead can go back where it was. */
  giveBack(player: Pick<LivePlayer, 'pause' | 'setLoopRange' | 'setLooping' | 'seek' | 'getState' | 'play' | 'startsIn'>): void {
    const saved = this.saved;
    if (!saved) return;
    this.saved = undefined;
    void player.pause();
    player.setLoopRange(saved.loopRange);
    if (saved.loopRange) player.setLooping(saved.looping);
    if (saved.loaded && player.getState().key === undefined) {
      const cue = this.cue;
      if (!cue) throw new Error('giveBack: the song was lent without the song it played');
      void player.play(cue.key, cue.fetch, { hold: true }).then(async () => {
        // Still held (nobody pressed Play meanwhile): paused where the timeline was. A failed load shows on the player.
        if (player.getState().key !== cue.key || player.startsIn() !== Infinity) return;
        await player.pause();
        player.seek(saved.position);
      });
    } else player.seek(saved.position);
    this.changed();
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private changed(): void {
    for (const fn of this.listeners) fn();
  }
}

/** Whether the page's open dialog is the detail view (another dialog in its place, e.g. its Change sound…, ends it). */
export function isDetailDialog(dialog: { kind: string } | undefined): boolean {
  return dialog?.kind === 'detail';
}

/**
 * The detail view went away, whatever ended it (its close button, Change sound… opening another dialog in its place,
 * the page left): its own player stops, the song's player is given back as it was if the view started it, and no take
 * locks the mixer any more. One place, run by the page whenever the view stops being shown and when the page unmounts.
 */
export function endDetailView(o: {
  pattern: Pick<LivePlayer, 'stop' | 'setLoopRange'>;
  song: Parameters<SongLoan['giveBack']>[0];
  loan: SongLoan;
  takeEnded: () => void;
}): void {
  o.pattern.stop();
  o.pattern.setLoopRange(undefined);
  o.loan.giveBack(o.song);
  o.takeEnded();
}

/** The part of LivePlayer a detail Play uses (fakes stand in for tests). */
export type DetailPlayer = Pick<LivePlayer, 'pause' | 'setLoopRange' | 'setLooping' | 'isLoaded' | 'seek' | 'play' | 'getState' | 'position' | 'startsIn'>;

/** Start a detail Play: one thing plays at a time (the other player pauses), the plan's range loops, from its start
 *  (`resume`: on from where it was paused). */
export function startDetailPlay(
  plan: DetailPlan,
  resume: boolean,
  players: {
    pattern: { player: DetailPlayer; key: string | undefined; fetch: Fetch };
    song: { player: DetailPlayer; key: string | undefined; fetch: Fetch; loan: SongLoan };
  },
): void {
  const on = plan.player === 'pattern' ? players.pattern : players.song;
  const off = plan.player === 'pattern' ? players.song : players.pattern;
  if (on.key === undefined) throw new Error(plan.player === 'pattern' ? 'No pattern is open.' : 'The song is not ready to play.');
  void off.player.pause();
  if (plan.player === 'song') players.song.loan.borrow(on.player, { key: on.key, fetch: on.fetch });
  on.player.setLoopRange({ start: plan.from, end: plan.to });
  on.player.setLooping(true);
  if (on.player.isLoaded(on.key) && !resume) on.player.seek(plan.from);
  void on.player.play(on.key, on.fetch);
}

/** The beat of the section (from its start) that song second `songSec` is, or undefined outside the section; bars of
 *  `beatsPerBar` beats (the model's). */
export function songBeatInSection(songSec: number, sectionStartBar: number, sectionBars: number, songSecondsPerBar: number, beatsPerBar: number): number | undefined {
  const beat = ((songSec - sectionStartBar * songSecondsPerBar) / songSecondsPerBar) * beatsPerBar;
  return beat >= 0 && beat < sectionBars * beatsPerBar ? beat : undefined;
}

/** The part of LivePlayer a take uses. */
/** Whether the lead was muted before a take muted it: kept outside the recorder (a ref of the view), so a recorder
 *  built again mid-take (its player's key or range changed) still knows what to put back (R24). */
export interface LeadMuteMemo {
  before: boolean | undefined;
}

export type TakePlayer = Pick<
  LivePlayer,
  'audioContext' | 'pause' | 'stop' | 'prepareAndWait' | 'setLoopRange' | 'setLooping' | 'play' | 'getState' | 'startHeld' | 'startsIn' | 'setMuted' | 'position'
>;

/**
 * A take recorded along with `player` (Task 8's recorder, for either player, ruling R23): it is armed held and started
 * at a set context time (the count-in clicks before it on the same clock); the other player pauses. `secOf`: song
 * seconds of a section beat on this player. `lead`: what muting the lead mutes, a lane (the pattern's piano preview,
 * which must be there) or a track whose lanes the song has (the lead vocal's own and sung-take lanes, as the mixer
 * shows them: none when nothing is sung, the lead being silent then). A lead muted before the take stays muted after
 * (`muteMemo`, which outlives the recorder).
 */
export function heldRecorder(o: {
  player: TakePlayer;
  other: Pick<LivePlayer, 'pause'>;
  key: string;
  fetch: Fetch;
  secOf: (beat: number) => number;
  lead: { lane: string } | { track: string };
  muteMemo: LeadMuteMemo;
  /** The song's player: lent to the view as the take starts (its loop put aside). */
  loan?: SongLoan | undefined;
}): LeadRecorder {
  const { player, key, fetch, muteMemo } = o;
  const name = 'lane' in o.lead ? o.lead.lane : o.lead.track;
  return {
    audioContext: () => player.audioContext(),
    ready: async () => {
      void o.other.pause();
      o.loan?.borrow(player, { key, fetch });
      // The context runs the count-in: a player loaded and paused would play along with it, so it is dropped (it starts
      // again from the payload already fetched).
      player.stop();
      const resumed = player.audioContext().resume();
      await player.prepareAndWait(key, fetch, () => undefined);
      await resumed;
    },
    click: (at, accent) => {
      const osc = click(player.audioContext(), at, accent);
      return () => osc.stop();
    },
    wait: (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms))),
    arm: async (from, to) => {
      player.setLoopRange({ start: o.secOf(from), end: o.secOf(to) });
      player.setLooping(true);
      await player.play(key, fetch, { hold: true });
      const st = player.getState();
      if (st.status !== 'playing') throw new Error(st.error !== undefined ? st.error : `the music did not load (${st.status})`);
      if ('lane' in o.lead && st.muted.includes(name) && !st.laneNames.includes(name)) {
        throw new Error(`the lead's preview has no lane "${name}" to mute (lanes: ${st.laneNames.join(', ')})`);
      }
    },
    startAt: (at) => player.startHeld(at),
    // A take stopped before its music began: the waiting engine is dropped (Play builds it again).
    pause: () => (player.startsIn() > 0 ? player.stop() : void player.pause()),
    muteLead: (on) => {
      if (on) {
        muteMemo.before = player.getState().muted.includes(name);
        player.setMuted(name, true);
        return;
      }
      if (muteMemo.before === undefined) throw new Error(`muteLead: "${name}" is unmuted after a take that never muted it`);
      if (!muteMemo.before) player.setMuted(name, false);
      muteMemo.before = undefined;
    },
    now: () => performance.now(),
  };
}

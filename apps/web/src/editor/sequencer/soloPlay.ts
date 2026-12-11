// Solo in the detail view (MIDI keyboard note entry, Task 9, spec 2026-12-11): on, Play plays the open track alone (its
// pattern song, on the detail window's own player), as the view always did; off, the rest of the song plays with it as
// backing, the way the Studio plays the song (the song's player, the same uploaded tracks and sung takes), looping the
// section from the cursor. So the lead melody can be played in from a MIDI keyboard over the backing.

import { useState } from 'react';

import type { LivePlayer } from '../../audio/livePlayer';
import { click } from '../../audio/recorder';
import { BEATS_PER_BAR } from '../sequencerModel';
import type { LeadRecorder } from './useLeadEntry';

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
}): DetailPlan {
  if (!(p.fromBeat >= 0 && p.toBeat > p.fromBeat)) throw new Error(`detailPlan: beats ${p.fromBeat}-${p.toBeat} are not a range to play`);
  if (p.alone) {
    const spb = p.patternSecondsPerBar / BEATS_PER_BAR;
    return { player: 'pattern', from: p.fromBeat * spb, to: p.toBeat * spb };
  }
  const spb = p.songSecondsPerBar / BEATS_PER_BAR;
  const at = p.sectionStartBar * p.songSecondsPerBar;
  return { player: 'song', from: at + p.fromBeat * spb, to: at + p.toBeat * spb };
}

/** The part of LivePlayer a detail Play uses (fakes stand in for tests). */
export type DetailPlayer = Pick<LivePlayer, 'pause' | 'setLoopRange' | 'setLooping' | 'isLoaded' | 'seek' | 'play'>;
type Fetch = Parameters<LivePlayer['play']>[1];

/** Start a detail Play: one thing plays at a time (the other player pauses), the plan's range loops, from its start
 *  (`resume`: on from where it was paused). */
export function startDetailPlay(
  plan: DetailPlan,
  resume: boolean,
  players: {
    pattern: { player: DetailPlayer; key: string | undefined; fetch: Fetch };
    song: { player: DetailPlayer; key: string | undefined; fetch: Fetch };
  },
): void {
  const on = plan.player === 'pattern' ? players.pattern : players.song;
  const off = plan.player === 'pattern' ? players.song : players.pattern;
  if (on.key === undefined) throw new Error(plan.player === 'pattern' ? 'No pattern is open.' : 'The song is not ready to play.');
  void off.player.pause();
  on.player.setLoopRange({ start: plan.from, end: plan.to });
  on.player.setLooping(true);
  if (on.player.isLoaded(on.key) && !resume) on.player.seek(plan.from);
  void on.player.play(on.key, on.fetch);
}

/** The beat of the section (from its start) that song second `songSec` is, or undefined outside the section. */
export function songBeatInSection(songSec: number, sectionStartBar: number, sectionBars: number, songSecondsPerBar: number): number | undefined {
  const beat = ((songSec - sectionStartBar * songSecondsPerBar) / songSecondsPerBar) * BEATS_PER_BAR;
  return beat >= 0 && beat < sectionBars * BEATS_PER_BAR ? beat : undefined;
}

/** The part of LivePlayer a take uses. */
export type TakePlayer = Pick<
  LivePlayer,
  'audioContext' | 'pause' | 'stop' | 'prepareAndWait' | 'setLoopRange' | 'setLooping' | 'play' | 'getState' | 'startHeld' | 'startsIn' | 'setMuted'
>;

/**
 * A take recorded along with `player` (Task 8's recorder, for either player, ruling R23): it is armed held and started
 * at a set context time (the count-in clicks before it on the same clock); the other player pauses. `secOf`: song
 * seconds of a section beat on this player. `lead`: what muting the lead mutes, a lane (the pattern's piano preview,
 * which must be there) or a track whose lanes the song has (the lead vocal's own and sung-take lanes, as the mixer
 * shows them: none when nothing is sung, the lead being silent then). A lead muted before the take stays muted after.
 */
export function heldRecorder(o: {
  player: TakePlayer;
  other: Pick<LivePlayer, 'pause'>;
  key: string;
  fetch: Fetch;
  secOf: (beat: number) => number;
  lead: { lane: string } | { track: string };
}): LeadRecorder {
  const { player, key, fetch } = o;
  const name = 'lane' in o.lead ? o.lead.lane : o.lead.track;
  let mutedBefore = false;
  return {
    audioContext: () => player.audioContext(),
    ready: async () => {
      void o.other.pause();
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
        mutedBefore = player.getState().muted.includes(name);
        player.setMuted(name, true);
      } else if (!mutedBefore) player.setMuted(name, false);
    },
    now: () => performance.now(),
  };
}

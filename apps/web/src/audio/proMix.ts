// Pro mode: the track view's editable mixer. Holds the open song's mix changes
// (fader trims, sends, bus plugin parameters), plays every change at once
// (livePlayer.proMix) and saves them with the song shortly after (PUT
// /api/songs/:id/mix), so playback, export and renders all use them. Reset goes
// back to the standard mix: it saves "no changes" and reloads the song.

import { useSyncExternalStore } from 'react';

import { isEmptyMixOverrides, type LaneMixOverride, type MixOverrides } from '@casperaki/song-schema/schemas';

import type { PlaybackPayload } from '../api/playback';

import { songsApi } from '../api/songs';
import { livePlayer, type ResolvedMix } from './livePlayer';

export interface ProMixState {
  /** The project (saved song) the changes belong to. */
  readonly songId: string | undefined;
  /** Pro mode on: the mixer's faders, sends and plugin controls are editable. */
  readonly pro: boolean;
  readonly mix: MixOverrides;
  readonly saving: boolean;
  readonly error: string | undefined;
  /** Bumped when the mix went back to standard (the view reads the mix again). */
  readonly version: number;
}

const EMPTY_MIX_OVERRIDES: MixOverrides = { lanes: {}, buses: {} };
const SAVE_DELAY_MS = 600;
const SENDS = { reverb: 0, delay: 1, chorus: 2 } as const;

let state: ProMixState = { songId: undefined, pro: false, mix: EMPTY_MIX_OVERRIDES, saving: false, error: undefined, version: 0 };
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function set(patch: Partial<ProMixState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export function useProMix(): ProMixState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** The open song's Pro-mode changes, for playing a working copy with unsaved edits. */
export function currentProMix(): MixOverrides | undefined {
  return state.songId && !isEmptyMixOverrides(state.mix) ? state.mix : undefined;
}

/**
 * The tracks that share `lane`'s Pro-mode level, sends and bus: those of the same
 * instrument type(s) (the standard mix has one setting per type and genre, and
 * Pro mode edits it). A track without a type stands alone.
 */
export function linkedLanes(mix: ResolvedMix, lane: string): string[] {
  const byLane = new Map<string, Set<string>>();
  for (const p of mix.lanes) {
    const set = byLane.get(p.lane) ?? new Set<string>();
    if (p.lowLevelType) set.add(p.lowLevelType);
    byLane.set(p.lane, set);
  }
  const keyOf = (l: string) => [...(byLane.get(l) ?? [])].sort().join('+');
  if (!byLane.has(lane)) throw new Error(`The mix has no track "${lane}".`);
  const k = keyOf(lane);
  return k ? [...byLane.keys()].filter((l) => keyOf(l) === k) : [lane];
}

/** A song was opened (or saved under a new id): take its saved mix. */
export function openProMix(songId: string, saved: MixOverrides | null): void {
  if (state.songId === songId) return;
  flushSave();
  set({ songId, mix: saved ?? EMPTY_MIX_OVERRIDES, saving: false, error: undefined });
}

export function setPro(on: boolean): void {
  set({ pro: on });
}

/**
 * Route the tracks of one instrument type to another group bus (undefined: back
 * to their standard bus; the standard mix routes per type). The
 * engine builds its buses when a song loads, so this saves at once and, if the
 * song is playing, swaps in a version with the new routing at the same position.
 */
export async function changeLaneRoute(
  liveKey: string | undefined,
  fetchPayload: ((signal: AbortSignal) => Promise<PlaybackPayload>) | undefined,
  lanes: readonly string[],
  fxGroup: string | undefined,
): Promise<void> {
  if (!lanes.length) throw new Error('changeLaneRoute: no tracks to route');
  const next: Record<string, LaneMixOverride> = { ...state.mix.lanes };
  for (const lane of lanes) {
    const o: Record<string, unknown> = { ...(next[lane] ?? {}) };
    if (fxGroup === undefined) delete o.fxGroup;
    else o.fxGroup = fxGroup;
    if (Object.keys(o).length) next[lane] = o as LaneMixOverride;
    else delete next[lane];
  }
  set({ mix: { ...state.mix, lanes: next } });
  await saveAndSwapIn(liveKey, fetchPayload);
}

/**
 * Put one send of `lanes` (the tracks of one instrument type) back to the standard mix (Option/Alt-click on a send).
 * The player only takes send levels in dB and the standard level of a track's parts is the engine's to resolve, so
 * this saves at once and, if the song is playing, swaps in a version with the standard send at the same position (as
 * a route change does).
 */
export async function resetLaneSend(
  liveKey: string | undefined,
  fetchPayload: ((signal: AbortSignal) => Promise<PlaybackPayload>) | undefined,
  lanes: readonly string[],
  send: 'reverb' | 'delay' | 'chorus',
): Promise<void> {
  if (!lanes.length) throw new Error('resetLaneSend: no tracks to reset');
  const next: Record<string, LaneMixOverride> = { ...state.mix.lanes };
  for (const lane of lanes) {
    const o: Record<string, unknown> = { ...(next[lane] ?? {}) };
    delete o[send];
    if (Object.keys(o).length) next[lane] = o as LaneMixOverride;
    else delete next[lane];
  }
  set({ mix: { ...state.mix, lanes: next } });
  await saveAndSwapIn(liveKey, fetchPayload);
}

/** Save now; the mixer reads the resolved mix again and a playing song is swapped for the saved version in place. */
async function saveAndSwapIn(
  liveKey: string | undefined,
  fetchPayload: ((signal: AbortSignal) => Promise<PlaybackPayload>) | undefined,
): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = undefined;
  await save();
  if (state.error) return;
  set({ version: state.version + 1 });
  if (!liveKey || !fetchPayload) return;
  const live = livePlayer.getState();
  if (live.key === liveKey && live.status === 'playing') await livePlayer.play(liveKey, fetchPayload, { seamless: true, reload: true });
}

/**
 * Change a fader trim (dB, 0 = standard) or one send (dB) on `lanes`: the tracks
 * of one instrument type, which share one setting (the standard mix has one level
 * and one set of sends per type and genre, and Pro mode edits those). `liveKey`:
 * what the player plays.
 */
export function changeLane(liveKey: string | undefined, lanes: readonly string[], patch: Partial<Record<Exclude<keyof LaneMixOverride, 'fxGroup'>, number | undefined>>): void {
  if (!lanes.length) throw new Error('changeLane: no tracks to change');
  const next = { ...state.mix.lanes };
  for (const lane of lanes) {
    const prev: Record<string, number | string | undefined> = { ...(next[lane] ?? {}) };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || (k === 'volumeDb' && v === 0)) delete prev[k];
      else prev[k] = v;
    }
    const cleaned = Object.fromEntries(Object.entries(prev).filter(([, v]) => v !== undefined)) as LaneMixOverride;
    if (Object.keys(cleaned).length) next[lane] = cleaned;
    else delete next[lane];
  }
  set({ mix: { ...state.mix, lanes: next } });
  if (liveKey) {
    for (const lane of lanes) {
      if ('volumeDb' in patch) livePlayer.proMix(liveKey, { laneTrim: { lane, db: patch.volumeDb ?? 0 } });
      for (const k of ['reverb', 'delay', 'chorus'] as const) {
        const v = patch[k];
        if (v !== undefined) livePlayer.proMix(liveKey, { laneSend: { lane, bus: SENDS[k], db: v } });
      }
    }
  }
  scheduleSave();
}

/** Change one parameter of the plugin at `slot` of `bus`; `all` are its current parameters. */
export function changeBusParam(liveKey: string | undefined, bus: string, slot: number, all: readonly number[], index: number, value: number): void {
  const params = [...all];
  params[index] = value;
  const buses = { ...state.mix.buses, [bus]: { ...(state.mix.buses[bus] ?? {}), [String(slot)]: params } };
  set({ mix: { ...state.mix, buses } });
  if (liveKey) livePlayer.proMix(liveKey, { busParam: { bus, slot, index, value } });
  scheduleSave();
}

/** Back to the standard mix: save no changes, then reload what is playing with the standard config. */
export async function resetProMix(liveKey: string | undefined, fetchPayload: ((signal: AbortSignal) => Promise<PlaybackPayload>) | undefined): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = undefined;
  set({ mix: EMPTY_MIX_OVERRIDES });
  await save();
  if (state.error) return;
  set({ version: state.version + 1 });
  if (!liveKey || !fetchPayload) return;
  const live = livePlayer.getState();
  if (live.key !== liveKey) return;
  if (live.status === 'playing') await livePlayer.play(liveKey, fetchPayload, { seamless: true, reload: true });
  else livePlayer.stop();
}

function scheduleSave(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    void save();
  }, SAVE_DELAY_MS);
}

function flushSave(): void {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  void save();
}

/** The version a song id is now (the page's saver, state/autosave.tsx: an autosave may have moved the song on). */
let versionOf: ((songId: string) => string) | undefined;

/** Set by the page's saver: the mix is saved on the version the song is now, never on one a save moved away from. */
export function setProMixVersionOf(fn: (songId: string) => string): void {
  versionOf = fn;
}

async function save(): Promise<void> {
  const { songId, mix } = state;
  if (!songId) return;
  set({ saving: true, error: undefined });
  try {
    if (!versionOf) throw new Error("the page's saver is not set up (state/autosave.tsx)");
    // Empty means no change of any kind: a recipe's appended plugins (inserts) count, or saving null would delete them.
    await songsApi.saveMix(versionOf(songId), isEmptyMixOverrides(mix) ? null : mix);
    // Everything cached was lowered with the previous mix config.
    livePlayer.forgetMixes();
    set({ saving: false });
  } catch (err) {
    set({ saving: false, error: `The mix could not be saved: ${err instanceof Error ? err.message : String(err)}` });
  }
}

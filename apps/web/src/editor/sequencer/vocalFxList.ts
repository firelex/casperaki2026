import type { AIArtifact, Song } from '@casperaki/song-schema';
import { BACKINGS_SILENT_NOTE, isOldStutter, OLD_STUTTER_VOCAL_FX, OLD_VOCAL_FX_PREVIEW, sectionStartSec, VOCAL_FX_SILENCES_BACKINGS, vocalFxOf, vocalFxTakeOf, type VocalFxEffect } from '@casperaki/song-schema/vocal-fx';

import { takeKey } from '../singing';
import { rapSectionLabel } from './RapDialog';

// What the Vocal FX window lists (docs/superpowers/specs/2026-11-29-vocal-fx-design.md, "What the person sees"), as
// plain functions of the song so the window stays thin.

export const VOCAL_FX_LABELS: Readonly<Record<VocalFxEffect, string>> = {
  hardTune: 'Hard tune',
  delayThrow: 'Delay throw',
  stutter: 'Lead-in stutter',
  telephone: 'Telephone',
  underwater: 'Underwater',
  reverseSwell: 'Reverse swell',
  tapeStop: 'Tape stop',
  wordStutter: 'Stutter',
  echo: 'Echo',
  reverbThrow: 'Reverb throw',
  syllableDelay: 'Delay (last syllable)',
  reverbBloom: 'Reverb bloom',
};

export type VocalFxRowState = 'playing' | 'outOfDate' | 'takeMuted';

/** Whether a patch's take lets it play: the same checks as isVocalFxPlaying in @casperaki/song-schema (which hashes
 *  in node; here `stale` is staleTakes of the song), the tick aside. An old stutter (isOldStutter) never plays. */
export function vocalFxRowState(song: Song, fx: AIArtifact, stale: ReadonlySet<string>): VocalFxRowState {
  if (fx.attachedTo.scope !== 'segment') throw new Error(`the vocal-fx artifact "${fx.id}" is not attached to a section`);
  if (fx.vocalFx === undefined) throw new Error(`the vocal-fx artifact "${fx.id}" has no vocalFx`);
  if (isOldStutter(fx.vocalFx)) return 'outOfDate';
  const take = vocalFxTakeOf(song, fx);
  if (take === undefined || stale.has(takeKey('Vocal', fx.attachedTo.segment))) return 'outOfDate';
  return take.muted === true ? 'takeMuted' : 'playing';
}

/** Pending: a suggestion (a re-run of Add vocal FX may replace it); approved: the person keeps it, it always plays and
 *  every re-run keeps it (the artifact's `vocalFx.approved`). The list and the timeline both read it from here. */
export type VocalFxApproval = 'pending' | 'approved';

export function vocalFxApproval(fx: AIArtifact): VocalFxApproval {
  if (fx.vocalFx === undefined) throw new Error(`the vocal-fx artifact "${fx.id}" has no vocalFx`);
  return fx.vocalFx.approved === true ? 'approved' : 'pending';
}

/** What the window says, in one line, about the states. */
export const VOCAL_FX_STATES_HINT = 'Pending effects are suggestions; Approve keeps one through every new run; Reject removes it for good.';

/** The hint on an approved row's locked checkbox in Edit. */
export const APPROVED_TICK_HINT = 'approved — unapprove to switch it off';

export interface VocalFxRowData {
  readonly id: string;
  readonly segment: string;
  /** The section for people ("Chorus 1"). */
  readonly section: string;
  readonly words: string;
  /** The effect in words ("Hard tune"). */
  readonly effect: string;
  readonly reason: string;
  /** Ticked: it plays (when its take does). Always true when approved. */
  readonly on: boolean;
  /** Approved (vocalFxApproval): it always plays and re-runs keep it; otherwise pending. */
  readonly approved: boolean;
  /** Whether it can play (as isVocalFxPlaying, ticks aside): `playing`: its take plays, so it does when ticked;
   *  `outOfDate`: its take is gone (sung again) or was sung over a section that has changed; `takeMuted`: its take is
   *  muted there (under the rap, or Mute clip), so it is silent. */
  readonly state: VocalFxRowState;
  /** Where "in song" starts playing (seconds from the song start). */
  readonly inSongSec: number;
  /** Shown instead of the "with" and "without" buttons when the effect has no previews: an add effect made before
   *  previews ran to the word's end (OLD_VOCAL_FX_PREVIEW). */
  readonly previewNote?: string;
  /** Shown for an out-of-date row in place of the usual "out of date" words: why this one is (OLD_STUTTER_VOCAL_FX). */
  readonly outOfDateNote?: string;
  /** A telephone or underwater line: the section's backing vocals are silent under it (BACKINGS_SILENT_NOTE). */
  readonly backingsNote?: string;
}

/** One bar before an effect (seconds from the song start), never before the song starts. */
export function inSongSec(song: Song, segment: string, startSec: number): number {
  const bar = (4 * 60) / song.bpm;
  return Math.max(0, sectionStartSec(song, segment) + startSec - bar);
}

/** The song's effects in song order (section, then time in it). `stale`: staleTakes of the song. */
export function vocalFxRows(song: Song, stale: ReadonlySet<string>): VocalFxRowData[] {
  const order = new Map(song.songStructure.map((s, i) => [s.name, i]));
  const rows = vocalFxOf(song).map((a) => {
    const v = a.vocalFx;
    if (!v) throw new Error(`the vocal-fx artifact "${a.id}" has no vocalFx`);
    if (a.attachedTo.scope !== 'segment') throw new Error(`the vocal-fx artifact "${a.id}" is not attached to a section`);
    const segment = a.attachedTo.segment;
    const index = order.get(segment);
    if (index === undefined) throw new Error(`the vocal-fx artifact "${a.id}" is on "${segment}", which the song does not have`);
    const row: VocalFxRowData = {
      id: a.id,
      segment,
      section: rapSectionLabel(segment),
      words: v.words,
      effect: VOCAL_FX_LABELS[v.effect],
      reason: v.reason,
      on: a.muted !== true,
      approved: vocalFxApproval(a) === 'approved',
      state: vocalFxRowState(song, a, stale),
      inSongSec: inSongSec(song, segment, v.startSec),
      ...(v.mode === 'add' && v.previewEndSec === undefined ? { previewNote: OLD_VOCAL_FX_PREVIEW } : {}),
      ...(isOldStutter(v) ? { outOfDateNote: OLD_STUTTER_VOCAL_FX } : {}),
      ...(VOCAL_FX_SILENCES_BACKINGS[v.effect] ? { backingsNote: BACKINGS_SILENT_NOTE } : {}),
    };
    return { row, index, startSec: v.startSec };
  });
  return rows.sort((a, b) => a.index - b.index || a.startSec - b.startSec).map((r) => r.row);
}

/** The ticks Edit starts from: the rows that are on (the approved ones among them: the song schema refuses an approved
 *  effect that is muted). */
export function editTicks(rows: readonly VocalFxRowData[]): Set<string> {
  return new Set(rows.filter((r) => r.on).map((r) => r.id));
}

export function toggleTick(ticks: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(ticks);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Save: the ticked effects and every approved one on (in list order; the brain refuses to switch an approved one
 *  off), every other one off. */
export function saveOp(rows: readonly VocalFxRowData[], ticks: ReadonlySet<string>): { kind: 'setVocalFxOn'; onIds: string[] } {
  for (const id of ticks) {
    if (!rows.some((r) => r.id === id)) throw new Error(`"${id}" is not one of the song's vocal FX`);
  }
  return { kind: 'setVocalFxOn', onIds: rows.filter((r) => r.approved || ticks.has(r.id)).map((r) => r.id) };
}

/** Approve: the effect always plays, and every later run of Add vocal FX keeps it. */
export function approveOp(row: VocalFxRowData): { kind: 'approveVocalFx'; id: string } {
  if (row.approved) throw new Error(`the vocal effect "${row.id}" is already approved`);
  return { kind: 'approveVocalFx', id: row.id };
}

/** Unapprove: back to a pending suggestion (still playing), which a re-run may replace. */
export function unapproveOp(row: VocalFxRowData): { kind: 'unapproveVocalFx'; id: string } {
  if (!row.approved) throw new Error(`the vocal effect "${row.id}" is not approved`);
  return { kind: 'unapproveVocalFx', id: row.id };
}

/** Reject: the effect removed from the song, and Add vocal FX never suggests it on these words there again. */
export function rejectOp(row: VocalFxRowData): { kind: 'rejectVocalFx'; id: string } {
  return { kind: 'rejectVocalFx', id: row.id };
}

/** Whether the list still has exactly the rows Edit started on (an applied result or an undo can change them). */
export function sameRows(editedIds: readonly string[], rows: readonly VocalFxRowData[]): boolean {
  return editedIds.length === rows.length && rows.every((r, i) => r.id === editedIds[i]);
}

export const ROWS_CHANGED = 'The effects changed while you were editing; edit again.';

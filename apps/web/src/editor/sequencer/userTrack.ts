// Upload and record tracks (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): the dialog's rules.

import { userAudioNameProblem, type UserAudioGroup } from '@casperaki/song-schema/user-audio';

/** Count-in (one bar) and click while recording: both off at first. */
export const DEFAULT_RECORD_OPTIONS = { countIn: false, click: false } as const;

/** The first of "<base>", "<base> 2", "<base> 3"... not taken (from 2 when `fromTwo`). */
function free(base: string, taken: readonly string[], fromTwo: boolean): string {
  if (!fromTwo && !taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base} ${n}`)) return `${base} ${n}`;
}

/** A new track's name: "Vocal N" in the Vocals group (after the lead "Vocal": from 2), "Recording N" for a recording, else the
 *  file's name without its extension (numbered when taken). */
export function defaultUserTrackName(kind: 'upload' | 'record', group: UserAudioGroup, fileName: string | undefined, taken: readonly string[]): string {
  // Next to a lead "Vocal", the next "Vocal N" from 2; without one (an empty song), from "Vocal 1".
  if (group === 'vocals') {
    if (taken.includes('Vocal')) return free('Vocal', taken, true);
    for (let n = 1; ; n++) if (!taken.includes(`Vocal ${n}`)) return `Vocal ${n}`;
  }
  if (kind === 'record') {
    for (let n = 1; ; n++) if (!taken.includes(`Recording ${n}`)) return `Recording ${n}`;
  }
  if (!fileName) throw new Error('an uploaded track needs its file to be named after');
  // Brackets and the endings the engine or the mixer would merge on ("-kicks", " wet", " wet+chorus") become spaces.
  const base =
    fileName
      .replace(/\.[^.]+$/u, '')
      .replace(/[()]/gu, ' ')
      .replace(/-(kicks|snares|toms|rest)$/u, ' $1')
      .replace(/ wet$/u, ' wet 1')
      .replace(/ wet\+([A-Za-z]+)$/u, ' wet $1')
      .replace(/\s+/gu, ' ')
      .trim() || 'Upload';
  return free(base, taken, false);
}

/** Why a name cannot be used, or undefined. */
export function userTrackNameProblem(name: string, taken: readonly string[]): string | undefined {
  const n = name.trim();
  if (!n) return 'Give the track a name.';
  if (taken.includes(n)) return `There is a track called "${n}" already.`;
  return userAudioNameProblem(n);
}

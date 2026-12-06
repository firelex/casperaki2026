// The loudness check (POST /api/songs/:id/loudness-check, the brain's render/loudnessCheck.ts): the working song with
// the editor's Pro mix, rendered and mastered as export makes it, measured per section, compared with the last check.

import type { MixOverrides, Song } from '@casperaki/song-schema';
import { defaultBrainClient } from './client';

/** The mix's group buses, each measurable alone. */
export const CHECK_GROUPS = ['vocals', 'drums', 'kicks', 'bass', 'synths', 'leadSynths', 'keys', 'electricGuitars', 'acousticGuitars', 'orchestral', 'percussion', 'fx'] as const;
export type CheckGroup = (typeof CHECK_GROUPS)[number];
export const MAX_CHECK_GROUPS = 3;

export const GROUP_LABELS: Readonly<Record<CheckGroup, string>> = {
  vocals: 'Vocals', drums: 'Drums', kicks: 'Kicks', bass: 'Bass', synths: 'Synths', leadSynths: 'Lead synths', keys: 'Keys',
  electricGuitars: 'Electric guitars', acousticGuitars: 'Acoustic guitars', orchestral: 'Orchestral', percussion: 'Percussion', fx: 'FX',
};

export interface SectionLoudness {
  readonly section: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly mix: { readonly lufs: number | null; readonly peakDb: number | null };
  readonly unmasteredLufs: number | null;
  readonly groups: Readonly<Record<string, number | null>>;
}

export interface LoudnessCheckResult {
  readonly check: { readonly checkedAt: string; readonly groups: readonly CheckGroup[]; readonly sections: readonly SectionLoudness[] };
  readonly comparison?: {
    readonly previousAt: string;
    readonly identical: boolean;
    readonly sections: readonly { readonly section: string; readonly mixDb: number | null; readonly unmasteredDb: number | null; readonly groups: Readonly<Record<string, number | null>> }[];
  };
}

export const loudnessApi = {
  check: (songId: string, song: Song, mixOverrides: MixOverrides | undefined, groups: readonly CheckGroup[]) =>
    defaultBrainClient.post<LoudnessCheckResult>(`/api/songs/${encodeURIComponent(songId)}/loudness-check`, { song, groups, ...(mixOverrides ? { mixOverrides } : {}) }),
};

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

/** The bands a section's sound is split into (the brain's loudnessCheck BANDS), with their names in the window. */
export const BANDS = [
  ['sub', 'Sub', '20–60 Hz'],
  ['bass', 'Bass', '60–250 Hz'],
  ['lowMid', 'Low-mid', '250 Hz–1 kHz'],
  ['mid', 'Mid', '1–4 kHz'],
  ['high', 'High', '4–12 kHz'],
  ['air', 'Air', '12–20 kHz'],
] as const;
export type Band = (typeof BANDS)[number][0];

export interface SectionLoudness {
  readonly section: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly mix: { readonly lufs: number | null; readonly peakDb: number | null };
  readonly unmasteredLufs: number | null;
  readonly groups: Readonly<Record<string, number | null>>;
  /** Each band's share of the section's sound (dB of all of it, before mastering); null when silent. */
  readonly bands: Readonly<Record<Band, number>> | null;
}

/** A section against the first verse: level (dB, before mastering) and brightness (its high and air bands, dB). */
export interface AgainstVerse {
  readonly section: string;
  readonly levelDb: number | null;
  readonly brightDb: number | null;
}

export interface LoudnessCheckResult {
  readonly check: {
    readonly checkedAt: string;
    readonly groups: readonly CheckGroup[];
    readonly sections: readonly SectionLoudness[];
    readonly againstVerse: readonly AgainstVerse[];
  };
  readonly comparison?: {
    readonly previousAt: string;
    readonly identical: boolean;
    readonly sections: readonly { readonly section: string; readonly mixDb: number | null; readonly unmasteredDb: number | null; readonly groups: Readonly<Record<string, number | null>> }[];
  };
}

const signedDb = (v: number) => (Math.abs(v) < 0.05 ? '±0' : `${v > 0 ? '+' : ''}${v.toFixed(1)}`);

/** A section's badge after a check (the section headers): its level and brightness against the first verse, e.g.
 *  "+2.4 dB · brighter +3.1"; "verse" for the verse itself; "silent" when it is. */
export function sectionBadge(v: AgainstVerse, isVerse: boolean): string {
  if (isVerse) return 'the verse (0 dB)';
  if (v.levelDb === null) return 'silent';
  const bright = v.brightDb === null || Math.abs(v.brightDb) < 1 ? '' : ` · ${v.brightDb > 0 ? 'brighter' : 'darker'} ${signedDb(v.brightDb)}`;
  return `${signedDb(v.levelDb)} dB${bright}`;
}

/** The section the check compares with (the brain's againstVerse): the first verse, else the first section. */
export function verseOf(sections: readonly { readonly section: string }[]): string | undefined {
  return (sections.find((s) => /^verse/iu.test(s.section)) ?? sections[0])?.section;
}

export const loudnessApi = {
  check: (songId: string, song: Song, mixOverrides: MixOverrides | undefined, groups: readonly CheckGroup[]) =>
    defaultBrainClient.post<LoudnessCheckResult>(`/api/songs/${encodeURIComponent(songId)}/loudness-check`, { song, groups, ...(mixOverrides ? { mixOverrides } : {}) }),
};

// The notes a sound can play: the sound library's multisampleMetadata.json gives a recording with silent slots its
// lowestNote and highestNote (owner 2026-12-07), and the engine moves every note outside them by octaves into them
// (Tonal.h foldIntoPlayableRange). Shown when a track's sound is changed, so a part that will move is no surprise
// (owner 2026-12-13: "For changing to an instrument that's not supported, we should display a warning").
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { loadValidatedCatalog } from '@casperaki/arrangement';
import { parseNoteString } from '@casperaki/music-theory';

import { diskPathOf } from './soundCatalog.js';

export interface PlayableRange {
  /** MIDI note numbers (C3 = 48), both ends played. */
  readonly low: number;
  readonly high: number;
}

/** A lookup of a catalogue sound's playable range (undefined: it plays every note), from the sheet beside the
 *  library's instruments folder. The sheet is read once. */
export function playableRanges(sampleLibraryRoot: string): (soundId: string) => PlayableRange | undefined {
  const sheetPath = join(dirname(sampleLibraryRoot), 'multisampleMetadata.json');
  if (!existsSync(sheetPath)) throw new Error(`The sound library has no multisample sheet at ${sheetPath}`);
  const sheet = JSON.parse(readFileSync(sheetPath, 'utf8')) as { recordings?: Record<string, { lowestNote?: string; highestNote?: string }> };
  if (!sheet.recordings) throw new Error(`${sheetPath} has no recordings`);
  const recordings = sheet.recordings;
  const catalog = loadValidatedCatalog();
  return (soundId) => {
    const entry = catalog.byId.get(soundId);
    if (!entry) throw new Error(`No sound "${soundId}" in the catalogue`);
    const row = recordings[diskPathOf(entry.matchedPath)];
    if (row?.lowestNote === undefined && row?.highestNote === undefined) return undefined;
    if (row.lowestNote === undefined || row.highestNote === undefined) throw new Error(`${sheetPath}: ${entry.matchedPath} needs both lowestNote and highestNote`);
    return { low: parseNoteString(row.lowestNote).midi, high: parseNoteString(row.highestNote).midi };
  };
}

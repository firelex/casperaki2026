// No melody of ours may copy a real song. The transcribed songs supply shapes, and bringing a hook back could make one
// sound like its source again: a melody with 8 notes in a row like a transcribed song's, in intervals and rhythm, is
// thrown out. Repeated notes are in every song, so a stretch of fewer than 3 different pitches is nobody's tune.

import { loadPrecedentBank } from '../precedents.js';
import { precedentNotes, type MelodyNote } from './measure.js';

const COPY_NOTES = 8;
const MIN_PITCHES = 3;
const BANKS = ['drLuke', 'schlager', 'limitedRange', 'real-ballad', 'real-bigBand', 'real-brightPop', 'real-children', 'real-christmas', 'real-country', 'real-dance', 'real-latin', 'real-musical', 'real-organicVibes', 'real-rock', 'real-schlager', 'real-urban'] as const;

function stretches(notes: readonly MelodyNote[]): string[] {
  const out: string[] = [];
  for (let i = 0; i + COPY_NOTES <= notes.length; i++) {
    const w = notes.slice(i, i + COPY_NOTES);
    if (new Set(w.map((n) => n.midi)).size < MIN_PITCHES) continue;
    out.push(w.slice(1).map((n, k) => `${n.midi - w[k]!.midi}@${Math.round((n.start - w[k]!.start) * 4)}`).join(' '));
  }
  return out;
}

let index: Map<string, string> | undefined;
function songIndex(): Map<string, string> {
  if (index) return index;
  index = new Map();
  for (const bank of BANKS) {
    for (const p of loadPrecedentBank(bank)) {
      const title = p.properties.source.title ?? p.properties.name;
      if (!title) throw new Error(`catchy: ${bank}/${p.id} has no title to check copies by`);
      for (const s of stretches(precedentNotes(p).notes)) index.set(s, title);
    }
  }
  return index;
}

/** The title of a transcribed song the melody copies, if it does. */
export function copiedSong(notes: readonly MelodyNote[]): string | undefined {
  const songs = songIndex();
  for (const s of stretches([...notes].sort((a, b) => a.start - b.start))) {
    const title = songs.get(s);
    if (title !== undefined) return title;
  }
  return undefined;
}

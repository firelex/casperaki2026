// Copy melody to other verses (owner 2026-12-12: "update the other segments of the same type to have the same melody
// line. Not rhythm, but melody line. This is helpful where one instance was modified."): the pitches of one section's
// lead melody given to the other sections of its kind, each keeping its own rhythm and words.

import { beatsPerBar, timeSignatureOf, type Song } from '@casperaki/song-schema';

import { segmentType } from '../arrangement-polish/segment-type.js';
import { CHOSEN_MELODIES_PARAM, chosenMelodiesOf } from '../vocals/catchy/choose.js';
import { PLAYED_MELODY_PARAM, playedMelodyOf, SUNG_MELODY_PARAM, sungMelodyOf } from '../vocals/sung-melody.js';
import { generatorParams, TrackEditError } from './track-edits.js';
import { spliceVocalSections } from './vocal-edits.js';

const EPS = 1e-6;

type Pitched = { readonly start: number; readonly duration: number; readonly midi: number };

/** Where a section's lead melody is kept: its own played or transcribed melody, its own chosen part ("verse2"), or the
 *  chosen part of its kind ("verse") it shares with the other sections without one. */
type Owner = { readonly key: typeof PLAYED_MELODY_PARAM | typeof SUNG_MELODY_PARAM | typeof CHOSEN_MELODIES_PARAM; readonly part: string };

/**
 * The pitch `notes` (in time order, beats from the section start) give a note starting at `at`: the note sounding
 * there; where none sounds (a pickup over the source's rest), the nearest note, the one after on a tie.
 */
export function pitchAt(notes: readonly Pitched[], at: number): number {
  if (notes.length === 0) throw new Error('pitchAt: no notes to take a pitch from');
  const sounding = notes.find((n) => n.start <= at + EPS && at < n.start + n.duration - EPS);
  if (sounding) return sounding.midi;
  let best = notes[0]!;
  let gap = Infinity;
  for (const n of notes) {
    const g = at < n.start ? n.start - at : at - (n.start + n.duration);
    if (g < gap - EPS || (Math.abs(g - gap) <= EPS && n.start > at)) {
      best = n;
      gap = g;
    }
  }
  return best.midi;
}

/**
 * The song with `section`'s lead melody line given to every other section of its kind (verse1 → verse2, verse3): each
 * of their notes keeps its start, length, word and phonemes and takes the pitch of `section`'s note sounding at the
 * same beat of the section (the same chord under it), or where `section` rests there, of its nearest note (pitchAt).
 * A part shared by several sections (the verses without words of their own) changes once, for all of them; a section
 * singing the same melody as `section` is left alone. Those sections' vocal tracks and the parts that follow the melody
 * are regenerated; a sung section whose notes change is then out of date like after any edit. Refused (400): an
 * unknown section, one with no melody, no other section of its kind with a melody of its own, or nothing to change.
 */
export function copyLeadMelody(working: Song, edit: { readonly section: string }): Song {
  const { section } = edit;
  const structure = working.songStructure;
  const mine = structure.find((s) => s.name === section);
  if (!mine) throw new TrackEditError(400, 'unknown_section', `The song has no section ${section}.`);
  const base = generatorParams(working);
  const played = playedMelodyOf(base.params);
  const sung = sungMelodyOf(base.params);
  const chosen = chosenMelodiesOf(base.params);
  const ownerOf = (name: string): Owner | undefined =>
    name in played
      ? { key: PLAYED_MELODY_PARAM, part: name }
      : name in sung
        ? { key: SUNG_MELODY_PARAM, part: name }
        : name in chosen
          ? { key: CHOSEN_MELODIES_PARAM, part: name }
          : segmentType(name) in chosen
            ? { key: CHOSEN_MELODIES_PARAM, part: segmentType(name) }
            : undefined;
  const per = beatsPerBar(timeSignatureOf(working));
  const beatsOf = (name: string) => structure.find((s) => s.name === name)!.bars.length * per;
  /** A section's melody notes from its section start: a chosen part repeated over the section. */
  const sectionNotes = (name: string): Pitched[] => {
    const owner = ownerOf(name)!;
    if (owner.key === PLAYED_MELODY_PARAM) return [...played[owner.part]!];
    if (owner.key === SUNG_MELODY_PARAM) return [...sung[owner.part]!];
    const m = chosen[owner.part]!;
    const pattern = m.bars * per;
    const out: Pitched[] = [];
    for (let at = 0; at < beatsOf(name) - EPS; at += pattern) for (const n of m.notes) out.push({ ...n, start: at + n.start });
    return out;
  };

  const source = ownerOf(section);
  if (!source) throw new TrackEditError(400, 'no_melody', `${section} has no melody to copy.`);
  const from = sectionNotes(section);
  if (from.length === 0) throw new TrackEditError(400, 'no_melody', `${section} has no notes to copy.`);
  const kind = segmentType(section);
  const same = (a: Owner, b: Owner) => a.key === b.key && a.part === b.part;
  // each other melody of the kind once, with the first section singing it
  const targets = new Map<string, { owner: Owner; section: string }>();
  for (const { name } of structure) {
    if (name === section || segmentType(name) !== kind) continue;
    const owner = ownerOf(name);
    if (!owner || same(owner, source)) continue;
    const id = `${owner.key}\u0000${owner.part}`;
    if (!targets.has(id)) targets.set(id, { owner, section: name });
  }
  if (targets.size === 0) throw new TrackEditError(400, 'nothing_to_copy', `No other ${kind} has a melody of its own to copy ${section}'s into.`);

  const inner: Record<string, unknown> = { ...(base.params ?? {}) };
  const next = { [PLAYED_MELODY_PARAM]: { ...played }, [SUNG_MELODY_PARAM]: { ...sung }, [CHOSEN_MELODIES_PARAM]: { ...chosen } } as Record<Owner['key'], Record<string, unknown>>;
  const changed: Owner[] = [];
  const repitched = <N extends Pitched>(notes: readonly N[]): N[] => notes.map((n) => ({ ...n, midi: pitchAt(from, n.start) }));
  for (const { owner } of targets.values()) {
    if (owner.key === CHOSEN_MELODIES_PARAM) {
      const m = chosen[owner.part]!;
      const notes = repitched(m.notes);
      if (notes.some((n, i) => n.midi !== m.notes[i]!.midi)) {
        next[owner.key][owner.part] = { ...m, notes };
        changed.push(owner);
      }
    } else {
      const was = (owner.key === PLAYED_MELODY_PARAM ? played : sung)[owner.part]!;
      const notes = repitched(was);
      if (notes.some((n, i) => n.midi !== was[i]!.midi)) {
        next[owner.key][owner.part] = notes;
        changed.push(owner);
      }
    }
  }
  if (changed.length === 0) throw new TrackEditError(400, 'already_same', `The other ${kind}s already follow ${section}'s melody line: each of their notes has ${section}'s pitch at the same beat. Their rhythm is their own (the copy changes pitches only), so they can still sound different.`);
  for (const key of new Set(changed.map((o) => o.key))) inner[key] = next[key];
  const sings = (name: string) => {
    const owner = ownerOf(name);
    return owner !== undefined && changed.some((o) => same(o, owner));
  };
  return spliceVocalSections(working, { ...base, params: inner }, sings);
}

// Facts about the music for the judges (owner 2026-12-07: "The judges like to comment on the lyrics ... I want them to
// comment on the music more, too"; docs/superpowers/specs/2026-12-07-judges-personalities-and-music-design.md). Read
// from the song file, so every fact is exact: which sounds play, what the chorus adds against the verse, where the
// chorus melody sits, how much the chorus repeats itself, how the full song is built. Plain sentences for the writer.

import type { Song } from '@casperaki/song-schema';

import { sectionDisplayName } from '../video/videoInput.js';

const LEAD_VOCAL = 'Vocal';

/** Sound families in plain words, by the library type's start (first match wins). The judges name sounds this way,
 *  never by our track names ("PopStrings") or library types (owner 2026-12-07). */
const FAMILIES: readonly (readonly [RegExp, string])[] = [
  [/^(kickDrums|snareDrums|hiHats|cymbals|toms|drumKits|drums$|clapsSnaps)/u, 'drums'],
  [/^(percussion|shakers)/u, 'percussion'],
  [/^(basses|orchestralBass)/u, 'bass'],
  [/^acousticGuitarsBanjo/u, 'banjo'],
  [/^acousticGuitarsMandoline/u, 'mandolin'],
  [/^acousticGuitarsUkulele/u, 'ukulele'],
  [/^acousticGuitars/u, 'acoustic guitar'],
  [/^electricGuitars/u, 'electric guitar'],
  [/^keysAcousticPiano/u, 'piano'],
  [/^keysElectronicPiano/u, 'electric piano'],
  [/^keysOrgan/u, 'organ'],
  [/^keysChoir/u, 'choir'],
  [/^keysMallets/u, 'mallets'],
  [/^keysToy/u, 'toy piano'],
  [/^orchestralHarp/u, 'harp'],
  [/^popBrassHarmonica/u, 'harmonica'],
  [/^leadSynths/u, 'lead synth'],
  [/^synths(Bright|Soft)Pad/u, 'synth pad'],
  [/^synthsPlucked/u, 'plucked synth'],
  [/^synthsArpeggiated/u, 'arpeggiated synth'],
  [/^(pop|orchestral)(High|Low)Strings|^orchestral(Violin|Viola|Cello)|^string$/u, 'strings'],
  [/^(pop|orchestral)\w*(Brass|Reeds)/u, 'brass'],
  [/^orchestralWoodwinds/u, 'woodwinds'],
  [/^(fx|orchestralHit)/u, 'effects'],
  [/^(vocals|Vocaloid)/u, 'vocals'],
];

/** A sound's family in plain words ("popHighStringsStaccato" → "strings"); throws for a type no family covers. */
export function plainSound(type: string): string {
  const hit = FAMILIES.find(([re]) => re.test(type));
  if (!hit) throw new Error(`music facts: no plain name for the instrument type "${type}" (FAMILIES in musicFacts.ts)`);
  return hit[1];
}

/** Plain names of the song's tracks: the vocals by role, every other track by its sound's family. */
function plainNames(song: Song): Map<string, string> {
  return new Map(
    song.instrumentDefinitions.map((d) => {
      if (d.name === LEAD_VOCAL) return [d.name, 'lead vocal'];
      if (d.name.startsWith('Backing vocals')) return [d.name, 'backing vocals'];
      if (!d.type) throw new Error(`music facts: the instrument "${d.name}" has no type`);
      return [d.name, plainSound(d.type)];
    }),
  );
}
const unique = (xs: readonly string[]) => xs.filter((x, i) => xs.indexOf(x) === i);

/** The kind of a section from its name: "preChorus1" → "preChorus". */
const kindOf = (name: string) => name.replace(/\d+$/u, '');
const isVocal = (name: string) => name === LEAD_VOCAL || name.startsWith('Backing vocals');

function playingIn(song: Song, section: string): string[] {
  const payload = song.arrangement[section];
  if (!payload) throw new Error(`music facts: the song has no section "${section}" (its sections: ${song.songStructure.map((s) => s.name).join(', ')})`);
  return Object.entries(payload.instruments)
    .filter(([, on]) => on)
    .map(([name]) => name);
}

/** The lead vocal's notes (MIDI pitches) and sung words of a section. */
function leadVocal(song: Song, section: string): { pitches: number[]; words: string[] } {
  const bars = song.arrangement[section]?.overrides?.[LEAD_VOCAL]?.bars ?? [];
  const pitches: number[] = [];
  const words: string[] = [];
  for (const bar of bars) {
    const events = Object.entries(bar.notes ?? {})
      .flatMap(([beat, evs]) => (evs ?? []).map((e) => ({ beat: Number.parseFloat(beat), e: e as { type?: string; note?: number; fullWord?: string } })))
      .filter(({ e }) => e.type === 'vocalNote' && typeof e.note === 'number')
      .sort((x, y) => x.beat - y.beat);
    for (const { e } of events) {
      pitches.push(e.note!);
      if (e.fullWord) words.push(e.fullWord);
    }
  }
  return { pitches, words };
}

const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const list = (xs: readonly string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/**
 * Facts about the music of `song`, for the judges of a casting whose performance sang `performed` (section names as
 * the song has them, e.g. "verse1", in order). Throws for a section the song does not have.
 */
export function musicFacts(song: Song, performed: readonly string[]): string[] {
  const facts: string[] = [];
  const playing = new Map(performed.map((s) => [s, playingIn(song, s)]));
  const names = plainNames(song);
  const plain = (tracks: readonly string[]) => unique(tracks.map((t) => names.get(t)!));

  // The sounds, each family once.
  const heard = new Set([...playing.values()].flat());
  const sounds = plain(song.instrumentDefinitions.filter((d) => heard.has(d.name) && !isVocal(d.name)).map((d) => d.name));
  if (sounds.length > 0) facts.push(`The sounds heard in the performance: ${list(sounds)}.`);

  for (const s of performed) facts.push(`In the ${sectionDisplayName(s).toLowerCase()}: ${list(plain(playing.get(s)!))}.`);

  // The lift from the verse into the chorus: the parts added and dropped.
  const verse = performed.find((s) => kindOf(s) === 'verse');
  const chorus = performed.find((s) => kindOf(s) === 'chorus');
  if (verse && chorus) {
    const v = playing.get(verse)!;
    const c = playing.get(chorus)!;
    // In plain names: a second track of a family already playing is "another" one; a family still playing is not dropped.
    const verseSounds = plain(v);
    const chorusSounds = plain(c);
    const added = unique(c.filter((x) => !v.includes(x)).map((x) => (verseSounds.includes(names.get(x)!) ? `another ${names.get(x)!}` : names.get(x)!)));
    const dropped = plain(v.filter((x) => !c.includes(x))).filter((x) => !chorusSounds.includes(x));
    const change = [added.length > 0 ? `adds ${list(added)}` : 'adds nothing', ...(dropped.length > 0 ? [`drops ${list(dropped)}`] : [])].join(' and ');
    facts.push(`From the verse to the chorus, the arrangement ${change} (${c.length} parts against ${v.length}).`);

    const vm = leadVocal(song, verse).pitches;
    const cm = leadVocal(song, chorus).pitches;
    if (vm.length > 0 && cm.length > 0) {
      const diff = mean(cm) - mean(vm);
      const where = diff >= 2 ? 'higher than' : diff <= -2 ? 'lower than' : 'about where';
      facts.push(`The chorus melody sits ${where} the verse${where === 'about where' ? ' sits' : ''}.`);
    }
  }

  const all = performed.flatMap((s) => leadVocal(song, s).pitches);
  if (all.length > 0) {
    const span = Math.max(...all) - Math.min(...all);
    facts.push(`The melody of the performance moves over a ${span <= 7 ? 'narrow' : span <= 12 ? 'moderate' : 'wide'} range.`);
  }

  // The hook: the word the chorus sings most.
  if (chorus) {
    const words = leadVocal(song, chorus).words.map((w) => w.replace(/-$/u, '').toLowerCase()).filter((w) => w.length > 2);
    const counts = new Map<string, number>();
    for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1);
    const top = [...counts].sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] >= 3) facts.push(`The chorus sings "${top[0]}" ${top[1]} times: the hook keeps coming back.`);
  }

  // The whole song's build, beyond what was performed.
  const kinds = song.songStructure.map((s) => kindOf(s.name));
  const choruses = kinds.filter((k) => k === 'chorus').length;
  const special = ['bridge', 'break', 'drop', 'postChorus'].filter((k) => kinds.includes(k));
  facts.push(`The full song has ${choruses} chorus${choruses === 1 ? '' : 'es'}${special.length > 0 ? ` and ${list(special.map((k) => (k === 'postChorus' ? 'a post-chorus' : `a ${k}`)))}` : ''}.`);

  // A sound kept for the choruses only: a signature of the chorus.
  const chorusSections = song.songStructure.filter((s) => kindOf(s.name) === 'chorus').map((s) => s.name);
  const otherSections = song.songStructure.filter((s) => kindOf(s.name) !== 'chorus').map((s) => s.name);
  if (chorusSections.length > 0) {
    const onlyChorus = song.instrumentDefinitions
      .map((d) => d.name)
      .filter((n) => !isVocal(n) && chorusSections.every((s) => playingIn(song, s).includes(n)) && otherSections.every((s) => !playingIn(song, s).includes(n)));
    const only = plain(onlyChorus);
    if (only.length > 0) facts.push(`The ${list(only)} play${only.length === 1 && !only[0]!.endsWith('s') ? 's' : ''} only in the choruses.`);
  }
  return facts;
}

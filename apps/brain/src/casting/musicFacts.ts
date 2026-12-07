// Facts about the music for the judges (owner 2026-12-07: "The judges like to comment on the lyrics ... I want them to
// comment on the music more, too"; docs/superpowers/specs/2026-12-07-judges-personalities-and-music-design.md). Read
// from the song file, so every fact is exact: which sounds play, what the chorus adds against the verse, where the
// chorus melody sits, how much the chorus repeats itself, how the full song is built. Plain sentences for the writer.

import type { Song } from '@casperaki/song-schema';

const LEAD_VOCAL = 'Vocal';

/** An instrument type in plain words: "bassesSynthDistorted" → "basses synth distorted". */
export function soundWords(type: string): string {
  return type
    .replace(/([a-z])([A-Z])/gu, '$1 $2')
    .toLowerCase()
    .trim();
}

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

  // The sounds, each once: what kind of sound each track is.
  const heard = new Set([...playing.values()].flat());
  const sounds = song.instrumentDefinitions
    .filter((d) => heard.has(d.name) && !isVocal(d.name))
    .map((d) => {
      if (!d.type) throw new Error(`music facts: the instrument "${d.name}" has no type`);
      return `${d.name} (${soundWords(d.type)})`;
    });
  if (sounds.length > 0) facts.push(`The sounds heard in the performance: ${list(sounds)}.`);

  for (const s of performed) facts.push(`In ${s}: ${list(playing.get(s)!)}.`);

  // The lift from the verse into the chorus: the parts added and dropped.
  const verse = performed.find((s) => kindOf(s) === 'verse');
  const chorus = performed.find((s) => kindOf(s) === 'chorus');
  if (verse && chorus) {
    const v = playing.get(verse)!;
    const c = playing.get(chorus)!;
    const added = c.filter((x) => !v.includes(x));
    const dropped = v.filter((x) => !c.includes(x));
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
    if (onlyChorus.length > 0) facts.push(`${list(onlyChorus)} play${onlyChorus.length === 1 ? 's' : ''} only in the choruses.`);
  }
  return facts;
}

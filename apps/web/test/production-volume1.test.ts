// Volume 1 of the Music Production school ("Listening and Balance"): its 12 lessons fit their songs (read from the
// brain's data/school-songs by path), their starts fail their own checks, a target in the middle of their ranges passes,
// and the pupil never reads a dB number.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { checkStep } from '../src/schools/production/check';
import { FADER_TRAVEL_DB, type MixSettings, type PracticeStep, type ProductionLesson } from '../src/schools/production/lesson';
import { LISTENING_AND_BALANCE } from '../src/schools/production/volume1';
import { partName } from '../src/schools/production/partName';
import { PRODUCTION_SCHOOL } from '../src/schools/production/volumes';

interface SongFile {
  readonly instrumentDefinitions: readonly { readonly name: string }[];
  readonly songStructure: readonly { readonly name: string }[];
  readonly arrangement: Readonly<Record<string, { readonly instruments: Readonly<Record<string, boolean>> }>>;
}

const songs = new Map<string, SongFile>();
function songOf(id: string): SongFile {
  const known = songs.get(id);
  if (known) return known;
  const file = fileURLToPath(new URL(`../../brain/data/school-songs/${id}.json`, import.meta.url));
  const song = JSON.parse(readFileSync(file, 'utf8')) as SongFile;
  songs.set(id, song);
  return song;
}
const lanesOf = (id: string) => songOf(id).instrumentDefinitions.map((d) => d.name);
/** The lanes that play in a section of the song. */
const playingIn = (id: string, section: string) =>
  Object.entries(songOf(id).arrangement[section]!.instruments)
    .filter(([, on]) => on)
    .map(([lane]) => lane);

const mixLanes = (m: MixSettings) => [...Object.keys(m.trims), ...m.muted, ...m.solo];
const lesson = (n: number): ProductionLesson => {
  const l = LISTENING_AND_BALANCE[n - 1];
  if (!l || l.number !== n) throw new Error(`lesson ${n} is missing`);
  return l;
};
const steps = () => LISTENING_AND_BALANCE.flatMap((l) => l.practice.map((s) => ({ l, s })));

/** The settings that should pass: every fader rule at the middle of its range, every muted rule as it wants. */
function target(step: PracticeStep): MixSettings {
  const trims: Record<string, number> = { ...step.start.trims };
  const muted = new Set(step.start.muted);
  for (const r of step.rules) {
    if (r.kind === 'fader') trims[r.lane] = (r.min + r.max) / 2;
    else if (r.want) muted.add(r.lane);
    else muted.delete(r.lane);
  }
  return { trims, muted: [...muted], solo: [] };
}

const TITLES = [
  'What a mix is',
  'Mute and solo',
  'The fader',
  'What leads',
  'Drums and bass',
  'The beat you feel',
  'Turn down first',
  'Quiet listening',
  'Verse against chorus',
  'Too much of one thing',
  'A balance from scratch',
  'Your balance',
];

describe('production school volume 1: Listening and Balance', () => {
  it('has the 12 lessons, numbered 1 to 12, with the titles of the plan, as volume 1’s lessons', () => {
    expect(LISTENING_AND_BALANCE.map((l) => l.number)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(LISTENING_AND_BALANCE.map((l) => l.title)).toEqual(TITLES);
    expect(PRODUCTION_SCHOOL[0]!.exercises).toBe(LISTENING_AND_BALANCE);
  });

  it('gives every lesson a teaches line, 2 to 4 theory paragraphs, 1 or 2 examples and at least one step', () => {
    for (const l of LISTENING_AND_BALANCE) {
      expect(l.teaches.length, `lesson ${l.number} teaches`).toBeGreaterThan(0);
      expect(l.theory.length, `lesson ${l.number} theory`).toBeGreaterThanOrEqual(2);
      expect(l.theory.length, `lesson ${l.number} theory`).toBeLessThanOrEqual(4);
      expect(l.examples.length, `lesson ${l.number} examples`).toBeGreaterThanOrEqual(1);
      expect(l.examples.length, `lesson ${l.number} examples`).toBeLessThanOrEqual(2);
      expect(l.practice.length, `lesson ${l.number} steps`).toBeGreaterThanOrEqual(1);
    }
  });

  it('uses all four practice songs', () => {
    expect(new Set(LISTENING_AND_BALANCE.map((l) => l.song))).toEqual(new Set(['bright-pop', 'dance', 'ballad', 'rock']));
  });

  it('names only lanes its song has, in controls, rules, starts and examples', () => {
    for (const l of LISTENING_AND_BALANCE) {
      const have = lanesOf(l.song);
      const named = [
        ...l.examples.flatMap((e) => [...mixLanes(e.a.mix), ...mixLanes(e.b.mix)]),
        ...l.practice.flatMap((s) => [...mixLanes(s.start), ...s.controls.map((c) => c.lane), ...s.rules.map((r) => r.lane)]),
      ];
      for (const lane of named) expect(have, `lesson ${l.number} names "${lane}"`).toContain(lane);
    }
  });

  it('loops only sections its song has, and every lane it changes plays there', () => {
    for (const l of LISTENING_AND_BALANCE) {
      const sections = songOf(l.song).songStructure.map((s) => s.name);
      for (const e of l.examples) {
        expect(sections, `lesson ${l.number} example "${e.label}"`).toContain(e.section);
        for (const lane of [...mixLanes(e.a.mix), ...mixLanes(e.b.mix)]) expect(playingIn(l.song, e.section), `lesson ${l.number} example "${e.label}": ${lane}`).toContain(lane);
      }
      for (const s of l.practice) {
        expect(sections, `lesson ${l.number} step "${s.label}"`).toContain(s.section);
        for (const lane of [...mixLanes(s.start), ...s.controls.map((c) => c.lane)]) expect(playingIn(l.song, s.section), `lesson ${l.number} step "${s.label}": ${lane}`).toContain(lane);
      }
    }
  });

  it('keeps every fader range within the slider’s travel from the start, and gives every rule a control to fix it with', () => {
    for (const { l, s } of steps()) {
      for (const r of s.rules) {
        const kind = r.kind === 'fader' ? 'fader' : 'mute';
        expect(s.controls.some((c) => c.kind === kind && c.lane === r.lane), `lesson ${l.number}: no ${kind} for "${r.lane}"`).toBe(true);
        if (r.kind !== 'fader') continue;
        const start = s.start.trims[r.lane] ?? 0;
        expect(r.min, `lesson ${l.number} ${r.lane}`).toBeGreaterThanOrEqual(start - FADER_TRAVEL_DB);
        expect(r.max, `lesson ${l.number} ${r.lane}`).toBeLessThanOrEqual(start + FADER_TRAVEL_DB);
        expect(r.min, `lesson ${l.number} ${r.lane}`).toBeLessThan(r.max);
      }
      for (const [lane, db] of Object.entries(s.start.trims)) expect(Number.isInteger(db), `lesson ${l.number} start ${lane} on a fader step`).toBe(true);
    }
  });

  it('starts every step wrong, and passes the middle of its ranges', () => {
    for (const { l, s } of steps()) {
      expect(checkStep(s, s.start).ok, `lesson ${l.number} "${s.label}" start`).toBe(false);
      expect(checkStep(s, target(s)), `lesson ${l.number} "${s.label}" target`).toEqual({ ok: true });
    }
  });

  it('keeps in every step a part that plays at its standard level with no fader, for the ear to judge against', () => {
    for (const { l, s } of steps()) {
      const faders = new Set(s.controls.filter((c) => c.kind === 'fader').map((c) => c.lane));
      const changed = new Set(mixLanes(s.start));
      const anchors = playingIn(l.song, s.section).filter((lane) => !faders.has(lane) && !changed.has(lane));
      expect(anchors.length, `lesson ${l.number} "${s.label}" has no fixed part`).toBeGreaterThan(0);
    }
  });

  it('never shows the pupil a dB number', () => {
    const dB = /\d+\s*dB/u;
    for (const l of LISTENING_AND_BALANCE) {
      const texts = [
        l.teaches,
        ...l.theory,
        ...l.examples.flatMap((e) => [e.label, e.a.label, e.b.label]),
        ...l.practice.flatMap((s) => [s.label, s.task, ...s.rules.flatMap((r) => (r.kind === 'fader' ? [r.tooLow, r.tooHigh] : [r.wrong]))]),
      ];
      for (const t of texts) expect(t, `lesson ${l.number}`).not.toMatch(dB);
    }
  });

  it('gives lesson 8 the listening volume', () => {
    expect(lesson(8).practice.every((s) => s.listeningVolume === true)).toBe(true);
    expect(LISTENING_AND_BALANCE.filter((l) => l.number !== 8).every((l) => l.practice.every((s) => s.listeningVolume === undefined))).toBe(true);
  });

  it('gives lesson 9 a Verse step on a verse and a Chorus step on a chorus', () => {
    const [verse, chorus, ...rest] = lesson(9).practice;
    expect(rest).toEqual([]);
    expect(verse!.label).toBe('Verse');
    expect(verse!.section).toMatch(/^verse/u);
    expect(chorus!.label).toBe('Chorus');
    expect(chorus!.section).toMatch(/^chorus/u);
  });

  it('starts lesson 11 with every offered part at its own wrong level, the drums fixed', () => {
    for (const s of lesson(11).practice) {
      const faders = s.controls.filter((c) => c.kind === 'fader').map((c) => c.lane);
      expect(faders.length).toBeGreaterThanOrEqual(4);
      expect(faders).not.toContain('Drums');
      const starts = faders.map((lane) => s.start.trims[lane]);
      expect(new Set(starts).size, 'different levels').toBe(faders.length);
      for (const r of s.rules) {
        if (r.kind !== 'fader') continue;
        const v = s.start.trims[r.lane]!;
        expect(v < r.min || v > r.max, `${r.lane} starts wrong`).toBe(true);
      }
    }
  });

  it('offers in lesson 12 a fader for every part that plays in its section but the drums', () => {
    const l = lesson(12);
    for (const s of l.practice) {
      const faders = s.controls.filter((c) => c.kind === 'fader').map((c) => c.lane);
      expect(new Set(faders)).toEqual(new Set(playingIn(l.song, s.section).filter((lane) => lane !== 'Drums')));
    }
  });

  it('keeps the drums fixed in lesson 5 and offers the bass against them', () => {
    const [s] = lesson(5).practice;
    expect(s!.controls.filter((c) => c.kind === 'fader').map((c) => c.lane)).toEqual(['Bass']);
    expect(s!.start.trims['Drums']).toBeUndefined();
  });
});

describe('readable part names', () => {
  it('maps the engine lane names and shows no raw one in pupil text', () => {
    expect(partName('PopStrings')).toBe('Strings');
    expect(partName('PluckedSynths')).toBe('Plucked synths');
    expect(partName('Synths 2')).toBe('Synths 2');
    expect(partName('guitar')).toBe('Guitar');
    // Every pupil-facing word (titles, theory, labels, tasks, messages), without the lane keys that name engine tracks.
    const hidden = new Set(['lane', 'trims', 'muted', 'solo', 'mix', 'start', 'controls']);
    const text = JSON.stringify(LISTENING_AND_BALANCE, (k, v: unknown) => (hidden.has(k) ? undefined : v));
    expect(text).not.toMatch(/PopStrings|PluckedSynths/u);
  });
});

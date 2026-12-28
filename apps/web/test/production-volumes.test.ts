// Volumes 2 to 8 of the Music Production school: their lessons fit their songs (read from the brain's
// data/school-songs by path), their starts fail their own checks, a target in the middle of their ranges passes, every
// rule has its control, every step keeps a part that plays as the song has it, and the pupil never reads a dB number.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { checkStep, controlsInWords, knobOf, settingsInWords } from '../src/schools/production/check';
import { KNOBS, MASTER, planKnobs, pluginParams, sendDb, type KnobKind, type MixForKnobs } from '../src/schools/production/knobs';
import type { MixSettings, PracticeStep, ProductionLesson } from '../src/schools/production/lesson';
import { lessonKnobs, lessonLanes } from '../src/schools/production/lessonAudio';
import { knobPosition, withKnob, withKnobAt } from '../src/schools/production/usePracticeMix';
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
/** The sections a loop plays: `section`, through `through` when given. */
function loopSections(id: string, section: string, through: string | undefined): string[] {
  const order = songOf(id).songStructure.map((s) => s.name);
  const from = order.indexOf(section);
  const to = through === undefined ? from : order.indexOf(through);
  return order.slice(from, to + 1);
}
/** The lanes that play somewhere in a loop. */
const playingIn = (id: string, sections: readonly string[]) => [
  ...new Set(sections.flatMap((sec) => Object.entries(songOf(id).arrangement[sec]!.instruments).filter(([, on]) => on).map(([lane]) => lane))),
];
const mixLanes = (m: MixSettings) => [...Object.keys(m.trims), ...m.muted, ...m.solo, ...Object.keys(m.knobs ?? {})].filter((l) => l !== MASTER);

const LATER = PRODUCTION_SCHOOL.slice(1);
const lessons = () => LATER.flatMap((v) => v.exercises.map((l) => ({ v: v.number, l })));
const steps = () => lessons().flatMap(({ v, l }) => l.practice.map((s) => ({ v, l, s, where: `volume ${v} lesson ${l.number} "${s.label}"` })));

/** The settings that should pass: every range rule at its middle (a knob's rounded to a whole step), every muted rule
 *  as it wants. */
function target(step: PracticeStep): MixSettings {
  const trims: Record<string, number> = { ...step.start.trims };
  const muted = new Set(step.start.muted);
  for (const r of step.rules) {
    if (r.kind === 'fader') trims[r.lane] = (r.min + r.max) / 2;
    else if (r.want) muted.add(r.lane);
    else muted.delete(r.lane);
  }
  let s: MixSettings = { trims, muted: [...muted], solo: [], ...(step.start.knobs ? { knobs: step.start.knobs } : {}) };
  for (const r of step.knobRules ?? []) s = withKnob(s, r.lane, r.knob, Math.round((r.min + r.max) / 2));
  return s;
}

describe('production school volumes 2 to 8', () => {
  it('gives each volume 6 to 10 lessons, numbered from 1, with distinct titles', () => {
    expect(LATER.map((v) => v.number)).toEqual([2, 3, 4, 5, 6, 7, 8]);
    for (const v of LATER) {
      expect(v.exercises.length, `volume ${v.number}`).toBeGreaterThanOrEqual(6);
      expect(v.exercises.length, `volume ${v.number}`).toBeLessThanOrEqual(10);
      expect(v.exercises.map((l) => l.number)).toEqual(v.exercises.map((_, i) => i + 1));
      expect(new Set(v.exercises.map((l) => l.title)).size).toBe(v.exercises.length);
    }
  });

  it('gives every lesson a teaches line, 2 to 4 theory paragraphs, 1 or 2 examples and at least one step', () => {
    for (const { v, l } of lessons()) {
      const where = `volume ${v} lesson ${l.number}`;
      expect(l.teaches.length, where).toBeGreaterThan(0);
      expect(l.theory.length, where).toBeGreaterThanOrEqual(2);
      expect(l.theory.length, where).toBeLessThanOrEqual(4);
      expect(l.examples.length, where).toBeGreaterThanOrEqual(1);
      expect(l.examples.length, where).toBeLessThanOrEqual(2);
      expect(l.practice.length, where).toBeGreaterThanOrEqual(1);
    }
  });

  it('names only lanes its song has, and loops only sections its song has, in order', () => {
    for (const { v, l } of lessons()) {
      const have = lanesOf(l.song);
      for (const lane of lessonLanes(l)) expect(have, `volume ${v} lesson ${l.number} names "${lane}"`).toContain(lane);
      const sections = songOf(l.song).songStructure.map((s) => s.name);
      for (const p of [...l.examples, ...l.practice]) {
        expect(sections, `volume ${v} lesson ${l.number}`).toContain(p.section);
        if (p.through !== undefined) expect(sections.indexOf(p.through), `volume ${v} lesson ${l.number} through`).toBeGreaterThan(sections.indexOf(p.section));
      }
    }
  });

  it('changes and offers only parts that play in the loop', () => {
    for (const { v, l } of lessons()) {
      for (const e of l.examples) {
        const play = playingIn(l.song, loopSections(l.song, e.section, e.through));
        for (const lane of [...mixLanes(e.a.mix), ...mixLanes(e.b.mix)]) expect(play, `volume ${v} lesson ${l.number} example "${e.label}": ${lane}`).toContain(lane);
      }
      for (const s of l.practice) {
        const play = playingIn(l.song, loopSections(l.song, s.section, s.through));
        for (const lane of [...mixLanes(s.start), ...s.controls.map((c) => c.lane).filter((x) => x !== MASTER)]) expect(play, `volume ${v} lesson ${l.number} "${s.label}": ${lane}`).toContain(lane);
      }
    }
  });

  it('gives every rule its control, keeps knob settings within the knobs’ end stops, and knobs on the whole song only as Master', () => {
    for (const { s, where } of steps()) {
      for (const r of s.rules) {
        const kind = r.kind === 'fader' ? 'fader' : 'mute';
        expect(s.controls.some((c) => c.kind === kind && c.lane === r.lane), `${where}: no ${kind} for "${r.lane}"`).toBe(true);
      }
      for (const r of s.knobRules ?? []) {
        expect(s.controls.some((c) => c.kind === 'knob' && c.lane === r.lane && c.knob === r.knob), `${where}: no ${r.knob} knob for "${r.lane}"`).toBe(true);
        expect(r.min, where).toBeLessThan(r.max);
        expect(r.min, where).toBeGreaterThanOrEqual(KNOBS[r.knob].min);
        expect(r.max, where).toBeLessThanOrEqual(KNOBS[r.knob].max);
      }
      for (const c of s.controls) if (c.kind === 'knob') expect(c.lane === MASTER, `${where}: ${c.knob} on "${c.lane}"`).toBe(KNOBS[c.knob].master);
    }
    for (const { l } of lessons()) {
      for (const m of [...l.examples.flatMap((e) => [e.a.mix, e.b.mix]), ...l.practice.map((s) => s.start)]) {
        for (const ks of Object.values(m.knobs ?? {})) {
          for (const [k, v] of Object.entries(ks) as [KnobKind, number][]) {
            expect(Number.isInteger(v)).toBe(true);
            expect(v).toBeGreaterThanOrEqual(KNOBS[k].min);
            expect(v).toBeLessThanOrEqual(KNOBS[k].max);
          }
        }
      }
    }
  });

  it('starts every step wrong, and passes the middle of its ranges', () => {
    for (const { s, where } of steps()) {
      expect(checkStep(s, s.start).ok, `${where} start`).toBe(false);
      expect(checkStep(s, target(s)), `${where} target`).toEqual({ ok: true });
    }
  });

  it('keeps in every step a part that plays as the song has it, with no control, for the ear to judge against', () => {
    for (const { l, s, where } of steps()) {
      const touched = new Set([...s.controls.map((c) => c.lane), ...mixLanes(s.start)]);
      const anchors = playingIn(l.song, loopSections(l.song, s.section, s.through)).filter((lane) => !touched.has(lane));
      expect(anchors.length, `${where} has no fixed part`).toBeGreaterThan(0);
    }
  });

  it('never shows the pupil a dB number, nor an engine lane name', () => {
    const dB = /\d+\s*dB|\bdB\b|\bHz\b/u;
    for (const { v, l } of lessons()) {
      const texts = [
        l.title,
        l.teaches,
        ...l.theory,
        ...l.examples.flatMap((e) => [e.label, e.a.label, e.b.label]),
        ...l.practice.flatMap((s) => [s.label, s.task, ...s.rules.flatMap((r) => (r.kind === 'fader' ? [r.tooLow, r.tooHigh] : [r.wrong])), ...(s.knobRules ?? []).flatMap((r) => [r.tooLow, r.tooHigh])]),
      ];
      for (const t of texts) {
        expect(t, `volume ${v} lesson ${l.number}`).not.toMatch(dB);
        expect(t, `volume ${v} lesson ${l.number}`).not.toMatch(/PopStrings|PluckedSynths/u);
      }
    }
  });
});

describe('the knobs', () => {
  const step: PracticeStep = {
    label: 'Tone',
    task: 'Fix it',
    section: 'verse1',
    start: { trims: {}, muted: [], solo: [], knobs: { Keys: { treble: -8 } } },
    controls: [{ kind: 'knob', lane: 'Keys', knob: 'treble' }, { kind: 'knob', lane: MASTER, knob: 'loudness' }],
    rules: [],
    knobRules: [{ kind: 'knob', lane: 'Keys', knob: 'treble', min: -2, max: 3, tooLow: 'dull', tooHigh: 'sharp' }],
  };

  it('checks a knob rule like a fader rule; a knob not named is at the standard mix', () => {
    expect(checkStep(step, step.start)).toEqual({ ok: false, message: 'dull' });
    expect(checkStep(step, withKnob(step.start, 'Keys', 'treble', 5))).toEqual({ ok: false, message: 'sharp' });
    expect(checkStep(step, { trims: {}, muted: [], solo: [] })).toEqual({ ok: true });
    expect(knobOf({ trims: {}, muted: [], solo: [] }, 'Keys', 'treble')).toBe(0);
  });

  it('centres a knob’s slider on the start and holds it at the knob’s end stops', () => {
    expect(knobPosition(step, step.start, 'Keys', 'treble')).toBe(0);
    const up = withKnobAt(step, step.start, 'Keys', 'treble', 9);
    expect(knobOf(up, 'Keys', 'treble')).toBe(1);
    expect(knobPosition(step, up, 'Keys', 'treble')).toBe(9);
    expect(knobOf(withKnobAt(step, step.start, 'Keys', 'treble', -10), 'Keys', 'treble')).toBe(KNOBS.treble.min);
    expect(knobOf(withKnobAt(step, step.start, 'Keys', 'treble', 40), 'Keys', 'treble')).toBe(KNOBS.treble.max);
    expect(() => withKnob(step.start, 'Keys', 'treble', 20)).toThrow(/goes from/u);
  });

  it('tells the tutor about knobs in words, never numbers', () => {
    expect(settingsInWords(step, withKnob(step.start, 'Keys', 'treble', -4))).toEqual(['Keys: treble knob clearly more than it started.', 'Whole song: as it started.']);
    expect(settingsInWords(step, step.start)).toEqual(['Keys: as it started.', 'Whole song: as it started.']);
    expect(controlsInWords(step)).toEqual(['Keys treble knob', 'Whole song loudness knob']);
  });

  it('turns a send into the engine’s level: from the standard, from off at the off level, held at the top', () => {
    expect(sendDb(-14, 0)).toBe(-14);
    expect(sendDb(-14, 3)).toBe(-11);
    expect(sendDb(-14, -30)).toBe(-100);
    expect(sendDb(null, 0)).toBe(-100);
    expect(sendDb(-100, 26)).toBe(-14);
    expect(sendDb(0, 20)).toBe(12);
  });

  it('turns a plugin knob into its raw parameters, within 0 to 1', () => {
    const eq = [0.5, 0.5, 0.5, 1, 0.4, 0.4, 0.2112, 0.5];
    expect(pluginParams('treble', eq, 0)).toEqual([{ index: 0, value: 0.5 }]);
    expect(pluginParams('treble', eq, 6)).toEqual([{ index: 0, value: 0.75 }]);
    expect(pluginParams('trebleCut', eq, 5)[0]!.value).toBeCloseTo(0.7);
    expect(pluginParams('bassCut', eq, -8)).toEqual([{ index: 6, value: 0 }]);
    const logical4 = [0.24, 0.449, 0.776, 0.5226, 1];
    const [threshold, makeup] = pluginParams('squeeze', logical4, 8);
    expect(threshold!.index).toBe(0);
    expect(threshold!.value).toBeCloseTo(0.04);
    expect(makeup!.index).toBe(3);
    expect(makeup!.value).toBeGreaterThan(0.5226);
    expect(pluginParams('loudness', [0.224, 0, 0.74, 0], 0)).toEqual([{ index: 0, value: 0.224 }]);
    expect(() => pluginParams('crunch', [0.8], 1)).toThrow(/no parameter 1/u);
  });

  const MIX: MixForKnobs = {
    lanes: [
      { lane: 'Drums', fxGroup: 'kicks', sendsDb: { reverb: null, delay: null, chorus: null } },
      { lane: 'Drums', fxGroup: 'drums', sendsDb: { reverb: -25, delay: null, chorus: null } },
      { lane: 'Keys', fxGroup: 'keys', sendsDb: { reverb: -14, delay: -10, chorus: -25 } },
      { lane: 'Bass', fxGroup: 'bass', sendsDb: { reverb: -100, delay: -100, chorus: -100 } },
      { lane: 'Vocal wet', fxGroup: 'vocals', sendsDb: { reverb: -14, delay: -24, chorus: -100 } },
      { lane: 'Vocal wet+chorus', fxGroup: 'vocals', sendsDb: { reverb: -8, delay: -20, chorus: -100 } },
      { lane: 'Backing vocals 1 wet', fxGroup: 'vocals', sendsDb: { reverb: -14, delay: -24, chorus: -100 } },
    ],
    config: {
      rackChains: [
        { bus: 'master', plugins: [{ factory: 'makeConsole8BussIn', params: [] }, { factory: 'makeLogical4', params: [0.2, 0.3, 0.4, 0.6, 1] }, { factory: 'makeADClip7', params: [0.224, 0, 0.74, 0] }] },
        { bus: 'keys', plugins: [{ factory: 'makeConsole8SubIn', params: [] }, { factory: 'makeEQ', params: [0.59, 0.51, 0.5, 1, 0.6, 0.4, 0.33, 0.5] }, { factory: 'makeLogical4', params: [0, 0.37, 0.1, 0.55, 1] }] },
        { bus: 'vocals', plugins: [{ factory: 'makeDeEss', params: [0.4, 0.5, 0.6] }, { factory: 'makeEQ', params: [0.5, 0.5, 0.5, 1, 0.4, 0.4, 0.21, 0.5] }, { factory: 'makeLogical4', params: [0.24, 0.45, 0.78, 0.52, 1] }] },
        { bus: 'bass', plugins: [{ factory: 'makeLogical4', params: [0, 0.37, 0.19, 0.25, 1] }, { factory: 'makeHuge', params: [0.8, 0.2] }] },
      ],
    },
  };

  it('plans a send on every lane of the part, from its own lane’s standard level', () => {
    const plans = planKnobs([{ lane: 'Vocal', knob: 'reverb' }, { lane: 'Bass', knob: 'reverb' }, { lane: 'Keys', knob: 'echo' }], MIX);
    expect(plans.get('Vocal/reverb')).toEqual({ kind: 'send', bus: 0, lanes: ['Vocal wet', 'Vocal wet+chorus'], standardDb: -14 });
    expect(plans.get('Bass/reverb')).toEqual({ kind: 'send', bus: 0, lanes: ['Bass'], standardDb: null });
    expect(plans.get('Keys/echo')).toEqual({ kind: 'send', bus: 1, lanes: ['Keys'], standardDb: -10 });
  });

  it('plans a plugin knob on the part’s bus, naming the parts that share it; the master’s on the master bus', () => {
    const plans = planKnobs([{ lane: 'Vocal', knob: 'treble' }, { lane: 'Keys', knob: 'squeeze' }, { lane: MASTER, knob: 'loudness' }, { lane: MASTER, knob: 'glue' }], MIX);
    expect(plans.get('Vocal/treble')).toMatchObject({ kind: 'plugin', bus: 'vocals', slot: 1, sharedWith: ['Backing vocals 1'] });
    expect(plans.get('Keys/squeeze')).toMatchObject({ kind: 'plugin', bus: 'keys', slot: 2, sharedWith: [] });
    expect(plans.get('Master/loudness')).toMatchObject({ kind: 'plugin', bus: 'master', slot: 2 });
    expect(plans.get('Master/glue')).toMatchObject({ kind: 'plugin', bus: 'master', slot: 1 });
  });

  it('names what the mix cannot give: a part on two buses, a missing plugin, a part with no lane, a misplaced knob, a clash', () => {
    expect(() => planKnobs([{ lane: 'Drums', knob: 'squeeze' }], MIX)).toThrow(/more than one bus/u);
    expect(() => planKnobs([{ lane: 'Drums', knob: 'reverb' }], MIX)).toThrow(/different reverb levels/u);
    expect(() => planKnobs([{ lane: 'Bass', knob: 'treble' }], MIX)).toThrow(/needs one makeEQ on the "bass" bus/u);
    expect(() => planKnobs([{ lane: 'Pad', knob: 'reverb' }], MIX)).toThrow(/no lane for "Pad"/u);
    expect(() => planKnobs([{ lane: 'Keys', knob: 'loudness' }], MIX)).toThrow(/whole song/u);
    expect(() => planKnobs([{ lane: MASTER, knob: 'treble' }], MIX)).toThrow(/one part/u);
    expect(() => planKnobs([{ lane: 'Vocal', knob: 'treble' }, { lane: 'Backing vocals 1', knob: 'treble' }], MIX)).toThrow(/both turn parameter 0/u);
  });

  it('finds every knob a lesson names, once', () => {
    const lesson = PRODUCTION_SCHOOL[1]!.exercises.find((l) => l.title === 'The bass cut') as ProductionLesson;
    expect(lessonKnobs(lesson)).toEqual([{ lane: 'Keys', knob: 'bass' }, { lane: 'Keys', knob: 'bassCut' }]);
  });
});

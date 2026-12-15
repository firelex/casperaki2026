import { describe, expect, it } from 'vitest';

import type { RackChain } from './diff.js';
import { bar, clone, fixtureSong, hit, synthNote } from './fixtures.js';
import { CLICK_PATHS } from '../../../web/src/producer/clickPaths';
import { assignShow, leadEdits, planRoute, type PlanContext } from './plan.js';

const STANDARD: RackChain[] = [{ bus: 'kicks', plugins: [{ factory: 'eq', params: [0.4, 1] }, { factory: 'comp', params: [0.5] }, { factory: 'tape', params: [0.5] }, { factory: 'sub', params: [0.62] }] }];
const CTX: PlanContext = { mix: { current: { lanes: {}, buses: { kicks: { '3': [0.6568] } } }, standard: STANDARD }, soundNames: { u2: 'Rise Up', p9: 'Huge Waves' } };

/** The finished song: New melody twice on the verse, a second pad added and its sound changed, the guitar upload,
 *  bridge2's lead synth with another first note and bridge1 playing bridge2's first two bars, a kick on beat 4 of
 *  verse1's second bar, the percussion fill gone from verse1, another snare in bridge2's roll and another uplifter
 *  sound there, an end fill in bridge2, the kick bus standard. */
function finishedSong() {
  const f = fixtureSong() as any;
  f.generator.params.params = {
    melodyVariants: { verse: 2 },
    trackEdits: [
      { kind: 'addTrack', family: 'pad', segments: ['verse1'], soundId: 'p0', track: 'Pad 2' },
      { kind: 'changeSound', track: 'Pad 2', soundId: 'p9' },
    ],
  };
  f.instrumentDefinitions.push({ id: 'p9', name: 'Pad 2', instrumentGroup: 'synths', lowLevelType: 'synthsBrightPad', type: 'synthsBrightPad', shortName: 'serum - alexRome - PD Huge Waves' });
  f.aiArtifacts = [{ id: 'u1', kind: 'user-audio', attachedTo: { scope: 'song', instrument: 'Guitar', group: 'acousticGuitars', startSec: 0 }, output: { uri: 'vocal-take:u1.ogg' } }];
  f.arrangement.bridge2.overrides.Synths.bars[0] = bar({ '0': [synthNote(65)], '2': [synthNote(64)] });
  f.arrangement.bridge1.overrides.Synths.bars[0] = bar({ '0': [synthNote(65)], '2': [synthNote(64)] });
  f.arrangement.verse1.overrides.Drums.bars[1] = bar({ '0': [hit(36)], '1': [hit(39)], '2': [hit(36)], '3': [hit(39), hit(36)] });
  f.arrangement.verse1.transitions = {};
  f.arrangement.bridge2.transitions.edmSnareDrumRoll.soundId = 'sC';
  f.arrangement.bridge2.transitions.fxUplifter.soundId = 'u2';
  // the kit silenced on beat 4 of bridge2's last bar, an accented clap on step 30
  f.arrangement.bridge2.fills = { Drums: { reset: false, patterns: { patternEndOfSegment: { clap: `${'-'.repeat(24)}000000a0`, bassDrum1: `${'-'.repeat(24)}00000000` } } } };
  return f;
}
const FINAL_PROJECT = { id: 'aaaabbbbccccdddd', mix: null };

describe('planRoute', () => {
  it('plans the steps in the episode order, with the expected arguments', () => {
    const steps = planRoute(fixtureSong(), finishedSong(), FINAL_PROJECT, CTX);
    expect(steps.map((s) => [s.group, s.tool, s.args])).toEqual([
      ['melody', 'write_melody', {}],
      ['melody', 'new_melody', { section: 'verse1' }],
      ['melody', 'new_melody', { section: 'verse1' }],
      ['tracks', 'add_track', { family: 'pad', sections: ['verse1'], soundId: 'p0' }],
      ['tracks', 'change_sound', { track: 'Pad 2', soundId: 'p9', soundName: 'Huge Waves' }],
      ['vocals', 'bring_in_from_song', { project: 'aaaabbbbccccdddd', vocals: false, userAudio: ['Guitar'] }],
      ['parts', 'delete_notes', { track: 'Synths', section: 'bridge2', notes: [{ start: 0, midi: 60 }] }],
      ['parts', 'draw_notes', { track: 'Synths', section: 'bridge2', notes: [{ start: 0, duration: 1, midi: 65 }] }],
      ['parts', 'copy_part', { track: 'Synths', from: 'bridge2', to: ['bridge1'] }],
      ['drums', 'set_drum_hits', { sections: ['verse1'], drum: 'bassDrum1', steps: [24], on: true, bars: [2] }],
      [
        'drums',
        'set_fill_hits',
        {
          section: 'bridge2',
          hits: [
            ...[24, 25, 26, 27, 28, 29, 30, 31].map((step) => ({ drum: 'bassDrum1', step, cell: 'silent' })),
            ...[24, 25, 26, 27, 28, 29].map((step) => ({ drum: 'clap', step, cell: 'silent' })),
            { drum: 'clap', step: 30, cell: 'accent' },
            { drum: 'clap', step: 31, cell: 'silent' },
          ],
        },
      ],
      ['transitions', 'set_transition', { sections: ['verse1'], type: 'percussionBreaksFills', placement: 'midSegment', on: false }],
      ['transitions', 'set_transition', { sections: ['bridge2'], type: 'fxUplifter', placement: 'endOfSegment', on: true, soundId: 'u2', soundName: 'Rise Up' }],
      ['transitions', 'set_roll', { section: 'bridge2', atBar: 3, soundId: 'sC' }],
      ['mix', 'reset_bus_setting', { bus: 'kicks', slot: 3, setting: 0 }],
      ['finish', 'save', {}],
    ]);
    expect(steps.map((s) => s.show)).toEqual(['full', 'full', 'batch', 'full', 'full', 'full', 'full', 'full', 'full', 'full', 'full', 'full', 'full', 'full', 'full', 'full']);
    for (const s of steps) expect(s.why).toMatch(/^[A-Z][^\n]*\.$/u);
  });

  it('gives change_sound the sound\'s name, so its click path can search for it (review of Task 6)', () => {
    const steps = planRoute(fixtureSong(), finishedSong(), FINAL_PROJECT, CTX);
    const change = steps.find((s) => s.tool === 'change_sound')!;
    // the song the step runs on: Pad 2 added
    const before = clone(fixtureSong()) as any;
    before.instrumentDefinitions.push({ id: 'p0', name: 'Pad 2' });
    before.arrangement.verse1.instruments['Pad 2'] = true;
    expect(CLICK_PATHS.change_sound!.steps(change.args, before).map((x) => `${x.do} ${x.target.label}${x.target.key !== undefined ? `[${x.target.key}]` : ''}${'text' in x ? ` "${x.text}"` : ''}`)).toEqual([
      'rightClick track-header[Pad 2]',
      'click track-menu-change-sound',
      'click sounds-suit-song',
      'type sound-search "Huge Waves"',
      'click sound-use[p9]',
      'clickIfShown sound-use-anyway',
    ]);
    const add = steps.find((s) => s.tool === 'add_track')!;
    expect(CLICK_PATHS.add_track!.steps(add.args, fixtureSong()).map((x) => `${x.do} ${x.target.label}${x.target.key !== undefined ? `[${x.target.key}]` : ''}${'value' in x ? ` = ${x.value}` : ''}`)).toContain('select add-track-sound = p0');
    expect(() => planRoute(fixtureSong(), finishedSong(), FINAL_PROJECT, { ...CTX, soundNames: { u2: 'Rise Up' } })).toThrow(/p9/u);
  });

  it("names a changed sound in its reason by the public name the Studio shows, never the library's name (final review I2)", () => {
    const steps = planRoute(fixtureSong(), finishedSong(), FINAL_PROJECT, { ...CTX, soundNames: { ...CTX.soundNames, p9: 'Ultra Circuit' } });
    const change = steps.find((s) => s.tool === 'change_sound')!;
    expect(change.why).toContain('Ultra Circuit');
    expect(change.why).not.toMatch(/PD|Huge Waves|serum/u);
    // a sound change with no catalog id is refused, not named by anything else
    const f = finishedSong() as any;
    delete f.generator.params.params.trackEdits[1].soundId;
    expect(() => planRoute(fixtureSong(), f, FINAL_PROJECT, CTX)).toThrow(/Pad 2.*no catalog sound id/u);
  });

  it('sets a bus setting that is not the standard value with the slider, and refuses a sound with no name to search', () => {
    const steps = planRoute(fixtureSong(), finishedSong(), { ...FINAL_PROJECT, mix: { lanes: {}, buses: { kicks: { '1': [0.7] } } } }, CTX).filter((s) => s.group === 'mix');
    expect(steps.map((s) => [s.tool, s.args])).toEqual([
      ['set_bus_setting', { bus: 'kicks', slot: 1, param: 0, value: 0.7 }],
      ['reset_bus_setting', { bus: 'kicks', slot: 3, setting: 0 }],
    ]);
    expect(() => planRoute(fixtureSong(), finishedSong(), FINAL_PROJECT, { ...CTX, soundNames: { p9: 'Huge Waves' } })).toThrow(/u2/u);
  });

  it('takes a drum out of the end fill cell by cell, and leaves a fill whose other slots differ to the check', () => {
    const t = fixtureSong() as any;
    t.arrangement.bridge2.fills = { Drums: { reset: false, patterns: { patternEndOfSegment: { snareDrum1: `${'-'.repeat(31)}x` } } } };
    const f = clone(t);
    t.arrangement.bridge2.fills.Drums.patterns.patternEndOfSegment.clap = `${'-'.repeat(30)}g-`;
    expect(planRoute(t, f, FINAL_PROJECT, { mix: { current: null, standard: STANDARD } }).filter((s) => s.group === 'drums').map((s) => s.args)).toEqual([{ section: 'bridge2', hits: [{ drum: 'clap', step: 30, cell: 'none' }] }]);
    t.arrangement.bridge2.fills.Drums.patterns.patternFourthBar = { clap: `${'-'.repeat(30)}x-` };
    expect(planRoute(t, f, FINAL_PROJECT, { mix: { current: null, standard: STANDARD } }).filter((s) => s.group === 'drums')).toEqual([]);
  });

  it('plans nothing but Save when the song is the finished one', () => {
    const f = finishedSong();
    f.generator.params.params.trackEdits = [];
    f.instrumentDefinitions = f.instrumentDefinitions.filter((d: { name: string }) => d.name !== 'Pad 2');
    const ctx: PlanContext = { mix: { current: null, standard: STANDARD } };
    expect(planRoute(clone(f), f, FINAL_PROJECT, ctx).map((s) => s.tool)).toEqual(['save']);
  });

  it('gives deep-equal steps when planned twice', () => {
    expect(planRoute(fixtureSong(), finishedSong(), FINAL_PROJECT, CTX)).toEqual(planRoute(fixtureSong(), finishedSong(), FINAL_PROJECT, CTX));
  });

  it('refuses a melody detour after New melody reached its variant: lead-note edits have no tool or click path', () => {
    const t = fixtureSong() as any;
    t.generator.params.params = { melodyVariants: { verse: 1 } };
    t.arrangement.verse1.overrides.Vocal = { bars: [bar({ '0': [synthNote(60)], '1': [synthNote(62)] }), bar({ '0': [synthNote(64, 2)] })] };
    const f = finishedSong();
    const targetLead = [
      { start: 0, duration: 1, midi: 60 },
      { start: 1, duration: 1, midi: 64 },
      { start: 4, duration: 2, midi: 64 },
    ];
    expect(() => planRoute(t, f, FINAL_PROJECT, { ...CTX, melodyDetour: { kind: 'verse', variant: 1, section: 'verse1', targetLead } })).toThrow(/1 lead-note edit .*edit_lead_notes/u);
  });
});

describe('leadEdits', () => {
  it('moves, repitches and adds notes, and refuses a target with fewer notes', () => {
    const from = [
      { start: 0, duration: 1, midi: 60 },
      { start: 1.5, duration: 0.5, midi: 62 },
    ];
    expect(
      leadEdits(from, [
        { start: 0, duration: 1, midi: 59 },
        { start: 2, duration: 1, midi: 62 },
        { start: 3, duration: 1, midi: 64 },
      ]),
    ).toEqual([
      { op: 'timing', start: 1.5, to: 2, duration: 1 },
      { op: 'pitch', start: 0, midi: 59 },
      { op: 'add', start: 3, duration: 1, midi: 64 },
    ]);
    expect(leadEdits(from, [{ start: 0, duration: 1, midi: 60 }])).toBeUndefined();
  });

  it('shows every lead-note edit in full', () => {
    const s = { tool: 'edit_lead_notes', args: { section: 'verse1' }, group: 'melody' as const, show: 'batch' as const, why: 'x.' };
    expect(assignShow([s, s]).map((x) => x.show)).toEqual(['full', 'full']);
  });
});

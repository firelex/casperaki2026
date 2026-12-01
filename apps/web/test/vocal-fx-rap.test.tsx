// Add vocal FX on rap (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R2): the rap's effects in the Vocal FX list
// and on the timeline, named by their track, and the checks of a placement that know the rap's takes and lines.

import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import type { AIArtifact, Song } from '@casperaki/song-schema';
import { leadAndRapLinesOf, playingKey } from '@casperaki/song-schema/vocal-fx-moments';

import { VocalFxRow } from '../src/editor/sequencer/VocalFxWindow';
import { vocalFxRows } from '../src/editor/sequencer/vocalFxList';
import { vocalFxBlocks } from '../src/editor/sequencer/vocalFxTimeline';
import { approvePlan, playingTakes, rapTakePlays, rerenderPlan, type PlaceContext } from '../src/editor/sequencer/vocalFxPlace';
import { hasFxTake, NO_FX_TAKE, takeKey, vocalFxMenu } from '../src/editor/singing';

const BPM = 120;
const LEAD_SHA = 'a'.repeat(64);
const RAP_SHA = 'e'.repeat(64);
const n = (start: number, duration: number, word: string, midi = 64) => ({ start, duration, midi, word, phonemes: ['ah'] });

const lead = (segment: string, o: { muted?: boolean } = {}): AIArtifact =>
  ({
    id: `take-${segment}`,
    kind: 'soulx-vocal',
    modelId: 'soulx',
    modelVersion: '1',
    conditioning: { hashes: ['f'.repeat(64)] },
    output: { uri: `vocal-take:${LEAD_SHA}.ogg`, sha256: LEAD_SHA, durationSeconds: 16 },
    attachedTo: { scope: 'segment', segment, instrument: 'Vocal' },
    ...(o.muted ? { muted: true } : {}),
  }) as AIArtifact;

const rap = (segment: string, o: { muted?: boolean; sha?: string } = {}): AIArtifact =>
  ({
    id: `rap-${segment}`,
    kind: 'ace-step-conditioned',
    modelId: 'ace-step',
    modelVersion: 'repaint',
    conditioning: { hashes: ['f'.repeat(64)] },
    output: { uri: `vocal-take:${o.sha ?? RAP_SHA}.ogg`, sha256: o.sha ?? RAP_SHA, durationSeconds: 9.5 },
    attachedTo: { scope: 'segment', segment, instrument: 'Rap' },
    rapWords: [
      { text: 'Saw', startSec: 0.2, endSec: 0.3, line: 0 },
      { text: 'you', startSec: 0.36, endSec: 0.44, line: 0 },
      { text: 'first', startSec: 1.0, endSec: 1.2, line: 0 },
      { text: 'Got', startSec: 4.0, endSec: 4.1, line: 1 },
      { text: 'weak', startSec: 4.2, endSec: 4.6, line: 1 },
    ],
    ...(o.muted ? { muted: true } : {}),
  }) as unknown as AIArtifact;

const fx = (id: string, segment: string, instrument: string, takeSha: string, words: string, startSec: number): AIArtifact =>
  ({
    id,
    kind: 'vocal-fx',
    modelId: 'casperaki-vocal-fx',
    modelVersion: '1',
    conditioning: { hashes: [takeSha] },
    output: { uri: `vocal-take:${'9'.repeat(64)}.ogg`, sha256: '9'.repeat(64), durationSeconds: 3 },
    attachedTo: { scope: 'segment', segment, instrument },
    vocalFx: { effect: 'delayThrow', mode: 'add', startSec, endSec: startSec + 3, words, reason: 'r', previewStartSec: startSec, previewEndSec: startSec + 3.5 },
  }) as unknown as AIArtifact;

/** verse1 and verse2 rapped (verse1's lead muted under the rap), chorus1 sung. */
function song(artifacts: AIArtifact[]): Song {
  return {
    bpm: BPM,
    songStructure: [
      { name: 'verse1', bars: Array.from({ length: 4 }, () => ({})) },
      { name: 'chorus1', bars: Array.from({ length: 4 }, () => ({})) },
      { name: 'verse2', bars: Array.from({ length: 4 }, () => ({})) },
    ],
    generator: { seed: 1, params: { genre: 'pop', key: 'C', bpm: BPM, params: { sungMelody: { chorus1: [n(0, 1, 'Oh'), n(2, 1, 'Yeah')], verse1: [n(1, 1, 'Hi')] } } } },
    aiArtifacts: artifacts,
  } as unknown as Song;
}

const RAP_FX = fx('fx-rap', 'verse1', 'Rap', RAP_SHA, 'first', 0.97);
const LEAD_FX = fx('fx-lead', 'chorus1', 'Vocal', LEAD_SHA, 'Yeah', 0.976);
const S = song([lead('verse1', { muted: true }), rap('verse1'), lead('chorus1'), RAP_FX, LEAD_FX]);
const NO_STALE: ReadonlySet<string> = new Set();

describe('the rap\'s effects in the Vocal FX list and on the timeline', () => {
  it('a rap effect\'s row names the track, and plays while its rap take does', () => {
    const rows = vocalFxRows(S, NO_STALE);
    const r = rows.find((x) => x.id === 'fx-rap')!;
    expect([r.track, r.section, r.state]).toEqual(['Rap', 'Verse 1 · Rap', 'playing']);
    const l = rows.find((x) => x.id === 'fx-lead')!;
    expect([l.track, l.section]).toEqual(['Vocal', 'Chorus 1']);
    const html = renderToStaticMarkup(createElement(VocalFxRow, { row: r, editing: false, ticked: true, onTick: () => {}, onPlay: () => {}, onInSong: () => {}, onReject: () => {}, onApprove: () => {}, onUnapprove: () => {} }));
    expect(html).toContain('Verse 1 · Rap');
  });

  it('out of date when the rap take is stale or was made again; take muted when the rap is muted', () => {
    expect(vocalFxRows(S, new Set([takeKey('Rap', 'verse1')])).find((x) => x.id === 'fx-rap')!.state).toBe('outOfDate');
    // the lead's staleness says nothing about the rap's effect
    expect(vocalFxRows(S, new Set([takeKey('Vocal', 'verse1')])).find((x) => x.id === 'fx-rap')!.state).toBe('playing');
    const remade = song([lead('verse1', { muted: true }), rap('verse1', { sha: 'd'.repeat(64) }), RAP_FX]);
    expect(vocalFxRows(remade, NO_STALE)[0]!.state).toBe('outOfDate');
    const muted = song([rap('verse1', { muted: true }), RAP_FX]);
    expect(vocalFxRows(muted, NO_STALE)[0]!.state).toBe('takeMuted');
  });

  it('a timeline block names its track, so the rap\'s is drawn on the Rap lane', () => {
    const blocks = vocalFxBlocks(S, NO_STALE);
    expect(blocks.map((b) => [b.id, b.track])).toEqual([
      ['fx-rap', 'Rap'],
      ['fx-lead', 'Vocal'],
    ]);
  });
});

describe('the takes and lines the checks of a placement use', () => {
  it('a playing rap take is a playing take, by its own key', () => {
    const playing = playingTakes(S, NO_STALE);
    expect(playing.get(playingKey('verse1', true))).toBe('rap-verse1');
    expect(playing.has('verse1')).toBe(false); // the lead there is muted under the rap
    expect(playing.get('chorus1')).toBe('take-chorus1');
    expect(playingTakes(S, new Set([takeKey('Rap', 'verse1')])).has(playingKey('verse1', true))).toBe(false);
  });

  it('Approve in every Verse on a rap effect finds it on its rap line and skips a verse not rapped', () => {
    const ctx: PlaceContext = { song: S, lines: leadAndRapLinesOf(S, rapTakePlays(NO_STALE)), playing: playingTakes(S, NO_STALE) };
    const plan = approvePlan(ctx, RAP_FX, true);
    expect(plan.approveId).toBe('fx-rap');
    expect(plan.place).toEqual([]);
    expect(plan.skipped).toEqual([{ segment: 'verse2', why: 'it has no rap on “first”' }]);
  });

  it('Approve in every Verse skips a rapped verse where the rap effect was rejected, not where the lead\'s was', () => {
    const withRejected = (r: Record<string, unknown>) => {
      const s = song([lead('verse1', { muted: true }), rap('verse1'), { ...rap('verse2'), id: 'rap-verse2' } as AIArtifact, RAP_FX]);
      (s.generator!.params as { params: Record<string, unknown> }).params.vocalFxRejected = [r];
      return s;
    };
    const planOn = (s: Song) => approvePlan({ song: s, lines: leadAndRapLinesOf(s, rapTakePlays(NO_STALE)), playing: playingTakes(s, NO_STALE) }, RAP_FX, true);
    const rapRejected = planOn(withRejected({ segment: 'verse2', effect: 'delayThrow', words: 'first', track: 'Rap' }));
    expect(rapRejected.skipped).toEqual([{ segment: 'verse2', why: 'you rejected this effect on “first” there' }]);
    const leadRejected = planOn(withRejected({ segment: 'verse2', effect: 'delayThrow', words: 'first' }));
    expect(leadRejected.skipped).toEqual([]);
    expect(leadRejected.place.map((p) => [p.segment, p.rap])).toEqual([['verse2', true]]);
  });
});

describe('fix round 1 (Task R2)', () => {
  it('Re-render of an older rap effect whose words are gone says they are no longer rapped there', () => {
    const old = { ...RAP_FX, id: 'fx-old', vocalFx: { effect: 'delayThrow', mode: 'add', startSec: 0.97, endSec: 3.97, words: 'gone', reason: 'r' } } as unknown as AIArtifact;
    const s = song([rap('verse1'), old]);
    const plan = rerenderPlan({ song: s, lines: leadAndRapLinesOf(s, rapTakePlays(NO_STALE)), playing: playingTakes(s, NO_STALE) }, old);
    expect(plan?.refusal).toBe('“gone” is no longer rapped there');
  });

  it('a stale or muted rap take gives no rap lines', () => {
    expect(leadAndRapLinesOf(S, rapTakePlays(new Set([takeKey('Rap', 'verse1')]))).filter((l) => l.rap !== undefined)).toEqual([]);
    expect(leadAndRapLinesOf(song([rap('verse1', { muted: true })]), rapTakePlays(NO_STALE)).filter((l) => l.rap !== undefined)).toEqual([]);
  });
});

describe("the Vocal track's menu on a rap-only song", () => {
  it('Add vocal FX needs a sung or rapped take that plays', () => {
    expect(hasFxTake(song([lead('verse1', { muted: true }), rap('verse1')]), NO_STALE)).toBe(true);
    expect(hasFxTake(song([lead('verse1', { muted: true }), rap('verse1', { muted: true })]), NO_STALE)).toBe(false);
    expect(hasFxTake(song([rap('verse1')]), new Set([takeKey('Rap', 'verse1')]))).toBe(false);
    expect(NO_FX_TAKE).toBe('Sing the lead vocal or make the rap first');
    expect(vocalFxMenu({ fxTake: false, hasVocalFx: false, task: undefined }).add).toEqual({ disabled: true, hint: NO_FX_TAKE });
  });
});

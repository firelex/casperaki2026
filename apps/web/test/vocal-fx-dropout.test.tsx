// The dropout (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R4) in the web app: its row says "Dropout", has no
// "with" or "without" buttons ("Hear it in the song") and says what it does to the band; its block on the timeline
// spans its word to the next section; the piano roll's right-click on a lead word offers it (here only, never in every
// section of its type).

import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import type { AIArtifact, Song } from '@casperaki/song-schema';
import { BAND_FX_LISTEN, BAND_FX_NOTE } from '@casperaki/song-schema/vocal-fx';
import { linesOf } from '@casperaki/song-schema/vocal-fx-moments';

import { VocalFxRow } from '../src/editor/sequencer/VocalFxWindow';
import { vocalFxRows } from '../src/editor/sequencer/vocalFxList';
import { vocalFxBlocks } from '../src/editor/sequencer/vocalFxTimeline';
import { addEffectMenu, approvePlan, playingTakes, type PlaceContext } from '../src/editor/sequencer/vocalFxPlace';

const BPM = 120; // a beat is 0.5 s, a bar 2 s
const TAKE_SHA = 'a'.repeat(64);
const n = (start: number, duration: number, word: string, midi = 64) => ({ start, duration, midi, word, phonemes: ['ah'] });

const take = (segment: string): AIArtifact =>
  ({
    id: `take-${segment}`,
    kind: 'soulx-vocal',
    modelId: 'soulx',
    modelVersion: '1',
    conditioning: { hashes: ['f'.repeat(64)] },
    output: { uri: `vocal-take:${TAKE_SHA}.ogg`, sha256: TAKE_SHA, durationSeconds: 16 },
    attachedTo: { scope: 'segment', segment, instrument: 'Vocal' },
  }) as AIArtifact;

const dropout: AIArtifact = {
  id: 'vocal-fx:verse1:dropout:aaaaaaaa-5006',
  kind: 'vocal-fx',
  modelId: 'casperaki-vocal-fx',
  modelVersion: '1',
  conditioning: { hashes: [TAKE_SHA] },
  attachedTo: { scope: 'segment', segment: 'verse1', instrument: 'Vocal' },
  vocalFx: { effect: 'dropout', mode: 'band', startSec: 5.006, endSec: 8, words: 'home', reason: 'The last word before the chorus.' },
} as AIArtifact;

// verse1 (4 bars, 8 s): "Come home" with "home" on beat 10, then chorus1 and verse2
function song(artifacts: AIArtifact[] = []): Song {
  const sungMelody = { verse1: [n(9, 1, 'Come'), n(10, 1, 'home')], chorus1: [n(0, 1, 'Oh')], verse2: [n(1, 1, 'Hi')] };
  return {
    bpm: BPM,
    songStructure: ['verse1', 'chorus1', 'verse2'].map((name) => ({ name, bars: Array.from({ length: 4 }, () => ({})) })),
    generator: { seed: 1, params: { genre: 'pop', key: 'C', bpm: BPM, params: { sungMelody } } },
    aiArtifacts: [take('verse1'), take('chorus1'), take('verse2'), ...artifacts],
  } as unknown as Song;
}
const NO_STALE: ReadonlySet<string> = new Set();
const ctxOf = (s: Song): PlaceContext => ({ song: s, lines: linesOf(s), playing: playingTakes(s, NO_STALE) });

describe('a dropout in the Vocal FX list', () => {
  const row = vocalFxRows(song([dropout]), NO_STALE)[0]!;

  it('is labelled "Dropout", says to hear it in the song and what it does to the band', () => {
    expect(row).toMatchObject({ effect: 'Dropout', previewNote: BAND_FX_LISTEN, bandNote: BAND_FX_NOTE, state: 'playing' });
    expect(BAND_FX_LISTEN).toBe('Hear it in the song');
    expect(BAND_FX_NOTE).toBe('The band drops out; risers and transition sounds keep playing.');
  });

  it('has no "with" or "without" buttons, and keeps "in song"', () => {
    const html = renderToStaticMarkup(createElement(VocalFxRow, { row, editing: false, ticked: true, onTick: () => {}, onPlay: () => {}, onInSong: () => {}, onReject: () => {}, onApprove: () => {}, onUnapprove: () => {} }));
    expect(html).toContain('Hear it in the song');
    expect(html).toContain(BAND_FX_NOTE);
    expect(html).not.toContain('▶ with');
    expect(html).not.toContain('▶ without');
    expect(html).toContain('▶ in song');
  });

  it('its timeline block spans its word to the next section', () => {
    const [b] = vocalFxBlocks(song([dropout]), NO_STALE);
    expect(b).toMatchObject({ label: 'Dropout', startSec: 5.006, endSec: 8 });
  });

  it('is approved alone, never in every section of its type', () => {
    expect(() => approvePlan(ctxOf(song([dropout])), dropout, true)).toThrow(/one per song/u);
    expect(approvePlan(ctxOf(song([dropout])), dropout, false).approveId).toBe(dropout.id);
  });
});

describe('the right-click menu on a lead word', () => {
  it('offers a dropout on the last word before the chorus, here only', () => {
    const menu = addEffectMenu(ctxOf(song()), 'verse1', [10]);
    if ('none' in menu) throw new Error(menu.none);
    const item = menu.items.find((it) => it.effect === 'dropout')!;
    expect(item).toMatchObject({ label: 'Dropout', plan: { place: [{ segment: 'verse1', line: 0, firstNote: 1, lastNote: 1, effect: 'dropout' }], warnings: [] } });
    expect(item.everywhere).toBeUndefined();
  });

  it('on another word it warns that it belongs under the last word before the chorus', () => {
    const menu = addEffectMenu(ctxOf(song()), 'verse1', [9]);
    if ('none' in menu) throw new Error(menu.none);
    expect(menu.items.find((it) => it.effect === 'dropout')!.plan!.warnings.map((w) => w.why)).toEqual([expect.stringMatching(/last word before the next section \("home"\)/u)]);
  });
});

// Pro mode shows the vocal effects and the vocal sends on the timeline (Task V of the vocal-fx add-on): a labelled
// block per effect over the time it sounds, drawn as the Vocal FX list sees it (solid ticked and playing, outline
// unticked, grey silent), and a strip under the Vocal track with each sung section's reverb and delay send levels: the
// wet lane's sends, the wetter chorus's lift and any Pro-mode send change for the track.

import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import type { AIArtifact, Song } from '@casperaki/song-schema';
import type { MixOverrides } from '@casperaki/song-schema/schemas';

import { VocalFxRow } from '../src/editor/sequencer/VocalFxWindow';
import { VocalFxBlocks, VocalSendStrip } from '../src/editor/sequencer/VocalFxLane';
import { vocalFxRows } from '../src/editor/sequencer/vocalFxList';
import { fxBlockLevels, fxBlockRect, sendBarFraction, sendLabel, sendTitle, vocalFxBlocks, vocalSendSections, type VocalSendSection } from '../src/editor/sequencer/vocalFxTimeline';
import { takeKey } from '../src/editor/singing';

const sha = (c: string) => c.repeat(64);

function take(segment: string, audio: string, o: { muted?: boolean; kind?: string } = {}): AIArtifact {
  return {
    id: `take-${segment}`,
    kind: o.kind ?? 'soulx-vocal',
    modelId: 'soulx',
    modelVersion: '1',
    conditioning: { hashes: [sha('f')] },
    output: { uri: `vocal-take:${audio}.ogg`, sha256: audio, durationSeconds: 16 },
    attachedTo: { scope: 'segment', segment, instrument: 'Vocal' },
    ...(o.muted ? { muted: true } : {}),
  } as AIArtifact;
}

/** A vocal-fx artifact whose patch audio lasts `patchSec` (an add effect rings that long from its start). */
function fx(id: string, segment: string, takeSha: string, o: { effect: string; mode: 'replace' | 'add'; startSec: number; endSec: number; patchSec: number; words: string; muted?: boolean; approved?: boolean }): AIArtifact {
  return {
    id,
    kind: 'vocal-fx',
    modelId: 'casperaki-vocal-fx',
    modelVersion: '1',
    conditioning: { hashes: [takeSha] },
    output: { uri: `vocal-take:${sha('9')}.ogg`, sha256: sha('9'), durationSeconds: o.patchSec },
    attachedTo: { scope: 'segment', segment, instrument: 'Vocal' },
    vocalFx: { effect: o.effect, mode: o.mode, startSec: o.startSec, endSec: o.endSec, words: o.words, reason: 'r', ...(o.mode === 'add' ? { previewEndSec: o.endSec + 1 } : {}), ...(o.approved ? { approved: true } : {}) },
    ...(o.muted ? { muted: true } : {}),
  } as AIArtifact;
}

const bars = (n: number) => Array.from({ length: n }, () => ({}));

/** 120 bpm: a bar is 2 s; verse1 0–16 s, chorus1 16–32 s, bridge1 32–48 s. Bright Pop lifts a chorus +4/+3 dB. */
function song(o: { genre?: string; verseMuted?: boolean; approveReverb?: boolean } = {}): Song {
  return {
    bpm: 120,
    ...(o.genre === undefined ? {} : { genre: o.genre }),
    songStructure: [
      { name: 'verse1', bars: bars(8) },
      { name: 'chorus1', bars: bars(8) },
      { name: 'bridge1', bars: bars(8) },
    ],
    aiArtifacts: [
      take('verse1', sha('a'), { muted: o.verseMuted }),
      take('chorus1', sha('b')),
      fx('fx-verse-phone', 'verse1', sha('a'), { effect: 'telephone', mode: 'replace', startSec: 0.5, endSec: 1.5, patchSec: 1.02, words: 'on the line' }),
      // Off (unticked), its take plays.
      fx('fx-chorus-tune', 'chorus1', sha('b'), { effect: 'hardTune', mode: 'replace', startSec: 2.5, endSec: 3.5, patchSec: 1.02, words: 'believe', muted: true }),
      // Rings 2 s past its word, over the hard tune.
      fx('fx-chorus-reverb', 'chorus1', sha('b'), { effect: 'reverbThrow', mode: 'add', startSec: 3, endSec: 3.4, patchSec: 2.4, words: 'tonight', approved: o.approveReverb }),
      // Rises into the chorus's first word from before the section.
      fx('fx-chorus-swell', 'chorus1', sha('b'), { effect: 'reverseSwell', mode: 'add', startSec: -0.8, endSec: 0, patchSec: 0.8, words: 'I' }),
      // Its take was sung again: out of date.
      fx('fx-bridge-stop', 'bridge1', sha('c'), { effect: 'tapeStop', mode: 'replace', startSec: 4, endSec: 5, patchSec: 1.02, words: 'falling' }),
    ],
  } as unknown as Song;
}

const NO_STALE: ReadonlySet<string> = new Set();
const NO_PRO: MixOverrides = { lanes: {}, buses: {} };

describe('the vocal effects on the timeline', () => {
  it('places each effect over the time it sounds: a replace effect over its word, an add effect for its whole patch (before its section, past its word)', () => {
    const blocks = vocalFxBlocks(song(), NO_STALE);
    expect(blocks.map((b) => [b.id, b.startSec, b.endSec])).toEqual([
      ['fx-verse-phone', 0.5, 1.5],
      ['fx-chorus-swell', 15.2, 16],
      ['fx-chorus-tune', 18.5, 19.5],
      ['fx-chorus-reverb', 19, 21.4],
      ['fx-bridge-stop', 36, 37],
    ]);
  });

  it('labels each with the effect in the Vocal FX list\'s words', () => {
    const s = song();
    const byId = new Map(vocalFxRows(s, NO_STALE).map((r) => [r.id, r.effect]));
    for (const b of vocalFxBlocks(s, NO_STALE)) expect(b.label).toBe(byId.get(b.id));
    expect(vocalFxBlocks(s, NO_STALE).map((b) => b.label)).toEqual(['Telephone', 'Reverse swell', 'Hard tune', 'Reverb throw', 'Tape stop']);
  });

  it('solid when ticked and playing, outline when unticked, grey when silent (take gone, out of date, take muted)', () => {
    const look = (s: Song, stale = NO_STALE) => Object.fromEntries(vocalFxBlocks(s, stale).map((b) => [b.id, b.look]));
    expect(look(song())).toEqual({ 'fx-verse-phone': 'solid', 'fx-chorus-swell': 'solid', 'fx-chorus-tune': 'outline', 'fx-chorus-reverb': 'solid', 'fx-bridge-stop': 'silent' });
    // The verse take muted (under the rap, Mute clip): its effect is silent.
    expect(look(song({ verseMuted: true }))['fx-verse-phone']).toBe('silent');
    // The chorus changed since it was sung: its effects are out of date, ticked or not.
    const stale = new Set([takeKey('Vocal', 'chorus1')]);
    expect(look(song(), stale)).toMatchObject({ 'fx-chorus-tune': 'silent', 'fx-chorus-reverb': 'silent', 'fx-chorus-swell': 'silent' });
  });

  it('agrees with the list on every row\'s state', () => {
    for (const s of [song(), song({ verseMuted: true })]) {
      const rows = new Map(vocalFxRows(s, NO_STALE).map((r) => [r.id, r]));
      for (const b of vocalFxBlocks(s, NO_STALE)) {
        const r = rows.get(b.id)!;
        expect(b.look).toBe(r.state !== 'playing' ? 'silent' : r.on ? 'solid' : 'outline');
      }
    }
  });

  it('hover says what and where', () => {
    const b = vocalFxBlocks(song({ verseMuted: true }), NO_STALE);
    expect(b.find((x) => x.id === 'fx-verse-phone')!.title).toBe('Telephone on “on the line” (Verse 1): silent, its take is muted here. Click to see it in Vocal FX.');
    expect(b.find((x) => x.id === 'fx-chorus-tune')!.title).toBe('Hard tune on “believe” (Chorus 1): off. Click to see it in Vocal FX.');
    expect(b.find((x) => x.id === 'fx-chorus-reverb')!.title).toBe('Reverb throw on “tonight” (Chorus 1): on. Click to see it in Vocal FX.');
    expect(b.find((x) => x.id === 'fx-bridge-stop')!.title).toBe('Tape stop on “falling” (Bridge 1): silent, out of date. Click to see it in Vocal FX.');
  });

  it('an add effect whose patch has no length throws, naming it', () => {
    const s = song();
    const a = s.aiArtifacts.find((x) => x.id === 'fx-chorus-reverb')!;
    (a.output as { durationSeconds?: number }).durationSeconds = undefined;
    expect(() => vocalFxBlocks(s, NO_STALE)).toThrow(/fx-chorus-reverb/u);
  });

  it('overlapping effects go on separate levels, the rest stay on the first', () => {
    const blocks = vocalFxBlocks(song(), NO_STALE);
    const levels = fxBlockLevels(blocks);
    expect(Object.fromEntries(blocks.map((b, i) => [b.id, levels[i]]))).toEqual({
      'fx-verse-phone': 0,
      'fx-chorus-swell': 0,
      'fx-chorus-tune': 0,
      'fx-chorus-reverb': 1,
      'fx-bridge-stop': 0,
    });
    expect(fxBlockLevels([])).toEqual([]);
  });
});

describe('the vocal send strip', () => {
  const pick = (ss: VocalSendSection[]) => ss.map((s) => [s.segment, s.reverb.db, s.delay.db, s.lifted]);

  it('one per sung section: the wet sends, a chorus lifted by its genre (Bright Pop +4/+3 dB)', () => {
    expect(pick(vocalSendSections(song({ genre: 'brightPop' }), NO_STALE, NO_PRO))).toEqual([
      ['verse1', -14, -24, false],
      ['chorus1', -10, -21, true],
    ]);
    const chorus = vocalSendSections(song({ genre: 'brightPop' }), NO_STALE, NO_PRO)[1]!;
    expect([chorus.startSec, chorus.endSec, chorus.section]).toEqual([16, 32, 'Chorus 1']);
    expect(chorus.reverb).toEqual({ db: -10, trackDb: -14, liftDb: 4, pro: false });
  });

  it('a song without a genre has no lift', () => {
    expect(pick(vocalSendSections(song(), NO_STALE, NO_PRO))).toEqual([
      ['verse1', -14, -24, false],
      ['chorus1', -14, -24, false],
    ]);
  });

  it('a Pro-mode send for the track replaces its level, the chorus keeping its lift above it', () => {
    const pro: MixOverrides = { lanes: { 'Vocal wet': { reverb: -8 } }, buses: {} };
    const ss = vocalSendSections(song({ genre: 'brightPop' }), NO_STALE, pro);
    expect(pick(ss)).toEqual([
      ['verse1', -8, -24, false],
      ['chorus1', -4, -21, true],
    ]);
    expect(ss[1]!.reverb).toEqual({ db: -4, trackDb: -8, liftDb: 4, pro: true });
    expect(ss[1]!.delay.pro).toBe(false);
    // Lifted, it never goes above the send range's top (+12 dB), as in the engine.
    const loud = vocalSendSections(song({ genre: 'brightPop' }), NO_STALE, { lanes: { 'Vocal wet': { reverb: 10 } }, buses: {} });
    expect(loud.map((x) => x.reverb.db)).toEqual([10, 12]);
  });

  it('a lane\'s own Pro change wins; off stays off, lift or not', () => {
    const pro: MixOverrides = { lanes: { 'Vocal wet': { delay: -100 }, 'Vocal wet+chorus': { reverb: -12 } }, buses: {} };
    const ss = vocalSendSections(song({ genre: 'brightPop' }), NO_STALE, pro);
    expect(pick(ss)).toEqual([
      ['verse1', -14, null, false],
      ['chorus1', -8, -21, true],
    ]);
    const off: MixOverrides = { lanes: { 'Vocal wet': { reverb: -100 } }, buses: {} };
    expect(pick(vocalSendSections(song({ genre: 'brightPop' }), NO_STALE, off)).map((r) => r[1])).toEqual([null, null]);
    expect(vocalSendSections(song({ genre: 'brightPop' }), NO_STALE, off)[1]!.reverb).toEqual({ db: null, trackDb: null, liftDb: 4, pro: true });
    // A change saved under the track's own name (made before it was sung) reaches its wet lanes (withVocalTrackLanes).
    const own: MixOverrides = { lanes: { Vocal: { reverb: -6 } }, buses: {} };
    expect(pick(vocalSendSections(song({ genre: 'brightPop' }), NO_STALE, own)).map((r) => r[1])).toEqual([-6, -2]);
  });

  it('leaves out sections whose take does not play (muted, stale) and takes that are not sung SoulX takes', () => {
    expect(vocalSendSections(song({ genre: 'brightPop', verseMuted: true }), NO_STALE, NO_PRO).map((s) => s.segment)).toEqual(['chorus1']);
    expect(vocalSendSections(song({ genre: 'brightPop' }), new Set([takeKey('Vocal', 'chorus1')]), NO_PRO).map((s) => s.segment)).toEqual(['verse1']);
    const s = song();
    s.aiArtifacts.splice(0, 1, take('verse1', sha('a'), { kind: 'yue2-vocal' }));
    expect(vocalSendSections(s, NO_STALE, NO_PRO).map((x) => x.segment)).toEqual(['chorus1']);
  });

  it('shows dB in the label and the hover, and the chorus bar steps up', () => {
    const ss = vocalSendSections(song({ genre: 'brightPop' }), NO_STALE, { lanes: { 'Vocal wet': { reverb: -8, delay: -100 } }, buses: {} });
    expect(ss.map(sendLabel)).toEqual(['R −8 · D off', 'R −4 · D off']);
    expect(sendTitle(ss[0]!)).toBe('Verse 1: reverb send −8 dB (Pro), delay send off (Pro)');
    expect(sendTitle(ss[1]!)).toBe('Chorus 1 (lifted): reverb send −4 dB (−8 dB Pro + 4 dB lift), delay send off (Pro)');
    const plain = vocalSendSections(song({ genre: 'brightPop' }), NO_STALE, NO_PRO);
    expect(sendTitle(plain[1]!)).toBe('Chorus 1 (lifted): reverb send −10 dB (−14 dB + 4 dB lift), delay send −21 dB (−24 dB + 3 dB lift)');
    const [verse, chorus] = plain.map((s) => sendBarFraction(s, plain));
    expect(chorus).toBe(1);
    expect(verse).toBeLessThan(chorus! - 0.3);
    // All equal: one height; off: the lowest.
    const flat = vocalSendSections(song(), NO_STALE, NO_PRO);
    expect(new Set(flat.map((s) => sendBarFraction(s, flat))).size).toBe(1);
    const offSs = vocalSendSections(song({ genre: 'brightPop' }), NO_STALE, { lanes: { 'Vocal wet': { reverb: -100 } }, buses: {} });
    expect(offSs.map((s) => sendBarFraction(s, offSs))).toEqual([0, 0]);
  });
});

describe('approved effects on the timeline', () => {
  it('a block is approved exactly when its list row is, and an approved block stands out (a check, a stronger border)', () => {
    const s = song({ approveReverb: true });
    const rows = new Map(vocalFxRows(s, NO_STALE).map((r) => [r.id, r]));
    const blocks = vocalFxBlocks(s, NO_STALE);
    for (const b of blocks) expect(b.approved).toBe(rows.get(b.id)!.approved);
    expect(blocks.filter((b) => b.approved).map((b) => b.id)).toEqual(['fx-chorus-reverb']);
    expect(blocks.find((b) => b.id === 'fx-chorus-reverb')!.title).toBe('Reverb throw on “tonight” (Chorus 1): on, approved. Click to see it in Vocal FX.');
    const html = renderToStaticMarkup(createElement(VocalFxBlocks, { blocks, px: 40, secondsPerBar: 2, rowH: 60, laneW: 960, color: '#3366ff', onOpen: () => {} }));
    expect(html).toContain('>✓ Reverb throw</button>');
    expect(html).toContain('border:2px solid #3366ff');
    // Pending ticked blocks keep the thin border and no check: one check, one strong border.
    expect(html.match(/✓/gu)).toHaveLength(1);
    expect(html.match(/border:2px solid/gu)).toHaveLength(1);
    expect(html).toContain('border:1px solid #3366ff');
  });
});

describe('the Vocal FX list opened from a block on the timeline', () => {
  it('highlights the row of that effect', () => {
    const row = vocalFxRows(song(), NO_STALE)[0]!;
    const props = { row, editing: false, ticked: true, onTick: () => {}, onPlay: () => {}, onInSong: () => {}, onReject: () => {}, onApprove: () => {}, onUnapprove: () => {} };
    expect(renderToStaticMarkup(createElement(VocalFxRow, { ...props, highlighted: true }))).toContain('aria-current="true"');
    expect(renderToStaticMarkup(createElement(VocalFxRow, props))).not.toContain('aria-current');
  });
});

describe('the Pro-mode Vocal lane drawing', () => {
  it('draws a labelled, clickable block per effect and a send bar per sung section with its dB', () => {
    const s = song({ genre: 'brightPop' });
    // 120 bpm: 2 s a bar; 40 px a bar.
    const blocks = renderToStaticMarkup(createElement(VocalFxBlocks, { blocks: vocalFxBlocks(s, NO_STALE), px: 40, secondsPerBar: 2, rowH: 60, laneW: 960, color: '#3366ff', onOpen: () => {} }));
    expect(blocks.match(/<button/gu)).toHaveLength(5);
    expect(blocks).toContain('>Reverb throw</button>');
    expect(blocks).toContain('border:1px dashed #8a8d96');
    const strip = renderToStaticMarkup(createElement(VocalSendStrip, { sections: vocalSendSections(s, NO_STALE, NO_PRO), px: 40, secondsPerBar: 2, width: 960, color: '#3366ff' }));
    expect(strip).toContain('R −14 · D −24');
    expect(strip).toContain('R −10 · D −21');
    expect(strip).toContain('title="Chorus 1 (lifted): reverb send −10 dB (−14 dB + 4 dB lift), delay send −21 dB (−24 dB + 3 dB lift)"');
  });
});

describe('an effect block stays inside the Vocal lane', () => {
  const b = (startSec: number, endSec: number) => ({ startSec, endSec });
  // 40 px a bar, 2 s a bar: 20 px a second; a 60 px row, 400 px lane.
  const g = { px: 40, secondsPerBar: 2, rowH: 60, laneW: 400 };

  it('places a block by time, its level from the bottom', () => {
    expect(fxBlockRect(b(1, 2), 0, 1, g)).toEqual({ left: 20, width: 20, top: 43, height: 14 });
    expect(fxBlockRect(b(1, 2), 1, 2, g)).toEqual({ left: 20, width: 20, top: 28, height: 14 });
  });

  it('one starting before the song starts at the lane\'s left edge, one past its end stops at the right edge', () => {
    expect(fxBlockRect(b(-0.8, 0.5), 0, 1, g)).toEqual({ left: 0, width: 10, top: 43, height: 14 });
    // A reverse swell into the first word (−0.8 … 0 s): still a sliver to click.
    expect(fxBlockRect(b(-0.8, 0), 0, 1, g).left).toBe(0);
    expect(fxBlockRect(b(-0.8, 0), 0, 1, g).width).toBe(3);
    expect(fxBlockRect(b(19, 22), 0, 1, g)).toMatchObject({ left: 380, width: 20 });
    expect(fxBlockRect(b(20.5, 21), 0, 1, g)).toMatchObject({ left: 397, width: 3 });
  });

  it('many levels in a low row never go above the lane\'s top', () => {
    const low = { ...g, rowH: 24 };
    for (let level = 0; level < 6; level++) {
      const r = fxBlockRect(b(1, 2), level, 6, low);
      expect(r.top).toBeGreaterThanOrEqual(0);
      expect(r.top + r.height).toBeLessThanOrEqual(24);
    }
  });
});

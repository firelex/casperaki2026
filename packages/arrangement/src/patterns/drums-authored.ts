// Casperaki-written algorithmic drum generators.
//
// These are not legacy ports: they are written to fill styles the legacy
// generators cover thinly, and each one starts life as a proposal in the
// pattern lab (data/patterns/proposals/). A generator here is only heard in
// real songs once its proposal is approved and exported, which wires it into
// bank-index.json as `{ "authoredAlgo": "<name>" }`.
//
// They use the legacy grid model (drums-algo.ts): two bars of 32 slots,
// 8 slots per beat, so a 16th note is 2 slots and a 32nd note is 1 slot.
// Every random choice comes from the caller's seeded Rng.

import type { Rng } from '@casperaki/music-theory';

import { addHit, gridToBlueprint, muteSlot, type Grid, type LibraryPick } from './drums-algo.js';
import type { DrumBlueprint } from './drums-bank.js';

export type AuthoredDrumGenerator = (rng: Rng, libraryPick: LibraryPick) => DrumBlueprint;

const BAR = 32;
const BEAT = 8;
const SIXTEENTH = 2;

/**
 * Trap-style hats for urban (60-100 BPM, so a trap beat sits at full time):
 * backbeat snare (often doubled by a clap), a sparse syncopated kick, and a
 * closed hi-hat line in 16ths broken up by 32nd-note rolls, with the odd
 * open hat. The roll placement is what makes each bar feel played.
 */
function trapHats(rng: Rng): DrumBlueprint {
  const grid: Grid = {};

  // Kick: one-bar figure, bar 2 varies its last hit to push into the next bar.
  const figure = rng.pick([
    [0, 12, 22], // 1, a-of-2, and-of-3 (in 16ths: 1, 2a, 3&)
    [0, 6, 20],
    [0, 14, 18, 28],
    [0, 10, 24 + 6],
  ]);
  for (const s of figure) addHit(grid, 'bassDrum1', s);
  const bar2 = figure.slice(0, -1).concat(rng.pick([figure[figure.length - 1]!, 26, 30]));
  for (const s of bar2) addHit(grid, 'bassDrum1', BAR + s);

  // Backbeat on 2 and 4, a clap layered on top most of the time.
  const layerClap = rng.next() < 0.7;
  for (const beat of [1, 3, 5, 7]) {
    addHit(grid, 'snareDrum1', beat * BEAT);
    if (layerClap) addHit(grid, 'clap', beat * BEAT);
  }

  // Closed hats: 8ths at low busyness, 16ths otherwise.
  const busyness = rng.int(1, 3);
  const step = busyness === 1 ? 2 * SIXTEENTH : SIXTEENTH;
  for (let s = 0; s < 2 * BAR; s += step) addHit(grid, 'hiHatClosed1', s);

  // 32nd-note rolls: half a beat of straight 32nds, placed off the downbeat.
  const rollStarts = busyness === 3 ? [rng.pick([12, 20, 28]), BAR + rng.pick([20, 28])] : [BAR + 28];
  for (const start of rollStarts) {
    for (let s = start; s < start + BEAT / 2; s++) addHit(grid, 'hiHatClosed1', s);
  }

  // An open hat on an off-beat 16th, replacing the closed hat there.
  if (rng.next() < 0.6) {
    const open = rng.pick([14, 30, BAR + 14]);
    muteSlot(grid, 'hiHatClosed1', open);
    addHit(grid, 'hiHatOpen', open);
  }

  return gridToBlueprint(grid);
}

// ---- Casperaki Pop (owner 2026-12-02) ----
//
// Measured from two reference songs the owner picked (drums separated with Demucs, beats found with Beat This!,
// every hit placed on a 1/24-beat grid; the analysis is summarised in docs/69-casperaki-pop-drums.md):
//   - "pop" flavour, after Kim Petras' "Need For Speed" (121 bpm): kick on 1, 2& and 3& with the 1 left out every
//     other bar, snare and clap on 2 and 4 with a ghost snare just before 4, straight 8th hats with a 16th on 3a,
//     and a roll of straight 32nds from 4& into the downbeat at the end of every 4-bar phrase.
//   - "trap" flavour, after TAEYANG's "Would You" (140 bpm, trap half time): a lone kick on 1 (on 3 in bar 2, none in
//     bar 4), snare and clap on 3, pushed to 4 in the second bar; hats in a 3+3+2 sixteenth cell (1, 1a, 2&) instead of straight 16ths, a 32nd
//     double on 4, and every second bar a roll after 4& that speeds up from 32nd triplets to 64ths.
// These patterns are written off the 32nd grid (thirds and sixteenths of a beat), so they need the engines' fine
// drum grid (192 steps a bar, engine-adapter drum lowering). Positions are beats in a 4-bar (16-beat) cycle.

type Lanes = Record<string, number[]>;

function hit(lanes: Lanes, lane: string, beat: number): void {
  (lanes[lane] ??= []).push(beat);
}

/** Takes a lane's hits at or after `from` out (the phrase's last half beat left open). */
function dropFrom(lanes: Lanes, lane: string, from: number): void {
  if (lanes[lane]) lanes[lane] = lanes[lane]!.filter((b) => b < from);
}

function finish(lanes: Lanes): DrumBlueprint {
  const out: Record<string, number[]> = {};
  for (const [lane, beats] of Object.entries(lanes)) {
    // Round to the fine grid (48 steps a beat) so floating-point sums like 3.5 + 1/12 stay exact keys.
    out[lane] = [...new Set(beats.map((b) => Math.round(b * 48) / 48))].sort((a, b) => a - b);
  }
  return out;
}

/** Need For Speed: the pop flavour. */
function casperakiPopPop(rng: Rng): DrumBlueprint {
  const lanes: Lanes = {};
  // The kick's two off-beats, mostly the measured 2& and 3&.
  const offbeats = rng.pick([[1.5, 2.5], [1.5, 2.5], [1.5, 2.5], [1.5, 2.75], [1.75, 2.5]]);
  const dropAlternateDownbeat = rng.next() < 0.7;
  const roll = rng.pick([
    [3.5, 3.625, 3.75, 3.875], // measured: 32nds from 4&
    [3.5, 3.625, 3.75, 3.875],
    [3, 3.125, 3.25, 3.375, 3.5, 3.625, 3.75, 3.875], // a whole beat of 32nds
  ]);
  const shortRollInBar2 = rng.next() < 0.3;
  for (let bar = 0; bar < 4; bar++) {
    const o = bar * 4;
    if (!(dropAlternateDownbeat && bar % 2 === 1)) hit(lanes, 'bassDrum1', o);
    for (const b of offbeats) hit(lanes, 'bassDrum1', o + b);
    for (const b of [1, 3]) {
      hit(lanes, 'snareDrum1', o + b);
      hit(lanes, 'clap', o + b);
    }
    // Ghost snares: just before 4 in the first bar of each pair (measured 67%), on 1& in the second (48%).
    if (bar % 2 === 0 && rng.next() < 0.7) hit(lanes, 'snareDrum1', o + 2.75);
    if (bar % 2 === 1 && rng.next() < 0.5) hit(lanes, 'snareDrum1', o + 0.5);
    for (let b = 0; b < 4; b += 0.5) hit(lanes, 'hiHatClosed1', o + b);
    if (bar % 2 === 0 && rng.next() < 0.75) hit(lanes, 'hiHatClosed1', o + 2.75);
    if (bar % 2 === 1 && rng.next() < 0.5) hit(lanes, 'hiHatClosed1', o + 1.75);
    if (bar === 3) for (const b of roll) hit(lanes, 'hiHatClosed1', o + b);
    if (bar === 1 && shortRollInBar2) for (const b of [3.75, 3.875]) hit(lanes, 'hiHatClosed1', o + b);
  }
  return finish(lanes);
}

/** The trap rolls after 4& (half a beat), as measured and in the variations a producer would use. */
const TRAP_ROLLS: readonly (readonly number[])[] = [
  [0, 1 / 12, 2 / 12, 3 / 12, 3 / 8, 7 / 16], // measured: 32nd triplets, a gap, then 64ths
  [0, 1 / 12, 2 / 12, 3 / 12, 3 / 8, 7 / 16],
  [0, 1 / 16, 2 / 16, 3 / 16, 4 / 16, 5 / 16, 6 / 16, 7 / 16], // 64ths throughout (measured once)
  [0, 1 / 12, 2 / 12, 3 / 12, 4 / 12, 5 / 12], // 32nd triplets throughout
  [0, 1 / 8, 2 / 8, 5 / 16, 6 / 16, 7 / 16], // 32nds speeding up to 64ths
];

/** Would You: the trap flavour. */
function casperakiPopTrap(rng: Rng): DrumBlueprint {
  const lanes: Lanes = {};
  const secondSnareOn4 = rng.next() < 0.8; // measured 100%; sometimes plain half time
  const kickInBar2 = rng.next() < 0.75; // measured in 3 of 4 phrases (a pickup instead in the 4th)
  const kickBounce = rng.next() < 0.3 ? rng.pick([0.75, 3.5]) : undefined; // an 808 pickup now and then
  const rolls = [rng.pick(TRAP_ROLLS), rng.pick(TRAP_ROLLS)];
  for (let bar = 0; bar < 4; bar++) {
    const o = bar * 4;
    const second = bar % 2 === 1;
    if (!second) {
      hit(lanes, 'bassDrum1', o);
      if (kickBounce !== undefined) hit(lanes, 'bassDrum1', o + kickBounce);
    } else if (kickInBar2 && bar === 1) hit(lanes, 'bassDrum1', o + 2);
    // Bar 4 is the phrase's breath (measured every 4th bar, owner 2026-12-02): no kick, and the vocal rests too.
    const snare = second && secondSnareOn4 ? 3 : 2;
    hit(lanes, 'snareDrum1', o + snare);
    hit(lanes, 'clap', o + snare);
    // The 3+3+2 cell, then 3&; bar 1 adds 4 with its 32nd double and 4&; bar 2 adds 3a, 4& and the roll.
    for (const b of [0, 0.75, 1.5, 2.5]) hit(lanes, 'hiHatClosed1', o + b);
    if (!second) {
      for (const b of [3, 3.125, 3.5]) hit(lanes, 'hiHatClosed1', o + b);
    } else {
      hit(lanes, 'hiHatClosed1', o + 2.75);
      for (const r of rolls[bar >> 1]!) hit(lanes, 'hiHatClosed1', o + 3.5 + r);
    }
  }
  return finish(lanes);
}

/** Casperaki Pop's verses: the trap flavour, now and then the pop flavour (owner: "we can also randomize it a bit"). */
function casperakiPopVerse(rng: Rng): DrumBlueprint {
  return rng.next() < 0.75 ? casperakiPopTrap(rng) : casperakiPopPop(rng);
}

/** Casperaki Pop's other full sections (pre-chorus, chorus, bridge): the pop flavour. */
function casperakiPopSection(rng: Rng): DrumBlueprint {
  return casperakiPopPop(rng);
}

/** Casperaki Pop's bridge, stripped back as in "Need For Speed" (drums about 9 dB down, the hats almost gone): the
 *  pop flavour's kick and a clap on 2 and 4, no snare and no hats. */
function casperakiPopBridge(rng: Rng): DrumBlueprint {
  const pop = casperakiPopPop(rng);
  return { bassDrum1: [...pop.bassDrum1!], clap: [...pop.clap!] };
}

/** Casperaki Pop's rapped sections: the trap flavour only (owner 2026-12-02 on Casper Pop's rap: "a trap hi-hat, though
 *  maybe not the super busy one but the one from the verse"). */
function casperakiPopRap(rng: Rng): DrumBlueprint {
  return casperakiPopTrap(rng);
}

/** A plainer Casperaki Pop bridge (owner 2026-12-02 on Casper Pop: "The syncopated bass drum in the bridge isn't ideal -
 *  yesterday's version was better"; that bridge had): a kick on every beat, the snare on 2 and 4, a hi-hat on every
 *  beat, open mostly, now and then closed on 3. */
function casperakiPopBridgePlain(rng: Rng): DrumBlueprint {
  const lanes: Lanes = {};
  const closedOn3 = rng.next() < 0.5;
  for (let bar = 0; bar < 4; bar++) {
    const o = bar * 4;
    for (let b = 0; b < 4; b++) hit(lanes, 'bassDrum1', o + b);
    for (const b of [1, 3]) hit(lanes, 'snareDrum1', o + b);
    for (let b = 0; b < 4; b++) hit(lanes, closedOn3 && b === 2 && bar % 2 === 0 ? 'hiHatClosed1' : 'hiHatOpen', o + b);
  }
  return finish(lanes);
}

// ---- Casperaki Pop – Candidate (owner 2026-12-03: "a new casperaki-pop-candidate style ... If we like it, we keep it") ----
// After Kim Petras' "Blow It All" (82.5 bpm, half time), measured from its Demucs drum stem: 16th hats nearly
// throughout with a 32nd pickup now and then (no trap rolls); the snare on 2 and 4 with ghosts; a busy syncopated kick
// over two bars: 1, 2&, 2a, 3& in the first, the second adding 1e, 3e, 4e and 4a.

/** The half-time groove's kick: bar A as measured; bar B adds most of the measured extra 16ths. */
function halftimeKick(rng: Rng, lanes: Lanes): void {
  const barA = [0, 1.5, 1.75, 2.5];
  const extras = [0.25, 2.25, 3.25, 3.75].filter(() => rng.next() < 0.75);
  for (let bar = 0; bar < 4; bar++) {
    const o = bar * 4;
    for (const b of bar % 2 === 0 ? barA : [...barA, ...extras]) hit(lanes, 'bassDrum1', o + b);
  }
}

/** 16th hats, a 32nd pickup into the next beat now and then. */
function halftimeHats(rng: Rng, lanes: Lanes): void {
  const pickupShare = rng.pick([0.1, 0.2, 0.3]);
  for (let b = 0; b < 16; b += 0.25) {
    hit(lanes, 'hiHatClosed1', b);
    if (b % 1 === 0.75 && rng.next() < pickupShare) hit(lanes, 'hiHatClosed1', b + 0.125);
  }
}

/** The snare and clap on 2 and 4, a ghost snare now and then on the measured 16ths. */
function halftimeBackbeat(rng: Rng, lanes: Lanes): void {
  const ghostShare = rng.pick([0.3, 0.5]);
  for (let bar = 0; bar < 4; bar++) {
    const o = bar * 4;
    for (const b of [1, 3]) {
      hit(lanes, 'snareDrum1', o + b);
      hit(lanes, 'clap', o + b);
    }
    for (const g of [2.75, 3.75]) if (rng.next() < ghostShare) hit(lanes, 'snareDrum1', o + g);
  }
}

/** The full half-time groove (verse, pre-chorus, chorus). */
function casperakiPopHalftime(rng: Rng): DrumBlueprint {
  const lanes: Lanes = {};
  halftimeKick(rng, lanes);
  halftimeBackbeat(rng, lanes);
  halftimeHats(rng, lanes);
  return finish(lanes);
}

/** The intro and outro: the hats alone (measured: no kick, no bass). */
function casperakiPopHalftimeHats(rng: Rng): DrumBlueprint {
  const lanes: Lanes = {};
  halftimeHats(rng, lanes);
  return finish(lanes);
}

/** The breakdown: kick, snare and clap, the hats gone (measured). */
function casperakiPopHalftimeBreak(rng: Rng): DrumBlueprint {
  const lanes: Lanes = {};
  halftimeKick(rng, lanes);
  halftimeBackbeat(rng, lanes);
  return finish(lanes);
}

// ---- Casperaki Pop – Bubblegum (owner 2026-12-02) ----
// After Kim Petras' "Heart to Break" (109 bpm), measured like the two songs above (docs/70-casperaki-pop-bubblegum.md):
// a kick on every beat in every section, snare and clap on 2 and 4; no hats in the verse and pre-chorus; in the chorus
// 16th hats on every beat and & (100%), the "a" (70-85%) and the "e" now and then (20-60%); the post-chorus drop
// keeps the chorus groove and fills the end of its phrases with snares.

/** The four-on-the-floor kick and the snare and clap on 2 and 4, over 4 bars. */
function bubblegumBackbeat(lanes: Lanes): void {
  for (let bar = 0; bar < 4; bar++) {
    const o = bar * 4;
    for (let b = 0; b < 4; b++) hit(lanes, 'bassDrum1', o + b);
    for (const b of [1, 3]) {
      hit(lanes, 'snareDrum1', o + b);
      hit(lanes, 'clap', o + b);
    }
  }
}

/** The chorus hats: every beat and &, the "a" mostly, the "e" now and then. */
function bubblegumHats(rng: Rng, lanes: Lanes): void {
  const aShare = rng.pick([0.7, 0.85, 1]);
  const eShare = rng.pick([0.2, 0.4, 0.6]);
  for (let bar = 0; bar < 4; bar++) {
    for (let beat = 0; beat < 4; beat++) {
      const o = bar * 4 + beat;
      hit(lanes, 'hiHatClosed1', o);
      hit(lanes, 'hiHatClosed1', o + 0.5);
      if (rng.next() < aShare) hit(lanes, 'hiHatClosed1', o + 0.75);
      if (rng.next() < eShare) hit(lanes, 'hiHatClosed1', o + 0.25);
    }
  }
}

/** Bubblegum's verse and pre-chorus: kick and backbeat only, no hats (measured). */
function bubblegumVerse(_rng: Rng): DrumBlueprint {
  const lanes: Lanes = {};
  bubblegumBackbeat(lanes);
  return finish(lanes);
}

/** Bubblegum's chorus: the backbeat with 16th hats. */
function bubblegumChorus(rng: Rng): DrumBlueprint {
  const lanes: Lanes = {};
  bubblegumBackbeat(lanes);
  bubblegumHats(rng, lanes);
  return finish(lanes);
}

/** Bubblegum's post-chorus drop: the chorus groove with a snare fill into every 4th downbeat (measured in the drop:
 *  16th snares through beat 4, or 8ths over beats 3 and 4). */
function bubblegumDrop(rng: Rng): DrumBlueprint {
  const lanes: Lanes = {};
  bubblegumBackbeat(lanes);
  bubblegumHats(rng, lanes);
  const fill = rng.pick([[15, 15.25, 15.5, 15.75], [14, 14.5, 15, 15.5], [14.5, 15, 15.25, 15.5, 15.75]]);
  for (const b of fill) hit(lanes, 'snareDrum1', b);
  return finish(lanes);
}

// ---- EDM, club (owner 2026-12-02) ----
// After David Guetta & OneRepublic's "I Don't Wanna Wait" (130 bpm; docs/71-edm-club.md): a kick on every beat and
// the clap on 2 and 4 throughout. The verse leaves the hats out (now and then an offbeat closed hat); the build speeds
// its hats up from 8ths to 16ths and rolls the snare in 8ths into its last bar; the drop puts an open hat on every &,
// the odd 16th closed hat on the "a", and drops the kick and hats on the last beat of its phrase.

function clubBackbeat(lanes: Lanes, bars = 4): void {
  for (let bar = 0; bar < bars; bar++) {
    const o = bar * 4;
    for (let b = 0; b < 4; b++) hit(lanes, 'bassDrum1', o + b);
    for (const b of [1, 3]) hit(lanes, 'clap', o + b);
  }
}

/** The club verse: kick and clap, and in some songs an offbeat closed hat or a shaker in 16ths. */
function clubVerse(rng: Rng): DrumBlueprint {
  const lanes: Lanes = {};
  clubBackbeat(lanes);
  const extra = rng.pick(['none', 'none', 'offbeatHat', 'shaker']);
  for (let beat = 0; beat < 16; beat++) {
    if (extra === 'offbeatHat') hit(lanes, 'hiHatClosed1', beat + 0.5);
    if (extra === 'shaker') for (const s of [0, 0.25, 0.5, 0.75]) hit(lanes, 'shaker', beat + s);
  }
  if (rng.next() < 0.5) hit(lanes, 'snareDrum1', 15.5);
  return finish(lanes);
}

/** The club build: 8th hats for two bars, then 16ths, the snare rolling in 8ths (or 16ths) through the last bar. */
function clubBuild(rng: Rng): DrumBlueprint {
  const lanes: Lanes = {};
  clubBackbeat(lanes);
  for (let beat = 0; beat < 16; beat++) {
    const step = beat < 8 ? 0.5 : 0.25;
    for (let s = 0; s < 1; s += step) hit(lanes, 'hiHatClosed1', beat + s);
  }
  const roll = rng.pick([0.5, 0.5, 0.25]);
  for (let b = 12; b < 16; b += roll) hit(lanes, 'snareDrum1', b);
  return finish(lanes);
}

/** The club drop: open hats on every &, closed 16ths on some "a"s, the snare doubling the clap now and then, and the
 *  kick and hats dropped on the phrase's last beat (or half beat). */
function clubDrop(rng: Rng): DrumBlueprint {
  const lanes: Lanes = {};
  const gapFrom = rng.pick([15, 15, 15.5]);
  const aShare = rng.pick([0.25, 0.33, 0.5]);
  const snareWithClap = rng.next() < 0.5;
  for (let bar = 0; bar < 4; bar++) {
    const o = bar * 4;
    for (let b = 0; b < 4; b++) if (o + b < gapFrom) hit(lanes, 'bassDrum1', o + b);
    for (const b of [1, 3]) {
      hit(lanes, 'clap', o + b);
      if (snareWithClap) hit(lanes, 'snareDrum1', o + b);
    }
    for (let b = 0; b < 4; b++) {
      if (o + b + 0.5 < gapFrom) hit(lanes, 'hiHatOpen', o + b + 0.5);
      if (o + b + 0.75 < gapFrom && rng.next() < aShare) hit(lanes, 'hiHatClosed1', o + b + 0.75);
    }
  }
  return finish(lanes);
}

// ---- Casperaki Techno (owner 2026-12-02: "I seem to also recall techno songs with busier drums - ours is very synth
// heavy and just bass and a very soft loop sometimes") ----
// Techno's drums drive the track: a kick on every beat, the clap on 2 and 4, closed hats in 16ths, an open hat on every
// &, a shaker or percussion working the 16ths in between; the drop adds a ride on the 8ths and a 3+3+2 percussion
// figure; the build rolls the snare from 8ths to 16ths to 32nds. Each a 4-bar phrase, its last bar varied.

function technoCore(lanes: Lanes, rng: Rng, opts: { readonly clap: boolean; readonly openHats: boolean }): void {
  const snareWithClap = rng.next() < 0.3;
  for (let bar = 0; bar < 4; bar++) {
    const o = bar * 4;
    for (let b = 0; b < 4; b++) hit(lanes, 'bassDrum1', o + b);
    if (opts.clap) for (const b of [1, 3]) {
      hit(lanes, 'clap', o + b);
      if (snareWithClap) hit(lanes, 'snareDrum1', o + b);
    }
    for (let b = 0; b < 4; b++) {
      for (const s of [0, 0.25, 0.5, 0.75]) if (!(opts.openHats && s === 0.5)) hit(lanes, 'hiHatClosed1', o + b + s);
      if (opts.openHats) hit(lanes, 'hiHatOpen', o + b + 0.5);
    }
  }
}

/** A shaker or percussion line between the hats: every 16th "e" and "a", or a 3+3+2 figure in 16ths. */
function technoPerc(lanes: Lanes, rng: Rng, kind: 'offs' | 'threeThreeTwo'): void {
  for (let bar = 0; bar < 4; bar++) {
    const o = bar * 4;
    if (kind === 'offs') for (let b = 0; b < 4; b++) for (const s of [0.25, 0.75]) hit(lanes, 'shaker', o + b + s);
    else for (const s of [0, 0.75, 1.5, 2, 2.75, 3.5]) hit(lanes, 'tom1', o + s + (rng.next() < 0.5 ? 0 : 0.25));
  }
}

/** The DJ intro: kick, 16th closed hats, the open hat on every &; no clap yet. */
function technoIntro(rng: Rng): DrumBlueprint {
  const lanes: Lanes = {};
  technoCore(lanes, rng, { clap: false, openHats: true });
  return finish(lanes);
}

/** The groove: kick, clap on 2 and 4, 16th hats with the open hat on every &, a shaker on the 16ths in between, and a
 *  clap pickup at the end of the phrase. */
function technoGroove(rng: Rng): DrumBlueprint {
  const lanes: Lanes = {};
  technoCore(lanes, rng, { clap: true, openHats: true });
  technoPerc(lanes, rng, 'offs');
  if (rng.next() < 0.6) for (const b of [15.5, 15.75]) hit(lanes, 'clap', b);
  return finish(lanes);
}

/** The build: kick and clap, 16th hats, the snare rolling in 8ths through bars 3, 16ths and 32nds into the drop. */
function technoBuild(rng: Rng): DrumBlueprint {
  const lanes: Lanes = {};
  technoCore(lanes, rng, { clap: true, openHats: false });
  for (let b = 8; b < 12; b += 0.5) hit(lanes, 'snareDrum1', b);
  for (let b = 12; b < 14; b += 0.25) hit(lanes, 'snareDrum1', b);
  for (let b = 14; b < 16; b += 0.125) hit(lanes, 'snareDrum1', b);
  return finish(lanes);
}

/** The drop: the groove with a ride on the 8ths and a 3+3+2 percussion figure; the kick and hats drop out on the
 *  phrase's last half beat now and then. */
function technoDrop(rng: Rng): DrumBlueprint {
  const lanes: Lanes = {};
  technoCore(lanes, rng, { clap: true, openHats: true });
  technoPerc(lanes, rng, 'offs');
  technoPerc(lanes, rng, 'threeThreeTwo');
  for (let b = 0; b < 16; b += 0.5) hit(lanes, 'ride', b);
  if (rng.next() < 0.4) for (const lane of ['bassDrum1', 'hiHatClosed1', 'hiHatOpen'] as const) dropFrom(lanes, lane, 15.5);
  return finish(lanes);
}

/** Generators by name, referenced from proposals and (once approved) from
 *  bank-index.json `{ "authoredAlgo": "<name>" }`. */
export const AUTHORED_DRUM_ALGOS: Readonly<Record<string, AuthoredDrumGenerator>> = {
  trapHats,
  casperakiPopVerse,
  casperakiPopSection,
  casperakiPopBridge,
  casperakiPopRap,
  casperakiPopBridgePlain,
  casperakiPopHalftime,
  casperakiPopHalftimeHats,
  casperakiPopHalftimeBreak,
  bubblegumVerse,
  bubblegumChorus,
  bubblegumDrop,
  clubVerse,
  clubBuild,
  clubDrop,
  technoIntro,
  technoGroove,
  technoBuild,
  technoDrop,
};

// The knobs of the production school (volumes 2 to 8): what each one changes in the sound engine while the lesson song
// plays, and how its setting turns into the engine's values. A knob's setting is a whole number of steps from the
// song's standard mix (0 = as Casperaki mixes it), like a fader's trim; the pupil never sees the number.
//
// What the engine can change live (src/audio/livePlayer.ts proMix; nothing here changes the engine):
// - a lane's send to the reverb, delay or chorus bus, in dB (an absolute level that replaces the standard one);
// - a raw 0..1 parameter of a plugin on an FX bus (the group bus a part plays through, or the master).
// So a send knob is a part's own, while a tone, squeeze or crunch knob turns a plugin on the part's group bus, which
// every part on that bus hears (planKnobs names them, and the page says so). The plugins and their parameters are the
// mix config's (mix-config.json as the brain serves it with the song, CASPERAKI_MIX_CONFIG); their meanings are in
// src/editor/devices/deviceDefs.ts and Logical4Panel.tsx. A knob whose plugin is missing, or whose part plays through
// more than one bus, is an error naming it: the lesson cannot be heard as written.

import { trackOfLane, wetLane } from '@casperaki/song-schema/vocal-lanes';

/** A knob's part when it works on the whole song (the master bus), not on one part. */
export const MASTER = 'Master';

export type SendKnob = 'reverb' | 'echo' | 'chorus';
export type ToneKnob = 'bass' | 'middle' | 'treble' | 'bassCut' | 'trebleCut';
export type KnobKind = SendKnob | ToneKnob | 'squeeze' | 'crunch' | 'loudness' | 'glue';

export interface KnobDef {
  /** The knob's name on the page. */
  readonly label: string;
  /** What it does, in the pupil's words (the knob's tooltip). */
  readonly title: string;
  /** The lowest and highest setting (steps from the standard mix): the knob's end stops. */
  readonly min: number;
  readonly max: number;
  /** Whether it works on the master bus (its part is MASTER) instead of one part. */
  readonly master: boolean;
}

export const KNOBS: Readonly<Record<KnobKind, KnobDef>> = {
  reverb: { label: 'Reverb', title: 'How much of the room you hear around it: more sounds further away', min: -30, max: 30, master: false },
  echo: { label: 'Echo', title: 'How loud its echoes (the delay) are', min: -30, max: 30, master: false },
  chorus: { label: 'Chorus', title: 'How much chorus: wider and softer', min: -30, max: 30, master: false },
  bass: { label: 'Bass', title: 'Turn its lows up (boost) or down (cut)', min: -8, max: 8, master: false },
  middle: { label: 'Middle', title: 'Turn its mids up (boost) or down (cut)', min: -8, max: 8, master: false },
  treble: { label: 'Treble', title: 'Turn its highs up (boost) or down (cut)', min: -8, max: 8, master: false },
  bassCut: { label: 'Bass cut', title: 'Cut away its lowest sounds: further up cuts more', min: -8, max: 15, master: false },
  trebleCut: { label: 'Treble cut', title: 'Cut away its highest sounds: further up cuts more', min: 0, max: 14, master: false },
  squeeze: { label: 'Squeeze', title: 'How hard the compressor evens out loud and quiet', min: -8, max: 16, master: false },
  crunch: { label: 'Crunch', title: 'How much distortion: fuller and rougher', min: -16, max: 4, master: false },
  loudness: { label: 'Loudness', title: 'How hard the whole song is pushed into the last stage that keeps it from getting too loud', min: -4, max: 12, master: true },
  glue: { label: 'Glue', title: 'How hard the compressor on the whole song squeezes the parts together', min: -8, max: 16, master: true },
};

export const SEND_KNOBS: readonly SendKnob[] = ['reverb', 'echo', 'chorus'];
const SEND_BUS: Readonly<Record<SendKnob, 0 | 1 | 2>> = { reverb: 0, echo: 1, chorus: 2 };

/** A send at or below this level is off (the engine's -100). A part whose standard send is off counts its steps from
 *  here, so turning it up from off is heard from the first steps. */
export const SEND_OFF_DB = -40;
/** The highest send the engine takes (Mixer::setLaneSendDb): the send's end stop. */
export const SEND_MAX_DB = 12;

/** The send level (dB, -100 = off) for `steps` from the part's standard level `standardDb` (null or -100: off). */
export function sendDb(standardDb: number | null, steps: number): number {
  const ref = standardDb === null || standardDb <= SEND_OFF_DB ? SEND_OFF_DB : standardDb;
  const db = ref + steps;
  if (db <= SEND_OFF_DB) return -100;
  return Math.min(SEND_MAX_DB, db);
}

/** One plugin parameter the engine gets: index in the plugin, raw value 0..1. */
export interface ParamValue {
  readonly index: number;
  readonly value: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Logical4's threshold moves 40 dB over its 0..1 range, its makeup gain too (Logical4Panel.tsx logical4Settings). */
const LOGICAL4_DB = 1 / 40;
/** The EQ's bands move 24 dB over 0..1 (deviceDefs.ts makeEQ: v * 24 - 12). */
const EQ_BAND_DB = 1 / 24;
/** One step of the bass cut (the EQ's high-pass, 30 Hz at 0 to 1600 Hz at 1, on a square curve). */
const BASS_CUT_STEP = 0.04;
/** One step of the treble cut (the EQ's low-pass, 16 kHz at 1 down to 1 kHz at 0, on a square curve). */
const TREBLE_CUT_STEP = 0.06;
/** One step of crunch: Huge's amount, and a little of its Nasty (deviceDefs.ts makeHuge). */
const CRUNCH_HUGE_STEP = 0.05;
const CRUNCH_NASTY_STEP = 0.03;
/** ADClip7's boost moves 18 dB over 0..1 (deviceDefs.ts makeADClip7). */
const CLIP_BOOST_DB = 1 / 18;

/** The plugin (by factory) a non-send knob turns. */
const PLUGIN: Readonly<Record<Exclude<KnobKind, SendKnob>, string>> = {
  bass: 'makeEQ',
  middle: 'makeEQ',
  treble: 'makeEQ',
  bassCut: 'makeEQ',
  trebleCut: 'makeEQ',
  squeeze: 'makeLogical4',
  crunch: 'makeHuge',
  loudness: 'makeADClip7',
  glue: 'makeLogical4',
};

/**
 * The parameters a plugin knob sets for `steps`, from the plugin's standard parameters `std`. Each value stays within
 * 0..1, the plugin's own end stops. Squeeze and glue lower Logical4's threshold one dB a step and raise its makeup gain
 * by about what the squeezing takes away, so more squeeze is not simply quieter (compare at the same loudness).
 */
export function pluginParams(kind: Exclude<KnobKind, SendKnob>, std: readonly number[], steps: number): ParamValue[] {
  const at = (i: number) => {
    const v = std[i];
    if (v === undefined) throw new Error(`The ${PLUGIN[kind]} plugin for the ${KNOBS[kind].label} knob has no parameter ${i} (it has ${std.length}).`);
    return v;
  };
  switch (kind) {
    case 'treble':
      return [{ index: 0, value: clamp01(at(0) + steps * EQ_BAND_DB) }];
    case 'middle':
      return [{ index: 1, value: clamp01(at(1) + steps * EQ_BAND_DB) }];
    case 'bass':
      return [{ index: 2, value: clamp01(at(2) + steps * EQ_BAND_DB) }];
    case 'trebleCut':
      return [{ index: 3, value: clamp01(at(3) - steps * TREBLE_CUT_STEP) }];
    case 'bassCut':
      return [{ index: 6, value: clamp01(at(6) + steps * BASS_CUT_STEP) }];
    case 'squeeze':
    case 'glue': {
      const ratio = at(1) * at(1) * 15 + 1;
      const makeupDb = steps * (1 - 1 / ratio) * 0.5;
      return [
        { index: 0, value: clamp01(at(0) - steps * LOGICAL4_DB) },
        { index: 3, value: clamp01(at(3) + makeupDb * LOGICAL4_DB) },
      ];
    }
    case 'crunch':
      return [
        { index: 0, value: clamp01(at(0) + steps * CRUNCH_HUGE_STEP) },
        { index: 1, value: clamp01(at(1) + steps * CRUNCH_NASTY_STEP) },
      ];
    case 'loudness':
      return [{ index: 0, value: clamp01(at(0) + steps * CLIP_BOOST_DB) }];
  }
}

/** What planKnobs reads of the mix the engine resolves for the song (livePlayer ResolvedMix). */
export interface MixForKnobs {
  readonly lanes: readonly {
    readonly lane: string;
    readonly fxGroup: string;
    readonly sendsDb: { readonly reverb: number | null; readonly delay: number | null; readonly chorus: number | null };
  }[];
  readonly config: { readonly rackChains: readonly { readonly bus: string; readonly plugins: readonly { readonly factory: string; readonly params: readonly number[] }[] }[] };
}

/** How one knob reaches the engine. */
export type KnobPlan =
  | { readonly kind: 'send'; readonly bus: 0 | 1 | 2; readonly lanes: readonly string[]; readonly standardDb: number | null }
  | { readonly kind: 'plugin'; readonly knob: Exclude<KnobKind, SendKnob>; readonly bus: string; readonly slot: number; readonly std: readonly number[]; readonly sharedWith: readonly string[] };

/** A knob in a lesson: its part (MASTER for the whole song) and its kind. */
export interface KnobRef {
  readonly lane: string;
  readonly knob: KnobKind;
}

export const knobId = (k: KnobRef): string => `${k.lane}/${k.knob}`;

/** The engine lanes a part plays on: its own and, for a sung track, its wet lanes (src/audio/vocalLanes.ts). */
const partLanes = (mix: MixForKnobs, part: string) => [...new Set(mix.lanes.filter((l) => trackOfLane(l.lane) === part).map((l) => l.lane))];

const ENGINE_SEND: Readonly<Record<SendKnob, 'reverb' | 'delay' | 'chorus'>> = { reverb: 'reverb', echo: 'delay', chorus: 'chorus' };

/** How each knob of a lesson reaches the engine, from the mix it resolves for the song. Throws naming what the lesson
 *  needs and the song's mix does not give. */
export function planKnobs(knobs: readonly KnobRef[], mix: MixForKnobs): Map<string, KnobPlan> {
  const plans = new Map<string, KnobPlan>();
  for (const k of knobs) {
    const def = KNOBS[k.knob];
    if (def.master !== (k.lane === MASTER)) {
      throw new Error(def.master ? `The ${def.label} knob works on the whole song, not on "${k.lane}".` : `The ${def.label} knob works on one part, not on the whole song.`);
    }
    if (k.knob === 'reverb' || k.knob === 'echo' || k.knob === 'chorus') {
      const lanes = partLanes(mix, k.lane);
      if (lanes.length === 0) throw new Error(`The song's mix has no lane for "${k.lane}" (its ${def.label} knob).`);
      // The lanes whose sends are the part's own level: its own lane and its wet lane. A lifted wet lane (the wetter
      // chorus) plays the level the engine is given raised by its lift, so it is not compared.
      const base = mix.lanes.filter((l) => l.lane === k.lane || l.lane === wetLane(k.lane));
      const levels = [...new Set(base.map((l) => l.sendsDb[ENGINE_SEND[k.knob as SendKnob]] ?? -100).map((v) => (v <= SEND_OFF_DB ? -100 : v)))];
      if (levels.length !== 1) {
        throw new Error(`"${k.lane}" plays its parts with different ${def.label.toLowerCase()} levels (${levels.join(', ')}), so one ${def.label} knob cannot move them together.`);
      }
      plans.set(knobId(k), { kind: 'send', bus: SEND_BUS[k.knob], lanes, standardDb: levels[0]! <= -100 ? null : levels[0]! });
      continue;
    }
    const knob = k.knob;
    let bus: string;
    let sharedWith: string[] = [];
    if (k.lane === MASTER) bus = 'master';
    else {
      const own = mix.lanes.filter((l) => trackOfLane(l.lane) === k.lane);
      const buses = [...new Set(own.map((l) => l.fxGroup))];
      if (buses.length !== 1) {
        throw new Error(buses.length === 0 ? `The song's mix has no lane for "${k.lane}" (its ${def.label} knob).` : `"${k.lane}" plays through more than one bus (${buses.join(', ')}), so its ${def.label} knob has no one plugin to turn.`);
      }
      bus = buses[0]!;
      sharedWith = [...new Set(mix.lanes.filter((l) => l.fxGroup === bus && trackOfLane(l.lane) !== k.lane).map((l) => trackOfLane(l.lane)))];
    }
    const chain = mix.config.rackChains.find((c) => c.bus === bus);
    if (!chain) throw new Error(`The mix has no bus "${bus}" for the ${def.label} knob of "${k.lane}".`);
    const factory = PLUGIN[knob];
    const slots = chain.plugins.flatMap((p, i) => (p.factory === factory ? [i] : []));
    if (slots.length !== 1) {
      throw new Error(`The ${def.label} knob of "${k.lane}" needs one ${factory} on the "${bus}" bus, which has ${slots.length} (its plugins: ${chain.plugins.map((p) => p.factory).join(', ')}).`);
    }
    plans.set(knobId(k), { kind: 'plugin', knob, bus, slot: slots[0]!, std: chain.plugins[slots[0]!]!.params, sharedWith });
  }
  // Two knobs turning the same plugin parameter (say the treble of two voices on one bus) would fight each other.
  const owner = new Map<string, string>();
  for (const [id, p] of plans) {
    if (p.kind !== 'plugin') continue;
    for (const { index } of pluginParams(p.knob, p.std, 0)) {
      const at = `${p.bus}/${p.slot}/${index}`;
      const other = owner.get(at);
      if (other !== undefined) throw new Error(`The knobs ${other} and ${id} both turn parameter ${index} of the plugin at slot ${p.slot} on the "${p.bus}" bus.`);
      owner.set(at, id);
    }
  }
  return plans;
}

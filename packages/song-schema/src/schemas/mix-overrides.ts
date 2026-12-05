// A song's Pro-mode mix changes (the track view's Pro mixer), and how they turn
// the standard mix config (casperaki_engine/config/mix-config.json) into the one
// that song plays, exports and renders with. Shared by the brain (saving,
// server renders, the suggestions page) and the web app (live playback, export),
// so every path hears the same mix.
//
//   lanes: per instrument lane (its name, e.g. "Keys 2"): the fader trim in dB
//          (0 = the standard level), send levels in dB (replacing the standard
//          ones, a sung take lane's fixed ones too; a lifted wet lane of the
//          wetter chorus plays the level raised by its lift; -100 = off) and the group bus it is routed to (fxGroup, e.g.
//          "synths", replacing the routing by sound type; one of the config's
//          group buses). Written into the config's `laneOverrides`.
//   buses: per FX bus ("master", "fxPlateReverb", "bass", ...): the parameters
//          (raw 0..1) of the plugin at a slot of its rack chain, replacing them.
//   inserts: per FX bus: plugins appended to the end of its rack chain (a genre's own effect, e.g. Organic Vibes'
//          beat-synced flanger on its pads, docs/75); appended, so the chain's existing slots keep their numbers.
//
// An empty value (no lanes, no buses) is the standard mix.

import { z } from 'zod';

import { SONG_SECTION_TYPES } from '../section-types.js';
import { SUNG_TAKE_KINDS } from '../vocal-take-input.js';
import { liftedWetLane, trackOfLane, wetLane } from '../vocal-lanes.js';
import type { AIArtifact } from './ai-artifact.js';

const Db = z.number().finite();

export const LaneMixOverrideSchema = z
  .object({
    volumeDb: Db.min(-100).max(24).optional(),
    reverb: Db.min(-100).max(12).optional(),
    delay: Db.min(-100).max(12).optional(),
    chorus: Db.min(-100).max(12).optional(),
    /** The group bus the lane's dry signal goes to instead of its standard one. */
    fxGroup: z.string().min(1).optional(),
  })
  .strict()
  .refine((o) => Object.keys(o).length > 0, 'a lane override needs at least one value');

export const MixOverridesSchema = z
  .object({
    lanes: z.record(z.string().min(1), LaneMixOverrideSchema).default({}),
    /** bus -> slot (the plugin's index in the bus's rack chain, as a string) -> all its params. Their range depends on
     *  the plugin, which only the mix config knows: applyMixOverrides checks it. */
    buses: z.record(z.string().min(1), z.record(z.string().regex(/^\d+$/u), z.array(z.number().finite()))).default({}),
    inserts: z.record(z.string().min(1), z.array(z.object({ factory: z.string().min(1), params: z.array(z.number().min(0).max(1)) }).strict())).optional(),
  })
  .strict();

/** The pump: its parameters are a rate and a curve's points, whose bends go beyond 1 (5.7 in the standard mix). */
const CURVE_PLUGIN = 'makeSimpleSide';

export type LaneMixOverride = z.infer<typeof LaneMixOverrideSchema>;
export type MixOverrides = z.infer<typeof MixOverridesSchema>;

export const EMPTY_MIX_OVERRIDES: MixOverrides = { lanes: {}, buses: {} };

export function isEmptyMixOverrides(o: MixOverrides): boolean {
  return Object.keys(o.lanes).length === 0 && Object.keys(o.buses).length === 0 && Object.keys(o.inserts ?? {}).length === 0;
}

interface RackChain {
  bus: string;
  plugins: { factory: string; params: number[] }[];
}

/** The master and the three aux returns: rack chains no lane can be routed to. */
const NOT_GROUP_BUSES: ReadonlySet<string> = new Set(['master', 'fxPlateReverb', 'fxStereoDelay', 'fxChorus']);

/** The group buses of a mix config (mix-config.json text): what a lane can be routed to, in rack order. */
export function groupBusesOf(baseConfig: string): string[] {
  const cfg = JSON.parse(baseConfig) as { rackChains: RackChain[] };
  return cfg.rackChains.map((c) => c.bus).filter((b) => !NOT_GROUP_BUSES.has(b));
}

/** What the Pro-mode lane resolution reads of a song: which tracks have sung takes. */
export type SongForMix = { readonly aiArtifacts: readonly Pick<AIArtifact, 'kind' | 'attachedTo'>[] };

/**
 * Pro-mode lane changes with a vocal track's change on every wet lane of it. A vocal track plays its sung takes on a
 * wet lane and on lifted wet lanes (the wetter chorus, vocal-lanes.ts), which change with the song's genre and
 * sections, while a change is saved under the lane names the track had then (before Sing, only the track's own lane).
 * So for each track that has a change on one of its wet lanes, or a change under its own name while the song has sung
 * takes on it, the track's change (its own name's entry, else its wet lane's, else its first lifted lane's, in
 * section-type order) applies to each of its wet and lifted wet lanes that has no change of its own; a lane's own
 * change always wins. Its own name's lane (dry takes, its notes) keeps only its own entry. Other lanes are unchanged.
 */
export function withVocalTrackLanes(lanes: Readonly<Record<string, LaneMixOverride>>, song: SongForMix): Record<string, LaneMixOverride> {
  const out: Record<string, LaneMixOverride> = { ...lanes };
  const sung = new Set(
    song.aiArtifacts.flatMap((a) =>
      (SUNG_TAKE_KINDS as readonly string[]).includes(a.kind) && a.attachedTo.scope !== 'song' && a.attachedTo.instrument ? [a.attachedTo.instrument] : [],
    ),
  );
  // The tracks with a change on one of their wet lanes ("Vocal wet", "Vocal wet+chorus"), or on their own lane
  // ("Vocal") while they have sung takes.
  const tracks = new Set([
    ...Object.keys(lanes).filter((k) => trackOfLane(k) !== k).map(trackOfLane),
    ...Object.keys(lanes).filter((k) => trackOfLane(k) === k && sung.has(k)),
  ]);
  for (const track of tracks) {
    const wetLanes = [wetLane(track), ...SONG_SECTION_TYPES.map((t) => liftedWetLane(track, t))];
    // Defined: the track has a change on its own lane or on one of wetLanes.
    const source = lanes[track] ?? wetLanes.map((l) => lanes[l]).find((o) => o !== undefined)!;
    for (const l of wetLanes) if (out[l] === undefined) out[l] = source;
  }
  return out;
}

/**
 * The mix config a song plays with: `baseConfig` (mix-config.json text) with the
 * song's Pro changes applied. Throws when a bus, slot or parameter count does
 * not exist in the base config (a change for a mix this engine does not have),
 * or when a lane is routed to something that is not a group bus.
 * The rule for lanes (owner's ruling 2026-11-29): a change for a lane the song does not have (a track an edit
 * removed, kept in the project so an undo brings its mix back) does not apply. It goes into `laneOverrides` as it is
 * and matches no lane of the engine's song; nothing else reads it. Where the changes that apply are wanted on their own
 * (the suggestions page), pruneMixOverrides gives them. `song` tells which tracks have sung takes
 * (withVocalTrackLanes).
 */
export function applyMixOverrides(baseConfig: string, overrides: MixOverrides, song: SongForMix): string {
  if (isEmptyMixOverrides(overrides)) return baseConfig;
  const cfg = JSON.parse(baseConfig) as { rackChains: RackChain[]; laneOverrides?: unknown };
  const groupBuses = new Set(cfg.rackChains.map((c) => c.bus).filter((b) => !NOT_GROUP_BUSES.has(b)));
  for (const [lane, o] of Object.entries(overrides.lanes)) {
    if (o.fxGroup !== undefined && !groupBuses.has(o.fxGroup)) {
      throw new Error(`mix overrides: "${lane}" is routed to "${o.fxGroup}", which is not a group bus of the mix`);
    }
  }
  if (Object.keys(overrides.lanes).length > 0) cfg.laneOverrides = withVocalTrackLanes(overrides.lanes, song);
  for (const [bus, slots] of Object.entries(overrides.buses)) {
    const chain = cfg.rackChains.find((c) => c.bus === bus);
    if (!chain) throw new Error(`mix overrides: the mix has no bus "${bus}"`);
    for (const [slotKey, params] of Object.entries(slots)) {
      const plugin = chain.plugins[Number(slotKey)];
      if (!plugin) throw new Error(`mix overrides: bus "${bus}" has no plugin at slot ${slotKey}`);
      if (params.length !== plugin.params.length) {
        throw new Error(`mix overrides: ${plugin.factory} on "${bus}" has ${plugin.params.length} parameters, not ${params.length}`);
      }
      if (plugin.factory !== CURVE_PLUGIN && params.some((v) => v < 0 || v > 1)) {
        throw new Error(`mix overrides: ${plugin.factory} on "${bus}" has a parameter outside 0 to 1`);
      }
      plugin.params = [...params];
    }
  }
  for (const [bus, plugins] of Object.entries(overrides.inserts ?? {})) {
    const chain = cfg.rackChains.find((c) => c.bus === bus);
    if (!chain) throw new Error(`mix overrides: the mix has no bus "${bus}" to add ${plugins.map((p) => p.factory).join(', ')} to`);
    chain.plugins.push(...plugins.map((p) => ({ factory: p.factory, params: [...p.params] })));
  }
  return JSON.stringify(cfg);
}

/** The Pro changes that apply to a song with the mixer lanes `laneNames`: those for lanes it does not have (a track an
 *  edit removed, kept for an undo) left out. Nothing is removed from what a project holds by this. */
export function pruneMixOverrides(overrides: MixOverrides, laneNames: readonly string[]): MixOverrides {
  const keep = new Set(laneNames);
  return {
    lanes: Object.fromEntries(Object.entries(overrides.lanes).filter(([lane]) => keep.has(lane))),
    buses: overrides.buses,
    ...(overrides.inserts ? { inserts: overrides.inserts } : {}),
  };
}

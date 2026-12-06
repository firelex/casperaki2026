// Add vocal FX (docs/superpowers/specs/2026-11-29-vocal-fx-design.md, section 2): the finished task's patches become
// `vocal-fx` artifacts on the Vocal track. Each is pending (a suggestion, ticked on and off by muting it), approved
// (vocalFx.approved: plays, and every later run keeps it) or rejected (removed, and remembered): owner 2026-11-29.
// Alternatives (docs/superpowers/plans/2026-11-30-vocal-fx-alternatives.md): the artifacts of a section with the same
// vocalFx.group are other effects at one position, of which at most one plays; one without a group is a group of one.

import { z } from 'zod';

import { parseSong, Sha256Schema, VOCAL_FX_EFFECTS, VOCAL_FX_KIND, VocalFxSchema, type AIArtifact, type Song } from '@casperaki/song-schema';

import { vocalFxRejectedOf, VOCAL_FX_REJECTED_PARAM, type VocalFxRejection } from '@casperaki/song-schema/vocal-fx-rejected';
import { VOCAL_SEND_LIFTS_PARAM } from '@casperaki/song-schema';

import { generatorParams } from './track-edits.js';

export const VOCAL_FX_MODEL_ID = 'casperaki-vocal-fx';

export const VocalFxPatchSchema = z
  .object({
    segment: z.string().min(1),
    /** The patch audio (stored as vocal-take:<sha256>.ogg). */
    sha256: Sha256Schema,
    durationSeconds: z.number().positive(),
    /** The audio hash of the sung take the patch was made from. */
    takeSha256: Sha256Schema,
    /** Ticked (plays) or not. */
    on: z.boolean(),
    fx: VocalFxSchema,
    /** A placed moment's patch (a result that adds) only: the ids of the pending, unticked suggestions it overlaps,
     *  which it displaces (owner 2026-11-29; addedVocalFx). */
    displaces: z.array(z.string().min(1)).optional(),
    /** A placed moment's patch only: the id of the older effect it renders again (approving it), which it replaces. */
    replaces: z.string().min(1).optional(),
  })
  .strict();
export type VocalFxPatch = z.infer<typeof VocalFxPatchSchema>;

export const VocalFxResultSchema = z
  .object({
    patches: z.array(VocalFxPatchSchema),
    /** Moments that could not be made (no onset found, etc.), named so the person sees why. */
    dropped: z
      .array(z.object({ segment: z.string().min(1), words: z.string(), effect: z.enum(VOCAL_FX_EFFECTS), why: z.string().min(1) }).strict()),
    /** The ids of the song's vocal-fx artifacts this run kept (approved and playing when it started: owner
     *  2026-11-29); every other one is replaced. A result made before runs kept any has none: it replaces them all, as
     *  it did. */
    kept: z.array(z.string().min(1)).optional(),
    /** A run on moments the person placed (owner 2026-11-29: the piano roll's Add vocal effect, Approve in every
     *  Chorus): its patches are ADDED beside every effect the song has, which all stay as they are. */
    added: z.literal(true).optional(),
    /** The run drew the bigger chorus reverb (owner 2026-12-03 on "Hold Me Now 2": "The bigger reverb works. Make it a
     *  randomly selected FX vocal effect setting"): the song's choruses get CHORUS_REVERB_LIFT. */
    chorusReverb: z.literal(true).optional(),
  })
  .strict()
  .refine((r) => r.added === undefined || r.kept === undefined, 'a result that adds its patches (added) keeps every effect, so it has no kept list')
  .refine((r) => r.added === true || r.patches.every((p) => p.displaces === undefined && p.replaces === undefined), 'only the patches of a result that adds (added) replace or displace effects');
export type VocalFxResult = z.infer<typeof VocalFxResultSchema>;

/** The song with this result's patches as its vocal-fx artifacts (pending: suggestions; a result that adds, `added`,
 *  goes in by addVocalFx instead), beside the ones it keeps (suggestedVocalFx): those the result names as kept
 *  (`kept`), exactly as the song has them now, approved or not (the run left room for them: one un-approved while the
 *  task ran, or a ticked one a result from before approval kept, stays), and every one the song has approved now (one
 *  approved while the task ran: owner 2026-11-29, an approval is never lost), but for the new patches that would
 *  overlap one approved meanwhile (left out); every other earlier one removed. A kept one the song no longer has
 *  (rejected, or undone, while the task ran) stays gone: the person's later edit stands. Errors name a kept id that is
 *  not a vocal-fx artifact, and a new patch whose id a kept one already has. */
/** The bigger chorus reverb: the sung vocals' reverb send in the choruses raised by this much (dB) over the wet lane's. */
export const CHORUS_REVERB_LIFT = { reverb: 4, delay: 0 } as const;

/** Whether the song's choruses have a lift of their own already (the bigger chorus reverb, or one set by hand). */
export function hasChorusLift(song: Song): boolean {
  const inner = (song.generator?.params as { params?: Record<string, unknown> } | undefined)?.params;
  return (inner?.[VOCAL_SEND_LIFTS_PARAM] as Record<string, unknown> | undefined)?.chorus !== undefined;
}

/** The song with the bigger chorus reverb on (a lift the choruses have already stays). */
function withChorusReverb(song: Song): Song {
  if (hasChorusLift(song)) return song;
  const block = generatorParams(song);
  const inner = { ...(block.params ?? {}) };
  const lifts = { ...(inner[VOCAL_SEND_LIFTS_PARAM] as Record<string, unknown> | undefined), chorus: { ...CHORUS_REVERB_LIFT } };
  return parseSong({
    ...song,
    generator: { ...song.generator!, params: { ...(song.generator!.params as Record<string, unknown>), params: { ...inner, [VOCAL_SEND_LIFTS_PARAM]: lifts } } },
  });
}

export function applyVocalFx(song: Song, result: VocalFxResult): Song {
  const r = VocalFxResultSchema.parse(result);
  const out = applyVocalFxPatches(song, r);
  return r.chorusReverb ? withChorusReverb(out) : out;
}

function applyVocalFxPatches(song: Song, r: VocalFxResult): Song {
  for (const p of r.patches) {
    if (!song.songStructure.some((s) => s.name === p.segment)) throw new Error(`applyVocalFx: the song has no section "${p.segment}"`);
  }
  if (r.added) return addVocalFx(song, r);
  const plan = planSuggested(song, r);
  const keep = new Set(plan.kept);
  const artifacts = artifactsOf({ ...r, patches: r.patches.filter((_, i) => !plan.left.includes(i)) });
  const kept = song.aiArtifacts.filter((a) => a.kind === VOCAL_FX_KIND && keep.has(a.id));
  for (const a of artifacts) {
    if (kept.some((k) => k.id === a.id)) throw new Error(`applyVocalFx: a new patch has the id "${a.id}", which a kept effect already has`);
  }
  return parseSong({ ...song, aiArtifacts: [...song.aiArtifacts.filter((a) => a.kind !== VOCAL_FX_KIND), ...kept, ...artifacts] });
}

/** How a suggestion run's result (not `added`) goes into the song as it is now: the effects it keeps (the ones it names
 *  as kept that the song still has, and every one the song has approved), the patches it leaves out (one made from the
 *  same take as an effect approved meanwhile, in its section, on the same words with the same effect or overlapping it
 *  in time: two effects on one moment could not play, and the approval stands), and a note naming each left out, for
 *  the task's message. Errors name a kept id that is not a vocal-fx artifact. */
export function suggestedVocalFx(song: Song, result: VocalFxResult): { kept: string[]; left: number[]; notes: string[] } {
  return planSuggested(song, VocalFxResultSchema.parse(result));
}

function planSuggested(song: Song, r: VocalFxResult): { kept: string[]; left: number[]; notes: string[] } {
  if (r.added === true) throw new Error('suggestedVocalFx: the result adds its patches (addedVocalFx says how it goes in)');
  const named = new Set(r.kept ?? []);
  for (const id of named) {
    const a = song.aiArtifacts.find((x) => x.id === id);
    if (a !== undefined && a.kind !== VOCAL_FX_KIND) throw new Error(`applyVocalFx: the kept "${id}" is not a vocal-fx artifact`);
  }
  const fx = song.aiArtifacts.filter((a) => a.kind === VOCAL_FX_KIND);
  const approvedSince = fx.filter((a) => a.vocalFx?.approved === true && !named.has(a.id));
  // an approved alternative is the person's choice at its position: the other, unapproved, members of its group go,
  // even ones the result names as kept
  const approvedGroups = new Set(fx.filter((a) => a.vocalFx?.approved === true).map(groupKey).filter((k): k is string => k !== undefined));
  const outvoted = (a: AIArtifact) => {
    if (a.vocalFx?.approved === true) return false;
    const key = groupKey(a);
    return key !== undefined && approvedGroups.has(key);
  };
  const left: number[] = [];
  const notes: string[] = [];
  r.patches.forEach((p, i) => {
    const inWay = approvedSince.filter((a) => {
      const v = a.vocalFx!;
      const take = a.conditioning?.hashes?.[0];
      if (take === undefined) throw new Error(`applyVocalFx: the vocal-fx artifact "${a.id}" has no conditioning.hashes[0] (its take's audio hash)`);
      if (a.attachedTo.scope !== 'segment' || a.attachedTo.segment !== p.segment || take !== p.takeSha256) return false;
      return (v.effect === p.fx.effect && v.words === p.fx.words) || (v.startSec < p.fx.endSec && p.fx.startSec < v.endSec);
    });
    if (inWay.length === 0) return;
    left.push(i);
    notes.push(`the new ${p.fx.effect} on "${p.fx.words}" in ${p.segment} was left out: it overlaps ${inWay.map(namedFx).join(' and ')}, approved meanwhile`);
  });
  return { kept: fx.filter((a) => (named.has(a.id) || approvedSince.includes(a)) && !outvoted(a)).map((a) => a.id), left, notes };
}

/** A vocal-fx artifact's group as "<section> <group>" (a group lives in one section), or undefined when it has none (a
 *  group of its own). Errors name one not attached to a section. */
function groupKey(a: AIArtifact): string | undefined {
  const group = a.vocalFx?.group;
  if (group === undefined) return undefined;
  if (a.attachedTo.scope !== 'segment') throw new Error(`the vocal-fx artifact "${a.id}" is not attached to a section`);
  return JSON.stringify([a.attachedTo.segment, group]);
}

/** "the hardTune on "la" in chorus1": a vocal-fx artifact, named in a task's message. */
const namedFx = (a: AIArtifact) => `the ${a.vocalFx!.effect} on "${a.vocalFx!.words}" in ${a.attachedTo.scope === 'segment' ? a.attachedTo.segment : '?'}`;

/** A result's patches as vocal-fx artifacts (muted where not ticked). */
function artifactsOf(r: VocalFxResult): AIArtifact[] {
  return r.patches.map((p) => ({
    id: `${VOCAL_FX_KIND}:${p.segment}:${p.fx.effect}:${p.sha256.slice(0, 8)}`,
    kind: VOCAL_FX_KIND,
    modelId: VOCAL_FX_MODEL_ID,
    modelVersion: '1',
    conditioning: { hashes: [p.takeSha256] },
    output: { uri: `vocal-take:${p.sha256}.ogg`, sha256: p.sha256, durationSeconds: p.durationSeconds },
    attachedTo: { scope: 'segment', segment: p.segment, instrument: 'Vocal' },
    vocalFx: p.fx,
    ...(p.on ? {} : { muted: true }),
  }));
}

/** How a result that adds goes into the song as it is now: the effects it removes (each patch's `replaces`, the older
 *  effect it renders again, and its `displaces`, ticked by the person meanwhile or not: the placement wins, owner's
 *  ruling 2026-11-29, as two overlapping replace patches could not play), the patches it leaves out (one that would
 *  displace an effect the person approved meanwhile: that one stands, and nothing of that patch is removed), and a
 *  note naming each, for the task's message. Errors name a replaced or displaced id that is not a vocal-fx artifact. */
export function addedVocalFx(song: Song, result: VocalFxResult): { removed: string[]; left: number[]; notes: string[] } {
  return planAdded(song, VocalFxResultSchema.parse(result));
}

function planAdded(song: Song, r: VocalFxResult): { removed: string[]; left: number[]; notes: string[] } {
  if (r.added !== true) throw new Error('addedVocalFx: the result does not add its patches');
  const fxOf = (id: string, what: string) => {
    const a = song.aiArtifacts.find((x) => x.id === id);
    if (a !== undefined && a.kind !== VOCAL_FX_KIND) throw new Error(`applyVocalFx: the ${what} "${id}" is not a vocal-fx artifact`);
    return a;
  };
  const named = namedFx;
  const removed = new Set<string>();
  const left: number[] = [];
  const notes: string[] = [];
  r.patches.forEach((p, i) => {
    const there = (p.displaces ?? []).map((id) => fxOf(id, 'displaced')).filter((a): a is AIArtifact => a !== undefined);
    const approved = there.filter((a) => a.vocalFx?.approved === true);
    if (approved.length) {
      left.push(i);
      notes.push(`the new ${p.fx.effect} on "${p.fx.words}" in ${p.segment} was left out: it overlaps ${approved.map(named).join(' and ')}, approved meanwhile`);
      return;
    }
    // a replaced one the song no longer has stays gone (the person's later edit stands)
    if (p.replaces !== undefined && fxOf(p.replaces, 'replaced') !== undefined) removed.add(p.replaces);
    for (const a of there) {
      if (removed.has(a.id)) continue;
      removed.add(a.id);
      notes.push(`${named(a)} made way for the new ${p.fx.effect} on "${p.fx.words}"`);
    }
  });
  return { removed: [...removed], left, notes };
}

/** A result that adds (`added`, the person's placed moments): every effect of the song stays exactly as it is, except
 *  those planAdded removes (replaced or displaced); the new patches come after them, but for any it leaves out. Errors
 *  name a new patch whose id an artifact of the song already has. */
function addVocalFx(song: Song, r: VocalFxResult): Song {
  const { removed, left } = planAdded(song, r);
  const gone = new Set(removed);
  const rest = song.aiArtifacts.filter((a) => !(a.kind === VOCAL_FX_KIND && gone.has(a.id)));
  const artifacts = artifactsOf({ ...r, patches: r.patches.filter((_, i) => !left.includes(i)) });
  for (const a of artifacts) {
    if (rest.some((k) => k.id === a.id)) throw new Error(`applyVocalFx: a new patch has the id "${a.id}", which an artifact of the song already has`);
  }
  return parseSong({ ...song, aiArtifacts: [...rest, ...artifacts] });
}

/** The song with exactly the vocal-fx artifacts in `onIds` ticked (unmuted) and every other one muted: ticking one
 *  alternative of a group switches the others off. Errors name an id that is not a vocal-fx artifact, an approved one
 *  left out (an approved effect always plays), and two of one group (one of them plays, at most: a stale editor tab). */
export function setVocalFxOn(song: Song, onIds: readonly string[]): Song {
  const fxById = new Map(song.aiArtifacts.filter((a) => a.kind === VOCAL_FX_KIND).map((a) => [a.id, a]));
  const groups = new Map<string, string>();
  for (const id of onIds) {
    const a = fxById.get(id);
    if (a === undefined) throw new Error(`setVocalFxOn: "${id}" is not a vocal-fx artifact of the song`);
    const key = groupKey(a);
    if (key === undefined) continue;
    const other = groups.get(key);
    if (other !== undefined && other !== id) throw new Error(`setVocalFxOn: "${other}" and "${id}" are alternatives at one position (group "${a.vocalFx!.group}"), and only one of them can play`);
    groups.set(key, id);
  }
  const on = new Set(onIds);
  const off = song.aiArtifacts.filter((a) => a.kind === VOCAL_FX_KIND && a.vocalFx?.approved === true && !on.has(a.id)).map((a) => a.id);
  if (off.length) throw new Error(`setVocalFxOn: the approved vocal effects ${off.map((id) => `"${id}"`).join(', ')} always play and cannot be ticked off (un-approve them first)`);
  // Owner 2026-12-06: an effect the person switches off stays off. One that played and now goes silent, with no
  // alternative of its group taking its place, is recorded as rejected (as Delete does), so the next Add vocal FX run
  // (after every Sing) does not suggest it again; one switched back on is taken off that list.
  const fxAll = [...fxById.values()];
  const rejectionOf = (a: AIArtifact): VocalFxRejection => {
    if (a.attachedTo.scope !== 'segment' || a.vocalFx === undefined) throw new Error(`setVocalFxOn: the vocal-fx artifact "${a.id}" is not an effect on a section`);
    return { segment: a.attachedTo.segment, effect: a.vocalFx.effect, words: a.vocalFx.words };
  };
  const switchedOff = fxAll.filter((a) => a.muted !== true && !on.has(a.id) && !(groupKey(a) !== undefined && fxAll.some((b) => b.id !== a.id && on.has(b.id) && groupKey(b) === groupKey(a)))).map(rejectionOf);
  const switchedOn = fxAll.filter((a) => a.muted === true && on.has(a.id)).map(rejectionOf);
  let generator = song.generator;
  if (switchedOff.length || switchedOn.length) {
    if (song.generator?.params === undefined) throw new Error('setVocalFxOn: this song has no generated parts to remember a switched-off effect in');
    const inner = generatorParams(song).params ?? {};
    const kept = vocalFxRejectedOf(inner).filter((r) => !switchedOn.some((x) => sameRejection(x, r)));
    const rejected = [...kept, ...switchedOff.filter((x, i) => !kept.some((r) => sameRejection(r, x)) && switchedOff.findIndex((y) => sameRejection(x, y)) === i)];
    generator = { ...song.generator!, params: { ...(song.generator!.params as Record<string, unknown>), params: { ...inner, [VOCAL_FX_REJECTED_PARAM]: rejected } } };
  }
  return parseSong({
    ...song,
    ...(generator !== undefined ? { generator } : {}),
    aiArtifacts: song.aiArtifacts.map((a) => {
      if (a.kind !== VOCAL_FX_KIND) return a;
      const { muted: _old, ...rest } = a;
      return on.has(a.id) ? rest : { ...rest, muted: true };
    }),
  });
}

/** The vocal-fx artifact `id` of the song, or an error naming the edit and the id. */
function vocalFxArtifact(song: Song, id: string, edit: string): AIArtifact {
  const fx = song.aiArtifacts.find((a) => a.id === id);
  if (!fx || fx.kind !== VOCAL_FX_KIND) throw new Error(`${edit}: "${id}" is not a vocal-fx artifact of the song`);
  if (fx.vocalFx === undefined) throw new Error(`${edit}: the vocal-fx artifact "${id}" has no vocalFx`);
  return fx;
}

/** The song with the vocal-fx artifact `id` approved (owner 2026-11-29): it plays (unmuted), and every later run of Add
 *  vocal FX keeps it while it plays. The other alternatives of its group are switched off (muted), and one approved
 *  among them is a suggestion again: the approved one is the person's choice at that position. */
export function approveVocalFx(song: Song, id: string): Song {
  const key = groupKey(vocalFxArtifact(song, id, 'approveVocalFx'));
  return parseSong({
    ...song,
    aiArtifacts: song.aiArtifacts.map((a) => {
      if (a.kind !== VOCAL_FX_KIND) return a;
      const { muted: _old, ...rest } = a;
      if (a.id === id) return { ...rest, vocalFx: { ...a.vocalFx!, approved: true as const } };
      if (key === undefined || groupKey(a) !== key) return a;
      const { approved: _a, ...vocalFx } = a.vocalFx!;
      return { ...rest, vocalFx, muted: true };
    }),
  });
}

/** The song with the approved vocal-fx artifact `id` a suggestion (pending) again, still playing: the next run of Add
 *  vocal FX replaces it. Errors name an id that is not an approved vocal-fx artifact. */
export function unapproveVocalFx(song: Song, id: string): Song {
  const fx = vocalFxArtifact(song, id, 'unapproveVocalFx');
  if (fx.vocalFx!.approved !== true) throw new Error(`unapproveVocalFx: the vocal-fx artifact "${id}" is not approved`);
  return parseSong({
    ...song,
    aiArtifacts: song.aiArtifacts.map((a) => {
      if (a.id !== id) return a;
      const { approved: _a, ...vocalFx } = a.vocalFx!;
      return { ...a, vocalFx };
    }),
  });
}

// The rejected effects' record (owner 2026-11-29: Add vocal FX never suggests the same effect on the same words in the
// same section again) lives in @casperaki/song-schema/vocal-fx-rejected (the web's Approve in every Chorus reads it
// too); re-exported here.
export { VOCAL_FX_REJECTED_PARAM, VocalFxRejectedSchema, VocalFxRejectionSchema, vocalFxRejectedOf, type VocalFxRejection } from '@casperaki/song-schema/vocal-fx-rejected';

/** Whether two rejections name the same effect on the same words in the same section. */
export const sameRejection = (a: VocalFxRejection, b: VocalFxRejection): boolean => a.segment === b.segment && a.effect === b.effect && a.words === b.words;

/** The song without the vocal-fx artifact `id`, its section, effect and words recorded as rejected (once). The other
 *  alternatives of its group stay exactly as they are. */
export function rejectVocalFx(song: Song, id: string): Song {
  const fx = song.aiArtifacts.find((a) => a.id === id);
  if (!fx || fx.kind !== VOCAL_FX_KIND) throw new Error(`rejectVocalFx: "${id}" is not a vocal-fx artifact of the song`);
  if (fx.attachedTo.scope !== 'segment') throw new Error(`rejectVocalFx: the vocal-fx artifact "${id}" is not attached to a section`);
  if (fx.vocalFx === undefined) throw new Error(`rejectVocalFx: the vocal-fx artifact "${id}" has no vocalFx`);
  const rejection: VocalFxRejection = { segment: fx.attachedTo.segment, effect: fx.vocalFx.effect, words: fx.vocalFx.words };
  // rejections live in the generator params; without a generator block there is no such place (generatorParams' own
  // error talks about regenerating tracks, which is not what the person did)
  if (song.generator?.params === undefined) throw new Error('rejectVocalFx: this song has no generated parts to remember a rejection in');
  const inner = generatorParams(song).params ?? {};
  const rejected = vocalFxRejectedOf(inner);
  const block = song.generator!.params as Record<string, unknown>;
  return parseSong({
    ...song,
    generator: {
      ...song.generator!,
      params: { ...block, params: { ...inner, [VOCAL_FX_REJECTED_PARAM]: rejected.some((r) => sameRejection(r, rejection)) ? rejected : [...rejected, rejection] } },
    },
    aiArtifacts: song.aiArtifacts.filter((a) => a.id !== id),
  });
}

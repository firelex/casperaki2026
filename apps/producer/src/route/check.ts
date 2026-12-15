// The route check (Plan 2 Task 6): on a brain (the test brain, never the live one), today's New song is generated with
// the finished song's style, key, tempo and seed (the template), the route is planned, every step is dry-run in order
// through the brain's producer tool route (nothing is saved), carrying the song forward, and the end is compared with
// the finished song and its mix. It is the gate before recording: the route must leave no difference.
//
// Each group is planned on the song the groups before it produced (planRoute is pure; New melody and Add track rewrite
// parts it cannot foresee). A refused step is kept in the result (the song stays as it was) so every problem shows.
//
// A job step (Write lyrics, Sing) runs for real, as the Studio runs it: the song is saved into the template project, the
// job the dry run names is started on it, each result put in when ready (and the jobs those start, Add vocal FX after a
// Sing), and the song read back. The rest of its group is then planned again on the song the job left.

import type { MixOverrides, Song } from '@casperaki/song-schema/schemas';
import { z } from 'zod';

import type { ProducerSnapshot } from '../../../web/src/producer/bridge';
import { brainClient, demoCookie, type BrainClient } from '../brainClient.js';
import { GATEWAY_HEADER } from '../studio.js';
import { diffSongs, effectiveMix, type Difference, type RackChain } from './diff.js';
import { waitForStepJobs, type JobView } from './jobs.js';
import { assignShow, GROUPS, kindOf, LEAD_EDIT_TOOL, leadEdits, leadEditWords, leadOf, melodyVariantOf, planRoute, type LeadEdit, type MelodyDetour, type PlanContext, type RouteStep } from './plan.js';
import { requireTestBrain } from './testBrain.js';

export interface RouteCheckConfig {
  readonly brainUrl: string;
  /** The brain's producer secret (config.ts producerSecret). */
  readonly producerSecret: string;
}

export interface DetourReport {
  readonly kind: string;
  readonly section: string;
  readonly finalVariant: number;
  /** The variant New melody stops at, the hand edits and what they are in words; undefined when none qualified. */
  readonly chosen?: { readonly variant: number; readonly edits: readonly LeadEdit[]; readonly words: readonly string[] };
  /** Per kind tried: each variant looked at and why it was or was not taken. */
  readonly tried: readonly string[];
}

export interface RouteCheck {
  readonly templateProjectId: string;
  readonly steps: RouteStep[];
  readonly left: Difference[];
  readonly refused: readonly { readonly step: RouteStep; readonly error: string }[];
  readonly detour?: DetourReport;
  /** Where the dry runs ended (the song and its mix), and the finished song and its mix, to compare with a rehearsal. */
  readonly end: { readonly song: Song; readonly mix: MixOverrides | null };
  readonly finished: { readonly song: Song; readonly mix: MixOverrides | null; readonly standard: readonly RackChain[] };
}

/** The most note edits a melody detour may need (owner 2026-12-14: a note or two; at most 4). */
export const DETOUR_MAX_EDITS = 4;
/** How many variants past the finished one New melody is tried for a detour. */
const DETOUR_EXTRA_VARIANTS = 4;
/** A group planned again after its steps must plan nothing; a group still planning after this many rounds is a bug. */
const MAX_ROUNDS = 12;
const DETOUR_KINDS = ['chorus', 'preChorus', 'verse'];

interface State {
  song: Song;
  mix: MixOverrides | null;
}

class Brain {
  private constructor(
    private readonly url: string,
    private readonly cookie: string,
    readonly client: BrainClient,
  ) {}

  static async signIn(cfg: RouteCheckConfig): Promise<Brain> {
    const cookie = await demoCookie(cfg.brainUrl);
    const client = brainClient(cfg, cookie);
    // The check writes its template project: only on the test brain, never on the live demo account.
    requireTestBrain((await client.songsDb()).path);
    return new Brain(cfg.brainUrl, cookie, client);
  }

  async call(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, okStatuses: readonly number[] = [200, 201]): Promise<{ status: number; json: any }> {
    const res = await fetch(new URL(path, this.url), {
      method,
      headers: { cookie: this.cookie, ...GATEWAY_HEADER, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    if (!okStatuses.includes(res.status)) throw new Error(`${method} ${path} answered ${res.status}: ${text.slice(0, 2000)}`);
    return { status: res.status, json: JSON.parse(text) };
  }
}

/** The buses part of the Studio's mix snapshot, built from the standard chains and the overrides (the check has no
 *  Studio). Setting names are not known here; set_bus_setting only needs the bus, slot and index. */
function busSnapshot(standard: readonly RackChain[], overrides: MixOverrides | null): NonNullable<ProducerSnapshot['mix']> {
  const RETURNS = new Set(['fxPlateReverb', 'fxStereoDelay', 'fxChorus']);
  return {
    tracks: [],
    buses: standard.map((c) => ({
      bus: c.bus,
      kind: c.bus === 'master' ? ('master' as const) : RETURNS.has(c.bus) ? ('return' as const) : ('group' as const),
      plugins: c.plugins.map((p, slot) => ({
        slot,
        name: p.factory,
        role: p.factory,
        params: (overrides?.buses[c.bus]?.[String(slot)] ?? p.params).map((value, index) => ({ index, name: `setting ${index}`, value, shown: String(value), standard: p.params[index]! })),
      })),
    })),
  };
}

/** The mixer's change of one bus setting (web audio/proMix.ts changeBusParam): the slot's settings stored whole. */
function withBusSetting(mix: MixOverrides | null, standard: readonly RackChain[], a: { bus: string; slot: number; param: number; value: number }): MixOverrides {
  const base: MixOverrides = mix ?? { lanes: {}, buses: {} };
  const chain = standard.find((c) => c.bus === a.bus);
  const params = [...(base.buses[a.bus]?.[String(a.slot)] ?? chain?.plugins[a.slot]?.params ?? [])];
  if (params.length === 0) throw new Error(`The ${a.bus} bus has no plugin in slot ${a.slot}`);
  params[a.param] = a.value;
  return { ...base, buses: { ...base.buses, [a.bus]: { ...(base.buses[a.bus] ?? {}), [String(a.slot)]: params } } };
}

const LEAD_OPS = {
  timing: (section: string, e: Extract<LeadEdit, { op: 'timing' }>) => ({ kind: 'setLeadTiming', section, start: e.start, to: e.to, duration: e.duration }),
  pitch: (section: string, e: Extract<LeadEdit, { op: 'pitch' }>) => ({ kind: 'setLeadPitch', section, start: e.start, midi: e.midi }),
  add: (section: string, e: Extract<LeadEdit, { op: 'add' }>) => ({ kind: 'addLeadNote', section, start: e.start, duration: e.duration, midi: e.midi }),
};
const leadOp = (section: string, e: LeadEdit) => (e.op === 'timing' ? LEAD_OPS.timing(section, e) : e.op === 'pitch' ? LEAD_OPS.pitch(section, e) : LEAD_OPS.add(section, e));

const StartJobAction = z.object({ kind: z.literal('startJob'), job: z.object({ kind: z.string().min(1) }).passthrough(), label: z.string() }).strict();
const TaskAnswer = z.object({ id: z.string(), kind: z.string(), title: z.string(), songId: z.string().nullable(), state: z.enum(['running', 'ready', 'done', 'failed']), message: z.string().optional() }).passthrough();
const TasksAnswer = z.object({ tasks: z.array(TaskAnswer) });

/**
 * Runs a job the dry run of `step` named (its startJob action) as the Studio does, and returns the song it leaves: the
 * song is saved into the project (the page saves before it starts a job), the job started on it, each ready result put
 * in (POST /api/tasks/:id/apply, which the page calls) until every job started since is done, the project's song read
 * back. A failed job throws with its error.
 */
export async function runJob(brain: Pick<Brain, 'call'>, projectId: string, step: Pick<RouteStep, 'tool'>, action: unknown, song: Song, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<Song> {
  const a = StartJobAction.safeParse(action);
  if (!a.success) throw new Error(`The dry run of ${step.tool} gave no song and no job to start: ${JSON.stringify(action)}`);
  const at = (await brain.call('GET', `/api/projects/${encodeURIComponent(projectId)}`)).json as { id: string };
  const saved = (await brain.call('PUT', `/api/songs/${encodeURIComponent(at.id)}`, { song })).json as { id: string };
  // the jobs on this project's songs: the one saved, and each a result is put into
  const songs = new Set([saved.id]);
  const tasks = async () => TasksAnswer.parse((await brain.call('GET', '/api/tasks')).json).tasks;
  const known = new Set((await tasks()).map((t) => t.id));
  await brain.call('POST', '/api/tasks', { ...a.data.job, songId: saved.id, song });
  await waitForStepJobs(
    {
      list: async () => (await tasks()).filter((t) => t.songId !== null && songs.has(t.songId)).map((t): JobView => ({ id: t.id, label: `${t.kind}: ${t.title}`, state: t.state, ...(t.message !== undefined ? { message: t.message } : {}) })),
      apply: async (id) => {
        const r = (await brain.call('POST', `/api/tasks/${encodeURIComponent(id)}/apply`)).json as { songId: string };
        songs.add(r.songId);
      },
      sleep,
      now: () => Date.now(),
    },
    { step: step.tool, known },
  );
  return ((await brain.call('GET', `/api/projects/${encodeURIComponent(projectId)}`)).json as { song: Song }).song;
}

/** Runs one step on the brain without saving (a job step: for real, runJob): the new state, or the refusal. `job`: the
 *  step ran a job. */
async function runStep(brain: Brain, projectId: string, standard: readonly RackChain[], step: RouteStep, state: State): Promise<{ state: State; job?: true } | { error: string }> {
  if (step.tool === LEAD_EDIT_TOOL) {
    // No assistant tool for lead notes yet: the Studio's own track-edit route (the vocal piano roll's edits).
    const { section, edit } = step.args as { section: string; edit: LeadEdit };
    const { status, json } = await brain.call('POST', '/api/tracks/edit', { song: state.song, op: leadOp(section, edit) }, [200, 400, 409]);
    if (status !== 200) return { error: `${json.error}: ${json.message}` };
    return { state: { ...state, song: json.song as Song } };
  }
  if (step.tool === 'add_track' && step.args.soundId !== undefined) {
    // The Add track dialog picks the sound from a list: the family's sounds the Studio offers for this song.
    const { family, soundId } = step.args as { family: string; soundId: string };
    const options = (await brain.call('POST', '/api/tracks/options', { song: state.song })).json as { families: { family: string; sounds: { id: string }[] }[] };
    const offered = options.families.find((f) => f.family === family)?.sounds.map((x) => x.id);
    if (offered === undefined) return { error: `The Add track dialog offers no ${family} family` };
    if (!offered.includes(soundId)) return { error: `The Add track dialog does not list the sound ${soundId} for ${family} (it lists ${offered.length})` };
  }
  const snapshot: ProducerSnapshot = {
    songId: projectId,
    song: state.song,
    title: 'Route check',
    pro: true,
    mix: busSnapshot(standard, state.mix),
    problems: {},
    ...(state.mix !== null ? { mixOverrides: state.mix } : {}),
    playing: false,
    ended: false,
    settling: false,
    jobs: [],
    mixer: { muted: [], soloed: [] },
    unsaved: true,
  };
  const r = await brain.client.dryRun(step.tool, step.args, snapshot);
  if (!r.ok) return { error: r.error };
  if (step.tool === 'set_bus_setting') return { state: { ...state, mix: withBusSetting(state.mix, standard, step.args as { bus: string; slot: number; param: number; value: number }) } };
  if (step.tool === 'reset_bus_setting') {
    // The page sets the standard chain's value (the mixer's changeBusParam, as set_bus_setting).
    const a = step.args as { bus: string; slot: number; setting: number };
    const value = standard.find((c) => c.bus === a.bus)?.plugins[a.slot]?.params[a.setting];
    if (value === undefined) throw new Error(`The standard mix has no ${a.bus} slot ${a.slot} setting ${a.setting}`);
    return { state: { ...state, mix: withBusSetting(state.mix, standard, { bus: a.bus, slot: a.slot, param: a.setting, value }) } };
  }
  if (step.tool === 'save') return { state };
  // Sing never changes the mix (brain tasks.ts apply): the job leaves the song only.
  if (r.song === undefined && r.action !== undefined) return { state: { ...state, song: await runJob(brain, projectId, step, r.action, state.song) }, job: true };
  if (r.song === undefined) throw new Error(`The dry run of ${step.tool} gave no song: ${r.summary}`);
  return { state: { ...state, song: r.song } };
}

/** Runs `steps` in order and returns the state and the steps run; after a job step it stops (the rest is planned again
 *  on the song the job left). */
async function runSteps(brain: Brain, projectId: string, standard: readonly RackChain[], steps: readonly RouteStep[], state: State, refused: { step: RouteStep; error: string }[]): Promise<{ state: State; ran: RouteStep[]; job?: string }> {
  let s = state;
  const ran: RouteStep[] = [];
  for (const step of steps) {
    const r = await runStep(brain, projectId, standard, step, s);
    ran.push(step);
    if ('error' in r) refused.push({ step, error: r.error });
    else {
      s = r.state;
      if (r.job === true) return { state: s, ran, job: step.tool };
    }
  }
  return { state: s, ran };
}

/** Runs every one of `steps` (steps with no job: New melody, Write melody, lead-note edits). */
async function runAll(brain: Brain, projectId: string, standard: readonly RackChain[], steps: readonly RouteStep[], state: State, refused: { step: RouteStep; error: string }[]): Promise<State> {
  const { state: s, ran } = await runSteps(brain, projectId, standard, steps, state, refused);
  if (ran.length !== steps.length) throw new Error(`${ran[ran.length - 1]!.tool} started a job where none was planned`);
  return s;
}

const vocalTracks = (song: Song) => new Set(song.instrumentDefinitions.filter((d) => d.instrumentGroup === 'Vocal').map((d) => d.name));

/**
 * The melody detour (owner 2026-12-14): for the first kind (chorus, then pre-chorus, then verse) where a variant New
 * melody reaches has a lead within DETOUR_MAX_EDITS hand edits of the finished variant's lead, and those edits (dry-run
 * on the brain) give the finished variant's song but for the vocal tracks (the bring-in replaces those), that variant
 * and its edits. `start`: the song after Write melody.
 */
async function findDetour(brain: Brain, projectId: string, standard: readonly RackChain[], start: State, final: Song, finalProject: { id: string; mix: MixOverrides | null }, soundNames: Readonly<Record<string, string>>, singer: { singerId?: string }): Promise<{ detour: MelodyDetour | undefined; report: DetourReport[] }> {
  const reports: DetourReport[] = [];
  const kinds = DETOUR_KINDS.filter((k) => final.songStructure.some((s) => kindOf(s.name) === k));
  for (const kind of kinds) {
    const section = final.songStructure.find((s) => kindOf(s.name) === kind)!.name;
    const finalVariant = melodyVariantOf(final, kind);
    const tried: string[] = [];
    // the other kinds at their finished variants first
    const ctx: PlanContext = { mix: { current: start.mix, standard }, soundNames, ...singer };
    const others = planRoute(start.song, final, finalProject, ctx).filter((s) => s.tool === 'new_melody' && kindOf(String(s.args.section)) !== kind);
    const ignored: { step: RouteStep; error: string }[] = [];
    let s = await runAll(brain, projectId, standard, others, start, ignored);
    if (ignored.length > 0) throw new Error(`New melody was refused while looking for a melody detour: ${ignored.map((x) => x.error).join('; ')}`);
    const songs = new Map<number, Song>([[melodyVariantOf(s.song, kind), s.song]]);
    for (let click = 0; click < finalVariant + DETOUR_EXTRA_VARIANTS + 2 && melodyVariantOf(s.song, kind) < finalVariant + DETOUR_EXTRA_VARIANTS; click++) {
      const r = await runStep(brain, projectId, standard, { tool: 'new_melody', args: { section }, group: 'melody', show: 'batch', why: '' }, s);
      if ('error' in r) throw new Error(`New melody on ${section} was refused while looking for a melody detour: ${r.error}`);
      s = r.state;
      songs.set(melodyVariantOf(s.song, kind), s.song);
    }
    const target = songs.get(finalVariant);
    if (target === undefined) throw new Error(`New melody on ${section} never reached the finished song's variant ${finalVariant} (reached: ${[...songs.keys()].join(', ')})`);
    const targetLead = leadOf(target, section);
    const candidates = [...songs.entries()]
      .filter(([v]) => v !== finalVariant)
      .map(([v, song]) => ({ v, song, edits: leadEdits(leadOf(song, section), targetLead) }))
      .filter((c) => {
        if (c.edits === undefined) tried.push(`variant ${c.v}: its lead has more notes than the finished one (no tool deletes a lead note)`);
        else if (c.edits.length === 0) tried.push(`variant ${c.v}: the same lead`);
        else if (c.edits.length > DETOUR_MAX_EDITS) tried.push(`variant ${c.v}: ${c.edits.length} note edits`);
        return c.edits !== undefined && c.edits.length > 0 && c.edits.length <= DETOUR_MAX_EDITS;
      })
      .sort((a, b) => a.edits!.length - b.edits!.length || Math.abs(a.v - finalVariant) - Math.abs(b.v - finalVariant));
    const vocal = vocalTracks(final);
    for (const c of candidates) {
      const refused: { step: RouteStep; error: string }[] = [];
      const steps = c.edits!.map((e): RouteStep => ({ tool: LEAD_EDIT_TOOL, args: { section, edit: e }, group: 'melody', show: 'full', why: '' }));
      const edited = await runAll(brain, projectId, standard, steps, { ...s, song: c.song }, refused);
      if (refused.length > 0) {
        tried.push(`variant ${c.v}: ${c.edits!.length} note edits, refused: ${refused.map((x) => x.error).join('; ')}`);
        continue;
      }
      const off = diffSongs(edited.song, target).filter((d) => ![...vocal].some((t) => d.where.endsWith(`/ ${t} (part)`)));
      if (off.length > 0) {
        tried.push(`variant ${c.v}: ${c.edits!.length} note edits, but the song still differs from variant ${finalVariant}'s in ${off.length} places (${off.slice(0, 3).map((d) => d.where).join(', ')})`);
        continue;
      }
      const from = leadOf(c.song, section);
      const words = c.edits!.map((e) => leadEditWords(e, from));
      // Gate (review 2026-12-14): a detour needs lead-note edits, which the producer cannot click yet.
      throw new Error(
        `A melody detour qualifies: ${kind} variant ${c.v}, then ${c.edits!.length} lead-note edit${c.edits!.length === 1 ? '' : 's'} in ${section} (${words.join('; ')}) land on variant ${finalVariant}'s song. Lead-note edits have no assistant tool or click path (${LEAD_EDIT_TOOL}): build them before the route can take it`,
      );
    }
    reports.push({ kind, section, finalVariant, tried });
  }
  return { detour: undefined, report: reports };
}

/** The names of the sounds the route picks by searching: the finished song's transition sounds (the Sound… picker) and
 *  the sounds its track edits change to (Change sound). */
async function searchedSoundNames(brain: Brain, song: Song): Promise<Record<string, string>> {
  const ids = new Set<string>();
  const edits = ((song.generator?.params as { params?: { trackEdits?: readonly { kind?: string; soundId?: unknown }[] } } | undefined)?.params?.trackEdits ?? []);
  for (const e of edits) if (e.kind === 'changeSound' && typeof e.soundId === 'string') ids.add(e.soundId);
  for (const s of Object.values(song.arrangement)) {
    // set_transition reaches only a type's plain key (planRoute transitionSteps)
    for (const [key, t] of Object.entries((s.transitions ?? {}) as Record<string, { type?: unknown; soundId?: unknown }>)) if (key === t.type && typeof t.soundId === 'string') ids.add(t.soundId);
  }
  const out: Record<string, string> = {};
  for (const id of ids) {
    const item = (await brain.call('GET', `/api/sounds/${id}`)).json as { name?: unknown };
    if (typeof item.name !== 'string') throw new Error(`The sound ${id} has no name: ${JSON.stringify(item).slice(0, 300)}`);
    out[id] = item.name;
  }
  return out;
}

/** The finished song of the owner's project `projectId`, its mix and its song id. */
async function finishedSong(brain: Brain, projectId: string): Promise<{ song: Song; mix: MixOverrides | null; songId: string }> {
  const list = (await brain.call('GET', '/api/songs')).json as { projects: { id: string; projectId: string }[] };
  const p = list.projects.find((x) => x.projectId === projectId);
  if (p === undefined) throw new Error(`The demo account has no project ${projectId}`);
  const got = (await brain.call('GET', `/api/songs/${p.id}`)).json as { song: Song; project: { mixOverrides: MixOverrides | null } };
  return { song: got.song, mix: got.project.mixOverrides, songId: p.id };
}

/**
 * Generates the template on the brain, plans the route to the finished song of `projectId`, dry-runs every step and
 * compares the end with the finished song. `detour`: look for a melody detour (the producer's own touch on the melody).
 */
/** `opts.singerId`: the singer Sing on screen sings with when the finished chorus take records none (route CLI --singer). */
export async function checkRoute(cfg: RouteCheckConfig, projectId: string, opts: { readonly detour: boolean; readonly singerId?: string }): Promise<RouteCheck> {
  const brain = await Brain.signIn(cfg);
  const singer = opts.singerId !== undefined ? { singerId: opts.singerId } : {};
  const finished = await finishedSong(brain, projectId);
  const final = finished.song;
  const finalProject = { id: projectId, mix: finished.mix };
  const standard = ((await brain.call('GET', `/api/songs/${finished.songId}/playback`)).json as { standardRackChains: RackChain[] }).standardRackChains;
  const soundNames = await searchedSoundNames(brain, final);
  const gen = final.generator?.params as { genre?: string; key?: string; bpm?: number } | undefined;
  const seed = final.generator?.seed;
  if (gen?.genre === undefined || gen.key === undefined || gen.bpm === undefined || seed === undefined) {
    throw new Error(`The finished song has no generator genre, key, bpm or seed (${JSON.stringify({ ...gen, params: undefined, seed })})`);
  }
  const made = (await brain.call('POST', '/api/songs/generate', { genre: gen.genre, key: gen.key, bpm: gen.bpm, seed })).json as { song: Song; project: { projectId: string; mixOverrides: MixOverrides | null } };
  const templateProjectId = made.project.projectId;
  let state: State = { song: made.song, mix: made.project.mixOverrides };
  const steps: RouteStep[] = [];
  const refused: { step: RouteStep; error: string }[] = [];
  /** The job steps run (the planner plans each once). */
  const jobsRun: string[] = [];

  let detour: MelodyDetour | undefined;
  let detourReport: DetourReport[] | undefined;
  if (opts.detour) {
    // Write melody first (the detour is looked for on the written melody); the same step the plan starts with.
    const write = planRoute(state.song, final, finalProject, { mix: { current: state.mix, standard }, soundNames, ...singer }).filter((s) => s.tool === 'write_melody');
    const written = await runAll(brain, templateProjectId, standard, write, state, refused);
    if (refused.length > 0) throw new Error(`Write melody was refused: ${refused.map((x) => x.error).join('; ')}`);
    const found = await findDetour(brain, templateProjectId, standard, written, final, finalProject, soundNames, singer);
    detour = found.detour;
    detourReport = found.report;
  }

  for (const group of GROUPS) {
    let previous: string | undefined;
    for (let round = 0; ; round++) {
      const ctx: PlanContext = { mix: { current: state.mix, standard }, soundNames, ...singer, jobsRun, ...(detour !== undefined ? { melodyDetour: detour } : {}) };
      const planned = planRoute(state.song, final, finalProject, ctx).filter((s) => s.group === group);
      const key = JSON.stringify(planned.map((s) => [s.tool, s.args]));
      // nothing more to do, or the same steps again (refused or not landing): the difference is left for the report
      if (planned.length === 0 || key === previous || (group === 'finish' && round > 0)) break;
      if (round >= MAX_ROUNDS) throw new Error(`The ${group} steps were still planning after ${MAX_ROUNDS} rounds: ${key.slice(0, 500)}`);
      previous = key;
      const done = await runSteps(brain, templateProjectId, standard, planned, state, refused);
      state = done.state;
      steps.push(...done.ran);
      if (done.job !== undefined) jobsRun.push(done.job);
    }
  }
  const left = diffSongs(state.song, final, effectiveMix(state.mix, standard), effectiveMix(finished.mix, standard));
  const chosen = detourReport?.find((r) => r.chosen !== undefined);
  return {
    templateProjectId,
    steps: assignShow(steps),
    left,
    refused,
    end: { song: state.song, mix: state.mix },
    finished: { song: final, mix: finished.mix, standard },
    ...(detourReport !== undefined ? { detour: chosen ?? { kind: 'none', section: '', finalVariant: 0, tried: detourReport.flatMap((r) => r.tried.map((t) => `${r.kind}: ${t}`)) } } : {}),
  };
}

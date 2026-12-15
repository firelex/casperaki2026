// Live: the click paths performed on a real Studio in headless Chromium against a running test brain
// (scripts/test-brain.sh start), on a copy of a demo song so the original stays as it was. For each path with a check
// it clicks through the path and asserts the result on the page: for the 'exact' paths the fields they promise (the
// brain's dry run is compared in performTool), for the others their check function. The jobs (Write lyrics, Sing) are only
// checked to be queued, then cancelled so the test brain's GPU queue is not used.
// Needs PRODUCER_BRAIN_URL, PRODUCER_CHROME and PRODUCER_OUT_DIR.

import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { genreTempoRange } from '@casperaki/song-schema/genres';
import { partNotesOf } from '@casperaki/song-schema/part-notes';
import { snareRollAt } from '@casperaki/song-schema/snare-rolls';
import { isTakeFresh } from '@casperaki/song-schema';
import type { Song } from '@casperaki/song-schema/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ProducerSnapshot } from '../../web/src/producer/bridge';
import { CLICK_PATHS } from '../../web/src/producer/clickPaths';
import { brainClient, cookieOf } from './brainClient.js';
import { loadConfig } from './config.js';
import { performTool } from './perform.js';
import { diffSongs } from './route/diff.js';
import { installCursor } from './cursor.js';
import { perform, type StepEvent } from './player.js';
import { openStudio, type Studio } from './studio.js';

// "Hold Me Now", a demo account song in the copied songs database (its address id).
const DEMO_SONG = 'd724578b40a02ef0';
const SETTLE_MS = 180_000;
const CHECK_MS = 60_000;
// What the bridge says while a song is loading (as studio.ts openSong): retried while waiting, anything else throws.
const LOADING = [/no song is open in the Studio/, /has not loaded its tasks yet/, /The Studio has no producer bridge yet/];

let studio: Studio;
let outDir: string;
const events: StepEvent[] = [];

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await studio.page.evaluate(
    async (m, p, b) => {
      const r = await fetch(p, { method: m, credentials: 'same-origin', ...(b === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }) });
      return { status: r.status, text: await r.text() };
    },
    method,
    path,
    body,
  );
  if (res.status < 200 || res.status >= 300) throw new Error(`${method} ${path} answered ${res.status}: ${res.text}`);
  return JSON.parse(res.text) as T;
}

/** Polls the page until it has settled and `test` holds (null); throws with the last answer after `ms`. */
async function until(what: string, test: (s: ProducerSnapshot) => string | null, ms = CHECK_MS): Promise<ProducerSnapshot> {
  const deadline = Date.now() + ms;
  let last = 'not read yet';
  for (;;) {
    try {
      const s = await studio.snapshot();
      const problem = s.settling ? 'the Studio is still settling' : test(s);
      if (problem === null) return s;
      last = problem;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!LOADING.some((re) => re.test(msg))) throw err;
      last = msg;
    }
    if (Date.now() > deadline) throw new Error(`${what}: not true after ${ms} ms (last: ${last})`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Performs the steps; when they fail, a screenshot of the page is saved (its path added to the error) and the error
 *  is thrown on. */
async function performShown(tool: string, steps: Parameters<typeof perform>[1]): Promise<void> {
  try {
    await perform(studio, steps, (e) => events.push(e), tool);
  } catch (err) {
    const shot = join(outDir, `${tool}-failed.png`);
    await studio.page.screenshot({ path: shot });
    throw new Error(`${err instanceof Error ? err.message : String(err)} (screenshot: ${shot})`, { cause: err });
  }
}

/** Performs a tool's click path on the page's current song; returns the snapshot from before. */
async function run(tool: string, args: unknown): Promise<ProducerSnapshot> {
  const path = CLICK_PATHS[tool];
  if (!path) throw new Error(`No click path for ${tool}`);
  await studio.waitSettled(SETTLE_MS);
  const before = await studio.snapshot();
  const t0 = Date.now();
  await performShown(tool, path.steps(args, before.song));
  console.log(`[live] ${tool}: clicked through in ${Date.now() - t0} ms`);
  return before;
}

/** Runs the path's check function until it holds. */
async function checked(tool: string, before: ProducerSnapshot, args: unknown, ms = CHECK_MS): Promise<ProducerSnapshot> {
  const check = CLICK_PATHS[tool]!.check;
  if (typeof check !== 'function') throw new Error(`${tool} has no check function`);
  return until(`${tool}'s check`, (s) => check(before, s, args), ms);
}

const soundOf = (s: Song, track: string) => {
  const def = s.instrumentDefinitions.find((d) => d.name === track);
  if (!def) throw new Error(`The song has no track ${track}`);
  return String(def.id);
};
const vocalSung = (s: Song) =>
  s.songStructure
    .map((x) => x.name)
    .filter((n) => {
      const bars = (s.arrangement as Record<string, { overrides?: Record<string, { bars?: { notes?: Record<string, unknown[]> }[] }> }>)[n]?.overrides?.Vocal?.bars ?? [];
      return bars.some((b) => Object.values(b.notes ?? {}).some((e) => e.length > 0));
    });

interface TrackOptions {
  tracks: Record<string, { family: string | null; soundId: string | null; editable: boolean }>;
  families: { family: string; label: string; sounds: { id: string; name: string }[] }[];
}

/** Cancels the job the check found new and waits until the page shows it ended. */
async function cancelNewJob(before: ProducerSnapshot, after: ProducerSnapshot, kind: string): Promise<void> {
  const known = new Set(before.jobs.map((j) => j.id));
  const job = after.jobs.find((j) => !known.has(j.id) && j.label.startsWith(`${kind}: `));
  if (!job) throw new Error(`No new ${kind} job to cancel`);
  await api('POST', `/api/tasks/${encodeURIComponent(job.id)}/cancel`, {});
  console.log(`[live] cancelled ${job.label} (${job.id})`);
  await until(`${kind} job ${job.id} ended`, (s) => {
    const j = s.jobs.find((x) => x.id === job.id);
    return j === undefined || j.state !== 'running' ? null : `${job.id} is ${j.state}`;
  });
}

describe('the click paths on the Studio (live)', () => {
  let track: string;
  let options: TrackOptions;

  beforeAll(async () => {
    const cfg = loadConfig();
    mkdirSync(cfg.outRoot, { recursive: true });
    outDir = mkdtempSync(join(cfg.outRoot, 'player-live-'));
    studio = await openStudio(cfg, { headless: true });
    // A copy of the demo song: a new project (an empty song of the same style), then the demo's song saved into it with
    // a title of its own inside the song, so the copy is a version of its own (songs are stored by their content).
    const demo = await api<{ song: Song; project: { title: string } }>('GET', `/api/projects/${DEMO_SONG}`);
    const stamp = new Date().toISOString();
    const empty = await api<{ id: string }>('POST', '/api/songs/empty', { genre: demo.song.genre, key: demo.song.key, bpm: demo.song.bpm, title: `Producer test ${stamp}` });
    const copy = await api<{ id: string; project: { projectId: string } }>('PUT', `/api/songs/${empty.id}`, { song: { ...demo.song, title: `Producer test ${stamp}` }, title: `Producer test ${stamp}` });
    console.log(`[live] copied ${demo.project.title} (${DEMO_SONG}) to project ${copy.project.projectId} (song ${copy.id})`);
    await installCursor(studio.page);
    await studio.openSong(copy.project.projectId);
    await studio.waitSettled(SETTLE_MS);
    const song = (await studio.snapshot()).song;
    options = await api<TrackOptions>('POST', '/api/tracks/options', { song });
    // A track whose sound and pattern can change: a pitched instrument (not the drums, not the vocal).
    const pick = Object.entries(options.tracks).find(([name, o]) => o.editable && o.family !== null && o.family !== 'drums' && name !== 'Vocal' && song.instrumentDefinitions.some((d) => d.name === name));
    if (!pick) throw new Error(`The demo song has no editable pitched track (tracks: ${Object.keys(options.tracks).join(', ')})`);
    track = pick[0];
    console.log(`[live] working on the track ${track} (${pick[1].family})`);
  });

  afterAll(async () => {
    console.log(`[live] ${events.length} step events (${events.filter((e) => e.kind === 'click').length} clicks, ${events.filter((e) => e.kind === 'type').length} typed fields)`);
    await studio?.close();
  });

  it('mute, unmute, solo and unsolo change the mixer only', async () => {
    for (const tool of ['mute_track', 'unmute_track', 'solo_track', 'unsolo_track']) {
      const args = { track };
      const before = await run(tool, args);
      await checked(tool, before, args);
    }
  });

  it('change_sound puts the sound on the track', async () => {
    const song = (await studio.snapshot()).song;
    const current = soundOf(song, track);
    const family = options.tracks[track]!.family!;
    const sound = options.families.find((f) => f.family === family)?.sounds.find((s) => s.id !== current);
    if (!sound) throw new Error(`No other ${family} sound to change ${track} to`);
    await run('change_sound', { track, soundId: sound.id, soundName: sound.name });
    await until('the new sound', (s) => (soundOf(s.song, track) === sound.id ? null : `${track} plays ${soundOf(s.song, track)}, not ${sound.id}`));
    console.log(`[live] change_sound: ${track} ${current} → ${sound.id} (${sound.name})`);
  });

  it('new_pattern writes new notes for the track', async () => {
    const args = { track };
    const before = await run('new_pattern', args);
    await checked('new_pattern', before, args);
  });

  let added: string;
  it('add_track adds one track of the kind in the named sections, remove_track takes it out', async () => {
    const song = (await studio.snapshot()).song;
    const family = options.families.find((f) => f.family !== 'drums' && f.family !== options.tracks[track]!.family)?.family;
    if (!family) throw new Error('No other kind of track to add');
    const sections = song.songStructure.slice(0, 2).map((s) => s.name);
    // A named sound, picked in the dialog's Sound list (its check is the dry run's song, in performTool: here the track,
    // its sound and its sections are checked).
    const sound = options.families.find((f) => f.family === family)?.sounds[1];
    if (!sound) throw new Error(`No second ${family} sound to pick`);
    const args = { family, sections, soundId: sound.id };
    const before = await run('add_track', args);
    const had = new Set(before.song.instrumentDefinitions.map((d) => d.name));
    const after = await until('the new track', (s) => (s.song.instrumentDefinitions.some((d) => !had.has(d.name)) ? null : 'no new track yet'));
    added = after.song.instrumentDefinitions.map((d) => d.name).find((n) => !had.has(n))!;
    expect(soundOf(after.song, added)).toBe(sound.id);
    const plays = after.song.songStructure.map((x) => x.name).filter((n) => {
      const sec = (after.song.arrangement as Record<string, { instruments?: Record<string, boolean>; overrides?: Record<string, unknown> }>)[n];
      return sec?.instruments?.[added] === true || sec?.overrides?.[added] !== undefined;
    });
    expect(plays).toEqual(sections);
    console.log(`[live] add_track: added ${added} (${family}, ${sound.name}) in ${sections.join(', ')}`);

    await run('remove_track', { track: added });
    await until('the track gone', (s) => (s.song.instrumentDefinitions.some((d) => d.name === added) ? `${added} is still there` : null));
  });

  it('save saves the edits (clicked before the autosave)', async () => {
    await run('new_pattern', { track });
    // No wait for the edit: Save shows once it is in, and the autosave comes 2 s later. The check's "before" is the
    // page as Save is clicked, so the song it compares is the edited one.
    // The page once the edit is in and not saved yet (the autosave is due: the Studio counts as settling, so `until`
    // cannot be used here).
    const deadline = Date.now() + 10_000;
    let before = await studio.snapshot();
    while (!before.unsaved) {
      if (Date.now() > deadline) throw new Error('The new pattern did not leave unsaved edits within 10 s');
      await new Promise((r) => setTimeout(r, 50));
      before = await studio.snapshot();
    }
    await performShown('save', CLICK_PATHS.save!.steps({}, before.song));
    await checked('save', before, {});
  });

  it('write_lyrics queues the job (then it is cancelled)', async () => {
    const song = (await studio.snapshot()).song;
    const sung = vocalSung(song);
    if (sung.length === 0) throw new Error('The demo copy has no sung sections');
    const kind = /^([A-Za-z]+?)\d*$/u.exec(sung[sung.length - 1]!)![1]!;
    const args = { sectionKinds: [kind], about: 'driving home alone after a long night' };
    const before = await run('write_lyrics', args);
    const after = await checked('write_lyrics', before, args);
    await cancelNewJob(before, after, 'writeLyrics');
  });

  it('sing queues the job (then it is cancelled)', async () => {
    const song = (await studio.snapshot()).song;
    const sung = vocalSung(song);
    const singers = await api<{ singers: { id: string; name: string }[] }>('GET', '/api/singers');
    const singer = singers.singers[0];
    if (!singer) throw new Error('The test brain has no singers');
    const args = { sections: [sung[0]!], singerId: singer.id };
    const before = await run('sing', args);
    const after = await checked('sing', before, args);
    await cancelNewJob(before, after, 'sing');
    console.log(`[live] sing: ${singer.name} on ${sung[0]}`);
  });

  it('new_song writes a song of the genre, key and tempo and opens it (the tempo slider moved by arrow keys)', async () => {
    const before = await studio.snapshot();
    const genre = before.song.genre === 'ballad' ? 'edm' : 'ballad';
    // Two bpm above the genre's own tempo: the slider is moved two steps.
    const args = { genre, key: 'Bbm', bpm: genreTempoRange(genre).defaultBpm + 2 };
    await run('new_song', args);
    const after = await checked('new_song', before, args, SETTLE_MS);
    console.log(`[live] new_song: opened ${after.songId} (${String(after.song.genre)}, ${after.song.key}, ${after.song.bpm} bpm) "${after.title}"`);
    // The cursor survives the route change.
    expect(await studio.page.evaluate(() => document.getElementById('__producer-cursor') !== null)).toBe(true);
  });

  it('new_song with a seed writes Nobody knows\' starting song: Dance, E flat, 128 bpm, seed-ieawq1', async () => {
    const before = await studio.snapshot();
    const args = { genre: 'edm', key: 'Eb', bpm: 128, seed: 'seed-ieawq1' };
    await run('new_song', args);
    const after = await checked('new_song', before, args, SETTLE_MS);
    expect(after.song.key).toBe('Eb');
    expect(after.song.bpm).toBe(128);
    expect(after.song.generator?.seed).toBe('seed-ieawq1');
    console.log(`[live] new_song: opened ${after.songId} (${String(after.song.genre)}, ${after.song.key}, ${after.song.bpm} bpm, seed ${String(after.song.generator?.seed)}) "${after.title}"`);
  });
  it("draw_notes draws two notes on Synths in a section of Nobody knows' starting song, delete_notes takes one out (Plan 2 Task 2)", async () => {
    const cfg = loadConfig();
    const brain = brainClient(cfg, await cookieOf(studio, cfg));
    const deps = { studio, brain, player: perform, now: () => Date.now(), log: (e: StepEvent) => events.push(e), failureDir: outDir };
    const song = (await studio.snapshot()).song;
    const track = 'Synths';
    const section = song.songStructure.map((x) => x.name).find((n) => (song.arrangement as Record<string, { instruments?: Record<string, boolean> }>)[n]?.instruments?.[track] === true);
    if (!section) throw new Error(`The song has no section with ${track}`);
    const part = partNotesOf(song, track, section);
    if (part.length === 0) throw new Error(`${track} plays nothing in ${section}`);
    // Two notes near the part's own (so they are on the roll), where no note of their pitch is.
    const midi = part[0]!.midi;
    const free = (m: number, d: number) => {
      for (let s = 0; s + d <= 16; s += 0.5) if (!part.some((n) => n.midi === m && n.start < s + d && s < n.start + n.duration)) return s;
      throw new Error(`No free place for ${m} in the first 4 bars of ${section}`);
    };
    // review round 1: the second note an octave above the part's highest (off the rows the roll first shows: the aim
    // scrolls the roll to it)
    const top = Math.max(...part.map((n) => n.midi)) + 12;
    const notes = [{ start: free(midi + 2, 0.5), duration: 0.5, midi: midi + 2 }, { start: free(top, 1), duration: 1, midi: top }];
    const args = { track, section, notes };
    console.log(`[live] draw_notes ${JSON.stringify(args)} (the part had ${part.length} notes)`);
    // performTool checks the page's song against the brain's dry run, exactly.
    const drawn = await performTool(deps, 'draw_notes', args);
    expect(drawn).toMatchObject({ kind: 'done' });
    const after = (await studio.snapshot()).song;
    const sortKey = (n: { start: number; midi: number }) => n.start * 1000 + n.midi;
    expect(partNotesOf(after, track, section).sort((a, b) => sortKey(a) - sortKey(b))).toEqual([...part, ...notes].sort((a, b) => sortKey(a) - sortKey(b)));
    // The roll with the notes drawn, for the report.
    await perform(studio, [{ do: 'rightClick', target: { label: 'clip', key: `${track}/${section}` } }, { do: 'click', target: { label: 'track-menu-open' } }, { do: 'waitFor', target: { label: 'piano-roll' } }], () => {}, 'draw_notes');
    const shot = join(outDir, 'synths-piano-roll.png');
    await studio.page.screenshot({ path: shot });
    console.log(`[live] the piano roll: ${shot}`);
    await perform(studio, [{ do: 'press', target: { label: 'clip-detail' }, key: 'Escape' }], () => {}, 'draw_notes');
    const deleted = await performTool(deps, 'delete_notes', { track, section, notes: [{ start: notes[0]!.start, midi: notes[0]!.midi }] });
    expect(deleted).toMatchObject({ kind: 'done' });
    expect(partNotesOf((await studio.snapshot()).song, track, section)).not.toContainEqual(notes[0]);
  });
  it("move_note drags a Synths note a semitone up, then moves it in time, in Nobody knows' starting song (Plan 2b Task 2)", async () => {
    const cfg = loadConfig();
    const brain = brainClient(cfg, await cookieOf(studio, cfg));
    const deps = { studio, brain, player: perform, now: () => Date.now(), log: (e: StepEvent) => events.push(e), failureDir: outDir };
    const song = (await studio.snapshot()).song;
    const track = 'Synths';
    const sections = song.songStructure.map((x) => x.name).filter((n) => (song.arrangement as Record<string, { instruments?: Record<string, boolean> }>)[n]?.instruments?.[track] === true);
    // a note with no note a semitone above it where it lies, and none of its pitch in the same place a bar later
    const clear = (part: readonly { start: number; duration: number; midi: number }[], n: { start: number; duration: number; midi: number }, start: number, midi: number) =>
      !part.some((o) => o !== n && o.midi === midi && o.start < start + n.duration && start < o.start + o.duration);
    const found = sections.flatMap((section) => {
      const part = partNotesOf(song, track, section);
      const beats = song.songStructure.find((x) => x.name === section)!.bars.length * 4;
      // the click path refuses twins (two notes at one start and pitch) and a note under another at its pitch
      const pressable = (n: (typeof part)[number]) =>
        !part.some((o) => o !== n && o.midi === n.midi && (Math.abs(o.start - n.start) < 1e-9 || (o.start <= n.start + n.duration / 2 && n.start + n.duration / 2 < o.start + o.duration)));
      return part
        .filter((n) => pressable(n) && clear(part, n, n.start, n.midi + 1) && n.start + 4 + n.duration <= beats && clear(part, n, n.start + 4, n.midi + 1))
        .map((n) => ({ section, note: n }));
    })[0];
    if (!found) throw new Error(`No ${track} note in ${sections.join(', ')} can move a semitone up and a bar later`);
    const { section, note } = found;
    const up = { track, section, from: { start: note.start, midi: note.midi }, to: { start: note.start, duration: note.duration, midi: note.midi + 1 } };
    console.log(`[live] move_note ${JSON.stringify(up)}: ${CLICK_PATHS.move_note!.steps(up, song).map((x) => x.do).join(', ')}`);
    // performTool checks the page's song against the brain's dry run, exactly.
    expect(await performTool(deps, 'move_note', up)).toMatchObject({ kind: 'done' });
    expect(partNotesOf((await studio.snapshot()).song, track, section)).toContainEqual(up.to);
    const later = { track, section, from: { start: note.start, midi: note.midi + 1 }, to: { start: note.start + 4, duration: note.duration, midi: note.midi + 1 } };
    console.log(`[live] move_note ${JSON.stringify(later)}: ${CLICK_PATHS.move_note!.steps(later, (await studio.snapshot()).song).map((x) => x.do).join(', ')}`);
    expect(await performTool(deps, 'move_note', later)).toMatchObject({ kind: 'done' });
    const after = partNotesOf((await studio.snapshot()).song, track, section);
    expect(after).toContainEqual(later.to);
    expect(after).not.toContainEqual(up.to);
  });
  it('move_note through the typed fields (pitch and start changed together), then back again: the song is as before (final review I4)', async () => {
    const cfg = loadConfig();
    const brain = brainClient(cfg, await cookieOf(studio, cfg));
    const deps = { studio, brain, player: perform, now: () => Date.now(), log: (e: StepEvent) => events.push(e), failureDir: outDir };
    const before = (await studio.snapshot()).song;
    const track = 'Synths';
    // only sections whose part is already written out note by note (the earlier cases drew and moved notes there), so a
    // failure points at the click path, not at a generated pattern being written out by the first edit
    const sections = before.songStructure
      .map((x) => x.name)
      .filter((n) => {
        const payload = (before.arrangement as Record<string, { instruments?: Record<string, boolean>; overrides?: Record<string, { bars?: readonly unknown[] }> }>)[n];
        return payload?.instruments?.[track] === true && (payload.overrides?.[track]?.bars?.length ?? 0) > 0;
      });
    if (sections.length === 0) throw new Error(`No section has its ${track} part written out note by note (the draw_notes and move_note cases before this one write one out)`);
    const clear = (part: readonly { start: number; duration: number; midi: number }[], n: { start: number; duration: number; midi: number }, start: number, midi: number) =>
      !part.some((o) => o !== n && o.midi === midi && o.start < start + n.duration && start < o.start + o.duration);
    // a note that can go a semitone up and a bar later, and whose new place can be pressed to come back
    const found = sections.flatMap((section) => {
      const part = partNotesOf(before, track, section);
      const beats = before.songStructure.find((x) => x.name === section)!.bars.length * 4;
      const pressable = (n: (typeof part)[number]) =>
        !part.some((o) => o !== n && o.midi === n.midi && (Math.abs(o.start - n.start) < 1e-9 || (o.start <= n.start + n.duration / 2 && n.start + n.duration / 2 < o.start + o.duration)));
      return part.filter((n) => pressable(n) && n.start + 4 + n.duration <= beats && clear(part, n, n.start + 4, n.midi + 1) && !part.some((o) => o !== n && o.midi === n.midi + 1 && Math.abs(o.start - (n.start + 4)) < 1e-9)).map((n) => ({ section, note: n }));
    })[0];
    if (!found) throw new Error(`No ${track} note in ${sections.join(', ')} can move a semitone up and a bar later`);
    const { section, note } = found;
    const away = { track, section, from: { start: note.start, midi: note.midi }, to: { start: note.start + 4, duration: note.duration, midi: note.midi + 1 } };
    const steps = CLICK_PATHS.move_note!.steps(away, before).map((x) => x.do);
    console.log(`[live] move_note ${JSON.stringify(away)}: ${steps.join(', ')}`);
    // pitch and start together cannot be one drag: the note's fields are typed
    expect(steps).toContain('type');
    expect(steps).not.toContain('dragInRoll');
    expect(await performTool(deps, 'move_note', away)).toMatchObject({ kind: 'done' });
    const moved = partNotesOf((await studio.snapshot()).song, track, section);
    expect(moved).toContainEqual(away.to);
    expect(moved).not.toContainEqual(note);
    const back = { track, section, from: { start: away.to.start, midi: away.to.midi }, to: { start: note.start, duration: note.duration, midi: note.midi } };
    console.log(`[live] move_note ${JSON.stringify(back)}: ${CLICK_PATHS.move_note!.steps(back, (await studio.snapshot()).song).map((x) => x.do).join(', ')}`);
    expect(await performTool(deps, 'move_note', back)).toMatchObject({ kind: 'done' });
    // away and back: nothing in the song differs from before
    expect(diffSongs((await studio.snapshot()).song, before)).toEqual([]);
  });
  it('draw_notes on Synths 2 where it has no clip: Draw notes here opens an empty roll, the first note makes the clip (review round 1)', async () => {
    const cfg = loadConfig();
    const brain = brainClient(cfg, await cookieOf(studio, cfg));
    const deps = { studio, brain, player: perform, now: () => Date.now(), log: (e: StepEvent) => events.push(e), failureDir: outDir };
    const song = (await studio.snapshot()).song;
    const track = 'Synths 2';
    if (!song.instrumentDefinitions.some((d) => d.name === track)) throw new Error(`The song has no ${track}`);
    const section = song.songStructure.map((x) => x.name).find((n) => (song.arrangement as Record<string, { instruments?: Record<string, boolean> }>)[n]?.instruments?.[track] !== true);
    if (!section) throw new Error(`${track} plays in every section`);
    const notes = [{ start: 0, duration: 1, midi: 72 }, { start: 2, duration: 0.5, midi: 76 }];
    console.log(`[live] draw_notes on ${track} in ${section}, where it has no clip: ${JSON.stringify(notes)}`);
    const drawn = await performTool(deps, 'draw_notes', { track, section, notes });
    expect(drawn).toMatchObject({ kind: 'done' });
    const after = (await studio.snapshot()).song;
    expect((after.arrangement as Record<string, { instruments: Record<string, boolean> }>)[section]!.instruments[track]).toBe(true);
    expect(partNotesOf(after, track, section)).toEqual(notes);
    await perform(studio, [{ do: 'rightClick', target: { label: 'clip', key: `${track}/${section}` } }, { do: 'click', target: { label: 'track-menu-open' } }, { do: 'waitFor', target: { label: 'piano-roll' } }], () => {}, 'draw_notes');
    const shot = join(outDir, 'synths2-drawn-here.png');
    await studio.page.screenshot({ path: shot });
    console.log(`[live] the new clip's roll: ${shot}`);
    await perform(studio, [{ do: 'press', target: { label: 'clip-detail' }, key: 'Escape' }], () => {}, 'draw_notes');
  });
  it("copy_part copies Synths 2 from bridge2 into bridge1 of Nobody knows' starting song (Plan 2 Task 3)", async () => {
    const cfg = loadConfig();
    const brain = brainClient(cfg, await cookieOf(studio, cfg));
    const deps = { studio, brain, player: perform, now: () => Date.now(), log: (e: StepEvent) => events.push(e), failureDir: outDir };
    const song = (await studio.snapshot()).song;
    const track = 'Synths 2';
    const plays = (s: Song, section: string) => (s.arrangement as Record<string, { instruments?: Record<string, boolean> }>)[section]?.instruments?.[track] === true;
    const bars = (section: string) => {
      const seg = song.songStructure.find((x) => x.name === section);
      if (!seg) throw new Error(`The song has no ${section} (sections: ${song.songStructure.map((x) => x.name).join(', ')})`);
      return seg.bars.length;
    };
    if (!plays(song, 'bridge2')) throw new Error(`${track} does not play in bridge2`);
    const n = Math.min(bars('bridge2'), bars('bridge1'));
    console.log(`[live] copy_part ${track} bridge2 (${bars('bridge2')} bars) -> bridge1 (${bars('bridge1')} bars, ${track} ${plays(song, 'bridge1') ? 'playing' : 'silent'})`);
    // performTool checks the page's song against the brain's dry run, exactly.
    const copied = await performTool(deps, 'copy_part', { track, from: 'bridge2', to: ['bridge1'] });
    expect(copied).toMatchObject({ kind: 'done' });
    const after = (await studio.snapshot()).song;
    expect(plays(after, 'bridge1')).toBe(true);
    expect(partNotesOf(after, track, 'bridge1')).toEqual(
      partNotesOf(song, track, 'bridge2')
        .filter((x) => x.start < n * 4)
        .map((x) => ({ ...x, duration: Math.min(x.duration, n * 4 - x.start) })),
    );
    await perform(studio, [{ do: 'rightClick', target: { label: 'clip', key: `${track}/bridge1` } }, { do: 'click', target: { label: 'track-menu-open' } }, { do: 'waitFor', target: { label: 'piano-roll' } }], () => {}, 'copy_part');
    const shot = join(outDir, 'synths2-copied-bridge1.png');
    await studio.page.screenshot({ path: shot });
    console.log(`[live] bridge1's copied roll: ${shot}`);
    await perform(studio, [{ do: 'press', target: { label: 'clip-detail' }, key: 'Escape' }], () => {}, 'copy_part');
  });
  it("set_roll gives chorus2 the approved song's roll pattern and rise, preChorus1 both its snares and bridge2's mid roll its 2 bars (Plan 2 Task 4)", async () => {
    const cfg = loadConfig();
    const brain = brainClient(cfg, await cookieOf(studio, cfg));
    const deps = { studio, brain, player: perform, now: () => Date.now(), log: (e: StepEvent) => events.push(e), failureDir: outDir };
    // The approved Nobody knows rolls (packages/arrangement/test/fixtures/nobody-knows-rolls.json, from songs.canonical).
    type Roll = { atBar?: number; lengthInBars: number; pattern: { snareDrum1: string; snareDrum2?: string }; rise: { fromVelocity: number; semitones: number; toVelocity: number }; soundId: string; soundId2: string };
    const final = (JSON.parse(readFileSync(new URL('../../../packages/arrangement/test/fixtures/nobody-knows-rolls.json', import.meta.url), 'utf8')) as { finalRolls: Record<string, Roll> }).finalRolls;
    const rollIn = (s: Song, section: string, atBar?: number) => snareRollAt(s, section, atBar);
    const song = (await studio.snapshot()).song;
    console.log(`[live] set_roll: chorus2 has ${JSON.stringify({ ...rollIn(song, 'chorus2'), pattern: undefined })}`);
    const chorus2 = await performTool(deps, 'set_roll', { section: 'chorus2', pattern: final.chorus2!.pattern, rise: final.chorus2!.rise });
    expect(chorus2).toMatchObject({ kind: 'done' });
    let after = (await studio.snapshot()).song;
    expect(rollIn(after, 'chorus2').pattern).toEqual(final.chorus2!.pattern);
    expect(rollIn(after, 'chorus2').rise).toEqual(final.chorus2!.rise);
    const pre = await performTool(deps, 'set_roll', { section: 'preChorus1', soundId: final.preChorus1!.soundId, soundId2: final.preChorus1!.soundId2 });
    expect(pre).toMatchObject({ kind: 'done' });
    after = (await studio.snapshot()).song;
    expect(rollIn(after, 'preChorus1')).toMatchObject({ soundId: final.preChorus1!.soundId, soundId2: final.preChorus1!.soundId2, pattern: rollIn(song, 'preChorus1').pattern });
    const b = final.bridge2!;
    const mid = await performTool(deps, 'set_roll', { section: 'bridge2', atBar: 9, lengthInBars: 2, stepsPerBar: 32, pattern: b.pattern, rise: b.rise, soundId: b.soundId, soundId2: b.soundId2 });
    expect(mid).toMatchObject({ kind: 'done' });
    after = (await studio.snapshot()).song;
    expect((after.arrangement.bridge2!.transitions as Record<string, unknown>)['edmSnareDrumRoll']).toEqual(b);
    // The Roll panel with chorus2's new roll, for the report.
    await perform(studio, [{ do: 'rightClick', target: { label: 'section', key: 'chorus2' } }, { do: 'click', target: { label: 'section-transitions' } }, { do: 'click', target: { label: 'transition-roll-edit', key: 'edmSnareDrumRoll' } }, { do: 'waitFor', target: { label: 'roll-apply' } }], () => {}, 'set_roll');
    const shot = join(outDir, 'roll-panel-chorus2.png');
    await studio.page.screenshot({ path: shot });
    console.log(`[live] the Roll panel: ${shot}`);
    await perform(studio, [{ do: 'click', target: { label: 'transitions-done' } }], () => {}, 'set_roll');
  });

  it("Nobody knows' vocals and Vocal chops brought in by clicks after Write melody and the six New melody clicks, and the verse drum edit in bars 2, 4 and 6 (Plan 2 Task 5)", async () => {
    const cfg = loadConfig();
    const brain = brainClient(cfg, await cookieOf(studio, cfg));
    const deps = { studio, brain, player: perform, now: () => Date.now(), log: (e: StepEvent) => events.push(e), failureDir: outDir };
    // The approved song, trimmed (apps/brain/test/fixtures/nobody-knows-final.json, from songs.canonical of project
    // bedec9e1c9f98954, the demo account's "Nobody knows" in the copied songs database).
    const final = JSON.parse(readFileSync(new URL('../../brain/test/fixtures/nobody-knows-final.json', import.meta.url), 'utf8')) as Song;
    const NOBODY_KNOWS = 'bedec9e1c9f98954';
    const step = async (tool: string, args: unknown) => {
      const t0 = Date.now();
      const out = await performTool(deps, tool, args);
      console.log(`[live] ${tool} ${JSON.stringify(args).slice(0, 120)}: ${out.kind} in ${Date.now() - t0} ms`);
      expect(out).toMatchObject({ kind: 'done' });
    };
    // A new seed-ieawq1 Dance song (as the new_song test opens it: the page loads a new song).
    const opened = await studio.snapshot();
    const args = { genre: 'edm', key: 'Eb', bpm: 128, seed: 'seed-ieawq1' };
    await run('new_song', args);
    await checked('new_song', opened, args, SETTLE_MS);
    await step('write_melody', {});
    // The finished song's melody variants: verse 3, preChorus 2, chorus 1.
    const variants = (final.generator!.params as { params: { melodyVariants: Record<string, number> } }).params.melodyVariants;
    for (const [kind, section] of [['verse', 'verse1'], ['preChorus', 'preChorus1'], ['chorus', 'chorus1']] as const) {
      for (let i = 0; i < variants[kind]!; i++) await step('new_melody', { section });
    }
    await step('bring_in_from_song', { project: NOBODY_KNOWS, vocals: true, userAudio: ['Vocal chops'] });
    let after = (await studio.snapshot()).song;
    for (const name of Object.keys(final.arrangement)) {
      for (const lane of ['Vocal', 'Backing vocals 1', 'Backing vocals 2']) expect(after.arrangement[name]?.overrides?.[lane], `${name} ${lane}`).toEqual(final.arrangement[name]?.overrides?.[lane]);
    }
    const takes = final.aiArtifacts.filter((a) => a.kind === 'soulx-vocal');
    expect(takes.filter((t) => isTakeFresh(after, t)).length).toBe(10);
    expect(after.aiArtifacts.filter((a) => a.kind === 'user-audio')).toEqual(final.aiArtifacts.filter((a) => a.kind === 'user-audio' && a.attachedTo.scope === 'track' && a.attachedTo.instrument === 'Vocal chops'));
    // The owner's verse edit: a kick on beat 4, the clap off on the three 16ths after it, in bars 2, 4 and 6 only.
    const sung = after;
    await step('set_drum_hits', { sections: ['verse1', 'verse2'], drum: 'bassDrum1', steps: [24], on: true, bars: [2, 4, 6] });
    await step('set_drum_hits', { sections: ['verse1', 'verse2'], drum: 'clap', steps: [26, 28, 30], on: false, bars: [2, 4, 6] });
    after = (await studio.snapshot()).song;
    const before8 = (s: Song, v: string) => s.arrangement[v]!.overrides!.Drums!.bars![7];
    for (const v of ['verse1', 'verse2']) expect(before8(after, v)).toEqual(before8(sung, v));
    await perform(studio, [{ do: 'rightClick', target: { label: 'clip', key: 'Drums/verse1' } }, { do: 'click', target: { label: 'track-menu-open' } }, { do: 'select', target: { label: 'drum-bar' }, value: '2' }], () => {}, 'set_drum_hits');
    const shot = join(outDir, 'verse1-drums-bar2.png');
    await studio.page.screenshot({ path: shot });
    console.log(`[live] verse1's drum grid, bar 2: ${shot}`);
    await perform(studio, [{ do: 'press', target: { label: 'clip-detail' }, key: 'Escape' }], () => {}, 'set_drum_hits');
  });
});

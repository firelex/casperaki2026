// The ACE layer task (docs/superpowers/specs/2026-11-25-ace-layer-design.md) against a fake ace service: the render is
// handed to the service with the song's caption, bpm and key; the part comes back cut into one stored clip per covered
// section (with a selection: silent outside the selected bars); the service's steps sit between the brain's own.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { applyAceLayer, freshGenerateParams, orchestrate } from '@casperaki/arrangement';
import { ACE_ADLIB_VOICES, finalChoruses, rapLineCount, vocalTakeFingerprint, type Song } from '@casperaki/song-schema';


import { LEAD_TAKE_LUFS } from '../src/sing/singTask.js';
import { ACE_LAYER_LUFS, layerLufs, RAP_TAIL_SEC, RAP_TAKES, aceCaption, aceLyrics, AceLayerOptionsSchema, coveredSections, keyScale, runAceLayer, sectionKind, type AceLayerOptions } from '../src/ace/aceLayerTask.js';
import { integratedLoudness } from '../src/audio/loudness.js';
import type { ServiceResult, VocalsClient } from '../src/sing/vocalsClient.js';
import type { TaskJobs, TaskStep } from '../src/store.js';
import { toneWav } from './fakeVocalsService.js';

const SONG = orchestrate({ genre: 'brightPop', key: 'Am', bpm: 120, seed: 'ace-layer' });
const SEC_PER_BAR = 2; // 4 beats at 120 bpm
const songSeconds = SONG.songStructure.reduce((n, s) => n + s.bars.length, 0) * SEC_PER_BAR;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ace-layer-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A fake ace service: one job that reports a "lego" step, then returns a tone as long as the song. */
function fakeClient() {
  const submitted: Record<string, unknown>[] = [];
  const client = {
    submit: async (params: Record<string, unknown>) => {
      submitted.push(params);
      return 'job1';
    },
    result: async (): Promise<ServiceResult> => ({
      state: 'done',
      error: null,
      steps: [{ id: 'lego', label: 'Play the guitar part over the song', state: 'done', started: 1_700_000_000, finished: 1_700_000_003, text: '3 s', numbers: {}, files: [] }],
    }) as ServiceResult,
    file: async () => toneWav(songSeconds),
    cancel: async () => true,
  };
  return { client: client as unknown as VocalsClient, submitted };
}

async function run(options: AceLayerOptions, extra: Partial<Parameters<typeof runAceLayer>[0]> = {}) {
  const { client, submitted } = fakeClient();
  const render = join(dir, 'render.wav');
  writeFileSync(render, toneWav(songSeconds));
  let steps: TaskStep[] = [];
  let jobs: TaskJobs | null = null;
  const result = await runAceLayer({
    taskId: 't1',
    input: SONG,
    options,
    client,
    filesDir: join(dir, 'files', 't1'),
    takesDir: join(dir, 'takes'),
    ffmpegBin: 'ffmpeg',
    pollMs: 1,
    signal: new AbortController().signal,
    jobs: null,
    setJobs: (j) => (jobs = j),
    setSteps: (s) => (steps = s),
    now: () => new Date().toISOString(),
    renderWav: async () => render,
    ...extra,
  });
  return { result, submitted, steps, jobs };
}

const seconds = (path: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path]).toString());
/** The loudest sample of a stretch of an OGG clip, in dB (-Infinity = silent). */
const peakDb = (path: string, from: number, to: number) => {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(from), '-t', String(to - from), '-i', path, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = /max_volume: (-?[\d.]+|-inf) dB/u.exec(r.stderr);
  if (!m) throw new Error(`no max_volume in ffmpeg's output: ${r.stderr}`);
  return m[1] === '-inf' ? -Infinity : Number(m[1]);
};

describe('the ACE layer task', () => {
  it('asks the service for the part with the caption, bpm and key, and stores one clip per section', async () => {
    const options: AceLayerOptions = { instrument: 'guitar', words: 'bright, funky', seed: 5 };
    const { result, submitted, steps, jobs } = await run(options);
    expect(submitted).toEqual([
      { src_wav: join(dir, 'render.wav'), track: 'guitar', caption: aceCaption(SONG, options), bpm: 120, key_scale: 'A minor', seed: 5, beats_per_bar: 4, time_signature: '4/4' },
    ]);
    expect(aceCaption(SONG, options)).toMatch(/bright, funky, 120 bpm, A minor$/u);
    expect(jobs).toEqual({ ace: 'job1' });
    expect(steps.map((s) => [s.id.replace(/^ace\./u, ''), s.state])).toEqual([
      ['render', 'done'],
      ['lego', 'done'],
      ['clips', 'done'],
    ]);
    expect(result.track).toBe('AI Acoustic Guitar');
    expect(result.takes.map((t) => t.segment)).toEqual(SONG.songStructure.map((s) => s.name));
    for (const [i, t] of result.takes.entries()) {
      const path = join(dir, 'takes', `${t.sha256}.ogg`);
      expect(existsSync(path)).toBe(true);
      expect(t.durationSeconds).toBe(SONG.songStructure[i]!.bars.length * SEC_PER_BAR);
      expect(seconds(path)).toBeCloseTo(t.durationSeconds, 1);
      expect(t.fingerprint).toBe(vocalTakeFingerprint(SONG, t.segment, 'AI Acoustic Guitar'));
    }
    expect(existsSync(join(dir, 'files', 't1', 'ace', 'layer.wav'))).toBe(true);
    // Levelled to the library's -24 LUFS (the fake part is a tone at about -23 LUFS, the same in every section).
    const clip = join(dir, 'takes', `${result.takes[0]!.sha256}.ogg`);
    expect(await integratedLoudness('ffmpeg', clip)).toBeCloseTo(ACE_LAYER_LUFS, 0);
    expect(steps.find((s) => s.id === 'clips')!.numbers!['gainDb']).toBeCloseTo(ACE_LAYER_LUFS - (await integratedLoudness('ffmpeg', join(dir, 'files', 't1', 'ace', 'layer.wav'))), 1);
    // The result goes into the song.
    const song = applyAceLayer(SONG, result);
    expect(song.aiArtifacts.filter((a) => a.kind === 'ace-step-conditioned')).toHaveLength(SONG.songStructure.length);
  });

  it('with a selection: only the sections it touches, silent outside the selected bars', async () => {
    const second = coveredSections(SONG, undefined)[1]!;
    // From the middle of the second section to its end.
    const startBar = second.startBar + second.bars / 2;
    const range = { startBar, endBar: second.startBar + second.bars };
    const { result } = await run({ instrument: 'strings', range, seed: 1 });
    expect(result.takes.map((t) => t.segment)).toEqual([second.name]);
    const path = join(dir, 'takes', `${result.takes[0]!.sha256}.ogg`);
    expect(seconds(path)).toBeCloseTo(second.bars * SEC_PER_BAR, 1);
    const half = (second.bars / 2) * SEC_PER_BAR;
    expect(peakDb(path, 0.1, half - 0.1)).toBeLessThan(-80);
    expect(peakDb(path, half + 0.1, 2 * half - 0.1)).toBeGreaterThan(-30);
  });

  it('with section kinds: clips only in sections of those kinds (ACE still plays the whole song)', async () => {
    const choruses = SONG.songStructure.filter((s) => sectionKind(s.name) === 'chorus').map((s) => s.name);
    expect(choruses.length).toBeGreaterThan(0);
    const { result, submitted } = await run({ instrument: 'brass', sectionKinds: ['chorus'], seed: 2 });
    expect(result.takes.map((t) => t.segment)).toEqual(choruses);
    expect(submitted).toHaveLength(1);
    expect(() => coveredSections(SONG, undefined, ['solo'])).toThrow(/no section of the kind "solo"/u);
    expect(sectionKind('preChorus2')).toBe('preChorus');
  });

  it('ad-libs: sung on the chosen voice with the words under every chorus, kept only in the final chorus(es)', async () => {
    const names = SONG.songStructure.map((s) => s.name);
    const finals = finalChoruses(names);
    expect(finals.length).toBeGreaterThan(0);
    const { result, submitted } = await run({ instrument: 'adlibs', lyrics: '(oh yeah)\n(hey!)', voice: 'backing_vocals', sections: finals, seed: 4 });
    expect(submitted[0]).toMatchObject({ track: 'backing_vocals', lyrics: aceLyrics(SONG, '(oh yeah)\n(hey!)') });
    const lyrics = String(submitted[0]!['lyrics']);
    expect(lyrics.split('\n\n')).toHaveLength(names.length);
    expect(lyrics.match(/\[Chorus\]\n\(oh yeah\)\n\(hey!\)/gu)?.length).toBe(names.filter((n) => sectionKind(n) === 'chorus').length);
    expect(result.track).toBe('AI Ad-libs');
    expect(result.takes.map((t) => t.segment)).toEqual(finals);
  });

  // Owner 2026-12-05: "For add AI track, can we just give ACE the harmonies and the drum track so it doesn't get
  // distracted by the rest? Or make this an option at least."
  it('hearing only the chords and drums: ACE gets the drums, bass and chord parts, no vocals, leads or effects', async () => {
    const sung = applyAceLayer(SONG, { track: 'ACE Guitar', instrument: 'guitar', caption: 'guitar', seed: 1, takes: [{ segment: SONG.songStructure[0]!.name, sha256: 'a'.repeat(64) as never, durationSeconds: 8, fingerprint: vocalTakeFingerprint(SONG, SONG.songStructure[0]!.name, 'ACE Guitar') as never }] });
    const rendered: Song[] = [];
    await run({ instrument: 'guitar', hears: 'chordsAndDrums', seed: 5 }, { input: sung, renderWav: async (song: Song) => (rendered.push(song), join(dir, 'render.wav')) });
    const [heard] = rendered as [Song];
    expect(heard.aiArtifacts).toEqual([]);
    const kept = new Set(['Drums', 'Bass', 'Pad', 'Keys', 'Guitar', 'PopStrings']);
    let on = 0;
    let off = 0;
    for (const sec of SONG.songStructure) {
      const before = SONG.arrangement[sec.name]!;
      const after = heard.arrangement[sec.name]!;
      for (const [lane, was] of Object.entries(before.instruments as Record<string, boolean>)) {
        const base = lane.replace(/\s+\d+$/u, '');
        expect((after.instruments as Record<string, boolean>)[lane], `${sec.name} ${lane}`).toBe(was && kept.has(base));
        if (was && kept.has(base)) on++;
        if (was && !kept.has(base)) off++;
      }
      for (const tag of Object.keys(after.transitions as Record<string, unknown>)) expect(tag).toMatch(/^(edmSnareDrumRoll|cymbalsCrashHit|percussionBreaksFills)$/);
    }
    expect(on).toBeGreaterThan(0);
    expect(off).toBeGreaterThan(0);
  });

  it('hearing the whole song (or not saying): ACE gets the song as it is', async () => {
    for (const hears of ['song', undefined] as const) {
      const rendered: Song[] = [];
      await run({ instrument: 'guitar', ...(hears ? { hears } : {}), seed: 5 }, { renderWav: async (song: Song) => (rendered.push(song), join(dir, 'render.wav')) });
      expect(rendered).toEqual([SONG]);
    }
  });

  it('hearing ticked tracks: only those play, their takes kept, drum fills with the drums, risers only when ticked (owner 2026-12-13)', async () => {
    const seg = SONG.songStructure[0]!.name;
    const sung = applyAceLayer(SONG, { track: 'ACE Guitar', instrument: 'guitar', caption: 'guitar', seed: 1, takes: [{ segment: seg, sha256: 'a'.repeat(64) as never, durationSeconds: 8, fingerprint: vocalTakeFingerprint(SONG, seg, 'ACE Guitar') as never }] });
    const rendered: Song[] = [];
    const render = { input: sung, renderWav: async (song: Song) => (rendered.push(song), join(dir, 'render.wav')) };
    await run({ instrument: 'guitar', hearsTracks: ['Drums', 'ACE Guitar'], seed: 5 }, render);
    const [heard] = rendered as [Song];
    expect(heard.aiArtifacts.map((a) => a.attachedTo.scope === 'segment' && a.attachedTo.instrument)).toEqual(['ACE Guitar']);
    let drums = 0;
    for (const sec of SONG.songStructure) {
      const before = SONG.arrangement[sec.name]!;
      const after = heard.arrangement[sec.name]!;
      for (const [lane, was] of Object.entries(before.instruments as Record<string, boolean>)) {
        expect((after.instruments as Record<string, boolean>)[lane], `${sec.name} ${lane}`).toBe(was && lane === 'Drums');
        if (was && lane === 'Drums') drums++;
      }
      for (const tag of Object.keys(after.transitions as Record<string, unknown>)) expect(tag).toMatch(/^(edmSnareDrumRoll|cymbalsCrashHit|percussionBreaksFills)$/);
    }
    expect(drums).toBeGreaterThan(0);
    rendered.length = 0;
    await run({ instrument: 'guitar', hearsTracks: ['Bass', 'Risers and impacts'], seed: 5 }, render);
    const risers = rendered[0]!;
    expect(risers.aiArtifacts).toEqual([]);
    const tags = SONG.songStructure.flatMap((sec) => Object.keys(risers.arrangement[sec.name]!.transitions as Record<string, unknown>));
    expect(tags.some((t) => !/^(edmSnareDrumRoll|cymbalsCrashHit|percussionBreaksFills)$/u.test(t))).toBe(true);
    expect(tags.every((t) => !/^(edmSnareDrumRoll|cymbalsCrashHit|percussionBreaksFills)$/u.test(t))).toBe(true);
    await expect(run({ instrument: 'guitar', hearsTracks: ['Banjo'], seed: 5 }, render)).rejects.toThrow(/no track "Banjo"/u);
    expect(AceLayerOptionsSchema.safeParse({ instrument: 'guitar', hears: 'song', hearsTracks: ['Drums'], seed: 1 }).success).toBe(false);
  });

  it('rap and ad-libs choose what they hear themselves', () => {
    expect(AceLayerOptionsSchema.safeParse({ instrument: 'guitar', hears: 'chordsAndDrums', seed: 1 }).success).toBe(true);
    expect(AceLayerOptionsSchema.safeParse({ instrument: 'adlibs', lyrics: 'la', voice: ACE_ADLIB_VOICES[0], hears: 'song', seed: 1 }).success).toBe(false);
  });

  it('only ad-libs take words and a voice, and ad-libs need both', () => {
    expect(AceLayerOptionsSchema.safeParse({ instrument: 'guitar', lyrics: 'la', seed: 1 }).success).toBe(false);
    expect(AceLayerOptionsSchema.safeParse({ instrument: 'adlibs', lyrics: 'la', seed: 1 }).success).toBe(false);
    expect(AceLayerOptionsSchema.safeParse({ instrument: 'adlibs', voice: 'vocals', seed: 1 }).success).toBe(false);
    expect(AceLayerOptionsSchema.safeParse({ instrument: 'adlibs', lyrics: 'la', voice: 'vocals', seed: 1 }).success).toBe(true);
  });

  it('refuses a selection outside the song and a key ACE does not know', () => {
    expect(() => coveredSections(SONG, { startBar: 10_000, endBar: 10_004 })).toThrow(/outside the song/u);
    expect(() => keyScale('H')).toThrow(/not a key ACE understands/u);
    expect(keyScale('F#m')).toBe('F# minor');
  });
});

describe('rap (ACE layer)', () => {
  const verses = SONG.songStructure.filter((s) => sectionKind(s.name) === 'verse').map((s) => s.name);
  const startOf = (name: string) => {
    let bar = 0;
    for (const s of SONG.songStructure) {
      if (s.name === name) return { start: bar * SEC_PER_BAR, end: (bar + s.bars.length) * SEC_PER_BAR, bars: s.bars.length };
      bar += s.bars.length;
    }
    throw new Error(name);
  };

  it('raps the words of every section (from the song), per section, several takes each, on "Rap"', async () => {
    expect(verses.length).toBeGreaterThan(1);
    const [v1, v2] = verses as [string, string];
    const options: AceLayerOptions = { instrument: 'rap', words: 'female rap vocals', sections: [v1, v2], rapWords: { [v1]: ' one \n\n two ', [v2]: 'three\nfour' }, seed: 9 };
    // the song is rendered for ACE without its takes (no singing, no earlier rap): drums, bass and chords
    const rendered: Song[] = [];
    const sung = applyAceLayer(SONG, { track: 'ACE Guitar', instrument: 'guitar', caption: 'guitar', seed: 1, takes: [{ segment: v1, sha256: 'a'.repeat(64) as never, durationSeconds: 8, fingerprint: vocalTakeFingerprint(SONG, v1, 'ACE Guitar') as never }] });
    const { result, submitted, steps } = await run(options, { input: sung, renderWav: async (song: Song) => (rendered.push(song), join(dir, 'render.wav')) });
    expect(rendered.map((r) => r.aiArtifacts)).toEqual([[]]);
    expect(submitted).toHaveLength(1);
    const sent = submitted[0]!;
    expect(sent).toMatchObject({ track: 'vocals', takes: RAP_TAKES, seed: 9 });
    expect(sent).not.toHaveProperty('lyrics');
    expect(sent['caption']).toBe(
      `hip-hop, rap, female rap vocals, fast high-energy rap, aggressive punchy delivery, rapid-fire spoken word flow on the beat, punchy drums, no singing, no sung melody, ${SONG.bpm} bpm`,
    );
    expect(sent).not.toHaveProperty('lego_caption');
    // Each section raps on past its end, RAP_TAIL_SEC into the next one, unless that one is rapped too (owner
    // 2026-11-28: "The rap got cut off (last word) because it reached into the chorus"); the song's end bounds it.
    const order = SONG.songStructure.map((x) => x.name);
    const songEnd = startOf(order.at(-1)!).end;
    const endOf = (name: string) => (options.sections!.includes(order[order.indexOf(name) + 1]!) ? startOf(name).end : Math.min(songEnd, startOf(name).end + RAP_TAIL_SEC));
    expect(sent['sections']).toEqual([
      { name: v1, start: startOf(v1).start, end: endOf(v1), lyrics: 'one\ntwo' },
      { name: v2, start: startOf(v2).start, end: endOf(v2), lyrics: 'three\nfour' },
    ]);
    expect(steps.map((s) => s.id)).not.toContain('words');
    expect(result.track).toBe('Rap');
    expect(result.rapLyrics).toEqual({ [v1]: ['one', 'two'], [v2]: ['three', 'four'] });
    expect(result.takes.map((t) => t.segment)).toEqual([v1, v2]);
    // and the clip keeps that tail
    expect(result.takes.map((t) => t.durationSeconds)).toEqual([v1, v2].map((n) => endOf(n) - startOf(n).start));
    // A lead voice: stored as loud as a sung lead (owner 2026-11-28: "He sounds a bit softer"), not at an AI track's
    // instrument level.
    expect(layerLufs('rap')).toBe(LEAD_TAKE_LUFS);
    expect(layerLufs('guitar')).toBe(ACE_LAYER_LUFS);
    expect(steps.find((s) => s.id === 'clips')!.numbers!['gainDb']).toBeCloseTo(LEAD_TAKE_LUFS - (await integratedLoudness('ffmpeg', join(dir, 'files', 't1', 'ace', 'layer.wav'))), 1);
  });

  it('rap is chosen by section, and only rap takes rap words (for its own sections)', () => {
    const [v, w] = verses as [string, string];
    expect(AceLayerOptionsSchema.safeParse({ instrument: 'rap', seed: 1 }).success).toBe(false);
    expect(AceLayerOptionsSchema.safeParse({ instrument: 'rap', sections: [v], range: { startBar: 0, endBar: 4 }, seed: 1 }).success).toBe(false);
    expect(AceLayerOptionsSchema.safeParse({ instrument: 'guitar', rapWords: { [v]: 'x' }, seed: 1 }).success).toBe(false);
    expect(AceLayerOptionsSchema.safeParse({ instrument: 'rap', sections: [v], rapWords: { [w]: 'x' }, seed: 1 }).success).toBe(false);
    expect(AceLayerOptionsSchema.safeParse({ instrument: 'rap', words: 'rap', sections: [v], rapWords: { [v]: 'x' }, seed: 1 }).success).toBe(true);
    // every section needs its words, and rap needs its style
    expect(AceLayerOptionsSchema.safeParse({ instrument: 'rap', words: 'rap', sections: [v, w], rapWords: { [v]: 'x' }, seed: 1 }).success).toBe(false);
    expect(AceLayerOptionsSchema.safeParse({ instrument: 'rap', sections: [v], rapWords: { [v]: 'x' }, seed: 1 }).success).toBe(false);
  });
});

// Metre (task 14): the layer of a waltz is asked for with its metre, and its clips are bars of three beats long.
describe('the ACE layer task on a waltz', () => {
  it('sends beatsPerBar 3 and 3/4, and cuts each section at its bars of three beats', async () => {
    const waltz = orchestrate(freshGenerateParams({ genre: 'brightPop', key: 'Am', bpm: 120, seed: 'ace-layer-waltz', timeSignature: '3/4', allowAnyMetre: true }));
    expect(waltz.songStructure.reduce((n, s) => n + s.bars.length, 0) * 1.5).toBeLessThanOrEqual(songSeconds);
    const options: AceLayerOptions = { instrument: 'guitar', words: 'bright, funky', seed: 5 };
    const { result, submitted } = await run(options, { input: waltz });
    expect(submitted[0]).toMatchObject({ bpm: 120, beats_per_bar: 3, time_signature: '3/4' });
    for (const t of result.takes) expect(t.durationSeconds).toBe(waltz.songStructure.find((s) => s.name === t.segment)!.bars.length * 1.5);
  });
});

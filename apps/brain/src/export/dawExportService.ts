// DAW export jobs: a saved song as stems, a REAPER project or a Logic bundle.
//
//   1. lower    — emit-brain-roundtrip.mjs: song → engine envelope (as for a render)
//   2. mix      — casperaki_render, full mix, writes a report: the instrument
//                 lanes and the peak-normalise gain
//   3. stems    — one stem per chosen track: one casperaki_render per lane of it
//                 (CASPERAKI_STEM_LANE; a vocal track's lanes summed, stems.ts),
//                 at the mix's gain (CASPERAKI_GAIN) so the stems sum to the mix,
//                 24-bit WAV, several at once
//   4. package  — zip: Audio/<track>.wav, the reference mix, the browser-made MIDI,
//                 and per format a REAPER project or a README for Logic
//
// Jobs live in memory (status) and on disk (<exportsDir>/<jobId>/).

import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cpus } from 'node:os';
import yazl from 'yazl';

import { FOUR_FOUR, secondsPerBar, shownTempo, type TimeSignature } from '@casperaki/song-schema';

import { runLogged } from '../render/renderService.js';
import { buildRpp } from './rpp.js';
import { stemPlan, sumWavFiles } from './stems.js';
import { hasYue2Take, VOCALS_CREDIT } from './vocalsCredit.js';

export type DawFormat = 'stems' | 'reaper' | 'logic';

export interface DawExportRequest {
  readonly format: DawFormat;
  /** Tracks to include (instrument names; a vocal track stands for all its engine lanes); empty = all. */
  readonly tracks: readonly string[];
  /** MIDI made in the browser: the whole song and one file per instrument (base64). */
  readonly midi?: { readonly song?: string; readonly tracks?: Readonly<Record<string, string>> };
  /** Track colours "#rrggbb", by instrument name. */
  readonly colors?: Readonly<Record<string, string>>;
}

export interface DawExportSong {
  readonly songId: string;
  readonly canonical: string;
  readonly title: string;
  /** Quarter notes a minute. */
  readonly bpm: number;
  readonly timeSignature: TimeSignature;
  /** Sections in order with their length in bars. */
  readonly sections: readonly { readonly name: string; readonly bars: number }[];
}

export type DawExportState = 'queued' | 'lowering' | 'mixing' | 'stems' | 'packaging' | 'done' | 'failed';

export interface DawExportStatus {
  readonly id: string;
  readonly owner: string;
  readonly songId: string;
  readonly format: DawFormat;
  readonly state: DawExportState;
  readonly stemsDone: number;
  readonly stemsTotal: number;
  readonly fileName?: string;
  readonly error?: string;
}

export interface DawExportConfig {
  readonly exportsDir: string;
  readonly emitScript: string;
  readonly renderBin: string;
  readonly stubSamplesDir: string;
  readonly sampleLibraryRoot: string;
  readonly nodeBin: string;
  /** Sung vocal takes (BRAIN_VOCAL_TAKES_DIR), handed to the lowering as CASPERAKI_VOCAL_TAKES_DIR. */
  readonly vocalTakesDir?: string;
}

const LOWER_TIMEOUT_MS = 3 * 60 * 1000;
const RENDER_TIMEOUT_MS = 20 * 60 * 1000;
/** Stem renders at once: each is one core; leave room for the rest of the machine. */
const STEM_CONCURRENCY = Math.max(1, Math.min(8, cpus().length - 2));

interface Report {
  normalizeGain: number;
  lanes: string[];
  frames: number;
  sampleRate: number;
}

export class DawExportService {
  private readonly jobs = new Map<string, DawExportStatus>();

  constructor(private readonly config: DawExportConfig) {
    for (const [label, path] of [
      ['emit script', config.emitScript],
      ['render binary', config.renderBin],
      ['stub samples directory', config.stubSamplesDir],
      ['sample library root', config.sampleLibraryRoot],
    ] as const) {
      if (!existsSync(path)) throw new Error(`DAW export: ${label} not found at ${path}`);
    }
    mkdirSync(config.exportsDir, { recursive: true });
  }

  start(owner: string, song: DawExportSong, request: DawExportRequest): DawExportStatus {
    const id = randomUUID();
    const status: DawExportStatus = { id, owner, songId: song.songId, format: request.format, state: 'queued', stemsDone: 0, stemsTotal: 0 };
    this.jobs.set(id, status);
    void this.run(id, song, request);
    return status;
  }

  status(id: string): DawExportStatus | undefined {
    return this.jobs.get(id);
  }

  /** The finished zip's path (throws unless the job is done). */
  zipPath(id: string): string {
    const s = this.jobs.get(id);
    if (!s || s.state !== 'done' || !s.fileName) throw new Error(`export ${id} is not ready`);
    return join(this.dirFor(id), s.fileName);
  }

  /** Deletes export folders no one can download any more: a job of an earlier run of the brain (jobs live in memory),
   *  and a finished job's folder `keepMs` after it was last written (owner 2026-12-19: the app must not fill the
   *  disk; a day is time enough to download the zip). The folders deleted. */
  sweep(nowMs: number, keepMs: number): string[] {
    const root = resolve(this.config.exportsDir);
    const gone: string[] = [];
    for (const name of readdirSync(root)) {
      const job = this.jobs.get(name);
      const path = join(root, name);
      const finished = job !== undefined && (job.state === 'done' || job.state === 'failed');
      if (job === undefined || (finished && nowMs - statSync(path).mtimeMs > keepMs)) {
        rmSync(path, { recursive: true, force: true });
        this.jobs.delete(name);
        gone.push(name);
      }
    }
    return gone;
  }

  private dirFor(id: string): string {
    if (!/^[0-9a-f-]{36}$/u.test(id)) throw new Error(`invalid export id: ${id}`);
    return join(resolve(this.config.exportsDir), id);
  }

  private set(id: string, patch: Partial<DawExportStatus>): void {
    const cur = this.jobs.get(id);
    if (!cur) throw new Error(`unknown export ${id}`);
    this.jobs.set(id, { ...cur, ...patch });
  }

  private async run(id: string, song: DawExportSong, request: DawExportRequest): Promise<void> {
    const c = this.config;
    const dir = this.dirFor(id);
    const env = { ...process.env, CASPERAKI_SAMPLE_LIBRARY_ROOT: c.sampleLibraryRoot, CASPERAKI_MIX: '1', CASPERAKI_BITS: '24' };
    try {
      mkdirSync(join(dir, 'Audio'), { recursive: true });
      writeFileSync(join(dir, 'song-in.json'), song.canonical);

      this.set(id, { state: 'lowering' });
      await runLogged(
        c.nodeBin,
        [c.emitScript],
        { ...env, BRAIN_SONG_FILE: join(dir, 'song-in.json'), OUT_DIR: dir, ...(c.vocalTakesDir ? { CASPERAKI_VOCAL_TAKES_DIR: resolve(c.vocalTakesDir) } : {}) },
        join(dir, 'lower.log'),
        LOWER_TIMEOUT_MS,
      );

      this.set(id, { state: 'mixing' });
      const mixFile = 'Casperaki mix (reference).wav';
      await runLogged(
        c.renderBin,
        [dir, join(dir, 'Audio', mixFile), c.stubSamplesDir, c.sampleLibraryRoot],
        { ...env, CASPERAKI_REPORT: join(dir, 'report.json') },
        join(dir, 'mix.log'),
        RENDER_TIMEOUT_MS,
      );
      const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')) as Report;
      // One stem per track: a vocal track's lanes (dry, wet, lifted wet) render one by one and are summed (stems.ts).
      const stems = stemPlan(report.lanes, request.tracks);
      if (stems.length === 0) throw new Error('no tracks to export');
      const lanes = stems.map((s) => s.name);
      const renders = stems.flatMap((s) => s.lanes);

      this.set(id, { state: 'stems', stemsTotal: renders.length, stemsDone: 0 });
      const stemFile = (lane: string) => `${safeFile(lane)}.wav`;
      mkdirSync(join(dir, 'lanes'), { recursive: true });
      // A stem of one lane renders straight into Audio/; the lanes of a stem of several into lanes/, then summed.
      const renderPath = (lane: string) => {
        const stem = stems.find((s) => s.lanes.includes(lane))!;
        return stem.lanes.length === 1 ? join(dir, 'Audio', stemFile(stem.name)) : join(dir, 'lanes', stemFile(lane));
      };
      let next = 0;
      let done = 0;
      const worker = async () => {
        for (let i = next++; i < renders.length; i = next++) {
          const lane = renders[i]!;
          await runLogged(
            c.renderBin,
            [dir, renderPath(lane), c.stubSamplesDir, c.sampleLibraryRoot],
            { ...env, CASPERAKI_STEM_LANE: lane, CASPERAKI_GAIN: String(report.normalizeGain) },
            join(dir, `stem-${safeFile(lane)}.log`),
            RENDER_TIMEOUT_MS,
          );
          this.set(id, { stemsDone: ++done });
        }
      };
      await Promise.all(Array.from({ length: Math.min(STEM_CONCURRENCY, renders.length) }, worker));
      for (const s of stems) if (s.lanes.length > 1) sumWavFiles(s.lanes.map(renderPath), join(dir, 'Audio', stemFile(s.name)));
      // The lane renders are summed into their stems: not kept.
      rmSync(join(dir, 'lanes'), { recursive: true });

      this.set(id, { state: 'packaging' });
      const base = safeFile(song.title);
      const fileName = `${base} (${request.format === 'reaper' ? 'REAPER' : request.format === 'logic' ? 'Logic' : 'stems'}).zip`;
      const zip = new yazl.ZipFile();
      const root = `${base}/`;
      for (const lane of lanes) zip.addFile(join(dir, 'Audio', stemFile(lane)), `${root}Audio/${stemFile(lane)}`, { compress: false });
      zip.addFile(join(dir, 'Audio', mixFile), `${root}Audio/${mixFile}`, { compress: false });

      const midiTracks = Object.entries(request.midi?.tracks ?? {}).filter(([name]) => lanes.includes(name));
      if (request.midi?.song) zip.addBuffer(Buffer.from(request.midi.song, 'base64'), `${root}${base}.mid`);
      for (const [name, b64] of midiTracks) zip.addBuffer(Buffer.from(b64, 'base64'), `${root}MIDI/${safeFile(name)}.mid`);

      const lengthSec = report.frames / report.sampleRate;
      const sections = sectionTimes(song);
      if (request.format === 'reaper') {
        const rpp = buildRpp({
          title: song.title,
          bpm: song.bpm,
          timeSignature: song.timeSignature,
          lengthSec,
          sections,
          stems: lanes.map((l) => ({ name: l, file: `Audio/${stemFile(l)}`, ...(request.colors?.[l] ? { color: request.colors[l] } : {}) })),
          midi: midiTracks.map(([name]) => ({ name, file: `MIDI/${safeFile(name)}.mid`, ...(request.colors?.[name] ? { color: request.colors[name] } : {}) })),
        });
        zip.addBuffer(Buffer.from(rpp, 'utf8'), `${root}${base}.RPP`);
      }
      zip.addBuffer(Buffer.from(readme(song, request.format, lanes, lengthSec, sections), 'utf8'), `${root}README.txt`);
      zip.end();
      await new Promise<void>((ok, fail) => {
        const out = createWriteStream(join(dir, fileName));
        zip.outputStream.pipe(out).on('close', () => ok()).on('error', fail);
        zip.outputStream.on('error', fail);
      });
      this.set(id, { state: 'done', fileName });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[daw-export] ${id} failed: ${message}`);
      this.set(id, { state: 'failed', error: message });
    }
  }
}

/** Where each section starts and ends in the stems (seconds), from the song's bars, metre and tempo. */
export function sectionTimes(song: Pick<DawExportSong, 'bpm' | 'timeSignature' | 'sections'>): { name: string; startSec: number; endSec: number }[] {
  const secPerBar = secondsPerBar(song.timeSignature, song.bpm);
  let bar = 0;
  return song.sections.map((s) => {
    const startSec = bar * secPerBar;
    bar += s.bars;
    return { name: s.name, startSec, endSec: bar * secPerBar };
  });
}

/** The tempo and metre in the README ("120 BPM" and the time signature); six-eight also as a musician counts it, in
 *  dotted quarters. */
function tempoText(song: Pick<DawExportSong, 'bpm' | 'timeSignature'>): string {
  const shown = shownTempo(song.timeSignature, song.bpm);
  return `${song.bpm} BPM, ${song.timeSignature}${shown.unit === 'dotted quarter' ? ` (${shown.value} dotted-quarter beats a minute)` : ''}`;
}

/** A file name from a title or track name (letters, digits, spaces, - and _ kept). */
export function safeFile(name: string): string {
  const s = name.replace(/[^\p{L}\p{N} _-]+/gu, '-').replace(/\s+/gu, ' ').trim();
  if (!s) throw new Error(`no usable file name in "${name}"`);
  return s;
}

export function readme(
  song: DawExportSong,
  format: DawFormat,
  lanes: readonly string[],
  lengthSec: number,
  sections: readonly { name: string; startSec: number }[],
): string {
  const lines = [
    `${song.title} — exported from Casperaki`,
    '',
    `Tempo ${tempoText(song)}. Length ${lengthSec.toFixed(1)} s (the last seconds are the effects' tail).`,
    '',
    'Audio/: one 24-bit WAV per track, each the full song from bar 1, with Casperaki\'s',
    'effects and mix level (the stems add up to the reference mix, also included).',
    `Tracks: ${lanes.join(', ')}.`,
    '',
  ];
  if (format === 'reaper') lines.push('Open the .RPP file in REAPER. Sections are regions; the muted "MIDI" folder holds each part as MIDI.', '');
  if (format === 'logic')
    lines.push(
      'In Logic Pro:',
      song.timeSignature === FOUR_FOUR
        ? `  1. New empty project; set the tempo to ${song.bpm} BPM and the sample rate to 44.1 kHz.`
        : `  1. New empty project; set the tempo to ${song.bpm} BPM (quarter notes), the time signature to ${song.timeSignature} and the sample rate to 44.1 kHz.`,
      '  2. Drag the .mid file onto the start of the timeline (bar 1): it brings the parts as MIDI',
      '     and the sections as markers. Replace the instruments as you like.',
      '  3. Select all files in Audio/ and drag them in at bar 1, "Create new tracks".',
      '',
    );
  lines.push('Sections:', ...sections.map((s) => `  ${s.startSec.toFixed(2).padStart(7)} s  ${s.name}`), '');
  if (hasYue2Take(song.canonical)) lines.push(VOCALS_CREDIT, '');
  return lines.join('\n');
}

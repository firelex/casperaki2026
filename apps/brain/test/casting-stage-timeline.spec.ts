// The stage format's timeline and soundtrack (docs/superpowers/specs/2026-12-06-casting-stage-and-judges-design.md).

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CastingTimelineSchema, DEFAULT_CASTING_PLAN } from '@casperaki/video';

import { mixStageSoundtrack } from '../src/casting/mix.js';
import type { StageScript, StageLine } from '../src/casting/stageWriter.js';
import { cameraSeedOf, JUDGES_TAIL, layOut, layOutPendingStage, layOutStage, layOutStageJudges, PANEL_ENTRY, stagePerformanceOf, PERFORMANCE_FADE, PERFORMANCE_LEAD, storedCastingTimeline } from '../src/casting/timeline.js';
import { lineVoices } from '../src/casting/voices.js';
import type { ShowScript } from '../src/casting/writer.js';

const line = (speaker: string, text: string, vote?: 'yes' | 'no'): StageLine => ({ speaker, text, delivery: 'warmly', gesture: 'nod', ...(vote ? { vote } : {}) }) as StageLine;
const script: StageScript = {
  format: 'stage',
  outcome: 'threeOne',
  votes: { ice: 'yes', nicky: 'yes', love: 'yes', bob: 'no' },
  lines: [
    line('ice', 'What a start, darling.'),
    line('nicky', 'I loved every second of that.'),
    line('bob', 'Not for me, love.', 'no'),
    line('ice', 'Yes from me.', 'yes'),
    line('nicky', 'A big yes!', 'yes'),
    line('love', 'And a yes from me.', 'yes'),
  ],
};
const sections = [{ name: 'Verse', startSeconds: 0, endSeconds: 4 }, { name: 'Chorus', startSeconds: 4, endSeconds: 8 }];
const spokenFor = (s: StageScript) => new Map(s.lines.map((_, i) => [`judges-${i + 1}`, { seconds: 1.5, levels: [0.3] }]));
const lay = () => layOutStage({ script, spoken: spokenFor(script), sections, rapped: [], exportSeconds: 12, binSeconds: 0.05, scriptTaskId: 'x' });

describe('the stage timeline', () => {
  it('films each casting its own way: the camera seed comes from the script task, the same in the pending and the final timeline', () => {
    const pending = layOutPendingStage({ sections, rapped: [], exportSeconds: 12, binSeconds: 0.05, scriptTaskId: 'x' });
    expect(pending.cameraSeed).toBe(cameraSeedOf('x'));
    expect(cameraSeedOf('y')).not.toBe(cameraSeedOf('x'));
    const final = layOutStageJudges({ performance: stagePerformanceOf(pending), script, spoken: spokenFor(script), binSeconds: 0.05, scriptTaskId: 'x' });
    expect(final.cameraSeed).toBe(pending.cameraSeed);
    expect(lay().cameraSeed).toBe(cameraSeedOf('x'));
    // A pending timeline made before camera seeds gives a final one without (the engine's fixed shots, as before).
    const { cameraSeed: _seed, ...old } = pending;
    expect('cameraSeed' in layOutStageJudges({ performance: stagePerformanceOf(old), script, spoken: spokenFor(script), binSeconds: 0.05, scriptTaskId: 'x' })).toBe(false);
  });

  it('has the performance at 0, the judges after, and each vote at its line', () => {
    const t = lay();
    expect(t.format).toBe('stage');
    expect(t.segments.map((s) => s.kind)).toEqual(['performance', 'judges']);
    expect(t.segments[0]!.startSeconds).toBe(0);
    expect(t.performance.videoStartSeconds).toBe(PERFORMANCE_LEAD);
    const perfEnd = PERFORMANCE_LEAD + t.performance.songToSeconds + PERFORMANCE_FADE;
    expect(t.segments[0]!.endSeconds).toBeCloseTo(perfEnd, 6);
    expect(t.segments[1]!.startSeconds).toBeCloseTo(perfEnd, 6);
    expect(t.lines[0]!.startSeconds).toBeCloseTo(perfEnd + PANEL_ENTRY, 6);
    expect(t.segments[1]!.endSeconds).toBeCloseTo(t.lines.at(-1)!.endSeconds + JUDGES_TAIL, 6);
    expect(t.durationSeconds).toBe(t.segments[1]!.endSeconds);
    expect(t.lines.map((l) => l.id)).toEqual(['judges-1', 'judges-2', 'judges-3', 'judges-4', 'judges-5', 'judges-6']);
    expect(t.lines.every((l, i) => i === 0 || l.startSeconds > t.lines[i - 1]!.startSeconds)).toBe(true);
    expect(t.applauseStartSeconds).toBeCloseTo(PERFORMANCE_LEAD + t.performance.songToSeconds, 6);
    const byId = (id: string) => t.lines.find((l) => l.id === id)!.startSeconds;
    expect(t.votesAt).toEqual({ bob: byId('judges-3'), ice: byId('judges-4'), nicky: byId('judges-5'), love: byId('judges-6') });
    expect(t).not.toHaveProperty('plan');
    expect(t).not.toHaveProperty('doorMusic');
    // The engine reads it as a stage.
    expect(CastingTimelineSchema.parse(t).format).toBe('stage');
  });
  it('throws when the first chorus is past the export', () => {
    expect(() => layOutStage({ script, spoken: spokenFor(script), sections, rapped: [], exportSeconds: 9, binSeconds: 0.05, scriptTaskId: 'x' })).toThrow(/first chorus ends at 8\.0 s.*export is only 9\.0 s/);
  });
  it('throws naming a judge without exactly one vote line', () => {
    const noBobVote = { ...script, lines: script.lines.map((l) => (l.speaker === 'bob' ? line('bob', l.text) : l)) };
    expect(() => layOutStage({ script: noBobVote, spoken: spokenFor(noBobVote), sections, rapped: [], exportSeconds: 12, binSeconds: 0.05, scriptTaskId: 'x' })).toThrow(/bob has 0 vote lines/);
  });
  it('throws naming a line that was not spoken', () => {
    expect(() => layOutStage({ script, spoken: new Map(), sections, rapped: [], exportSeconds: 12, binSeconds: 0.05, scriptTaskId: 'x' })).toThrow(/judges-1 was not spoken/);
  });
});

describe('the stored timeline', () => {
  it('round-trips a stage timeline, and still reads a show timeline', () => {
    const t = lay();
    expect(storedCastingTimeline(JSON.parse(JSON.stringify(t)))).toEqual(t);
    const showScript: ShowScript = { outcome: 'threeOne', votes: script.votes, plan: DEFAULT_CASTING_PLAN, backstage: [{ speaker: 'narrator', text: 'Here she goes.', delivery: '', gesture: 'none' }], moments: [
      { kind: 'meeting', lines: [{ speaker: 'bob', text: 'Come on in.', delivery: '', gesture: 'nod' }] },
      { kind: 'verdicts', lines: [{ speaker: 'bob', text: 'No.', delivery: '', gesture: 'nod' }] },
    ] };
    const spoken = new Map(['backstage-1', 'meeting-1', 'verdicts-1'].map((id) => [id, { seconds: 1, levels: [0.3] }]));
    const show = layOut({ script: showScript, spoken, sections, rapped: [], exportSeconds: 12, entranceSeconds: 3, outroSeconds: 5, binSeconds: 0.05, scriptTaskId: 'x' });
    expect(storedCastingTimeline(JSON.parse(JSON.stringify(show)))).toEqual(show);
  });
});

describe('the stage voices', () => {
  it('speaks a stage script with no singer voice, and throws for a singer line without one', () => {
    expect(lineVoices(script, null, '/voices').map((r) => r.id)).toEqual(script.lines.map((_, i) => `judges-${i + 1}`));
    const withSinger = { ...script, lines: [...script.lines, line('singer', 'Thank you!')] } as StageScript;
    expect(() => lineVoices(withSinger, null, '/voices')).toThrow(/line for the singer but no singer voice/);
  });
});

describe('the stage mix', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'casting-stage-mix-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const tone = (name: string, seconds: number, hz: number) => {
    const p = join(dir, name);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${seconds}`, p]);
    return p;
  };
  const files = (t: ReturnType<typeof lay>) => ({
    lines: new Map(t.lines.map((l) => [l.id, tone(`${l.id}.wav`, 1.5, 440)])),
    gains: new Map(t.lines.map((l) => [l.id, 1])),
    song: tone('song.mp3', 12, 220), applause: tone('ap.wav', 8, 880), applauseGain: 1, finalApplause: tone('fa.wav', 8, 990), finalApplauseGain: 1, verdictBed: tone('vb.wav', 60, 110), bedGain: 1,
  });
  it('builds one WAV as long as the timeline', () => {
    const t = lay();
    const out = join(dir, 'casting.wav');
    mixStageSoundtrack(t, files(t), out, 'ffmpeg');
    const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=sample_rate:format=duration', '-of', 'json', out]).toString()) as { streams: { sample_rate: string }[]; format: { duration: string } };
    expect(info.streams[0]!.sample_rate).toBe('48000');
    expect(Number(info.format.duration)).toBeCloseTo(t.durationSeconds, 1);
  });
  it('ducks the verdict music under the judges\' voices (owner 2026-12-07: "the judges are hard to understand")', () => {
    const t = lay();
    const line = t.lines[1]!;
    // The music alone (its 110 Hz tone) in the middle of a line, with the voices speaking and with them silent.
    const level = (gain: number) => {
      const out = join(dir, `g${gain}.wav`);
      // The voices high (3 kHz), so the low-pass that isolates the music removes them.
      const lines = new Map(t.lines.map((l) => [l.id, tone(`${l.id}-hi.wav`, 1.5, 3000)]));
      mixStageSoundtrack(t, { ...files(t), lines, gains: new Map(t.lines.map((l) => [l.id, gain])) }, out, 'ffmpeg');
      const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(line.startSeconds + 0.6), '-t', '0.6', '-i', out, '-af', 'lowpass=f=150,lowpass=f=150,volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
      return Number(/mean_volume: (-?[\d.]+) dB/u.exec(r.stderr)![1]);
    };
    // Ducked at all (the size, about 5 dB, was set with real judge lines: a steady test tone ducks differently).
    expect(level(0) - level(1)).toBeGreaterThan(1);
  });
  it('fails naming a missing file', () => {
    const t = lay();
    expect(() => mixStageSoundtrack(t, { ...files(t), song: join(dir, 'gone.mp3') }, join(dir, 'o.wav'), 'ffmpeg')).toThrow(/song file is missing.*gone\.mp3/);
  });
});

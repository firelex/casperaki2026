// The judges' line bank (owner 2026-12-07: "Ice said 'Don't make me regret it' again ... Should we come up with a bank
// of lines - 500 per judge of which we randomly pass 5 to DeepSeek for variety?"): invented lines in each judge's voice
// (judge-lines.json, written once by scripts/write-judge-lines.ts, pruned by the owner when convenient). Each stage
// script shows the writer a few of each judge's, drawn at random, as the voice to aim for, never to copy; and each
// judge's lines from the owner's recent castings, never to repeat.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import type { JudgeId } from './cast.js';

export const JUDGE_LINES_FILE = join(dirname(fileURLToPath(import.meta.url)), 'judge-lines.json');
/** How many lines the bank holds per judge. */
export const JUDGE_LINES_PER_JUDGE = 500;
/** How many of each judge's bank lines the writer sees per casting. */
export const JUDGE_LINE_EXAMPLES = 5;
/** How many of the owner's latest castings' lines the writer is told not to repeat. */
export const RECENT_CASTINGS = 20;

const BankSchema = z.object({
  ice: z.array(z.string().trim().min(1)).min(JUDGE_LINES_PER_JUDGE),
  nicky: z.array(z.string().trim().min(1)).min(JUDGE_LINES_PER_JUDGE),
  love: z.array(z.string().trim().min(1)).min(JUDGE_LINES_PER_JUDGE),
  bob: z.array(z.string().trim().min(1)).min(JUDGE_LINES_PER_JUDGE),
});
export type JudgeLineBank = Readonly<Record<JudgeId, readonly string[]>>;

let cached: JudgeLineBank | undefined;
/** The bank of example lines, by judge. */
export function judgeLineBank(): JudgeLineBank {
  cached ??= BankSchema.parse(JSON.parse(readFileSync(JUDGE_LINES_FILE, 'utf8')));
  return cached;
}

/** `count` different lines of `lines`, drawn with `random` (a number in [0, 1), Math.random in use). */
export function drawLines(lines: readonly string[], count: number, random: () => number): string[] {
  if (lines.length < count) throw new Error(`drawLines: the bank has ${lines.length} lines, fewer than ${count}`);
  const pool = [...lines];
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const k = Math.min(pool.length - 1, Math.floor(random() * pool.length));
    out.push(pool.splice(k, 1)[0]!);
  }
  return out;
}

/** What each judge said in earlier castings (their lines, newest casting first). */
export type RecentJudgeLines = Readonly<Record<JudgeId, readonly string[]>>;

/** Each judge's lines in `scripts` (stage scripts, newest first; at most RECENT_CASTINGS of them), without repeats. */
export function recentJudgeLines(scripts: readonly { lines: readonly { speaker: string; text: string }[] }[]): RecentJudgeLines {
  const out: Record<JudgeId, string[]> = { ice: [], nicky: [], love: [], bob: [] };
  for (const s of scripts.slice(0, RECENT_CASTINGS)) {
    for (const l of s.lines) {
      const said = out[l.speaker as JudgeId];
      if (said && !said.includes(l.text)) said.push(l.text);
    }
  }
  return out;
}

const StageScriptLinesSchema = z.object({ format: z.literal('stage'), lines: z.array(z.object({ speaker: z.string(), text: z.string() })) });

/** Whether a castingScript task's result is a stage script (the show format's scripts are left out of "recent"). */
export function isStageScriptResult(result: unknown): boolean {
  return typeof result === 'object' && result !== null && (result as { format?: unknown }).format === 'stage';
}

/** A stage script result's lines (who said what). */
export function stageScriptLines(result: unknown): { lines: { speaker: string; text: string }[] } {
  return StageScriptLinesSchema.parse(result);
}

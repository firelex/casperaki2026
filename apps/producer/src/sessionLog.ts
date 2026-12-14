// The session log: one JSON object per line in <episodeDir>/session.jsonl, appended as the session goes. It is what the
// cut is planned from (edit.ts) and what a resumed session continues from.

import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import type { ToolOutcome } from './perform.js';

export type LogEntry =
  /** A line the producer speaks over the next thing shown. */
  | { readonly t: 'say'; readonly atMs: number; readonly id: string; readonly text: string; readonly direction?: string }
  | { readonly t: 'tool'; readonly name: string; readonly args: unknown; readonly outcome: ToolOutcome }
  | { readonly t: 'listen'; readonly startMs: number; readonly endMs: number; readonly question: string; readonly answer: string }
  | { readonly t: 'wait'; readonly startMs: number; readonly endMs: number; readonly what: string }
  /** A stretch of the session's one recording (in the folder `dir`) that shows something. */
  | { readonly t: 'segment'; readonly dir: string; readonly startMs: number; readonly endMs: number }
  | { readonly t: 'song'; readonly songId: string }
  /** A failed job the desk has reported (wait_for_jobs raises each failed job once, also across a resume). */
  | { readonly t: 'jobFailed'; readonly id: string; readonly label: string }
  /** A tool done in a session that follows a route: the route step it was (its index), or null when it was off the route. */
  | { readonly t: 'route'; readonly tool: string; readonly step: number | null };

const Outcome = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('done'), summary: z.string(), startMs: z.number(), endMs: z.number() }).strict(),
  z.object({ kind: z.literal('refused'), error: z.string(), startMs: z.number(), endMs: z.number() }).strict(),
]);
const Entry: z.ZodType<LogEntry> = z.discriminatedUnion('t', [
  z.object({ t: z.literal('say'), atMs: z.number(), id: z.string(), text: z.string(), direction: z.string().optional() }).strict(),
  z.object({ t: z.literal('tool'), name: z.string(), args: z.unknown(), outcome: Outcome }).strict(),
  z.object({ t: z.literal('listen'), startMs: z.number(), endMs: z.number(), question: z.string(), answer: z.string() }).strict(),
  z.object({ t: z.literal('wait'), startMs: z.number(), endMs: z.number(), what: z.string() }).strict(),
  z.object({ t: z.literal('segment'), dir: z.string(), startMs: z.number(), endMs: z.number() }).strict(),
  z.object({ t: z.literal('song'), songId: z.string() }).strict(),
  z.object({ t: z.literal('jobFailed'), id: z.string(), label: z.string() }).strict(),
  z.object({ t: z.literal('route'), tool: z.string(), step: z.number().int().min(0).nullable() }).strict(),
]) as z.ZodType<LogEntry>;

export const logFile = (dir: string) => join(dir, 'session.jsonl');

/** Parses one line; throws naming the line number and what is wrong. */
function parseLine(file: string, line: string, n: number): LogEntry {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch (err) {
    throw new Error(`${file} line ${n} is not JSON: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  }
  const r = Entry.safeParse(json);
  if (!r.success) throw new Error(`${file} line ${n} is not a log entry: ${r.error.message}`);
  return r.data;
}

const linesOf = (file: string) => readFileSync(file, 'utf8').split('\n').filter((l, i, all) => !(i === all.length - 1 && l === ''));

/** Every entry, in order. Throws (naming the line) on any line that is not a whole entry, the last one included. */
export function readLog(dir: string): LogEntry[] {
  const file = logFile(dir);
  return linesOf(file).map((l, i) => parseLine(file, l, i + 1));
}

export function appendLog(dir: string, entry: LogEntry): void {
  const r = Entry.safeParse(entry);
  if (!r.success) throw new Error(`appendLog: not a log entry: ${r.error.message}`);
  appendFileSync(logFile(dir), `${JSON.stringify(entry)}\n`);
}

/**
 * The last entry that was written whole, and its index (0-based), for a resume; undefined for an empty log. A last line
 * cut short by a crash (no newline at its end) is ignored; any other broken line throws.
 */
export function lastFinishedStep(dir: string): { index: number; entry: LogEntry } | undefined {
  const file = logFile(dir);
  const text = readFileSync(file, 'utf8');
  const lines = text.split('\n');
  // Text after the last newline is a line still being written (or cut by a crash): not finished.
  const whole = lines.slice(0, -1);
  if (whole.length === 0) return undefined;
  const entries = whole.map((l, i) => parseLine(file, l, i + 1));
  return { index: entries.length - 1, entry: entries[entries.length - 1]! };
}

// The route check from the command line (Plan 2 Task 6):
//
//   PRODUCER_BRAIN_URL=http://localhost:16599 PRODUCER_OUT_DIR=… pnpm -C apps/producer route -- <projectId> [--detour]
//   … PRODUCER_CHROME=… pnpm -C apps/producer route -- <projectId> --rehearse   (then performs the route by clicks)
//   … --singer <id>   the singer Sing on screen sings with, when the finished chorus take records none
//
// Plans the route from today's New song (the finished song's seed) to the finished song of the project, dry-runs it on
// the brain (use the test brain: scripts/test-brain.sh), writes the steps to <PRODUCER_OUT_DIR>/route-<projectId>/
// route.json and prints the steps by group, the estimated time on screen, the melody detour and every difference left
// over. Exit code 1 when a step was refused or a difference is left.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { loadConfig, producerSecret, required } from './config.js';
import { checkRoute, type RouteCheck } from './route/check.js';
import { GROUPS } from './route/plan.js';
import { rehearsalSummary, rehearseRoute } from './route/rehearse.js';

/** Seconds on screen a fully shown step takes (the range the summary gives). */
const FULL_STEP_SECONDS = [20, 40] as const;

export function routeSummary(r: RouteCheck): string {
  const lines: string[] = [];
  lines.push(`Template project (test brain): ${r.templateProjectId}`);
  lines.push('Steps by group (full / batch):');
  for (const g of GROUPS) {
    const of = r.steps.filter((s) => s.group === g);
    if (of.length === 0) continue;
    const tools = [...new Set(of.map((s) => s.tool))].map((t) => `${t} ×${of.filter((s) => s.tool === t).length}`).join(', ');
    lines.push(`  ${g}: ${of.length} (${of.filter((s) => s.show === 'full').length} / ${of.filter((s) => s.show === 'batch').length}) — ${tools}`);
  }
  const full = r.steps.filter((s) => s.show === 'full').length;
  lines.push(`Total: ${r.steps.length} steps, ${full} full, ${r.steps.length - full} batch`);
  lines.push(`Estimated on screen: ${((full * FULL_STEP_SECONDS[0]) / 60).toFixed(1)} to ${((full * FULL_STEP_SECONDS[1]) / 60).toFixed(1)} minutes (full steps at ${FULL_STEP_SECONDS[0]} to ${FULL_STEP_SECONDS[1]} s)`);
  if (r.detour !== undefined) {
    const d = r.detour;
    if (d.chosen !== undefined) {
      lines.push(`Melody detour: ${d.kind} stops at variant ${d.chosen.variant} (the finished song has ${d.finalVariant}); ${d.chosen.edits.length} note${d.chosen.edits.length === 1 ? '' : 's'} changed by hand in ${d.section}:`);
      for (const w of d.chosen.words) lines.push(`  - ${w}`);
    } else {
      lines.push(`Melody detour: no variant is within 4 note changes of the finished melody in any section; the exact variants are kept.`);
    }
    for (const t of d.tried) lines.push(`  (${t})`);
  }
  lines.push(`Refused steps: ${r.refused.length}`);
  for (const x of r.refused) lines.push(`  - ${x.step.tool} ${JSON.stringify(x.step.args).slice(0, 200)}: ${x.error}`);
  lines.push(`Left-over differences: ${r.left.length}`);
  for (const d of r.left) lines.push(`  - ${d.where}: ${d.what}`);
  return lines.join('\n');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  // The melody detour is looked for only when asked (as in the live test); it throws when one qualifies, as lead-note
  // edits cannot be clicked yet.
  const detour = args.includes('--detour');
  // The dress rehearsal: the checked route performed by clicks (needs PRODUCER_CHROME too).
  const rehearse = args.includes('--rehearse');
  // The singer Sing on screen sings with, when the finished chorus take records none (a take sung line by line does).
  const singerAt = args.indexOf('--singer');
  const singerId = singerAt < 0 ? undefined : args[singerAt + 1];
  if (singerAt >= 0 && (singerId === undefined || singerId.startsWith('--'))) throw new Error('--singer needs a singer id (e.g. --singer u-b227dc19d568)');
  const ids = args.filter((a, i) => !a.startsWith('--') && !(singerAt >= 0 && i === singerAt + 1));
  if (ids.length !== 1) throw new Error('usage: pnpm -C apps/producer route -- <projectId> [--detour] [--rehearse] [--singer <id>]');
  const projectId = ids[0]!;
  const brainUrl = required(process.env, 'PRODUCER_BRAIN_URL');
  const outDir = join(required(process.env, 'PRODUCER_OUT_DIR'), `route-${projectId}${detour ? '-detour' : ''}`);
  const r = await checkRoute({ brainUrl, producerSecret: producerSecret() }, projectId, { detour, ...(singerId !== undefined ? { singerId } : {}) });
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, 'route.json');
  writeFileSync(file, `${JSON.stringify({ projectId, templateProjectId: r.templateProjectId, detour: r.detour, steps: r.steps, refused: r.refused, left: r.left }, null, 2)}\n`);
  writeFileSync(join(outDir, 'end-song.json'), `${JSON.stringify(r.end, null, 2)}\n`);
  writeFileSync(join(outDir, 'finished-song.json'), `${JSON.stringify(r.finished, null, 2)}\n`);
  console.log(routeSummary(r));
  console.log(`route.json: ${file}`);
  if (r.left.length > 0 || r.refused.length > 0) {
    process.exitCode = 1;
    if (rehearse) console.log('No rehearsal: the dry-run route does not land on the finished song.');
    return;
  }
  if (rehearse) {
    const rh = await rehearseRoute(loadConfig(), r, projectId, join(outDir, 'rehearsal'));
    writeFileSync(join(outDir, 'rehearsal.json'), `${JSON.stringify(rh, null, 2)}\n`);
    console.log(rehearsalSummary(rh));
    if (rh.left === undefined || rh.left.length > 0 || rh.steps.some((s) => s.outcome !== 'passed')) process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});

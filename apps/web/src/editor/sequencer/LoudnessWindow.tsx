import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';

import { BANDS, CHECK_GROUPS, GROUP_LABELS, MAX_CHECK_GROUPS, type CheckGroup, type LoudnessCheckResult } from '../../api/loudness';

const CONTENT = 'w-[min(760px,calc(100vw-2rem))] max-w-none gap-0 rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none';

const num = (v: number | null) => (v === null ? 'silent' : v.toFixed(1));
const delta = (v: number | null | undefined) => (v === null || v === undefined ? '' : Math.abs(v) < 0.05 ? '±0' : `${v > 0 ? '+' : ''}${v.toFixed(1)}`);

/** A check's table: each section's loudness (mastered mix, peak, before mastering, the groups alone) and, under each
 *  number, the change since the last check. */
export function LoudnessTable({ result }: { result: LoudnessCheckResult }) {
  const { check, comparison } = result;
  const change = (section: string) => comparison?.sections.find((s) => s.section === section);
  const verse = (section: string) => check.againstVerse.find((v) => v.section === section);
  const signed = (v: number | null | undefined) => (v === null || v === undefined ? '–' : Math.abs(v) < 0.05 ? '±0' : `${v > 0 ? '+' : ''}${v.toFixed(1)}`);
  return (
    <div className="flex flex-col gap-3">
      {comparison ? (
        comparison.identical ? (
          <p className="rounded-[8px] bg-white/10 px-3 py-2 text-[13px]">No audible difference: the audio is exactly the same as at the last check.</p>
        ) : (
          <p className="text-[12px] text-white/55">Small numbers: the change since the last check, in dB.</p>
        )
      ) : (
        <p className="text-[12px] text-white/55">The first check of this song: check again after a change to see what it did.</p>
      )}
      <p className="text-[12px] text-white/55">
        Vs verse and Brighter: each section against the first verse, in dB. The bands: how much of the section's sound lies in each, in dB of all of it (more High and Air: brighter; more Sub, Bass and Low-mid: a fuller low end).
      </p>
      <table className="w-full text-[13px] tabular-nums">
        <thead className="text-left text-[11px] uppercase tracking-wide text-white/45">
          <tr>
            <th className="py-1 pr-3 font-medium">Section</th>
            <th className="py-1 pr-3 font-medium">Mix (LUFS)</th>
            <th className="py-1 pr-3 font-medium">Peak (dBTP)</th>
            <th className="py-1 pr-3 font-medium">Before mastering</th>
            {check.groups.map((g) => (
              <th key={g} className="py-1 pr-3 font-medium">{GROUP_LABELS[g]}</th>
            ))}
            <th className="border-l border-white/10 py-1 pl-3 pr-3 font-medium" title="Level before mastering, against the first verse">Vs verse</th>
            <th className="py-1 pr-3 font-medium" title="High and air bands together, against the first verse">Brighter</th>
            {BANDS.map(([b, label, hz]) => (
              <th key={b} className="py-1 pr-2 font-medium" title={`${hz}: its share of the section's sound, dB`}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {check.sections.map((s) => {
            const c = comparison && !comparison.identical ? change(s.section) : undefined;
            const cell = (v: number | null, d: number | null | undefined) => (
              <td className="py-1 pr-3">
                {num(v)}
                {c ? <span className="ml-1 text-[11px] text-white/50">{delta(d)}</span> : null}
              </td>
            );
            return (
              <tr key={s.section} className="border-t border-white/10">
                <td className="py-1 pr-3">{s.section}</td>
                {cell(s.mix.lufs, c?.mixDb)}
                <td className="py-1 pr-3">{num(s.mix.peakDb)}</td>
                {cell(s.unmasteredLufs, c?.unmasteredDb)}
                {check.groups.map((g) => (
                  <td key={g} className="py-1 pr-3">
                    {num(s.groups[g] ?? null)}
                    {c ? <span className="ml-1 text-[11px] text-white/50">{delta(c.groups[g])}</span> : null}
                  </td>
                ))}
                <td className="border-l border-white/10 py-1 pl-3 pr-3">{signed(verse(s.section)?.levelDb)}</td>
                <td className="py-1 pr-3">{signed(verse(s.section)?.brightDb)}</td>
                {BANDS.map(([b]) => (
                  <td key={b} className="py-1 pr-2 text-white/80">{s.bands ? s.bands[b].toFixed(0) : '–'}</td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Check loudness… (the Pro bar): renders the song as exported and shows the table; up to three groups alone. */
export function LoudnessWindow({
  onCheck,
  onClose,
  last,
}: {
  onCheck(groups: readonly CheckGroup[]): Promise<LoudnessCheckResult>;
  onClose(): void;
  /** The song's last check, shown until a new one (it may be out of date: the badges say so). */
  last?: LoudnessCheckResult;
}) {
  const [groups, setGroups] = useState<CheckGroup[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LoudnessCheckResult | undefined>(last);
  const [error, setError] = useState<string | undefined>(undefined);
  const toggle = (g: CheckGroup, on: boolean) => setGroups((gs) => (on ? [...gs, g] : gs.filter((x) => x !== g)));
  const run = async () => {
    setBusy(true);
    setError(undefined);
    try {
      setResult(await onCheck(groups));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className={CONTENT}>
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">Check loudness</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">
            Renders the song as it is now, mastered as it is exported, and measures every section. About 20 seconds, and 20 more for each group heard alone.
          </DialogDescription>
        </div>
        <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto px-5 py-4 text-[14px]">
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-[13px]">
            <span className="text-white/55">Also alone (up to {MAX_CHECK_GROUPS}):</span>
            {CHECK_GROUPS.map((g) => (
              <label key={g} className="flex items-center gap-1.5">
                <input type="checkbox" checked={groups.includes(g)} disabled={!groups.includes(g) && groups.length >= MAX_CHECK_GROUPS} onChange={(e) => toggle(g, e.target.checked)} />
                {GROUP_LABELS[g]}
              </label>
            ))}
          </div>
          {error ? <p className="text-[13px] text-err">{error}</p> : null}
          {result ? <LoudnessTable result={result} /> : null}
        </div>
        <div className="flex justify-end gap-2 border-t border-line/60 px-5 py-4">
          <button type="button" onClick={onClose} className="h-10 rounded-full px-4 text-[14px] text-white/70 hover:text-white">
            Close
          </button>
          <button type="button" disabled={busy} onClick={() => void run()} className="h-10 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000] disabled:opacity-40">
            {busy ? 'Checking…' : result ? 'Check again' : 'Check'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

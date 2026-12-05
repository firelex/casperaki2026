import { useEffect, useRef, useState } from 'react';

import { livePlayer } from '../../audio/livePlayer';
import { LoudnessMeter, type LoudnessReading } from '../../audio/loudness';

/** True peak at or above this lights red (dBTP): the usual streaming ceiling. */
const TRUE_PEAK_WARN_DB = -1;
/** The momentary bar's range, LUFS. */
const BAR_BOTTOM = -40;
const BAR_TOP = 0;

/**
 * The master strip's loudness meter (ITU-R BS.1770-4 / EBU R128) of what the listener hears: short-term (3 s) large,
 * momentary (400 ms) as a bar, integrated since Play (or since a click on it) and the true peak. Measured by the live
 * player's loudness worklet while the console is open (audio/loudness.ts).
 */
export function LoudnessReadout() {
  const meter = useRef(new LoudnessMeter());
  const [reading, setReading] = useState<LoudnessReading>(() => meter.current.reading());
  const [error, setError] = useState<string | undefined>(undefined);
  useEffect(
    () =>
      livePlayer.watchLoudness({
        block: (b) => {
          meter.current.push(b);
          setReading(meter.current.reading());
        },
        reset: () => {
          meter.current.reset();
          setReading(meter.current.reading());
        },
        error: setError,
      }),
    [],
  );
  const tpRed = reading.truePeakDb !== undefined && reading.truePeakDb >= TRUE_PEAK_WARN_DB;
  const m = reading.momentary;
  const barPct = m === undefined || m <= BAR_BOTTOM ? 0 : Math.min(100, ((m - BAR_BOTTOM) / (BAR_TOP - BAR_BOTTOM)) * 100);
  return (
    <div className="rounded-[3px] border border-black/60 bg-[#1d1e21] px-1 py-1 font-mono text-[#dfe0e4]" data-testid="loudness-meter">
      {error ? (
        <p className="text-[9px] leading-[11px] text-err" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex items-baseline justify-between" title="Short-term loudness: the last 3 seconds (EBU R128)">
        <span className="text-[16px] font-semibold leading-[18px] text-white" data-testid="loudness-short-term">
          {fmtLu(reading.shortTerm)}
        </span>
        <span className="text-[8px] text-[#8f9098]">LUFS S</span>
      </div>
      <div className="mt-0.5 flex items-center gap-1" title="Momentary loudness: the last 400 ms (EBU R128)">
        <span className="text-[8px] text-[#8f9098]">M</span>
        <div className="relative h-[5px] flex-1 overflow-hidden rounded-[2px] bg-black/70">
          <span className="absolute inset-y-0 left-0 bg-emerald-500" style={{ width: `${barPct}%` }} />
        </div>
        <span className="w-[30px] text-right text-[9px]">{fmtLu(m)}</span>
      </div>
      <button
        type="button"
        onClick={() => livePlayer.resetLoudness()}
        className="mt-0.5 flex w-full items-baseline justify-between rounded-[2px] text-left hover:bg-white/10 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ffb347]"
        title="Integrated loudness since Play, gated as in EBU R128 (silence is not counted). Click to start counting again"
        aria-label="Integrated loudness; click to reset"
      >
        <span className="text-[8px] text-[#8f9098]">I</span>
        <span className="text-[10px]" data-testid="loudness-integrated">
          {fmtLu(reading.integrated)} <span className="text-[8px] text-[#8f9098]">LUFS</span>
        </span>
      </button>
      <div className="flex items-baseline justify-between" title="True peak since Play (4x oversampled); red at −1 dBTP or above">
        <span className="text-[8px] text-[#8f9098]">TP</span>
        <span className={`text-[10px] ${tpRed ? 'font-semibold text-red-400' : ''}`} data-testid="loudness-true-peak">
          {fmtLu(reading.truePeakDb)} <span className="text-[8px] text-[#8f9098]">dBTP</span>
        </span>
      </div>
    </div>
  );
}

function fmtLu(v: number | undefined): string {
  if (v === undefined) return '—';
  if (v === -Infinity) return '−∞';
  const r = Math.round(v * 10) / 10;
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(1)}`;
}

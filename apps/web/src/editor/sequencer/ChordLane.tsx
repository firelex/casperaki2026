import { memo, useMemo } from 'react';

import { beatsPerBar, beatsPerPulse, FOUR_FOUR, pulsesPerBar, type TimeSignature } from '@casperaki/song-schema/time-signature';

import type { SequencerModel } from '../sequencerModel';
import { chordCellAt, chordCells, chordLabel, type ChordCell } from './chordCells';
import { barSnap, beginRangeDrag, snapBar, type BarRange } from './rangeDrag';
import { proposalText, type ChordProposalView } from './chordProposal';

/**
 * The chord lane under the ruler: the chord symbols on the bar timeline,
 * repeated chords shown once across their bars, labels shortened when a cell
 * is too narrow (the full symbol is in the tooltip). The chord under the
 * playhead is lit. Click to play from a chord, drag to select a range, like
 * the bars|beats ruler.
 */
export function ChordLane({
  model,
  px,
  playheadBar,
  onSeekBar,
  onRangeChange,
}: {
  model: SequencerModel;
  px: number;
  /** Playhead position in bars, when the playhead is shown. */
  playheadBar: number | undefined;
  onSeekBar(bar: number): void;
  onRangeChange(range: BarRange): void;
}) {
  const cells = useMemo(() => chordCells(model.sections), [model.sections]);
  const active = playheadBar === undefined ? -1 : chordCellAt(cells, playheadBar);
  const lit = active >= 0 ? cells[active]! : undefined;

  return (
    <div
      className="relative h-full shrink-0 cursor-pointer select-none overflow-hidden bg-[#202125]"
      style={{ width: model.totalBars * px }}
      onPointerDown={(e) =>
        beginRangeDrag(e, {
          el: e.currentTarget,
          pxPerBar: px,
          totalBars: model.totalBars,
          snap: barSnap(px, model.totalBars, model.timeSignature),
          onRange: onRangeChange,
          onClick: (bar, ev) => {
            const i = chordCellAt(cells, bar);
            onSeekBar(i >= 0 ? cells[i]!.start : snapBar(bar, px, model.totalBars, ev.altKey, model.timeSignature));
          },
        })
      }
      title="Click a chord to play from it, drag to select a range"
      aria-label="Chords"
    >
      <Cells cells={cells} sections={model.sections} px={px} />
      {lit ? (
        <span
          className="pointer-events-none absolute top-0 flex h-full items-center overflow-hidden border-l-2 bg-white/[0.16] px-[3px] font-mono text-[11px] font-semibold text-white"
          style={{
            left: lit.start * px,
            width: (lit.end - lit.start) * px,
            borderColor: model.sections[lit.section]!.color,
            background: `color-mix(in srgb, ${model.sections[lit.section]!.color} 50%, transparent)`,
          }}
          aria-hidden="true"
        >
          <span className="whitespace-nowrap">{chordLabel(lit.chord, (lit.end - lit.start) * px)}</span>
        </span>
      ) : null}
      {playheadBar !== undefined ? (
        <span className="pointer-events-none absolute top-0 h-full w-px bg-accent" style={{ left: playheadBar * px }} aria-hidden="true" />
      ) : null}
    </div>
  );
}

/** The cells themselves, apart from the playhead so playback does not redraw them. */
const Cells = memo(function Cells({
  cells,
  sections,
  px,
}: {
  cells: readonly ChordCell[];
  sections: SequencerModel['sections'];
  px: number;
}) {
  return (
    <>
      {cells.map((c) => {
        const w = (c.end - c.start) * px;
        return (
          <span
            key={c.start}
            className="absolute top-0 flex h-full items-center overflow-hidden border-l border-white/20 px-[3px] font-mono text-[11px] text-white/75"
            style={{
              left: c.start * px,
              width: w,
              background: `color-mix(in srgb, ${sections[c.section]!.color} 10%, transparent)`,
            }}
            title={c.chord}
          >
            <span className="whitespace-nowrap">{chordLabel(c.chord, w)}</span>
          </span>
        );
      })}
    </>
  );
});

/**
 * The chord lane of the lead's detail view: the section's chords over its bars, lined up with the piano roll, or
 * (Detect chords) the proposal in their place, highlighted until Apply or Cancel. The song stores a chord a beat; the
 * proposal is shown as the brain answered it (one chord a bar, or two for the bar's halves).
 */
/** A section's chords as the score's chord symbols: 16th position from the section start → symbol, a chord written
 *  again only where it changes (as the band view's score). In common time a bar's entries split it evenly (as always);
 *  a three-four or six-eight bar has one chord a pulse (a quarter; a dotted quarter), so it must hold exactly that many. */
export function sectionChordMarks(ts: TimeSignature, chordsByBar: readonly (readonly string[])[]): Map<number, string> {
  const barSteps = beatsPerBar(ts) * 4;
  const out = new Map<number, string>();
  let last: string | undefined;
  chordsByBar.forEach((bar, b) => {
    bar.forEach((symbol, j) => {
      if (symbol === last) return;
      out.set(b * barSteps + chordStepInBar(ts, j, bar.length), symbol);
      last = symbol;
    });
  });
  return out;
}

/** Where a bar's chord entry `j` (of `count`) starts, in 16ths from the bar line: common time splits the bar evenly by
 *  its entries (as always); a three-four or six-eight bar has one chord a pulse and must hold exactly that many. */
export function chordStepInBar(ts: TimeSignature, j: number, count: number): number {
  if (ts === FOUR_FOUR) return Math.round((j * 16) / count);
  if (count !== pulsesPerBar(ts)) throw new Error(`sectionChordMarks: a ${ts} bar has ${pulsesPerBar(ts)} chords, one a pulse; this one has ${count}`);
  return j * beatsPerPulse(ts) * 4;
}

export function SectionChordLane({
  chordsByBar,
  bars,
  pxPerBar,
  labelW,
  leadW = 0,
  proposal,
}: {
  chordsByBar: readonly (readonly string[])[];
  bars: number;
  pxPerBar: number;
  /** Width of the key labels on the left, so the bars line up with the notes. */
  labelW: number;
  /** Width of the upbeat bar shown before the section (0: none). */
  leadW?: number;
  proposal: readonly (readonly string[])[] | undefined;
}) {
  const shown = proposal ?? chordsByBar;
  const cells = useMemo(() => chordCells([{ startBar: 0, bars, chordsByBar: shown }]), [bars, shown]);
  return (
    <div className="flex border-b border-line/60" style={{ height: 22 }} aria-label={proposal ? 'Proposed chords' : 'Chords'}>
      <div
        className={`sticky left-0 z-10 shrink-0 pl-3 text-[10px] leading-[22px] ${proposal ? 'bg-amber-900/60 font-semibold text-amber-200' : 'bg-[#2a2b30] text-white/40'}`}
        style={{ width: labelW }}
      >
        {proposal ? 'Proposed chords' : 'Chords'}
      </div>
      {leadW > 0 ? <div className="shrink-0 border-r border-white/20 bg-black/30" style={{ width: leadW }} /> : null}
      <div className={`relative shrink-0 overflow-hidden ${proposal ? 'bg-amber-300/10' : 'bg-[#202125]'}`} style={{ width: bars * pxPerBar }}>
        {cells.map((c) => {
          const w = (c.end - c.start) * pxPerBar;
          return (
            <span
              key={c.start}
              className={`absolute top-0 flex h-full items-center overflow-hidden px-[3px] font-mono text-[11px] ${proposal ? 'border-l-2 border-amber-300/70 bg-amber-300/20 font-semibold text-amber-100' : 'border-l border-white/20 text-white/75'}`}
              style={{ left: c.start * pxPerBar, width: w }}
              title={c.chord}
            >
              <span className="whitespace-nowrap">{chordLabel(c.chord, w)}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** Detect chords on the lead; on a proposal, Apply and Cancel. `locked`: why Detect and Apply cannot run now (a take
 *  is recorded). */
export function ChordProposalButtons({
  view,
  locked,
  busy,
  onDetect,
  onApply,
  onCancel,
}: {
  view: ChordProposalView;
  locked: string | undefined;
  busy: boolean;
  onDetect(): void;
  onApply(): void;
  onCancel(): void;
}) {
  const cls = 'h-8 rounded-full border px-3.5 text-[13px] font-semibold disabled:opacity-40';
  if (view.phase === 'idle' || view.phase === 'asking') {
    return (
      <button
        type="button"
        onClick={onDetect}
        disabled={busy || locked !== undefined || view.phase === 'asking'}
        title={locked ?? "Fit chords to this section's melody (shown as a proposal to apply or cancel)"}
        className={`${cls} border-white/25 text-white hover:border-white/60`}
      >
        {view.phase === 'asking' ? 'Detecting chords…' : 'Detect chords'}
      </button>
    );
  }
  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        onClick={onApply}
        disabled={busy || locked !== undefined || view.phase === 'applying'}
        title={locked ?? 'Make the proposed chords the chords of the sections an edit changes'}
        className={`${cls} border-amber-300/70 bg-amber-300/20 text-amber-100 hover:bg-amber-300/30`}
      >
        Apply chords
      </button>
      <button
        type="button"
        onClick={onCancel}
        disabled={view.phase === 'applying'}
        title="Drop the proposed chords"
        className={`${cls} border-white/25 text-white hover:border-white/60`}
      >
        Cancel
      </button>
    </span>
  );
}

/** The proposal over the score: a strip of numbered bars ("1: C | 2: Am F"), which does not claim to line up with the
 *  score's bars (the score lays them out its own way). */
export function ChordProposalStrip({ bars }: { bars: readonly (readonly string[])[] }) {
  return (
    <p className="border-b border-line/60 bg-amber-300/10 px-5 py-2 font-mono text-[12px] text-amber-100" aria-label="Proposed chords">
      <span className="mr-2 font-sans font-semibold text-amber-200">Proposed chords, by bar</span>
      {proposalText(bars)}
    </p>
  );
}

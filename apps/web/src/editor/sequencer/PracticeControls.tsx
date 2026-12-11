import { Checkbox } from '@teamsuzie/ui';

/**
 * Practice (owner 2026-11-29: "the ability to change the tempo in the learn function for practice", "a click/metronome
 * optional"): a slower (or faster) tempo, a way back to the written one, the click and, where Play may stop at the end,
 * a repeat switch. Shared by the Learn view (which always loops: no repeat switch) and the piano school. `touch`: every
 * control at least 44 px tall (a tablet on the music stand); `compact`: the Learn view's toolbar size.
 */
export function PracticeControls({
  songBpm,
  practiceBpm,
  onPracticeBpm,
  click,
  onClick,
  repeat,
  tempoName,
  size,
  tempoLocked,
}: {
  /** The written tempo (the song's, the exercise's). */
  songBpm: number;
  /** The practice tempo; undefined: the written one. */
  practiceBpm: number | undefined;
  onPracticeBpm(bpm: number | undefined): void;
  click: boolean;
  onClick(on: boolean): void;
  /** Play again from the start at the end (omitted: no switch). */
  repeat?: { on: boolean; onChange(on: boolean): void };
  /** What the written tempo belongs to, for the way back ("song", "exercise"). */
  tempoName: string;
  size: 'compact' | 'touch';
  /** Why the tempo cannot change now (a take being recorded counts its beats at it); undefined: it can. */
  tempoLocked?: string | undefined;
}) {
  const touch = size === 'touch';
  const shown = practiceBpm ?? songBpm;
  return (
    <span className={`flex items-center ${touch ? 'flex-wrap gap-x-4 gap-y-1 text-[15px] text-white/80' : 'gap-2 text-[12px] text-white/70'}`}>
      <span className={`flex items-center ${touch ? 'gap-3' : 'gap-2'}`}>
        <span>Tempo</span>
        <input
          type="range"
          min={Math.round(songBpm * 0.4)}
          max={Math.round(songBpm * 1.2)}
          step={1}
          value={shown}
          disabled={tempoLocked !== undefined}
          title={tempoLocked}
          onChange={(e) => onPracticeBpm(Number(e.target.value) === songBpm ? undefined : Number(e.target.value))}
          className={touch ? 'min-h-[44px] w-40 accent-[#ff0000]' : 'w-28 accent-[#ff0000]'}
          aria-label="Practice tempo"
        />
        <span className={touch ? 'w-[86px] font-mono' : 'w-[74px] font-mono'}>{shown} BPM</span>
        {practiceBpm !== undefined ? (
          <button
            type="button"
            onClick={() => onPracticeBpm(undefined)}
            disabled={tempoLocked !== undefined}
            className={
              touch
                ? 'min-h-[44px] min-w-[44px] rounded-[8px] border border-line px-3 text-[14px] hover:border-white/50'
                : 'h-6 rounded-[6px] border border-line px-2 text-[11px] hover:border-white/50'
            }
            title={`Back to the ${tempoName}'s ${songBpm} BPM`}
          >
            {songBpm}
          </button>
        ) : null}
      </span>
      <label className={touch ? 'flex min-h-[44px] cursor-pointer items-center gap-2.5 px-1' : 'ml-2 flex items-center gap-1.5'}>
        <Checkbox checked={click} onChange={(e) => onClick(e.target.checked)} className={touch ? 'h-6 w-6' : ''} />
        <span>Click</span>
      </label>
      {repeat ? (
        <label className={touch ? 'flex min-h-[44px] cursor-pointer items-center gap-2.5 px-1' : 'ml-2 flex items-center gap-1.5'}>
          <Checkbox checked={repeat.on} onChange={(e) => repeat.onChange(e.target.checked)} className={touch ? 'h-6 w-6' : ''} />
          <span>Repeat</span>
        </label>
      ) : null}
    </span>
  );
}

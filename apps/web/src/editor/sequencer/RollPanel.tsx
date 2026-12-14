import { useState } from 'react';

import { ROLL_LANES, ROLL_STEPS_PER_BAR, rollPlace, type RollLane, type RollStepsPerBar, type SnareRoll } from '@casperaki/song-schema/snare-rolls';

import { draftOf, requestOf, toggleStep, withLength, withSteps, type RollDraft, type RollRequest } from './rollDraft';

const LANE_LABEL: Record<RollLane, string> = { snareDrum1: 'Snare 1', snareDrum2: 'Snare 2' };
const STEPS_LABEL: Record<RollStepsPerBar, string> = { 32: '32 a bar (32nd notes)', 192: '192 a bar (fine, for triplets)' };

/**
 * The Roll panel of the Transitions window: shape a snare roll (the drum roll that builds up to a drop). A grid of
 * steps for each of its two snares (click a step to put a hit there or take it away), the snare each plays, how its hits
 * rise (louder and higher from the first hit to the last) and how many bars it lasts. Apply makes it one undoable edit.
 */
export function RollPanel({
  section,
  roll,
  room,
  sounds,
  busy,
  onApply,
  onBack,
}: {
  section: string;
  roll: SnareRoll;
  /** The bars there are before the roll's end (its longest length). */
  room: number;
  sounds: readonly { id: string; name: string }[];
  busy: boolean;
  onApply(request: RollRequest): void;
  onBack(): void;
}) {
  const [draft, setDraft] = useState<RollDraft>(() => draftOf(roll));
  return <RollPanelBody section={section} roll={roll} room={room} draft={draft} sounds={sounds} busy={busy} onDraft={setDraft} onApply={onApply} onBack={onBack} />;
}

export function RollPanelBody({
  section,
  roll,
  room,
  draft,
  sounds,
  busy,
  onDraft,
  onApply,
  onBack,
}: {
  section: string;
  roll: Pick<SnareRoll, 'key' | 'atBar'>;
  room: number;
  draft: RollDraft;
  sounds: readonly { id: string; name: string }[];
  busy: boolean;
  onDraft(d: RollDraft): void;
  onApply(request: RollRequest): void;
  onBack(): void;
}) {
  const out = requestOf(section, roll, draft);
  const problem = 'problem' in out ? out.problem : undefined;
  const spb = draft.stepsPerBar;
  const perBeat = spb / 4;
  const soundOptions = (current: string, none: string) => {
    const known = sounds.some((s) => s.id === current);
    return (
      <>
        {current === '' ? <option value="">{none}</option> : null}
        {current !== '' && !known ? <option value={current}>Unknown sound {current}</option> : null}
        {sounds.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </>
    );
  };
  const field = 'h-8 rounded-[6px] border border-line bg-[#26272b] px-2 text-[13px] text-white';
  const riseField = (key: 'from' | 'semitones' | 'to', label: string, step: string, max: string) => (
    <input
      type="text"
      inputMode={step === '1' ? 'numeric' : 'decimal'}
      title={`0 to ${max}`}
      aria-label={label}
      data-producer="roll-rise"
      data-producer-key={key}
      value={draft.rise[key]}
      onChange={(e) => onDraft({ ...draft, rise: { ...draft.rise, [key]: e.target.value } })}
      className={`${field} w-[72px]`}
    />
  );

  return (
    <section aria-label="Snare roll" className="text-white">
      <div className="mb-3 flex items-center gap-3">
        <button type="button" onClick={onBack} className="h-7 rounded-full px-2 text-[12px] text-white/70 hover:bg-white/10 hover:text-white">
          ← Back
        </button>
        <h3 className="text-[14px] font-semibold">Snare roll up to {rollPlace(section, roll.atBar)}</h3>
      </div>
      <p className="mb-3 text-[12px] text-white/55">
        The roll builds up to {roll.atBar === undefined ? 'the next section' : `bar ${roll.atBar}`}. Click a step to put a hit there or take it away. Its hits rise
        from the first to the last: louder and higher.
      </p>

      <div className="mb-3 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-[13px]">
        {ROLL_LANES.map((lane, i) => (
          <label key={lane} className="contents">
            <span className="text-white/75">{LANE_LABEL[lane]} plays</span>
            <select
              data-producer="roll-sound"
              data-producer-key={String(i + 1)}
              value={i === 0 ? draft.soundId : draft.soundId2}
              onChange={(e) => onDraft(i === 0 ? { ...draft, soundId: e.target.value } : { ...draft, soundId2: e.target.value })}
              className={field}
            >
              {soundOptions(i === 0 ? draft.soundId : draft.soundId2, i === 0 || draft.soundId === '' ? 'Picked by the song' : 'The same as Snare 1')}
            </select>
          </label>
        ))}
        <div className="contents">
          <span className="text-white/75">Lasts</span>
          <span className="flex items-center gap-2">
            <select data-producer="roll-length" aria-label="Length in bars" value={String(draft.lengthInBars)} onChange={(e) => onDraft(withLength(draft, Number(e.target.value)))} className={field}>
              {Array.from({ length: room }, (_, k) => k + 1).map((n) => (
                <option key={n} value={String(n)}>
                  {n} {n === 1 ? 'bar' : 'bars'}
                </option>
              ))}
            </select>
            <span className="text-white/55">Steps</span>
            <select
              data-producer="roll-steps"
              aria-label="Steps a bar"
              value={String(spb)}
              onChange={(e) => onDraft(withSteps(draft, Number(e.target.value) as RollStepsPerBar))}
              className={field}
            >
              {ROLL_STEPS_PER_BAR.map((n) => (
                <option key={n} value={String(n)}>
                  {STEPS_LABEL[n]}
                </option>
              ))}
            </select>
          </span>
        </div>
        <span className="text-white/75">Rise</span>
        <span className="flex flex-wrap items-center gap-2 text-white/75">
          Starts at velocity {riseField('from', 'Starts at velocity', '0.05', '1')}, ends at velocity {riseField('to', 'Ends at velocity', '0.05', '1')}, rises by{' '}
          {riseField('semitones', 'Rises by semitones', '1', '24')} semitones
        </span>
      </div>

      <div className="mb-3 flex flex-col gap-2" aria-label="Steps">
        {Array.from({ length: draft.lengthInBars }, (_, bar) => (
          <div key={bar} className="rounded-[6px] bg-white/[0.03] px-2 py-1.5">
            <div className="mb-1 text-[11px] text-white/45">Bar {bar + 1}</div>
            {ROLL_LANES.map((lane) => (
              <div key={lane} className="mb-0.5 grid grid-cols-[56px_1fr] items-center gap-2">
                <span className="text-[11px] text-white/60">{LANE_LABEL[lane]}</span>
                <div className="grid h-5" style={{ gridTemplateColumns: `repeat(${spb}, minmax(0, 1fr))` }}>
                  {Array.from({ length: spb }, (_, k) => {
                    const step = bar * spb + k;
                    const on = draft.lanes[lane][step] === 'x';
                    const beatShade = Math.floor(k / perBeat) % 2 === 0 ? 'bg-white/[0.07]' : 'bg-white/[0.13]';
                    return (
                      <button
                        key={k}
                        type="button"
                        data-producer="roll-step"
                        data-producer-key={`${lane}:${step}`}
                        aria-pressed={on}
                        aria-label={`${LANE_LABEL[lane]}, bar ${bar + 1}, step ${k + 1}`}
                        disabled={busy}
                        onClick={() => onDraft(toggleStep(draft, lane, step))}
                        className={`h-full border-r border-black/30 ${on ? (lane === 'snareDrum1' ? 'bg-amber-400' : 'bg-sky-400') : beatShade} hover:bg-white/40`}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>

      <div className="flex items-center justify-end gap-3">
        {problem !== undefined ? <span className="text-[12px] text-err">{problem}</span> : null}
        <button
          type="button"
          data-producer="roll-apply"
          disabled={busy || problem !== undefined}
          onClick={() => {
            if ('request' in out) onApply(out.request);
          }}
          className="h-8 rounded-full bg-white px-4 text-[13px] font-semibold text-black disabled:opacity-40"
        >
          Apply
        </button>
      </div>
    </section>
  );
}

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';

import type { Song } from '@casperaki/song-schema';
import { chopsOverlap } from '@casperaki/song-schema/schemas';

import { sectionSyllables, type ChopOptions, type SectionSyllables } from '../../api/tracks';

const CONTENT = 'w-[min(560px,calc(100vw-2rem))] max-w-none gap-0 rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none';

/** Where the chops play: in place of the section's singing, under it, or only where the lead does not sing. */
export type ChopsPlace = 'replace' | 'under' | 'gaps';

const PLACES: readonly { id: ChopsPlace; label: string }[] = [
  { id: 'replace', label: 'Instead of the singing' },
  { id: 'under', label: 'Under the singing' },
  { id: 'gaps', label: 'Only in the gaps' },
];
const BLIPS: readonly { id: ChopOptions['blips']; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'some', label: 'Some' },
  { id: 'every', label: 'Every riff' },
];
const DELAYS: readonly { id: ChopOptions['delay']; label: string }[] = [
  { id: null, label: 'Off' },
  { id: '1/8', label: '1/8' },
  { id: '3/16', label: 'Dotted 1/8' },
  { id: '1/4', label: '1/4' },
];
const FIFTHS: readonly { id: -1 | 0 | 1; label: string }[] = [
  { id: -1, label: 'A fifth lower' },
  { id: 0, label: 'As sung' },
  { id: 1, label: 'A fifth higher' },
];
const NOTES: readonly { id: 'scale' | 'chord'; label: string }[] = [
  { id: 'scale', label: 'Chord on the beat, scale between' },
  { id: 'chord', label: 'Chord notes only' },
];
const RHYTHMS: readonly { id: 'riff' | 'beats' | 'halves'; label: string }[] = [
  { id: 'riff', label: 'Syncopated' },
  { id: 'beats', label: 'Every beat' },
  { id: 'halves', label: 'Beats 1 and 3' },
];
const LOWPASS: readonly { id: ChopOptions['lowpassHz']; label: string }[] = [
  { id: null, label: 'Off' },
  { id: 4000, label: '4 kHz' },
  { id: 2000, label: '2 kHz' },
  { id: 1000, label: '1 kHz' },
  { id: 500, label: '500 Hz' },
  { id: 250, label: '250 Hz' },
];

/** The sound choices remembered in this browser for the next chops (the words are the section's own). */
type Remembered = Pick<ChopOptions, 'stutter' | 'blips' | 'lowpassHz' | 'delay'> & { fifth: -1 | 0 | 1; notes: 'scale' | 'chord'; rhythm: 'riff' | 'beats' | 'halves' };
const REMEMBER_KEY = 'casperaki:chops-sound';
const DEFAULT_SOUND: Remembered = { stutter: true, blips: 'some', lowpassHz: null, delay: null, fifth: 0, notes: 'scale', rhythm: 'riff' };

function remembered(): Remembered {
  const raw = localStorage.getItem(REMEMBER_KEY);
  if (raw === null) return DEFAULT_SOUND;
  const r = JSON.parse(raw) as Partial<Remembered>;
  return {
    stutter: typeof r.stutter === 'boolean' ? r.stutter : DEFAULT_SOUND.stutter,
    blips: BLIPS.some((b) => b.id === r.blips) ? r.blips! : DEFAULT_SOUND.blips,
    lowpassHz: LOWPASS.some((l) => l.id === r.lowpassHz) ? r.lowpassHz! : DEFAULT_SOUND.lowpassHz,
    delay: DELAYS.some((d) => d.id === r.delay) ? r.delay! : DEFAULT_SOUND.delay,
    fifth: FIFTHS.some((o) => o.id === r.fifth) ? r.fifth! : DEFAULT_SOUND.fifth,
    notes: NOTES.some((n) => n.id === r.notes) ? r.notes! : DEFAULT_SOUND.notes,
    rhythm: RHYTHMS.some((n) => n.id === r.rhythm) ? r.rhythm! : DEFAULT_SOUND.rhythm,
  };
}

/** A row of choices, one picked. */
function Choices<T>({ label, items, value, onPick }: { label: string; items: readonly { id: T; label: string }[]; value: T; onPick(v: T): void }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-[92px] shrink-0 text-[13px] text-white/60">{label}</span>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={label}>
        {items.map((it) => (
          <button
            key={String(it.id)}
            type="button"
            role="radio"
            aria-checked={value === it.id}
            onClick={() => onPick(it.id)}
            className={`h-8 rounded-full border px-3 text-[13px] ${value === it.id ? 'border-white bg-white text-black' : 'border-white/25 text-white/80 hover:border-white/60'}`}
          >
            {it.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Turn into / Add / Change vocal chops (owner 2026-12-13: "more creative control"): which held syllables they sing (the
 * two ready-made picks, or any), the riff (Another riff), the stutter, the blips, a low-pass filter, and where they
 * play; then make them.
 */
export function ChopsDialog({
  song,
  section,
  place: startPlace,
  changing,
  made,
  onMake,
  onClose,
}: {
  song: Song;
  section: string;
  place: ChopsPlace;
  /** The section has chops already: making replaces them. */
  changing: boolean;
  /** How the chops being edited were made (absent: new chops, or chops made before this was kept). */
  made?: ChopOptions;
  onMake(options: ChopOptions, place: ChopsPlace): void;
  onClose(): void;
}) {
  const syllables = useQuery({ queryKey: ['chop-syllables', section, song], queryFn: () => sectionSyllables(song, section), staleTime: Infinity });
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className={CONTENT}>
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">{changing ? `Edit the vocal chops of ${section}` : `Vocal chops for ${section}`}</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">Cut from its own singing. Pick the words they sing and how they sound.</DialogDescription>
        </div>
        {syllables.isError ? (
          <p className="px-5 py-4 text-[13px] text-err" role="alert">
            Could not read the sung words: {syllables.error.message}
          </p>
        ) : !syllables.data ? (
          <p className="px-5 py-4 text-[13px] text-white/55">Reading the sung words…</p>
        ) : (
          <ChopsForm held={syllables.data} made={made} startPlace={startPlace} changing={changing} onMake={onMake} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ChopsForm({ held, made, startPlace, changing, onMake, onClose }: { held: SectionSyllables; made: ChopOptions | undefined; startPlace: ChopsPlace; changing: boolean; onMake(options: ChopOptions, place: ChopsPlace): void; onClose(): void }) {
  // Editing chops starts from how they were made (owner 2026-12-13: "I don't want to start over"), unless the words
  // they picked are no longer sung there.
  const kept = made !== undefined && made.pick.every((i) => i < held.syllables.length) ? made : undefined;
  const [pick, setPick] = useState<readonly number[]>(kept?.pick ?? held.presets.line);
  const [sound, setSound] = useState<Remembered>(() => (kept ? { stutter: kept.stutter, blips: kept.blips, lowpassHz: kept.lowpassHz, delay: kept.delay, fifth: kept.fifth ?? 0, notes: kept.notes ?? 'scale', rhythm: kept.rhythm ?? 'riff' } : remembered()));
  const [variation, setVariation] = useState(kept?.variation ?? 0);
  // running into the next word (owner 2026-12-13): on for the simple rhythms, off for the riff, until chosen
  const [overlap, setOverlap] = useState(() => chopsOverlap(kept ?? { rhythm: sound.rhythm }));
  const [place, setPlace] = useState<ChopsPlace>(kept?.gapsOnly ? 'gaps' : startPlace);
  const toggle = (i: number) => setPick((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i].sort((a, b) => a - b)));
  const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  const lines = [...new Set(held.syllables.map((s) => s.line))];
  const make = (v: number) => {
    localStorage.setItem(REMEMBER_KEY, JSON.stringify(sound));
    onMake({ pick: [...pick], variation: v, ...sound, overlap, gapsOnly: place === 'gaps' }, place);
  };
  return (
    <>
      <div className="flex flex-col gap-3 border-b border-line/60 px-5 py-4">
        <div className="flex items-center gap-2">
          <span className="w-[92px] shrink-0 text-[13px] text-white/60">Words</span>
          {(
            [
              ['line', 'Held words in order'],
              ['pair', 'Two held words'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setPick(held.presets[id])}
              className={`h-8 rounded-full border px-3 text-[13px] ${same(pick, held.presets[id]) ? 'border-white bg-white text-black' : 'border-white/25 text-white/80 hover:border-white/60'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="ml-[104px] flex max-h-[160px] flex-col gap-1 overflow-y-auto" aria-label="The held words, by line: click to pick">
          {lines.map((line) => (
            <div key={line} className="flex flex-wrap gap-1">
              {held.syllables.map((s, i) =>
                s.line !== line ? null : (
                  <button
                    key={i}
                    type="button"
                    aria-pressed={pick.includes(i)}
                    onClick={() => toggle(i)}
                    className={`h-7 rounded-[6px] border px-2 text-[13px] ${pick.includes(i) ? 'border-amber-300 bg-amber-300/20 text-white' : 'border-white/15 text-white/50 hover:text-white'}`}
                  >
                    {s.word}
                  </button>
                ),
              )}
            </div>
          ))}
        </div>
        <Choices label="Pitch" items={FIFTHS} value={sound.fifth} onPick={(fifth) => setSound({ ...sound, fifth })} />
        <Choices
          label="Rhythm"
          items={RHYTHMS}
          value={sound.rhythm}
          onPick={(rhythm) => {
            setSound({ ...sound, rhythm });
            setOverlap(chopsOverlap({ rhythm }));
          }}
        />
        <Choices label="Into next word" items={[{ id: true, label: 'On' }, { id: false, label: 'Off' }]} value={overlap} onPick={setOverlap} />
        <Choices label="Notes" items={NOTES} value={sound.notes} onPick={(notes) => setSound({ ...sound, notes })} />
        <div className="flex items-center gap-3">
          <span className="w-[92px] shrink-0 text-[13px] text-white/60">Riff</span>
          <input
            type="number"
            min={1}
            step={1}
            value={variation + 1}
            aria-label="Riff number: the same number always makes the same riff"
            title="The same number always makes the same riff"
            onChange={(e) => {
              const n = Number.parseInt(e.target.value, 10);
              if (Number.isInteger(n) && n >= 1) setVariation(n - 1);
            }}
            className="h-8 w-20 rounded-[6px] border border-white/25 bg-transparent px-2 text-[13px] text-white"
          />
          <span className="text-[12px] text-white/45">the same number always makes the same riff</span>
        </div>
        <Choices label="Stutter" items={[{ id: true, label: 'On' }, { id: false, label: 'Off' }]} value={sound.stutter} onPick={(stutter) => setSound({ ...sound, stutter })} />
        <Choices label="Blips" items={BLIPS} value={sound.blips} onPick={(blips) => setSound({ ...sound, blips })} />
        <Choices label="Low-pass" items={LOWPASS} value={sound.lowpassHz} onPick={(lowpassHz) => setSound({ ...sound, lowpassHz })} />
        <Choices label="Delay" items={DELAYS} value={sound.delay} onPick={(delay) => setSound({ ...sound, delay })} />
        <Choices label="Plays" items={PLACES} value={place} onPick={setPlace} />
      </div>
      <div className="flex items-center justify-between gap-2 px-5 py-4">
        <span className="text-[12px] text-white/45">{pick.length === 0 ? 'Pick at least one word.' : `${pick.length} word${pick.length === 1 ? '' : 's'} taking turns · riff ${variation + 1}`}</span>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="h-10 rounded-full px-4 text-[14px] text-white/70 hover:text-white">
            Cancel
          </button>
          <button
            type="button"
            disabled={pick.length === 0}
            title="The same words and sound on another riff"
            onClick={() => {
              setVariation(variation + 1);
              make(variation + 1);
            }}
            className="h-10 rounded-full border border-white/25 px-4 text-[14px] text-white hover:border-white/60 disabled:opacity-40"
          >
            Another riff
          </button>
          <button type="button" disabled={pick.length === 0} onClick={() => make(variation)} className="h-10 rounded-full bg-white/15 px-5 text-[14px] font-semibold text-white hover:bg-white/25 disabled:opacity-40">
            {changing ? 'Apply' : 'Make chops'}
          </button>
        </div>
      </div>
    </>
  );
}

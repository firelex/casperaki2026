import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';

import type { Song } from '@casperaki/song-schema';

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
const LOWPASS: readonly { id: ChopOptions['lowpassHz']; label: string }[] = [
  { id: null, label: 'Off' },
  { id: 4000, label: '4 kHz' },
  { id: 2000, label: '2 kHz' },
  { id: 1000, label: '1 kHz' },
];

/** The sound choices remembered in this browser for the next chops (the words are the section's own). */
type Remembered = Pick<ChopOptions, 'stutter' | 'blips' | 'lowpassHz'>;
const REMEMBER_KEY = 'casperaki:chops-sound';
const DEFAULT_SOUND: Remembered = { stutter: true, blips: 'some', lowpassHz: null };

function remembered(): Remembered {
  const raw = localStorage.getItem(REMEMBER_KEY);
  if (raw === null) return DEFAULT_SOUND;
  const r = JSON.parse(raw) as Partial<Remembered>;
  return {
    stutter: typeof r.stutter === 'boolean' ? r.stutter : DEFAULT_SOUND.stutter,
    blips: BLIPS.some((b) => b.id === r.blips) ? r.blips! : DEFAULT_SOUND.blips,
    lowpassHz: LOWPASS.some((l) => l.id === r.lowpassHz) ? r.lowpassHz! : DEFAULT_SOUND.lowpassHz,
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
  onMake,
  onClose,
}: {
  song: Song;
  section: string;
  place: ChopsPlace;
  /** The section has chops already: making replaces them. */
  changing: boolean;
  onMake(options: ChopOptions, place: ChopsPlace): void;
  onClose(): void;
}) {
  const syllables = useQuery({ queryKey: ['chop-syllables', section, song], queryFn: () => sectionSyllables(song, section), staleTime: Infinity });
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className={CONTENT}>
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">{changing ? `Change the vocal chops of ${section}` : `Vocal chops for ${section}`}</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">Cut from its own singing. Pick the words they sing and how they sound.</DialogDescription>
        </div>
        {syllables.isError ? (
          <p className="px-5 py-4 text-[13px] text-err" role="alert">
            Could not read the sung words: {syllables.error.message}
          </p>
        ) : !syllables.data ? (
          <p className="px-5 py-4 text-[13px] text-white/55">Reading the sung words…</p>
        ) : (
          <ChopsForm section={section} held={syllables.data} startPlace={startPlace} changing={changing} onMake={onMake} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A section's last words and riff (kept in this browser): changing its chops starts from them. */
const sectionKey = (section: string) => `casperaki:chops:${section}`;
function lastOf(section: string, held: SectionSyllables): { pick: readonly number[]; variation: number } | undefined {
  const raw = localStorage.getItem(sectionKey(section));
  if (raw === null) return undefined;
  const r = JSON.parse(raw) as { pick?: unknown; variation?: unknown };
  const pick = Array.isArray(r.pick) && r.pick.every((i) => Number.isInteger(i) && i >= 0 && i < held.syllables.length) ? (r.pick as number[]) : undefined;
  if (pick === undefined || pick.length === 0 || typeof r.variation !== 'number') return undefined;
  return { pick, variation: r.variation };
}

function ChopsForm({ section, held, startPlace, changing, onMake, onClose }: { section: string; held: SectionSyllables; startPlace: ChopsPlace; changing: boolean; onMake(options: ChopOptions, place: ChopsPlace): void; onClose(): void }) {
  const last = changing ? lastOf(section, held) : undefined;
  const [pick, setPick] = useState<readonly number[]>(last?.pick ?? held.presets.line);
  const [sound, setSound] = useState<Remembered>(remembered);
  const [variation, setVariation] = useState(last?.variation ?? 0);
  const [place, setPlace] = useState<ChopsPlace>(startPlace);
  const toggle = (i: number) => setPick((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i].sort((a, b) => a - b)));
  const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  const lines = [...new Set(held.syllables.map((s) => s.line))];
  const make = (v: number) => {
    localStorage.setItem(REMEMBER_KEY, JSON.stringify(sound));
    localStorage.setItem(sectionKey(section), JSON.stringify({ pick, variation: v }));
    onMake({ pick, variation: v, ...sound, gapsOnly: place === 'gaps' }, place);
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
        <Choices label="Stutter" items={[{ id: true, label: 'On' }, { id: false, label: 'Off' }]} value={sound.stutter} onPick={(stutter) => setSound({ ...sound, stutter })} />
        <Choices label="Blips" items={BLIPS} value={sound.blips} onPick={(blips) => setSound({ ...sound, blips })} />
        <Choices label="Low-pass" items={LOWPASS} value={sound.lowpassHz} onPick={(lowpassHz) => setSound({ ...sound, lowpassHz })} />
        <Choices label="Plays" items={PLACES} value={place} onPick={setPlace} />
      </div>
      <div className="flex items-center justify-between gap-2 px-5 py-4">
        <span className="text-[12px] text-white/45">{pick.length === 0 ? 'Pick at least one word.' : `${pick.length} word${pick.length === 1 ? '' : 's'} taking turns${variation > 0 ? ` · riff ${variation + 1}` : ''}`}</span>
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
            {changing ? 'Remake chops' : 'Make chops'}
          </button>
        </div>
      </div>
    </>
  );
}

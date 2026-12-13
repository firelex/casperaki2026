import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';
import { ACE_INSTRUMENT_LABELS, ACE_INSTRUMENTS, isChordOrDrumTrack, TRANSITION_EFFECTS_TRACK, type AceInstrument } from '@casperaki/song-schema/ace-layer';
import { AllNone } from './AllNone';

const CONTENT = 'w-[min(480px,calc(100vw-2rem))] max-w-none gap-0 rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none';

/** The bars a selection covers, as the dialog names them ("bars 5–12"): bar numbers from 1, end inclusive. */
export function selectionBars(range: { startBar: number; endBar: number }): string {
  const first = Math.floor(range.startBar) + 1;
  const last = Math.ceil(range.endBar);
  return first === last ? `bar ${first}` : `bars ${first}–${last}`;
}

/** A section's kind ("chorus2" → "chorus"), as the brain names it. */
export function sectionKindOf(name: string): string {
  const m = /^[A-Za-z]+/u.exec(name);
  if (!m) throw new Error(`the section "${name}" has no kind (its name does not start with letters)`);
  return m[0];
}

/** The kinds of section a song has, in order of first appearance. */
export function sectionKindsOf(sections: readonly string[]): string[] {
  return [...new Set(sections.map(sectionKindOf))];
}

/** "preChorus" → "pre-chorus". */
const kindLabel = (kind: string) => kind.replace(/([a-z])([A-Z])/gu, '$1-$2').toLowerCase();

/**
 * Add ACE layer (docs/superpowers/specs/2026-11-25-ace-layer-design.md): choose the instrument, optional style words
 * and what it covers (the whole song, or the selection when there is one). ACE-Step plays the part over the song in the
 * background (the Tasks menu shows it); it goes in when playback stops, on an audio-only track "ACE <Instrument>".
 */
export function AceLayerDialog({
  selection,
  sections,
  tracks,
  onStart,
  onClose,
}: {
  /** The timeline's selection in bars from the song's start (end exclusive), if any. */
  selection: { startBar: number; endBar: number } | undefined;
  /** The song's section names, in order. */
  sections: readonly string[];
  /** The song's tracks, in their order (what the AI may hear). */
  tracks: readonly string[];
  /** kinds: the section kinds ticked, or undefined when all are (the whole song); hears: the tracks the AI hears. */
  onStart(instrument: AceInstrument, words: string, range: { startBar: number; endBar: number } | undefined, kinds: string[] | undefined, hears: string[]): void;
  onClose(): void;
}) {
  const allKinds = sectionKindsOf(sections);
  const [kinds, setKinds] = useState<string[]>(allKinds);
  const [instrument, setInstrument] = useState<AceInstrument>('guitar');
  const [words, setWords] = useState('');
  const [onSelection, setOnSelection] = useState(selection !== undefined);
  // What the AI hears, track by track (owner 2026-12-13); at first the drums and chords (owner 2026-12-05: "just give ACE
  // the harmonies and the drum track so it doesn't get distracted by the rest").
  const hearable = [...tracks, TRANSITION_EFFECTS_TRACK];
  const chordsAndDrums = hearable.filter(isChordOrDrumTrack);
  const [hears, setHears] = useState<string[]>(chordsAndDrums);
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className={CONTENT}>
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">Add AI track</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">
            AI listens to the song and plays one more part over it. It arrives on its own track, which you can mute or remove.
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-5 px-5 py-5 text-[14px]">
          <label className="flex flex-col gap-2">
            <span className="text-[13px] text-white/60">Instrument</span>
            <select
              value={instrument}
              onChange={(e) => setInstrument(e.target.value as AceInstrument)}
              className="h-10 rounded-[8px] border border-line bg-transparent px-3 text-white"
            >
              {ACE_INSTRUMENTS.filter((i) => i !== 'adlibs' && i !== 'rap').map((i) => (
                <option key={i} value={i}>
                  {ACE_INSTRUMENT_LABELS[i]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-2">
            <span className="text-[13px] text-white/60">Style (optional)</span>
            <input
              value={words}
              maxLength={200}
              onChange={(e) => setWords(e.target.value)}
              placeholder="e.g. funky muted strums, warm, sparse"
              className="h-10 rounded-[8px] border border-line bg-transparent px-3 text-white placeholder:text-white/30"
            />
          </label>
          <fieldset className="flex flex-col gap-2">
            <span className="flex items-center justify-between text-[13px] text-white/60">
              The AI hears
              <span className="flex gap-2">
                <button
                  type="button"
                  className="rounded-full border border-white/25 px-2.5 py-0.5 text-[12px] text-white/70 hover:border-white/60 hover:text-white"
                  onClick={() => setHears(chordsAndDrums)}
                >
                  Drums and chords
                </button>
                <AllNone onAll={() => setHears([...hearable])} onNone={() => setHears([])} />
              </span>
            </span>
            <div className="flex max-h-40 flex-wrap gap-x-5 gap-y-2 overflow-y-auto">
              {hearable.map((t) => (
                <label key={t} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={hears.includes(t)}
                    onChange={(e) => setHears(e.target.checked ? hearable.filter((x) => x === t || hears.includes(x)) : hears.filter((x) => x !== t))}
                  />
                  <span>{t}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="flex flex-col gap-2">
            <span className="text-[13px] text-white/60">Covers</span>
            <label className="flex items-center gap-3">
              <input type="radio" checked={!onSelection} onChange={() => setOnSelection(false)} />
              <span>The whole song</span>
            </label>
            {selection ? (
              <label className="flex items-center gap-3">
                <input type="radio" checked={onSelection} onChange={() => setOnSelection(true)} />
                <span>{selectionBars(selection)} (the selection)</span>
              </label>
            ) : null}
          </fieldset>
          <fieldset className="flex flex-col gap-2">
            <span className="flex items-center justify-between text-[13px] text-white/60">
              In these sections
              <AllNone onAll={() => setKinds([...allKinds])} onNone={() => setKinds([])} />
            </span>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {allKinds.map((k) => (
                <label key={k} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={kinds.includes(k)}
                    onChange={(e) => setKinds(e.target.checked ? allKinds.filter((x) => x === k || kinds.includes(x)) : kinds.filter((x) => x !== k))}
                  />
                  <span>{kindLabel(k)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        <div className="flex justify-end gap-2 border-t border-line/60 px-5 py-4">
          <button type="button" onClick={onClose} className="h-10 rounded-full px-4 text-[14px] text-white/70 hover:text-white">
            Cancel
          </button>
          <button
            type="button"
            disabled={kinds.length === 0 || hears.length === 0}
            onClick={() => onStart(instrument, words, onSelection ? selection : undefined, kinds.length === allKinds.length ? undefined : kinds, hears)}
            className="h-10 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000] disabled:opacity-40"
          >
            Add layer
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

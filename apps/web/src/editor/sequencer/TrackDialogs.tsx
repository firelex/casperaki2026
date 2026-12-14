import { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';

import { SoundBrowser, stopSoundPreview } from '../sounds/SoundBrowser';
import { rangeLabel, rangeWarning } from '../sounds/rangeWarning';

import type { DrumKitChoice, DrumKitRow, InstrumentFamily, TrackOptions } from '../../api/tracks';
import type { SeqSection } from '../sequencerModel';

const CONTENT =
  'w-[min(560px,calc(100vw-2rem))] max-w-none gap-0 rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none';

/** Pick another sound for a track: of its own kind, or of another kind (owner 2026-12-13: switch the track to another
 *  instrument), which makes a new track of that kind in the same sections in its place. */
export function ChangeSoundDialog({
  track,
  options,
  songStyle,
  notes,
  onPick,
  onPickKind,
  onClose,
}: {
  track: string;
  options: TrackOptions;
  /** The song's style: the list starts with the sounds that suit it. */
  songStyle: string | undefined;
  /** The track's notes (MIDI), to warn when a sound plays them in another octave than now. */
  notes: readonly number[];
  onPick(soundId: string): void;
  /** A sound of another kind: the track turned into that kind of instrument. */
  onPickKind(family: InstrumentFamily, soundId: string, name: string): void;
  onClose(): void;
}) {
  const info = options.tracks[track];
  if (!info) throw new Error(`No options for track "${track}".`);
  if (!info.family || info.family === 'drums') throw new Error(`The sound of ${track} cannot be changed here.`);
  const own = info.family;
  const kinds = options.families.filter((f): f is typeof f & { family: typeof own } => f.family !== 'drums' && f.sounds.length > 0);
  type Kind = typeof own;
  const [kind, setKind] = useState<Kind>(own);
  const family = kinds.find((f) => f.family === kind);
  if (!family) throw new Error(`No ${kind} sounds are offered for ${track}.`);
  const otherKind = kind !== own;
  // Stop a preview still playing when the dialog closes.
  useEffect(() => stopSoundPreview, []);
  /** A sound picked that plays the part in another octave: asked about before it goes in (owner 2026-12-13). */
  const [asking, setAsking] = useState<{ id: string; name: string; warning: string } | undefined>(undefined);
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className="flex h-[min(86vh,900px)] w-[min(1200px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden rounded-[12px] border border-line bg-[#1b1c1f] p-0 text-white sm:max-w-none">
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">Change the sound of {track}</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">
            {otherKind
              ? `Another kind of instrument: ${track} is replaced by a new ${family.label.toLowerCase()} track in the same sections, with a part written for it (Ctrl+Z brings ${track} back).`
              : `Every ${family.label.toLowerCase()} sound in the library, with the notes it plays. Press play to hear a pattern with it. The part keeps its notes where the new sound can play them.`}
          </DialogDescription>
          <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Kind of instrument">
            {kinds.map((f) => (
              <button
                key={f.family}
                type="button"
                onClick={() => {
                  setAsking(undefined);
                  setKind(f.family);
                }}
                className={`h-7 rounded-full border px-3 text-[12px] ${f.family === kind ? 'border-white bg-white text-black' : 'border-white/25 text-white hover:border-white'}`}
              >
                {f.label}
                {f.family === own ? ' (now)' : ''}
              </button>
            ))}
          </div>
        </div>
        <SoundBrowser
          key={kind}
          source={{ useAs: kind }}
          songStyle={songStyle}
          title={`${family.label} sounds`}
          actionLabel=""
          highlight={info.soundId ?? undefined}
          autoFocus
          action={(s) => {
            if (s.id === info.soundId) return <span className="text-[12px] text-white/50">{rangeLabel(info.range)} · Current</span>;
            const warning = otherKind ? undefined : rangeWarning(notes, info.range, s.range);
            return (
              <span className="flex items-center gap-2">
                <span className="text-[11px] whitespace-nowrap text-white/50" title="The notes this sound plays (others are moved by octaves into them)">
                  {rangeLabel(s.range)}
                </span>
                {warning ? (
                  <span className="text-[13px] text-amber-300" title={warning} aria-label={warning}>
                    ⚠
                  </span>
                ) : null}
                <button
                  type="button"
                  data-producer="sound-use"
                  data-producer-key={s.id}
                  onClick={() => (otherKind ? onPickKind(kind, s.id, s.name) : warning ? setAsking({ id: s.id, name: s.name, warning }) : onPick(s.id))}
                  className="h-7 rounded-full border border-white/25 px-4 text-[12px] text-white hover:border-white hover:bg-white hover:text-black"
                  title={otherKind ? `Replace ${track} with a ${family.label.toLowerCase()} track playing ${s.name}` : warning ? `${s.name}: ${warning}` : `Put ${s.name} on ${track}`}
                >
                  Use
                </button>
              </span>
            );
          }}
        />
        {asking ? (
          <div className="flex items-center gap-3 border-t border-amber-300/40 bg-amber-300/10 px-5 py-3 text-[13px]" role="alert">
            <span className="text-amber-300">⚠</span>
            <span className="flex-1 text-white/85">
              <b className="text-white">{asking.name}</b> on {track}: {asking.warning}
            </span>
            <button type="button" className="h-7 rounded-full border border-white/25 px-4 text-[12px] text-white hover:border-white" onClick={() => setAsking(undefined)}>
              Cancel
            </button>
            <button type="button" data-producer="sound-use-anyway" className="h-7 rounded-full bg-white px-4 text-[12px] text-black hover:bg-white/85" onClick={() => onPick(asking.id)}>
              Use it anyway
            </button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Replace one drum of the kit with a library hit of its kind (with previews). */
export function DrumSoundDialog({
  row,
  songStyle,
  onPick,
  onClose,
}: {
  row: DrumKitRow;
  /** The song's style: the list starts with the sounds that suit it. */
  songStyle: string | undefined;
  onPick(soundId: string, name: string): void;
  onClose(): void;
}) {
  useEffect(() => stopSoundPreview, []);
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className="z-[80] flex h-[min(86vh,900px)] w-[min(1200px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden rounded-[12px] border border-line bg-[#1b1c1f] p-0 text-white sm:max-w-none">
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">Replace the {row.label.toLowerCase()}</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">
            Now: {row.name ?? 'no sound'}
            {row.overridden ? ' (replaced)' : ' (the style’s own)'}. Press play to hear a sound in a groove; the drum pattern stays as it is.
          </DialogDescription>
        </div>
        <SoundBrowser
          source={{ family: row.family }}
          songStyle={songStyle}
          title={`${row.label} sounds`}
          actionLabel=""
          highlight={row.soundId ?? undefined}
          autoFocus
          action={(s) =>
            s.id === row.soundId ? (
              <span className="text-[12px] text-white/50">Current</span>
            ) : (
              <button
                type="button"
                onClick={() => onPick(s.id, s.name)}
                className="h-7 rounded-full border border-white/25 px-4 text-[12px] text-white hover:border-white hover:bg-white hover:text-black"
                title={`Use ${s.name} as the ${row.label.toLowerCase()}`}
              >
                Use
              </button>
            )
          }
        />
      </DialogContent>
    </Dialog>
  );
}

/** Change sound on the drum track (owner 2026-12-13): a whole kit at once, a style's kit, or the song's own again.
 *  The drum pattern stays as it is; one drum alone is replaced from the drum window (right-click a drum). */
export function DrumKitDialog({ kits, onPick, onClose }: { kits: readonly DrumKitChoice[] | { error: string } | undefined; onPick(kit: string | null, label: string): void; onClose(): void }) {
  const own = Array.isArray(kits) ? kits[0] : undefined;
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className="z-[80] flex max-h-[min(86vh,760px)] w-[min(520px,calc(100vw-2rem))] flex-col gap-0 overflow-hidden rounded-[12px] border border-line bg-[#1b1c1f] p-0 text-white">
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">Change the drum kit</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">
            Every drum at once, as another style plays them; the drum pattern stays as it is. To change one drum, open the drums and right-click it.
          </DialogDescription>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {kits === undefined ? (
            <p className="px-3 py-2 text-[13px] text-white/50">Loading the kits…</p>
          ) : 'error' in kits ? (
            <p className="px-3 py-2 text-[13px] text-red-300">{kits.error}</p>
          ) : (
            kits.map((k, i) => (
              <div key={k.kit} className="flex items-center justify-between gap-3 rounded-[8px] px-3 py-2 hover:bg-white/[0.04]">
                <span className="text-[14px]">
                  {k.label} kit{i === 0 ? <span className="text-white/45"> · the song’s own</span> : null}
                </span>
                {k.current ? (
                  <span className="text-[12px] text-white/50">Current</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => (i === 0 ? onPick(null, k.label) : onPick(k.kit, k.label))}
                    className="h-7 rounded-full border border-white/25 px-4 text-[12px] text-white hover:border-white hover:bg-white hover:text-black"
                  >
                    Use
                  </button>
                )}
              </div>
            ))
          )}
          {own && !own.current && !(Array.isArray(kits) && kits.some((k) => k.current)) ? (
            <p className="px-3 pt-2 text-[12px] text-white/40">Some drums were replaced one by one, so no kit is current.</p>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Add a track: pick the family (and optionally the sound) and the sections it plays in. */
export function AddTrackDialog({
  options,
  hasDrums,
  sections,
  initialSections,
  onAdd,
  onClose,
}: {
  options: TrackOptions;
  /** The song has a drum track already (the engine plays one kit). */
  hasDrums: boolean;
  sections: readonly SeqSection[];
  initialSections: readonly string[];
  onAdd(family: InstrumentFamily, segments: string[], soundId: string | undefined): void;
  onClose(): void;
}) {
  const [family, setFamily] = useState<InstrumentFamily | undefined>(undefined);
  const [soundId, setSoundId] = useState<string>('');
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(initialSections));
  const sounds = useMemo(() => options.families.find((f) => f.family === family)?.sounds ?? [], [options, family]);
  const ready = family !== undefined && chosen.size > 0;
  const toggle = (name: string) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className={CONTENT}>
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">Add a track</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">
            Casperaki writes a part for it that fits the song&rsquo;s chords and groove.
          </DialogDescription>
        </div>

        <div className="flex flex-col gap-5 px-5 py-5">
          <fieldset>
            <legend className="mb-2 text-[13px] text-white/60">Instrument</legend>
            <div className="flex flex-wrap gap-2">
              {options.families.map((f) => (
                <button
                  key={f.family}
                  type="button"
                  disabled={f.family === 'drums' && hasDrums}
                  title={f.family === 'drums' && hasDrums ? 'The song already has drums: right-click them for a new pattern' : undefined}
                  aria-pressed={family === f.family}
                  data-producer="add-track-family"
                  data-producer-key={f.family}
                  onClick={() => {
                    setFamily(f.family);
                    setSoundId('');
                  }}
                  className={`h-9 rounded-full border px-4 text-[14px] ${
                    family === f.family ? 'border-white bg-white text-black' : 'border-line text-white/80 hover:border-white/50'
                  } disabled:opacity-35`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </fieldset>

          {family && sounds.length > 0 ? (
            <label className="flex flex-col gap-2">
              <span className="text-[13px] text-white/60">Sound</span>
              <select
                data-producer="add-track-sound"
                value={soundId}
                onChange={(e) => setSoundId(e.target.value)}
                className="h-10 rounded-[8px] border border-line bg-bg px-3 text-[14px] text-white"
              >
                <option value="">Let Casperaki choose</option>
                {sounds.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <fieldset>
            <legend className="mb-2 flex w-full items-center justify-between text-[13px] text-white/60">
              <span>Plays in</span>
              <span className="flex gap-3">
                <button type="button" className="text-white/70 hover:text-white" onClick={() => setChosen(new Set(sections.map((s) => s.name)))}>
                  All
                </button>
                <button type="button" data-producer="add-track-none" className="text-white/70 hover:text-white" onClick={() => setChosen(new Set())}>
                  None
                </button>
              </span>
            </legend>
            <div className="flex flex-wrap gap-2">
              {sections.map((s) => (
                <button
                  key={s.name}
                  type="button"
                  aria-pressed={chosen.has(s.name)}
                  data-producer="add-track-section"
                  data-producer-key={s.name}
                  onClick={() => toggle(s.name)}
                  className={`h-8 rounded-[6px] border px-3 text-[13px] ${chosen.has(s.name) ? 'text-white' : 'border-line text-white/45'}`}
                  style={chosen.has(s.name) ? { borderColor: s.color, background: `color-mix(in srgb, ${s.color} 35%, transparent)` } : undefined}
                >
                  {s.name}
                </button>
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
            disabled={!ready}
            data-producer="add-track-confirm"
            onClick={() => family && onAdd(family, sections.filter((s) => chosen.has(s.name)).map((s) => s.name), soundId || undefined)}
            className="h-10 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000] disabled:opacity-40"
          >
            Add track
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

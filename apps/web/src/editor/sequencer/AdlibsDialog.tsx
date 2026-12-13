import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';
import type { AdlibsSettings, Song } from '@casperaki/song-schema';
import { ADLIBS_TRACK, adlibsOf } from '@casperaki/song-schema/adlibs';
import { vocalTakeCanonical } from '@casperaki/song-schema/vocal-take-input';
import { singersApi, singersQueryKey } from '../../api/singers';
import { suggestAdlibLines, type TrackEdit } from '../../api/tracks';
import { takeKey } from '../singing';
import { AllNone } from './AllNone';

const CONTENT = 'w-[min(520px,calc(100vw-2rem))] max-w-none gap-0 rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none';
const MAX_LINES = 12;

// Ad-libs sung by SoulX (docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md; owner 2026-12-13): short calls
// written on an "Ad-libs" vocal lane over and between the lead's lines, in harmony with it, sung by a singer of their
// own and panned wide. Apply writes them (setAdlibs, one undo) and then sings them (the "Sing ad-libs" task).

/** The first singer who is not the lead's (the lead's takes' singers), else the first singer. */
export function defaultAdlibSinger(singers: readonly { readonly id: string }[], leadSingers: readonly string[]): string | undefined {
  return (singers.find((s) => !leadSingers.includes(s.id)) ?? singers[0])?.id;
}

/** The dialog's first values: the stored settings when editing, else no lines, the final choruses and take 1. */
export function initialAdlibChoice(stored: AdlibsSettings | undefined, finals: readonly string[], offered: readonly string[]): { lines: string; sections: string[]; singerId: string | undefined; take: number } {
  // a stored section no longer offered (renamed or deleted before they were kept in step) has no box: not ticked
  if (stored) return { lines: stored.lines.join('\n'), sections: stored.sections.filter((x) => offered.includes(x)), singerId: stored.singerId, take: stored.take };
  return { lines: '', sections: [...finals], singerId: undefined, take: 1 };
}

/** Apply: the ad-libs written (`write`: the setAdlibs edit, answering the sections left without a phrase), then sung.
 *  Every section left empty: an Error, nothing sung. */
export async function applyAdlibs(
  settings: AdlibsSettings,
  deps: { write(settings: AdlibsSettings): Promise<{ empty: readonly string[] }>; sing(): Promise<void> },
): Promise<{ empty: string[] }> {
  const { empty } = await deps.write(settings);
  if (settings.sections.every((s) => empty.includes(s))) throw new Error('there was no room for an ad-lib in the sections chosen: choose other choruses or shorter lines');
  await deps.sing();
  return { empty: [...empty] };
}

export interface AdlibsMenuItem {
  readonly label: string;
  readonly action: 'open' | 'sing' | 'remove';
}

/** The Vocal track's ad-lib entries: Add ad-libs… (none yet); else Edit ad-libs…, Sing ad-libs again (a section's
 *  take missing, or stale: the keys of `staleTakes`) and Remove ad-libs. */
/** The song's ad-libs as written: their settings and the Ad-libs lane of every section (to tell when a rewrite is on
 *  the page). */
export function adlibLanes(song: Song): string {
  // the canonical (key-ordered) text a take is fingerprinted from: the same lanes read the same whatever their key order
  return JSON.stringify([adlibsOf(song) ?? null, ...song.songStructure.map((s) => vocalTakeCanonical(song, s.name, ADLIBS_TRACK))]);
}

/** Delete on the Ad-libs track (the whole track, or the sections picked) removes the ad-libs there, settings and sung
 *  takes too, so nothing of them is left behind; undefined for any other track (deleted as before). */
export function adlibsDeleteOp(track: string, sections?: readonly string[]): TrackEdit | undefined {
  if (track !== ADLIBS_TRACK) return undefined;
  return sections === undefined ? { kind: 'removeAdlibs' } : { kind: 'removeAdlibs', sections: [...sections] };
}

export function adlibsMenu(o: { has: boolean; sections: readonly string[]; sung: ReadonlySet<string>; stale: ReadonlySet<string> }): AdlibsMenuItem[] {
  if (!o.has) return [{ label: 'Add ad-libs…', action: 'open' }];
  const unsung = o.sections.some((s) => !o.sung.has(s) || o.stale.has(takeKey(ADLIBS_TRACK, s)));
  return [{ label: 'Edit ad-libs…', action: 'open' }, ...(unsung ? [{ label: 'Sing ad-libs again', action: 'sing' as const }] : []), { label: 'Remove ad-libs', action: 'remove' }];
}

const sectionName = (c: string) => c.replace(/^chorus(\d*)$/u, (_, n: string) => `Chorus${n ? ` ${n}` : ''}`).replace(/^verse(\d*)$/u, (_, n: string) => `Verse${n ? ` ${n}` : ''}`);

export function AdlibsDialog({
  song,
  sections,
  finals,
  stored,
  leadSingers,
  onApply,
  onClose,
}: {
  song: Song;
  /** The sung sections the ad-libs may go into, in song order. */
  sections: readonly string[];
  /** The ones ticked at first when there are no ad-libs yet: the final chorus(es). */
  finals: readonly string[];
  /** The song's ad-libs settings (Edit ad-libs). */
  stored: AdlibsSettings | undefined;
  /** The singers of the lead's takes: the ad-libs get another by default (owner 2026-12-13). */
  leadSingers: readonly string[];
  onApply(settings: AdlibsSettings): void;
  onClose(): void;
}) {
  const first = initialAdlibChoice(stored, finals, sections);
  const singers = useQuery({ queryKey: singersQueryKey, queryFn: ({ signal }) => singersApi.list(signal), staleTime: 60_000 });
  const list = singers.data?.singers ?? [];
  const [lines, setLines] = useState(first.lines);
  const [ticked, setTicked] = useState<string[]>(first.sections);
  const [chosen, setChosen] = useState<string | undefined>(first.singerId);
  const [take, setTake] = useState(first.take);
  const [suggesting, setSuggesting] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const singerId = chosen !== undefined && list.some((s) => s.id === chosen) ? chosen : defaultAdlibSinger(list, leadSingers);
  const written = lines.split('\n').map((l) => l.trim()).filter(Boolean);
  const settingsWith = (t: number): AdlibsSettings | undefined =>
    singerId !== undefined && written.length > 0 && written.length <= MAX_LINES && ticked.length > 0 ? { lines: written, sections: ticked, singerId, take: t } : undefined;
  const suggest = async () => {
    setProblem(undefined);
    if (ticked.length === 0) {
      setProblem('Tick the sections first: the lines are suggested from what is sung there.');
      return;
    }
    setSuggesting(true);
    try {
      setLines((await suggestAdlibLines(song, ticked)).lines.join('\n'));
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setSuggesting(false);
    }
  };
  const ready = settingsWith(take);
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className={CONTENT}>
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">{stored ? 'Edit ad-libs' : 'Add ad-libs'}</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">
            Short calls sung over and between the lead's lines, in harmony with it, by a singer of their own, panned left and right.
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-5 px-5 py-5 text-[14px]">
          <label className="flex flex-col gap-2">
            <span className="flex items-center justify-between text-[13px] text-white/60">
              Lines (one ad-lib per line, sung in turn)
              <button type="button" disabled={suggesting} onClick={() => void suggest()} className="rounded-full border border-line px-3 py-1 text-[12px] text-white/80 hover:text-white disabled:opacity-40">
                {suggesting ? 'Suggesting…' : 'Suggest lines'}
              </button>
            </span>
            <textarea
              value={lines}
              rows={5}
              maxLength={600}
              placeholder={'oh yeah\ncome on\nhey'}
              onChange={(e) => setLines(e.target.value)}
              className="rounded-[8px] border border-line bg-transparent px-3 py-2 font-mono text-[13px] text-white"
            />
          </label>
          <fieldset className="flex flex-col gap-2">
            <span className="flex items-center justify-between text-[13px] text-white/60">
              Sections
              <AllNone onAll={() => setTicked([...sections])} onNone={() => setTicked([])} />
            </span>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {sections.map((c) => (
                <label key={c} className="flex items-center gap-2">
                  <input type="checkbox" checked={ticked.includes(c)} onChange={(e) => setTicked(sections.filter((x) => (x === c ? e.target.checked : ticked.includes(x))))} />
                  <span>{sectionName(c)}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex items-end gap-4">
            <label className="flex flex-1 flex-col gap-2">
              <span className="text-[13px] text-white/60">Singer</span>
              <select value={singerId ?? ''} onChange={(e) => setChosen(e.target.value)} className="h-10 rounded-[8px] border border-line bg-panel px-3 text-white">
                {singers.isPending ? <option value="">Loading the singers…</option> : null}
                {list.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {leadSingers.includes(s.id) ? ' (sings the lead)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex w-[90px] flex-col gap-2">
              <span className="text-[13px] text-white/60">Take</span>
              <input type="number" min={1} step={1} value={take} onChange={(e) => setTake(Math.max(1, Math.floor(Number(e.target.value) || 1)))} className="h-10 rounded-[8px] border border-line bg-transparent px-3 text-white" />
            </label>
          </div>
          {problem ? <p className="text-[13px] text-accent">{problem}</p> : null}
        </div>
        <div className="flex justify-end gap-2 border-t border-line/60 px-5 py-4">
          <button type="button" onClick={onClose} className="h-10 rounded-full px-4 text-[14px] text-white/70 hover:text-white">
            Cancel
          </button>
          <button
            type="button"
            disabled={settingsWith(take + 1) === undefined}
            onClick={() => {
              setTake(take + 1);
              onApply(settingsWith(take + 1)!);
            }}
            className="h-10 rounded-full border border-line px-4 text-[14px] text-white/80 hover:text-white disabled:opacity-40"
          >
            Another take
          </button>
          <button
            type="button"
            disabled={ready === undefined}
            onClick={() => onApply(ready!)}
            className="h-10 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000] disabled:opacity-40"
          >
            {stored ? 'Apply' : 'Add ad-libs'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

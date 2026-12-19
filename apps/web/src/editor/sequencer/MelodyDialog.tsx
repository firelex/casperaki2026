import { OWN_WORDS_TYPES } from '@casperaki/song-schema/section-types';
import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';
import { AllNone } from './AllNone';
import { MELODY_CREATIVITY, melodyCreativitiesFor, type MelodyCreativity } from '../creativity';

const CONTENT = 'w-[min(420px,calc(100vw-2rem))] max-w-none gap-0 rounded-[12px] border border-line bg-panel p-0 text-white sm:max-w-none';

/** What a dialog starts with ticked: the right-clicked section's own entry only (owner 2026-12-12: to be selective in
 *  rewriting), every entry when none was clicked or the clicked one is not listed. */
export function firstTicked(entries: readonly string[], clicked: string | undefined): string[] {
  return clicked !== undefined && entries.includes(clicked) ? [clicked] : [...entries];
}

/** Write lyrics' part of a section: a verse's own name (each verse has its own words: OWN_WORDS_TYPES), else its type
 *  (every chorus sings the same words). */
export function lyricsPartOf(sectionName: string): string {
  const type = melodyTypesOf([sectionName])[0]!;
  return OWN_WORDS_TYPES.has(type) ? sectionName : type;
}

/** Write lyrics' parts of these sections, each once, in song order (owner 2026-12-12: chosen like Sing's sections). */
export function lyricsPartsOf(sectionNames: readonly string[]): string[] {
  return [...new Set(sectionNames.map(lyricsPartOf))];
}

/** "verse2" → "Verse 2"; a type → its plural ("Choruses"). */
export function lyricsPartLabel(part: string): string {
  const own = /^([A-Za-z]+?)(\d+)$/u.exec(part);
  if (!own) return melodyTypeLabel(part);
  const words = own[1]!.replace(/([a-z])([A-Z])/gu, '$1-$2').toLowerCase();
  return `${words[0]!.toUpperCase()}${words.slice(1)} ${own[2]}`;
}

/** The section types of these sections ("verse2" → "verse"), each once, in song order. */
export function melodyTypesOf(sectionNames: readonly string[]): string[] {
  const out: string[] = [];
  for (const n of sectionNames) {
    const t = /^([A-Za-z]+?)\d*$/u.exec(n)?.[1] ?? n;
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

/** "verse" → "Verses", "preChorus" → "Pre-choruses". */
export function melodyTypeLabel(type: string): string {
  const words = type.replace(/([a-z])([A-Z])/gu, '$1-$2').toLowerCase();
  const plural = /(s|sh|ch|x)$/u.test(words) ? `${words}es` : `${words}s`;
  return `${plural[0]!.toUpperCase()}${plural.slice(1)}`;
}

/** Which kinds of section a vocal function changes (Write melody, Write lyrics): every section of a kind shares its
 *  melody and its words. All ticked at first, as Sing's sections are (owner 2026-11-28: "it should bring up the same
 *  segment picker as the other functions", "All of these functions should ask"). */
export function SectionKindsDialog({
  title,
  description,
  action,
  types,
  ticked: initial,
  labelOf = melodyTypeLabel,
  onStart,
  onClose,
  children,
}: {
  title: string;
  description: string;
  action: string;
  types: readonly string[];
  /** An entry's name in the list (a kind's plural when not given). */
  labelOf?: (type: string) => string;
  /** The kinds ticked at first (all when not given). */
  ticked?: readonly string[];
  onStart(types: string[]): void;
  onClose(): void;
  /** More fields, under the sections (Write lyrics' About). */
  children?: React.ReactNode;
}) {
  const [ticked, setTicked] = useState<string[]>(() => [...(initial ?? types)]);
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className={CONTENT}>
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">{title}</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">{description}</DialogDescription>
        </div>
        <div className="flex items-center justify-between px-5 pt-5 text-[13px] text-white/60">
          <span>Sections</span>
          <AllNone onAll={() => setTicked([...types])} onNone={() => setTicked([])} />
        </div>
        <fieldset className="flex flex-wrap gap-x-5 gap-y-2 px-5 pb-5 pt-3 text-[14px]">
          {types.map((t) => (
            <label key={t} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={ticked.includes(t)}
                onChange={(e) => setTicked(types.filter((x) => (x === t ? e.target.checked : ticked.includes(x))))}
              />
              <span>{labelOf(t)}</span>
            </label>
          ))}
        </fieldset>
        {children}
        <div className="flex justify-end gap-2 border-t border-line/60 px-5 py-4">
          <button type="button" onClick={onClose} className="h-10 rounded-full px-4 text-[14px] text-white/70 hover:text-white">
            Cancel
          </button>
          <button
            type="button"
            disabled={ticked.length === 0}
            onClick={() => onStart(ticked)}
            className="h-10 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000] disabled:opacity-40"
          >
            {action}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Write melody's choice (owner 2026-12-19, docs/superpowers/specs/2026-12-19-write-melody-three-ways-design.md):
 *  Casperaki, AI or Hum (melodyCreativitiesFor the genre), then the kinds of section: Casperaki and AI any of them
 *  (Casperaki on a song whose Vocal track is still empty: every sung section), Hum one. */
export function MelodyDialog({
  genre,
  types,
  ticked,
  melodyShown,
  onStart,
  onClose,
}: {
  genre: string;
  types: readonly string[];
  ticked?: readonly string[];
  /** The Vocal track shows a melody (else Casperaki writes it everywhere and no kinds are asked). */
  melodyShown: boolean;
  onStart(creativity: MelodyCreativity, types: string[]): void;
  onClose(): void;
}) {
  const ways = melodyCreativitiesFor(genre);
  const [creativity, setCreativity] = useState<MelodyCreativity>('casperaki');
  const [chosen, setChosen] = useState<string[]>(() => [...(ticked ?? types)]);
  const [hummed, setHummed] = useState<string>(() => (ticked ?? types)[0] ?? types[0]!);
  const everywhere = creativity === 'casperaki' && !melodyShown;
  const picked = creativity === 'hum' ? [hummed] : everywhere ? [] : chosen;
  const ready = everywhere || picked.length > 0;
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className={CONTENT}>
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">Write melody</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">{MELODY_CREATIVITY.find((c) => c.value === creativity)!.blurb}</DialogDescription>
        </div>
        <label className="flex flex-col gap-2 px-5 pt-5 text-[13px] text-white/60">
          <span>Creativity</span>
          <select
            value={creativity}
            onChange={(e) => setCreativity(e.target.value as MelodyCreativity)}
            className="h-10 rounded-[8px] border border-line bg-bg px-3 text-[14px] text-white outline-none focus:border-white/50"
          >
            {ways.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        {everywhere ? (
          <p className="px-5 py-5 text-[14px] text-white/70">The melody goes into every sung section.</p>
        ) : creativity === 'hum' ? (
          <fieldset className="flex flex-wrap gap-x-5 gap-y-2 px-5 pb-5 pt-5 text-[14px]">
            <legend className="mb-2 text-[13px] text-white/60">The kind of section you hum</legend>
            {types.map((t) => (
              <label key={t} className="flex items-center gap-2">
                <input type="radio" name="hummed" checked={hummed === t} onChange={() => setHummed(t)} />
                <span>{melodyTypeLabel(t)}</span>
              </label>
            ))}
          </fieldset>
        ) : (
          <>
            <div className="flex items-center justify-between px-5 pt-5 text-[13px] text-white/60">
              <span>Sections</span>
              <AllNone onAll={() => setChosen([...types])} onNone={() => setChosen([])} />
            </div>
            <fieldset className="flex flex-wrap gap-x-5 gap-y-2 px-5 pb-5 pt-3 text-[14px]">
              {types.map((t) => (
                <label key={t} className="flex items-center gap-2">
                  <input type="checkbox" checked={chosen.includes(t)} onChange={(e) => setChosen(types.filter((x) => (x === t ? e.target.checked : chosen.includes(x))))} />
                  <span>{melodyTypeLabel(t)}</span>
                </label>
              ))}
            </fieldset>
          </>
        )}
        <div className="flex justify-end gap-2 border-t border-line/60 px-5 py-4">
          <button type="button" onClick={onClose} className="h-10 rounded-full px-4 text-[14px] text-white/70 hover:text-white">
            Cancel
          </button>
          <button
            type="button"
            disabled={!ready}
            onClick={() => onStart(creativity, picked)}
            className="h-10 rounded-full bg-accent px-5 text-[14px] font-semibold text-white hover:bg-[#e00000] disabled:opacity-40"
          >
            {creativity === 'hum' ? 'Hum it' : 'Write melody'}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The longest topic the brain takes (LYRICS_ABOUT_MAX in apps/brain/src/tasks/tasks.ts). */
export const LYRICS_ABOUT_MAX = 300;

/** Write lyrics': new words for the kinds ticked; the others keep theirs (and the writer is shown them). About: what
 *  the song is about, filled in with the topic the song keeps (owner 2026-12-11); empty, the kept one is used, or with
 *  none a situation is drawn. */
export function LyricsDialog({ types, ticked, about, onStart, onClose }: { types: readonly string[]; ticked?: readonly string[]; about: string | null; onStart(types: string[], about: string | undefined): void; onClose(): void }) {
  const [text, setText] = useState(about ?? '');
  return (
    <SectionKindsDialog
      title="Write lyrics"
      description="New words for the parts you choose. Each verse has its own words; every other kind shares its words. The others keep theirs, and the new words are written to go with them."
      action="Write lyrics"
      types={types}
      labelOf={lyricsPartLabel}
      {...(ticked ? { ticked } : {})}
      onStart={(t) => onStart(t, text.trim() || undefined)}
      onClose={onClose}
    >
      <label className="block px-5 pb-5 text-[13px] text-white/60">
        <span>About</span>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={LYRICS_ABOUT_MAX}
          rows={2}
          placeholder="What the song is about, e.g. a child who dreams of running their dad's company"
          className="mt-2 block w-full resize-none rounded-[8px] border border-line bg-black/30 px-3 py-2 text-[14px] text-white placeholder:text-white/30"
        />
        <span className="mt-1 block text-[12px] text-white/40">The song keeps this for later rewrites. Left empty, a new song gets a story drawn for it.</span>
      </label>
    </SectionKindsDialog>
  );
}

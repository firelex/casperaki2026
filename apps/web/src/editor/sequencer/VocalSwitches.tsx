// The Tightening and Dry buttons (docs/superpowers/specs/2026-12-05-vocal-render-design.md), on the first vocal
// track's header and the mixer's Vocal strip. Both act on every vocal track. Tightening (saved with the song): the
// takes put on the beat ("Tight") or as sung ("Loose"). Dry (listening only): the vocals with no effects at all. Each
// is greyed out when no lead take has the versions it needs (songs sung before them).

export const SING_AGAIN = 'Sing again to use this';

/** The track whose header shows the buttons: the first vocal track (the lead, normally; track order puts it first). */
export function firstVocalTrack(tracks: readonly { readonly name: string; readonly isVocal: boolean }[]): string | undefined {
  return tracks.find((t) => t.isVocal)?.name;
}

export function VocalSwitches({
  available,
  tightening,
  dry,
  onTightening,
  onDry,
  showTightening = true,
  inline = false,
}: {
  available: { readonly tightening: boolean; readonly dry: boolean };
  tightening: boolean;
  dry: boolean;
  onTightening: (on: boolean) => void;
  onDry: (on: boolean) => void;
  /** Only songs whose takes are put on the beat (Dance, Bright Pop, Latin, Schlager and their styles) show Tightening. */
  showTightening?: boolean;
  /** In a track header, beside Mute and Solo (the header's own click selects the track). */
  inline?: boolean;
}) {
  const button = (label: string, text: string, on: boolean, ok: boolean, set: (on: boolean) => void, lit: string) => (
    <button
      type="button"
      // The producer clicks the header's Tight/Loose (the mixer strip shows the same buttons).
      data-producer={inline && label === 'Tightening' ? 'vocal-tightening' : undefined}
      onClick={(e) => {
        e.stopPropagation();
        set(!on);
      }}
      disabled={!ok}
      title={ok ? undefined : SING_AGAIN}
      aria-pressed={on}
      aria-label={label}
      className={`${inline ? 'h-6 rounded-[4px] px-1 text-[10px]' : 'h-5 rounded-[3px] px-1 text-[9px]'} border border-black/60 font-bold ${!ok ? 'bg-[#2b2c31] text-white/30' : on ? lit : 'bg-[#3a3c42] text-[#d9dade]'}`}
    >
      {text}
    </button>
  );
  return (
    <div className={inline ? 'ml-1 flex shrink-0 gap-1' : 'mt-1 flex justify-center gap-1'}>
      {showTightening
        ? button('Tightening', tightening ? 'Tight' : 'Loose', tightening, available.tightening, onTightening, 'bg-sky-400 text-black')
        : null}
      {button('Dry', 'Dry', dry, available.dry, onDry, 'bg-orange-400 text-black')}
    </div>
  );
}

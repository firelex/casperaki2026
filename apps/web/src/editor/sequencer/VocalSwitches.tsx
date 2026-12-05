// The Tightening and Dry buttons on the Vocal strip (docs/superpowers/specs/2026-12-05-vocal-render-design.md).
// Tightening (saved with the song): the takes put on the beat, or as sung. Dry (listening only): the vocals with no
// effects at all. Each is greyed out when no lead take has the versions it needs (songs sung before them).

export const SING_AGAIN = 'Sing again to use this';

export function VocalSwitches({
  available,
  tightening,
  dry,
  onTightening,
  onDry,
  showTightening = true,
}: {
  available: { readonly tightening: boolean; readonly dry: boolean };
  tightening: boolean;
  dry: boolean;
  onTightening: (on: boolean) => void;
  onDry: (on: boolean) => void;
  /** Only songs whose takes are put on the beat (Dance, Bright Pop, Latin and their styles) show Tightening. */
  showTightening?: boolean;
}) {
  const button = (label: string, on: boolean, ok: boolean, set: (on: boolean) => void, lit: string) => (
    <button
      type="button"
      onClick={() => set(!on)}
      disabled={!ok}
      title={ok ? undefined : SING_AGAIN}
      aria-pressed={on}
      aria-label={label}
      className={`h-5 rounded-[3px] border border-black/60 px-1 text-[9px] font-bold ${!ok ? 'bg-[#2b2c31] text-white/30' : on ? lit : 'bg-[#3a3c42] text-[#d9dade]'}`}
    >
      {label}
    </button>
  );
  return (
    <div className="mt-1 flex justify-center gap-1">
      {showTightening ? button('Tightening', tightening, available.tightening, onTightening, 'bg-sky-400 text-black') : null}
      {button('Dry', dry, available.dry, onDry, 'bg-orange-400 text-black')}
    </div>
  );
}

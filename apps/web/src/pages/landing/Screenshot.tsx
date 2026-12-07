/**
 * A screenshot of the app in one of the page's image slots: public/landing/screens/<slot>.webp, taken from the live
 * app on Hold Me Now (demo account). `note` says what it shows and is its alt text.
 */
export function Screenshot({ slot, note, ratio, className = '' }: { slot: string; note: string; /** CSS aspect-ratio, e.g. "16 / 10". */ ratio: string; className?: string }) {
  return (
    <img
      src={`/landing/screens/${slot}.webp`}
      alt={note}
      data-image-slot={slot}
      loading="lazy"
      className={`w-full rounded-[6px] border border-white/[0.08] object-cover ${className}`}
      style={{ aspectRatio: ratio }}
    />
  );
}

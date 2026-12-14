/** "All" and "None" beside a list of sections to tick (owner 2026-11-28: "For the segment pickers, we should offer
 *  select none and all in the modal"). */
export function AllNone({ onAll, onNone }: { onAll(): void; onNone(): void }) {
  const button = 'rounded-full border border-white/25 px-2.5 py-0.5 text-[12px] text-white/70 hover:border-white/60 hover:text-white';
  return (
    <span className="flex gap-2">
      <button type="button" data-producer="pick-all" className={button} onClick={onAll}>
        All
      </button>
      <button type="button" data-producer="pick-none" className={button} onClick={onNone}>
        None
      </button>
    </span>
  );
}

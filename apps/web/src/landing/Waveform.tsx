/** Renders an audio waveform as a row of bars from normalized heights
 *  (0..1). Ported from the Nuxt Waveform.vue. */
export function Waveform({ waveform, className }: { waveform: readonly number[]; className?: string }) {
  return (
    <div className={`waveform${className ? ` ${className}` : ''}`} aria-hidden="true">
      {waveform.map((h, i) => (
        <i key={i} style={{ height: `${Math.max(8, Math.round(h * 100))}%` }} />
      ))}
    </div>
  );
}

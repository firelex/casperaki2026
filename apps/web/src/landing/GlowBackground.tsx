import type { CSSProperties } from 'react';

/** Two soft radial glows (pink + blue). Ported from the Nuxt
 *  GlowBackground.vue; per-instance positions come via props. */
export function GlowBackground({
  oneStyles,
  twoStyles,
}: {
  oneStyles?: CSSProperties;
  twoStyles?: CSSProperties;
}) {
  return (
    <div className="glow-wrap" aria-hidden="true">
      <div className="glow glow-1" style={oneStyles} />
      <div className="glow glow-2" style={twoStyles} />
    </div>
  );
}

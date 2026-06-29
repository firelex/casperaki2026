import type { CSSProperties } from 'react';

/** Centered decorative grid/graphic behind a section. Desktop + mobile
 *  variants, ported from the Nuxt GraphicBackground.vue. */
export function GraphicBackground({ style }: { style?: CSSProperties }) {
  return (
    <div aria-hidden="true">
      <img className="graphic" style={style} src="/landing/svg/bg-graphic.svg" alt="" />
      <img className="graphic graphic-mobile" style={style} src="/landing/svg/bg-graphic-mobile.svg" alt="" />
    </div>
  );
}

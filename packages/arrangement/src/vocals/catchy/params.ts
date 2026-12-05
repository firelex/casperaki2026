// Which songs get catchy melodies (docs/superpowers/specs/2026-12-04-catchier-melodies-design.md): every fresh song carries
// the mark; songs made before it regenerate as they were made. Casperaki Techno keeps its own melodies: it has no chorus
// to lift to.

import { MELODY_STYLE_PARAM, MELODY_STYLES, type MelodyStyle } from '@casperaki/song-schema/melody-styles';

import type { GeneratorContext } from '../../context.js';

export const CATCHY_PARAM = 'catchyMelodies';

export const isCatchy = (ctx: Pick<GeneratorContext, 'params' | 'recipeGenre'>): boolean =>
  ctx.params.params?.[CATCHY_PARAM] === true && ctx.recipeGenre !== 'casperakiTechno';

/** The song's melody style; none is the standard, Catchy hook. */
export function melodyStyleOf(ctx: Pick<GeneratorContext, 'params' | 'recipeGenre'>): MelodyStyle | undefined {
  const style = ctx.params.params?.[MELODY_STYLE_PARAM];
  if (style === undefined) return undefined;
  if (!(MELODY_STYLES as readonly unknown[]).includes(style)) throw new Error(`unknown melody style "${String(style)}": one of ${MELODY_STYLES.join(', ')}`);
  if (!isCatchy(ctx)) throw new Error(`the melody style "${String(style)}" is not for ${ctx.recipeGenre === 'casperakiTechno' ? 'Casperaki Techno' : 'a song made before the styles'}, which keeps its older melodies`);
  return style as MelodyStyle;
}

// Which songs get catchy melodies (docs/superpowers/specs/2026-12-04-catchier-melodies-design.md): every fresh song carries
// the mark; songs made before it regenerate as they were made. Casperaki Techno keeps its own melodies: it has no chorus
// to lift to.

import type { GeneratorContext } from '../../context.js';

export const CATCHY_PARAM = 'catchyMelodies';

export const isCatchy = (ctx: Pick<GeneratorContext, 'params' | 'recipeGenre'>): boolean =>
  ctx.params.params?.[CATCHY_PARAM] === true && ctx.recipeGenre !== 'casperakiTechno';

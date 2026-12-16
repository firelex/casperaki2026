// Styles that belong to one genre recipe's sample pack (docs/74). Their sounds are used only by a recipe that asks for
// them (its soundStyle, drumLibrary or loops): every "any style" fallback leaves them out, so importing a pack never
// changes what other genres' songs pick.

// 'kids': the children's and Christmas sounds (2026-12-16), for a kids' genre only (owner: no other genre draws them).
export const RECIPE_ONLY_STYLES: ReadonlySet<string> = new Set(['kids', 'techno', 'trance']);

/** Whether a catalogue sound may be drawn by a genre that did not ask for its style. */
export function isGeneralSound(e: { readonly mainStyle: string | null }): boolean {
  return e.mainStyle === null || !RECIPE_ONLY_STYLES.has(e.mainStyle);
}

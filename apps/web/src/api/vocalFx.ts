// Add vocal FX previews (apps/brain/src/routes/vocalFx.ts): one effect of a saved song, heard with or without it.

/** Where the brain serves an effect's preview (audio/mpeg): `with` the effect, or the take `without` it. */
export function vocalFxPreviewUrl(songId: string, fxId: string, which: 'with' | 'without'): string {
  return `/api/songs/${encodeURIComponent(songId)}/vocal-fx/${encodeURIComponent(fxId)}/${which}`;
}

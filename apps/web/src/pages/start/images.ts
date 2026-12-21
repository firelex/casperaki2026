/** The start page's (and MAKE's) pictures: each one's width in pixels. Beside each, where it is wider, are smaller copies
 *  (`<name>-640.webp`, `<name>-1280.webp`), so a phone or a small card loads a small file (srcSet). */
const WIDTHS: Record<string, number> = {
  '/landing/studio-wide.webp': 1774,
  '/start/tv.webp': 1344,
  '/start/talent.webp': 1890,
  '/start/piano-school.webp': 1920,
  '/start/drum-school.webp': 1920,
  '/start/production-school.webp': 1920,
  '/start/inside/console.webp': 1000,
  '/start/inside/songs.webp': 1200,
  '/start/inside/learn.webp': 1400,
  '/start/inside/piano.webp': 1400,
  '/start/inside/drums.webp': 1200,
  '/start/inside/production.webp': 1300,
  '/start/inside/studio.webp': 1500,
  '/start/inside/showcase.webp': 1400,
  '/make/piano.webp': 1790,
  '/make/drums.webp': 1790,
  '/make/production.webp': 1790,
};

/** The smaller copies' widths. */
export const SMALLER_WIDTHS = [640, 1280] as const;

/** A picture's srcset: its smaller copies and itself, each with its width. */
export function srcSet(path: string): string {
  const width = WIDTHS[path];
  if (width === undefined) throw new Error(`The start page has no width for ${path}: add it to WIDTHS (pages/start/images.ts) with its smaller copies.`);
  const base = path.slice(0, -'.webp'.length);
  return [...SMALLER_WIDTHS.filter((w) => w < width).map((w) => `${base}-${w}.webp ${w}w`), `${path} ${width}w`].join(', ');
}

/** Every picture the start page knows the width of (for the tests). */
export const START_IMAGES = Object.keys(WIDTHS);

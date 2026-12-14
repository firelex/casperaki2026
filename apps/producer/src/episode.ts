// Where an episode lives: PRODUCER_OUT_DIR/<yyyy-mm-dd>-<slug>/ (e.g. ~/casperaki-data/producer/2026-12-14-nobody-knows).

import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

const two = (n: number) => String(n).padStart(2, '0');

/** Makes the new episode's folder (named by the local date and the slug) and returns it. Throws for a bad slug or a folder that exists. */
export function newEpisodeDir(outRoot: string, day: Date, slug: string): string {
  if (!SLUG.test(slug)) throw new Error(`The episode slug "${slug}" must be lowercase letters and digits, in words joined by single hyphens`);
  const dir = join(outRoot, `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}-${slug}`);
  if (existsSync(dir)) throw new Error(`The episode folder ${dir} already exists: resume it (desk resume ${dir}) or choose another slug`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

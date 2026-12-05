// The song assistant's guide to music, production and Casperaki: one Markdown file per topic in data/guide (its name
// is the topic's id): "# title", "> one-line summary", then the text. Principles in plain English, for people who are
// learning. Keep it true to the app.

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../../data/guide/', import.meta.url));

export interface GuideTopic {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly text: string;
}

const topics: readonly GuideTopic[] = readdirSync(DIR)
  .filter((f) => f.endsWith('.md'))
  .sort()
  .map((file) => {
    const m = /^# (.+)\n> (.+)\n\n([\s\S]+)$/u.exec(readFileSync(`${DIR}${file}`, 'utf8'));
    if (!m) throw new Error(`data/guide/${file} must start with "# title", "> summary" and an empty line`);
    return { id: file.slice(0, -3), title: m[1]!, summary: m[2]!, text: m[3]!.trim() };
  });

export const guideTopics = (): readonly GuideTopic[] => topics;

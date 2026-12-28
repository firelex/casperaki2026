import { defaultBrainClient } from './client';

/** make·words's class plays (the brain's /api/make/class-plays: apps/brain/src/make/classPlays/route.ts). */

export interface PlaySummary {
  readonly id: string;
  readonly title: string;
  readonly classId: string;
  readonly className: string;
  readonly locked: boolean;
  readonly updatedAt: number;
  readonly scenes: number;
  /** How many scenes the asker writes, and how many nobody writes yet. */
  readonly mine: number;
  readonly open: number;
}

export interface PlayList {
  readonly me: { readonly kind: 'pupil' | 'teacher'; readonly login: string; readonly name: string };
  /** A teacher's classes (to start a play for); [] for a pupil. */
  readonly classes: readonly { readonly id: string; readonly name: string; readonly archived: boolean; readonly pupils: readonly { readonly login: string; readonly name: string }[] }[];
  readonly plays: readonly PlaySummary[];
}

export interface PlayComment {
  readonly id: string;
  readonly name: string;
  readonly text: string;
  readonly at: number;
}

export interface PlayScene {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly version: number;
  readonly updatedAt: number;
  readonly updatedBy: string | null;
  readonly words: number;
  readonly writers: readonly { readonly login: string; readonly name: string }[];
  readonly canEdit: boolean;
  readonly canClaim: boolean;
  /** Who else has it open to write in it now. */
  readonly here: readonly string[];
  /** The teacher's comments: for the teacher and the scene's writers; null for everyone else. */
  readonly comments: readonly PlayComment[] | null;
}

export interface Play {
  readonly id: string;
  readonly title: string;
  readonly locked: boolean;
  readonly classId: string;
  readonly className: string;
  readonly updatedAt: number;
  readonly role: 'teacher' | 'pupil';
  readonly me: { readonly login: string; readonly name: string };
  /** The class's pupils (the teacher's view, to assign writers); [] for pupils. */
  readonly pupils: readonly { readonly login: string; readonly name: string }[];
  readonly scenes: readonly PlayScene[];
}

export interface PlayChange {
  readonly id: number;
  readonly at: number;
  readonly name: string;
  readonly login: string;
  readonly kind: 'text' | 'conflict' | 'writers' | 'claimed' | 'renamed' | 'added';
  readonly words: number | null;
  readonly text: string | null;
  readonly note: string | null;
}

export interface Saved {
  readonly version: number;
  readonly text: string;
  readonly updatedBy: string | null;
  /** Someone saved this scene since the version this save was made over: both texts are kept. */
  readonly conflict: { readonly with: string } | null;
}

const base = '/api/make/class-plays';
const c = defaultBrainClient;
const at = (id: string, rest = '') => `${base}/${encodeURIComponent(id)}${rest}`;
const scene = (id: string, sid: string, rest = '') => at(id, `/scenes/${encodeURIComponent(sid)}${rest}`);

export const classPlaysApi = {
  list: (signal?: AbortSignal) => c.get<PlayList>(base, { signal }),
  create: (b: { classId: string; title: string; scenes: { title: string; writers: string[] }[] }) => c.post<Play>(base, b),
  get: (id: string, signal?: AbortSignal) => c.get<Play>(at(id), { signal }),
  update: (id: string, b: { title?: string; locked?: boolean }) => c.patch<Play>(at(id), b),
  remove: (id: string) => c.delete(at(id)),
  addScene: (id: string, b: { title: string; writers: string[] }) => c.post<Play>(at(id, '/scenes'), b),
  updateScene: (id: string, sid: string, b: { title?: string; writers?: string[]; position?: number }) => c.patch<Play>(scene(id, sid), b),
  removeScene: (id: string, sid: string) => c.delete<Play>(scene(id, sid)),
  history: (id: string, sid: string) => c.get<{ changes: PlayChange[] }>(scene(id, sid, '/history')),
  comment: (id: string, sid: string, text: string) => c.post<Play>(scene(id, sid, '/comments'), { text }),
  removeComment: (id: string, cid: string) => c.delete<Play>(at(id, `/comments/${encodeURIComponent(cid)}`)),
  claim: (id: string, sid: string) => c.post<Play>(scene(id, sid, '/claim'), {}),
  save: (id: string, sid: string, text: string, baseVersion: number) => c.put<Saved>(scene(id, sid, '/text'), { text, baseVersion }),
  here: (id: string, sid: string) => c.post<{ version: number; text: string; updatedBy: string | null; here: string[] }>(scene(id, sid, '/here'), {}),
  helperUrl: (id: string) => at(id, '/helper'),
};

/** The whole play as one Fountain script (for export): the scenes' texts in order. */
export const playText = (play: Pick<Play, 'scenes'>) => play.scenes.map((s) => s.text.trim()).filter((t) => t !== '').join('\n\n');

/** Merges what a writer typed while a save was on its way into the text the brain kept after a conflict: the brain's
 *  text ends with the sent text (theirs first, then "yours"), so the sent text is swapped for what the writer has now. */
export function mergeAfterConflict(kept: string, sent: string, now: string): string {
  const tail = sent.trimStart();
  if (now === sent || !kept.endsWith(tail)) return kept;
  return kept.slice(0, kept.length - tail.length) + now.trimStart();
}

/** A school login (pupil p.<username> or teacher t.<id>) as the brain names its user: gateway:<login>. */
export const isSchoolUser = (userId: string | undefined) => /^gateway:[pt]\./u.test(userId ?? '');

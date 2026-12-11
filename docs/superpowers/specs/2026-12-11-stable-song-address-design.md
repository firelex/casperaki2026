# One address per song, the last 20 versions, a History tab

Owner, 2026-12-11: "Why do we increment the hash/version number on every change? Can we not stay on a song?" — "I'm
also concerned about space if we version each edit. Maybe we only keep the last 20 for undo purposes." — "I would also
hide the version number from the user, but perhaps have a history tab where I can go back to a previous version."

## Today

- A song version's id is the first 16 hex characters of the SHA-256 of its canonical JSON. Every save stores a new
  row in `songs` and moves the project row (`projects`, keyed by owner and song id) to it (`moveProject`).
- The page addresses the song by that id (`/editor/<id>/timeline`). Every save, Write lyrics, Sing etc. changes the
  address. Problems seen: a refresh on an old address says "not found"; a page whose song another page changed keeps
  the old version (fixed for task results on 2026-12-11, 26880080, but not for saves from another page); the saver
  keeps an old-id → new-id map (`saver.versionOf`).
- Nothing is ever deleted: 221 versions in `songs.sqlite` (about 1.5 MB each). Renders are filed per version
  (`renders/<songId>`, 5.6 GB); task files (21 GB), playback (3 GB) and vocal takes are the larger stores.

## Design

1. **A project id.** `projects` gets `id` (random, 16 hex characters, never changes); existing rows get one in a
   migration. The page, the song list, tasks and every route that names "the song" use it. The brain looks up the
   current version from the project.
2. **Version ids stay**, hidden: renders, caches, take fingerprints and "the song changed under a task" checks keep
   using them. A task records the version it started from (as now) and its project id.
3. **Addresses:** `/editor/<projectId>/timeline`. An old address with a version id is redirected to its project's
   page if that version belongs to a project of the user, else "not found".
4. **History, the last 20 versions per project.** A table `project_versions (project_id, song_id, at, label)`: every
   save or applied task adds a row with a label (the edit's label, as undo shows it: "Write lyrics", "New melody",
   "Mix change"...). When a project has more than 20 rows, the oldest goes: its `songs` row (unless another project or
   a running task still uses it) and its render folder. The songs database is compacted (VACUUM) weekly by the
   backup script, not on every delete.
5. **History tab** in the editor (next to Song and Music Video): the 20 versions, newest first, with time and label;
   "Open" plays that version read-only; "Go back to this" saves it as the newest version (a new history row
   "Back to <time>"), so going back is itself undoable.
6. **Undo/redo** in the page stay as they are (in-memory, per session).

## Not in this change

- Task files, playback caches, vocal test renders, backups and videos: separate clean-up (most of the 100+ GB).
- Sharing a song by address with others.

## Tests

- Brain: a project keeps one id through saves and applied tasks; the 21st save drops the oldest version and its
  render folder, never the current one or one a running task uses; an old version address redirects.
- Web: the editor address stays the same through a save and through Write lyrics; History lists the versions and
  "Go back to this" makes a new newest version.

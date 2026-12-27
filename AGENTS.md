# AGENTS.md

This repo is worked on by coding agents and humans. Read this file before
editing. Then read any nested `AGENTS.md` in the area you touch.

## Reuse `open_teamsuzie` — do not reinvent

The sibling monorepo `../open_teamsuzie` is a shared platform of vetted,
production packages. **When a capability already exists there, use it. Do not
build a parallel implementation in this repo.**

This applies in particular to:

- **UI** — `@teamsuzie/ui` (buttons, inputs, cards, dialogs, `LoginForm`,
  chat thread, etc.). Reach for these primitives before writing a new component.
- **Auth** — `@teamsuzie/shared-auth` (users, organizations, sessions,
  middleware, OAuth/OIDC, password hashing). Wire to it; don't hand-roll auth.
- **Cross-cutting platform concerns** — crypto, db clients, theme, types, and
  the other `packages/*` in `open_teamsuzie`.

Before writing a new component, helper, model, or middleware:

1. Search `../open_teamsuzie/packages/*` for an existing one.
2. If it exists, consume it (via the workspace `link:` / `workspace:*`
   dependency) and wire it up.
3. Only build locally when nothing suitable exists — and prefer extending the
   shared package over forking it. If you find yourself copying teamsuzie code
   into this repo, stop: depend on the package instead.

Reusing teamsuzie packages may require building them first (`pnpm --filter
"<pkg>..." build` in `../open_teamsuzie`) and may pull in their theme tokens and
infra expectations. That cost is intended — parity with the platform beats a
divergent local copy.

## Working Rules

- Prefer small, focused changes that preserve existing package boundaries.
- Match local patterns before introducing new abstractions.
- Don't reinvent what `open_teamsuzie` already provides (see above).
- Build the workspace packages and reused teamsuzie packages before running an
  app — the apps consume compiled `dist/` output, not source.
- Add tests for behavioral changes.
- Run the tests that cover your change, not whole suites. The brain has two sets
  (`apps/brain/vitest.config.ts` lists the slow files): `pnpm -C apps/brain test:fast`
  (a few minutes) for most changes; `pnpm -C apps/brain test:slow` (whole Sing, vocal FX
  and transcribe jobs) only when the change touches singing, vocal effects or
  transcription, or before a large merge. `pnpm -C apps/brain test` runs both. The casting
  and talent show have no tests (owner, 2026-12-27: their audio-mixing tests hung ffmpeg on the Mac).
- Run each test once, with your change: don't re-run suites without it to compare.

## Disk: keep only what is in use

The brain cleans up after itself (`apps/brain/src/retention.ts`: old task records and folders, songs only old tasks
kept, unnamed takes, other songs' renders, stale playback copies, old DAW exports, old artwork, the database log).
Work by hand follows the same rule:

- **Database backups before a hand patch or migration: at most one copy**, made just before the change and deleted as
  soon as the change is verified. Never leave `songs.sqlite.bak-*` or `backups/` copies behind.
- Listening batches, A/B renders, test brains and video work write their own folders and delete them once the owner has
  heard or approved the result (finished videos go to the private Hugging Face dataset `mstrasser/casperaki-video-finals`).
  A test brain never shares the live brain's task-files, vocal-takes, renders or playback folders.

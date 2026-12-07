# Details pages for Studio and 1 in 360 Talent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Signed-out visitors get a details page for 1 in 360 Talent (with three example castings as MP4s) and a Studio page with real screenshots.

**Architecture:** Web only (apps/web): a new signed-out route `/talent` → `TalentInfoPage`; the Studio `LandingPage`'s
`Placeholder` slots become real images. Content is made with the live app on datigator (demo account, through
127.0.0.1:16500 with header `x-gateway-login`): three avatars, three castings exported with the in-browser MP4 export,
screenshots. MP4s go to the brain's Showcase folder (`~/casperaki-data/showcase`, served at `/api/showcase/files/<name>`).

**Tech Stack:** React + react-router, vitest (renderToStaticMarkup), Playwright (Chromium) for driving the app.

**Spec:** docs/superpowers/specs/2026-12-07-app-details-pages-design.md

## Global Constraints
- No logo intro on the new page (the site's intro plays once, BootSplash).
- Signed-in routes unchanged.
- Commit only this plan's files (the tree has other sessions' uncommitted work); deploy with `./deploy/datigator/deploy.sh`.
- Final file names carry official titles only (no version numbers, no story names).
- The owner approves the three avatar portraits before any casting is made.

## Review Focus
- `/talent` signed out must not fall through to the Studio landing (`*` route); `/talent/...` sub-paths signed out → the same page.
- A video file missing on the brain shows a broken player: check all three URLs answer 200 after deploy.
- Screenshots must not show private data (other users, emails): demo account only.
- Mobile width: videos and screenshots scale (no fixed widths).
- Studio page still renders when an image slot has no screenshot (none expected to be left).

---

### Task 1: Talent details page and route

**Files:** Create `apps/web/src/pages/talent-info/TalentInfoPage.tsx`, `apps/web/src/pages/talent-info/castings.ts`;
Modify `apps/web/src/App.tsx` (signed-out routes); Test `apps/web/test/talent-info.test.tsx`.

**Interfaces:** Produces `EXAMPLE_CASTINGS: readonly { artist: string; song: string; video: string; poster: string }[]`
with video `/api/showcase/files/<artist-id>-<song-slug>-casting.mp4`, poster `/talent/<artist-id>-casting.jpg`.

- [ ] Test: signed-out `/talent` and `/talent/new` render "1 in 360 Talent", the four steps (headings containing
  "Design your singer", "Pick your song", "The casting", "Export"), three `<video>` elements whose `src` are the
  EXAMPLE_CASTINGS videos, and not "Pop deserves better". Poster files exist in `public/`.
- [ ] Run, see it fail; implement (landing style classes as TvPage/LandingPage; header with logo link and
  links Studio / Showcase / sign-in); route `/talent/*` before `*` in the signed-out Routes.
- [ ] Run test + `start-pages.test.tsx`; commit.

### Task 2: Three avatars (owner checkpoint)
- [ ] Find the singer voice of each song (Casper Pop 2f3349f897cce087, Hold Me Now 9cc1bb2716abbbac, Nobody Knows
  9000b944f41777f4: the Sing tasks' singer); in the dressing room (/talent/singers/new, Playwright with
  `x-gateway-login`) build Cassie, Marbox and Deejay One after the spec's looks, each with that voice and a speaking voice.
- [ ] Save the three portraits to the scratchpad, give the owner scp lines. **Stop until the owner approves.**

### Task 3: Three castings as MP4
- [ ] For each: POST /api/talent/castings {songId, avatarId}; wait for script + soundtrack; open
  /talent/casting/:songId; export with the app's Export as MP4 (Playwright: `showSaveFilePicker` replaced by an
  in-memory writable, bytes saved by the test runner).
- [ ] Check each MP4 (ffprobe: H.264 + AAC, duration = casting length ±0.5 s, audio not silent); copy to
  `~/casperaki-data/showcase/<artist-id>-<song-slug>-casting.mp4`; poster frames to `public/talent/`.

### Task 4: Studio screenshots
- [ ] On Hold Me Now (demo account), capture the seven views the slots describe (step-genre, step-draft, step-edit,
  step-render, control-structure, control-sounds, control-render) at 1600 px wide; WebP into `public/landing/screens/<slot>.webp`.
- [ ] Test (start-pages or new `landing-screens.test.tsx`): every slot renders an `<img>` whose file exists; implement by
  giving `Placeholder` an image (or replacing it with `Screenshot`); run; commit.

### Task 5: Deploy and check
- [ ] Deploy; from outside: `/talent`, `/studio` 200; the three MP4s 200 with `video/mp4`; screenshots 200.
- [ ] Tell the owner what changed, with scp lines for the three castings.

# Start page: Showcase, and a homepage with a reveal

Date: 2026-12-05. Status: approved by the owner ("Yes, go ahead").

## Intent

The start page (apps/web/src/pages/start/StartPage.tsx) should feel like a proper homepage of a big entertainment
company: "a bit more flashy", "a short reveal: Casperaki fades from black, and then some animation" (owner).

## Changes

1. Apps: Films is removed. "Casperaki TV" is renamed "Showcase" everywhere a user sees it (start-page card, the TV
   page's own title and header, any menu or link text). Its address becomes `/showcase`; `/tv` redirects there (so old
   links keep working). Studio and 1 in 360 Talent stay as they are (including the existing `talent` switch).
2. The reveal: a black screen; "CASPERAKI" (the logo as in the header) fades and grows in, a red light sweeps across it
   like the red bar in the logo, and after about 2.5 s the homepage rises in behind it.
   - Once per browser session (sessionStorage), not on every return to the start page.
   - Skippable: a click, tap or key press ends it at once.
   - Not shown at all with `prefers-reduced-motion: reduce`.
3. The homepage:
   - A full-screen opening: the app pictures (public/landing and public/start images) cross-fade slowly with a gentle
     zoom (Ken Burns), with "Pop deserves better." set large over them.
   - Then the three apps as big cards that come alive on hover (the picture zooms, the button lights).
   - Then Schools (Piano, Drums, Music Production) as today, then a simple footer.
   - Existing pictures only, no video; the page stays fast (images lazy below the fold).

## Constraints

- Same Casperaki colours and fonts; CSS animations (no new animation library unless one is already used).
- Accessible: the reveal is `aria-hidden` decoration with the page content in the DOM; keyboard focus works at once.
- Phone (390 px) and desktop both look right.
- Tests in apps/web/test (start-pages.test.tsx and any TV page tests) updated.

# Details pages for Studio and 1 in 360 Talent (2026-12-07)

## Intent
casperaki.com is public since 2026-12-07. Each of the three apps on the start page gets a details page for visitors
who are not signed in, so they can see what the app does before signing in: Showcase (exists), Studio, 1 in 360 Talent.

## Decided with the owner
- **Studio** (signed-out /studio, today's LandingPage "Pop deserves better."): keeps its text, gains real screenshots
  from the app, taken on Hold Me Now, each next to the section of the page it illustrates. Builder's finding: the page
  already has seven described screenshot slots (Placeholder: step-genre, step-draft, step-edit, step-render,
  control-structure, control-sounds, control-render); the screenshots fill those, as their notes describe. (Proposed
  to the owner first: arrangement, piano roll with lyrics, Pro mixer, Sing window, assistant; those without a section
  on the page are left out, owner told.)
- **1 in 360 Talent** (signed-out /talent; today it wrongly shows the Studio page): its own page. A short opening
  (your own singer auditions for the judges), how it works in four steps (design your singer in the dressing room and
  give them a voice; pick your song; the casting plays live: backstage, walk-on, the four judges, the performance of
  intro + verse + first chorus, the verdict; export as MP4), then three example castings as MP4 videos.
- **The castings** are the app's own 3D castings, exported with the app's MP4 export: Cassie with Casper Pop, Marbox
  with Hold Me Now, Deejay One with Nobody Knows. Three new anime avatars on the demo account, styled after the
  artists (Cassie: magenta hair, hoodie; Marbox: rainbow hair, holographic jacket; Deejay One: silver buzz cut, white
  T-shirt, headphones), each with the singing voice of their song. The owner sees the three portraits before casting.
  The MP4s are served like the Showcase music videos (brain Showcase folder, /api/showcase/files/...).
- The Casperaki logo intro is shown once for the whole site, not per page: the details pages have none of their own.
- Signed-in visitors keep going straight to the apps.

## Approaches considered
- Castings: (a) the app's own 3D casting with new avatars after the artists — chosen: it shows what the product
  makes; (b) live-action castings with MiniMax-H3 — rejected: impressive but not what the app produces, hours of GPU.
- Studio: a new page vs. screenshots in the existing one — the existing page already explains the Studio well.

## Left to the builder
Page layout and copy within the site's existing landing style; screenshot sizes and formats (WebP, as the landing
images); exact avatar styling within the descriptions above.

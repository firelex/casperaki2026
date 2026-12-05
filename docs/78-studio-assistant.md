# The Studio assistant

The chat beside the Song tab explains the open song (how it is composed, how it is mixed, and why) and edits it when asked.
Design: `superpowers/specs/2026-12-05-assistant-teacher-design.md`.

- **What it knows:** the song; a guide to songwriting, production and the app (`apps/brain/data/guide/*.md`); and what the page
  measured: the mix, each track's level per section, and the notes the engine plays (`apps/web/src/editor/songFacts.ts`,
  `mixSnapshot.ts`).
- **Its tools:** `apps/brain/src/assistant/tools.ts`; the explanations are written in `explain.ts`. Reading the mix always
  works; changing it needs Pro.
- **Adding a guide topic:** a new Markdown file with `# title`, `> one-line summary`, an empty line, then the text. The
  assistant finds it at the next start of the brain. Principles, not statistics, and only what the app really does.
- **Changing how it answers:** the system prompt in `route.ts`.

When the catchier melodies (docs/77, branch `feat/catchier-melodies`) are merged, add how they are chosen to
`melody.md` and `how-casperaki-writes.md`.

import { defineConfig } from 'vitest/config';

// Standalone vitest config so the runtime vite config (consumed by vite@7)
// stays decoupled from vitest@2's pinned vite@5 type dependency.
export default defineConfig({
  // One React for the app and the @teamsuzie/ui components it renders (they resolve their own copy otherwise, and a
  // component with hooks from both fails in tests: "Invalid hook call").
  resolve: { dedupe: ['react', 'react-dom'] },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    // The site header's menus stand in for the real dropdowns in every test (test/setup-header.ts).
    setupFiles: ['test/setup-header.ts'],
    // The video engine (@casperaki/video/avatar, /live) is a git dependency whose pnpm folder name holds a "#", which
    // vite-node reads as a URL fragment: bundle it once into vite's cache (a path without "#") instead. The same for
    // Casperaki 64's book reader (@casperaki64/suite, from GitHub too; its menu and guard stand in: setup-header.ts).
    deps: { optimizer: { ssr: { enabled: true, include: ['@casperaki/video/avatar', '@casperaki/video/live', '@casperaki64/suite/book.js', '@casperaki64/suite/helper.js'] } } },
  },
});

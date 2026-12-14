import { configDefaults, defineConfig } from 'vitest/config';

// Two test sets: `pnpm test` runs the unit tests; `pnpm test:live` (TEST_SET=live) runs only the live tests
// (src/**/*.live.test.ts), which drive a real Studio in headless Chromium against a running brain (scripts/test-brain.sh).
const LIVE = ['src/**/*.live.test.ts'];
const set = process.env.TEST_SET;
if (set !== undefined && set !== 'live') throw new Error(`TEST_SET must be live or unset, not "${set}"`);

export default defineConfig({
  test: {
    include: set === 'live' ? LIVE : ['src/**/*.test.ts'],
    exclude: set === 'live' ? configDefaults.exclude : [...configDefaults.exclude, ...LIVE],
    // A live test opens Chromium, waits for the Studio and records; the unit tests stay at vitest's default.
    ...(set === 'live' ? { testTimeout: 180_000, hookTimeout: 180_000 } : {}),
  },
});

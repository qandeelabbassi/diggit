import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  timeout: 60_000,
  projects: [{ name: 'chromium' }],
  expect: { toHaveScreenshot: { animations: 'disabled' } },
  // Baselines are per OS: `*-chromium-darwin.png` for local macOS runs and
  // `*-chromium-linux.png` for the ubuntu-latest CI runner (generated there by
  // .github/workflows/update-snapshots.yml). Playwright picks the file for the running OS, and
  // font rasterisation differs between systems, so the two sets are never interchangeable.
  // PW_IGNORE_SNAPSHOTS=1 is an explicit opt-out that makes only the screenshot and snapshot
  // matchers pass trivially; every other assertion (axe, type scale, wording, bounds, overflow)
  // still runs. CI does not set it.
  ignoreSnapshots: process.env.PW_IGNORE_SNAPSHOTS === '1',
  // CI writes playwright-report/ for the failure artifact; local output stays the list reporter.
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
});

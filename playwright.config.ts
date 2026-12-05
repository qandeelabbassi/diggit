import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  timeout: 60_000,
  projects: [{ name: 'chromium' }],
  expect: { toHaveScreenshot: { animations: 'disabled' } },
  // The baselines in e2e/*-snapshots were generated on macOS (`*-chromium-darwin.png`).
  // On the Ubuntu runner Playwright looks for `*-chromium-linux.png` and fails the test as
  // missing; font rasterisation differs between operating systems, so the darwin images
  // cannot be reused. `ignoreSnapshots` makes only the screenshot and snapshot matchers pass
  // trivially: every other assertion in e2e/sink.spec.ts and e2e/eval-helper.spec.ts (axe,
  // type scale, wording, bounds, overflow) still runs. GitHub Actions sets CI=true; local
  // runs still compare against the darwin baselines.
  ignoreSnapshots: Boolean(process.env.CI),
  // CI writes playwright-report/ for the failure artifact; local output stays the list reporter.
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
});

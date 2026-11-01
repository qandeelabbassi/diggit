# Deferred items (phase 02)

## 02-14: e2e/sync-perf.spec.ts p95 frame time

`1,000-item import then scroll: no long task over 50 ms and the count reads 1,000` fails at `expect(p95).toBeLessThan(20)` with `33.4` on the local darwin machine. Reproduced identically with the pre-02-14 `disconnect-dialog.tsx`, so it predates plan 14 and does not touch the dialog. 33.4ms is two 60Hz frames, so the threshold may be too tight for this hardware or display. Needs a look at the test's frame-time method, not at the dialog.

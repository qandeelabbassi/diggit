# Deferred items (phase 02)

## 02-14: e2e/sync-perf.spec.ts p95 frame time

`1,000-item import then scroll: no long task over 50 ms and the count reads 1,000` fails at `expect(p95).toBeLessThan(20)` with `33.4` on the local darwin machine. Reproduced identically with the pre-02-14 `disconnect-dialog.tsx`, so it predates plan 14 and does not touch the dialog. 33.4ms is two 60Hz frames, so the threshold may be too tight for this hardware or display. Needs a look at the test's frame-time method, not at the dialog.

**Orchestrator follow-up (2026-11-01):** Not a regression, and not a consistent failure. After the merge, `perf.spec.ts` (10k newest-first scroll) and `sync-perf.spec.ts` both failed at 33.4ms while the machine was under load (runs took ~25s each). Re-run minutes later, both passed on the pre-02-14 commit `c312f60` and on merged main (~15s each), and the full `pnpm e2e` exited 0 (64 passed, 1 skipped). These are timing-sensitive tests that flake under host load. Worth considering a retry or a looser p95 bound, but nothing to fix in the dialog.

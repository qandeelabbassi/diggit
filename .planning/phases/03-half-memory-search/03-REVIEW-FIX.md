---
phase: 03-half-memory-search
fixed_at: 2026-11-06T00:00:00Z
review_path: .planning/phases/03-half-memory-search/03-REVIEW.md
iteration: 1
findings_in_scope: 7
fixed: 7
skipped: 0
status: all_fixed
---

# Phase 3: Code Review Fix Report

**Source review:** `.planning/phases/03-half-memory-search/03-REVIEW.md`
**Scope:** Critical and Warning (CR-01, WR-01..WR-06). Info findings were not in scope.
**Verification ran in:** the main checkout (no worktree).

| Finding | Status | Commit | Notes |
|---------|--------|--------|-------|
| CR-01 | fixed: requires human verification | 8456587 | New `revs` table (Dexie v4) holds a per-item content revision, bumped by `mergeItems` when author, context, title, text or kind changes. The search Worker reconcile, the embed Worker plan and `planBackfill` compare it next to `sortDate`; embedding rows store `srcRev`. Rows without `srcRev`/a `revs` entry are revision 0, so existing data is not re-embedded. Revisions are read before items in the embed path so a racing merge can only cause a redundant re-embed, never mark old text as current. Placeholder-only edits orphan the vector and send `drop`. Regression tests: `tests/content-rev.test.ts`. |
| WR-01 | fixed | 4b1c9b0 | `restartEmbedOnWasm()` marks the model unavailable (`other`) when the replacement init times out or crashes, then rethrows; the unsolicited `restart` event handler swallows the rejection. No unit test (offscreen entrypoint is not unit-testable). |
| WR-02 | fixed: requires human verification | 8456587 | Same commit as CR-01 (same reconcile hunk). A changed-but-still-present id now loses only its keyword entry; its vector stays until the embed Worker replaces or drops it. Ids that left the library still lose both. |
| WR-03 | fixed | 8456587 | Same commit as CR-01. `lastKeyword` is cleared immediately after each remove and add, not only at the end of reconcile. |
| WR-04 | fixed | 31c5d0d | `--ship` cleanup uses `withFileTypes` and skips non-directories at both levels. |
| WR-05 | fixed | 4b5750b | `ORT_SHA256` pinned in `scripts/verify-assets.mjs` (matches the onnxruntime-web 1.31.0-dev.20260914 files); `copy-ort.mjs` checks the hash on copy; `assert-build.mjs` runs `hashProblems(OUT)` over the built `ort/*` and `models/<id>/*` against the pinned sha256 / git blob ids (reusing `verifyFile` from `fetch-models.mjs`). Hashing stays in `verify:build`, not in every `build`. |
| WR-06 | fixed | d621cf0 | Production CSP now ends `connect-src 'self' https://www.reddit.com`; the e2e build adds localhost/127.0.0.1, `wxt dev` adds its reload server; `EXPECTED_CSP` in `assert-build.mjs` pinned to the new string. The embed Worker is still exempt from the `fetch(` text scan: the bundled transformers.js contains `fetch(` and default CDN URLs as dead code, so a text scan cannot separate live calls from defaults; the pinned CSP now enforces the restriction in the browser, and the comment in `assert-build.mjs` says so. `e2e/offline.spec.ts`: the Worker canary is now stopped by the CSP before the network layer, so the spec asserts zero canary requests (it is still required to reject) instead of an `inspector`-blocked request. |

## Verification

- `pnpm lint`, `pnpm typecheck`: pass.
- `pnpm test`: 552 of 554 pass under `pnpm check`. The two failures are `tests/search-bench.test.ts` (wall-clock p50, IN-05) and `tests/lint-rule.test.ts` (5 s timeout spawning eslint); the machine load average was 24-29 from unrelated processes. Both pass when run on their own (24/24), and `vitest run --maxWorkers=3` leaves only the lint-rule timeout. `tests/content-rev.test.ts` (7 tests) passes.
- `pnpm verify:build`: passes, including the new CSP string and the hash check.
- `pnpm build:e2e` then Playwright `semantic`, `semantic-status`, `offline`, `search` (plus `sync`): 20 of 21 pass. The one failure is `semantic.spec.ts` "swap: the merged list replaces the keyword list silently...", a flake that also occurs on the pre-fix baseline (b9b14b0: 1 failure in 10 repeats; this tree: 1 in 8) and passes on reruns.

_Fixed: 2026-11-06_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_

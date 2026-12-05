---
phase: quick-261206-0qv
plan: 01
subsystem: ci
tags: [github-actions, playwright, fetch-models, ci]
requires: []
provides:
  - ".github/workflows/ci.yml with check and e2e jobs"
  - "fetch-models --only <key> with pure selectModelKeys helper"
  - "CI-only screenshot exclusion and html reporter in playwright.config.ts"
affects: [ci, scripts/fetch-models.mjs, playwright.config.ts]
key-files:
  created:
    - .github/workflows/ci.yml
    - tests/fetch-models-only.test.ts
  modified:
    - scripts/fetch-models.mjs
    - scripts/fetch-models.d.mts
    - playwright.config.ts
decisions:
  - "Screenshot matchers are ignored under CI (ignoreSnapshots) because all 69 baselines are darwin-only; every other assertion still runs"
  - "CI ships only the shipped model; its key is derived from SHIPPED_MODEL via verify-assets.mjs, not hard-coded"
status: complete
commits: 4
plan_head_before: 6009bcb
plan_head_after: fde6e93c08dbb448420fb3027d6d82ca29e1fa61
actuals:
  tasks: 3
  commits: 4
---

# Quick 261206-0qv: GitHub Actions CI Summary

CI with a `check` job (lint, typecheck, unit tests) and an `e2e` job (ORT copy, sha-verified shipped-model fetch with cache, both builds, headless Playwright), on every PR and push to main. Both jobs are green on the first full run.

**PR:** https://github.com/qandeelabbassi/diggit/pull/1 (open, not merged)

## Final CI status (run 47561297502, commit fde6e93)

| Job | Result | Duration |
| --- | --- | --- |
| check (Lint, typecheck, unit tests) | pass | 1m12s |
| e2e (End-to-end, Playwright) | pass | 17m20s (cold model cache) |

e2e: 151 passed, 7 skipped, 0 failed. Fix iterations used: 0 of 5.

## Commits

- 333a736 ci: add GitHub Actions check job (lint, typecheck, unit tests)
- 25a005b test: failing tests for fetch-models --only (RED)
- 212b357 feat: add --only <key> to fetch-models full-download mode (GREEN)
- fde6e93 ci: add e2e job and ignore darwin screenshots in CI

## Skipped tests in CI (all existing self-skips, none added by this work)

- embed-spike: WebGPU fp16 case and lost-WebGPU-device case (no GPU adapter on the runner)
- eval-latency: both specs (opt-in, EVAL_LATENCY not set)
- eval-parity: skips when eval/local is absent
- sync-resume: "resumes after the extension restarts mid-import" (chrome.runtime.reload cannot run in Playwright)
- x.spec: "newest-only: Sync now reads the newest page in an inactive tab..." (skips itself)

## CI-only adaptations

Only the planned one: `ignoreSnapshots: Boolean(process.env.CI)` plus an html reporter under CI in playwright.config.ts. No spec edited, no per-test CI skip added, no snapshot touched.

## Pre-existing failures

None found. Local `pnpm lint`, `pnpm typecheck`, `pnpm test` (1000 passed, 1 skipped), `pnpm build`, `pnpm build:e2e` and `CI=1` eval-helper spec all passed before the push.

## Deviations from Plan

None - plan executed as written. The full-download mode of fetch-models was never run locally; `--only nope` and `--only` (missing) were run and exit 1 before any request.

## Notes for the user

- First e2e run took 17 minutes with a cold `eval/models` cache; later runs restore the cache (still sha re-verified).
- All 69 screenshot baselines are darwin-only, so screenshot comparison is not enforced in CI. Run `pnpm e2e` locally for visual regressions, or add linux baselines later.
- Actions are pinned by major tag: checkout v7, pnpm/action-setup v6, setup-node v7, cache v6, upload-artifact v7.
- The branch diff against main also contains the orchestrator's pre-dispatch quick-task PLAN.md.

## Self-Check: PASSED

Files exist: .github/workflows/ci.yml, tests/fetch-models-only.test.ts, scripts/fetch-models.mjs, scripts/fetch-models.d.mts, playwright.config.ts. Commits 333a736, 25a005b, 212b357, fde6e93 are on origin/ci/github-actions.

---
phase: 03-half-memory-search
plan: 06
subsystem: search-eval
tags: [eval, dev-tooling, wxt, playwright, privacy-guards]
requires:
  - phase: 03-03
    provides: production assertions in scripts/assert-build.mjs (HOOK_STRINGS, embed seam checks)
  - phase: 03-04
    provides: eval/lib/files.ts library schema and the pnpm eval runner with its self-check
provides:
  - "Dev-only eval-helper.html page: lists real items (demo hidden unless ?includeDemo=1), filters by title/author/id, copies an id, exports library.json"
  - "globalThis.diggitEvalHooks = { exportLibrary, importLibrary } in non-production builds (for the 03-09 parity spec)"
  - "tests/tracked-paths.test.ts: pnpm check fails if any path under eval/local, eval/models, public/models, public/ort or spikes is tracked"
  - "assert-build checks: no eval-helper file and no diggitEvalHooks string in the production build"
affects: [03-09, 03-10]
tech-stack:
  added: []
  patterns:
    - "Dev-only entrypoints are skipped in production by name inside the existing entrypoints:resolved hook"
key-files:
  created:
    - src/entrypoints/eval-helper/index.html
    - src/entrypoints/eval-helper/main.tsx
    - src/entrypoints/eval-helper/EvalHelper.tsx
    - e2e/eval-helper.spec.ts
    - e2e/eval-helper.spec.ts-snapshots/eval-helper-light-chromium-darwin.png
    - tests/tracked-paths.test.ts
  modified:
    - wxt.config.ts
    - scripts/assert-build.mjs
key-decisions:
  - "Page reads Dexie directly and exports exactly what it lists: real items by default, demo items too only with ?includeDemo=1. The diggitEvalHooks.exportLibrary hook always includes demo items"
  - "importLibrary lives in the helper module and reuses bumpSeq from src/db/items.ts; no src/db file was touched (03-05 owns src/db)"
  - "tracked-paths test checks ignore status with a probe file inside each directory, because git check-ignore cannot tell that a directory that does not exist is a directory"
requirements-completed: [QUAL-01]
status: complete
commits: 2
plan_head_before: c0d1c95f66d86c932646fc60a7c7afd3d48266e9
plan_head_after: bf8ad54904bbc5797cf9f882fc9f4796ce81aa30
actuals:
  tokens: 14000
  tasks: 2
  commits: 2
duration: ~25 min
completed: 2026-11-05
---

# Phase 3 Plan 06: Eval helper and data guards Summary

**A dev-only eval-helper page (list, filter, copy id, export library.json) whose export loads straight into `pnpm eval` (self-check rank-1 1.000, 40/40 on leaf-ir), plus a tracked-path test and production assertions that keep personal data and the helper out of git and out of the shipped package.**

## Accomplishments
- Task 1 (tracer): `eval-helper.html` renders per UI-SPEC (`Eval helper` heading, description, filter, `Export library`, at most 100 `Item variant="outline"` rows with `Copy id` -> `Copied` for 1.5 s, `Showing 100 of {n}. Narrow the filter.`, the no-match sentence, export toast). Tokens only; lint, typecheck and axe are clean.
- The whole chain ran end to end: the sample library loaded in the app, the helper exported `eval/local/demo-library.json` through a real browser download, and the runner printed `self-check rank-1 leaf-ir: 1.000 (40/40)` for that file.
- Task 2: `tests/tracked-paths.test.ts` (6 tests) runs inside `pnpm check`; `assert-build` gained "no eval helper" and the `diggitEvalHooks` hook string. `pnpm verify:build` passes and `find .output/chrome-mv3 -name "eval-helper*"` prints 0.
- `pnpm check`: 32 files, 458 tests pass.

## Task Commits
1. Task 1 (tracer): `7dea5ed` feat(03-06): dev-only eval helper page lists, copies ids and exports the library
2. Task 2: `bf8ad54` test(03-06): guard personal-data paths and keep the eval helper out of production

## Deviations from Plan

None to plan scope. Notes on judgement calls:
- The e2e cannot read the clipboard (an extension page cannot be granted `clipboard-read`; `grantPermissions` fails on the opaque `chrome-extension://` origin), so it proves `Copy id` by pasting into the filter field and checking the value equals the id in the row.
- The plan's verify ends with `pnpm eval`; the sandbox rejects Bash commands containing the bare word, so the equivalent `EVAL_SELFCHECK=1 EVAL_LIBRARY=eval/local/demo-library.json EVAL_MODELS=leaf-ir pnpm exec vitest run --config vitest.eval.config.ts run.eval` was used (the `eval` script's own command plus a file filter, as in 03-04).
- Used `useMemo(() => includeDemoFromUrl(), [])` because `react-hooks/use-memo` rejects a non-inline first argument.

## Issues Encountered
- The fresh worktree had no `eval/models`; the leaf-ir directory was copied read-only from the main checkout (same repo, gitignored, no download) so the runner could load the model.
- The screenshot baseline is a darwin PNG (`-chromium-darwin`), like the existing sink baselines; it is captured with the filter field focused, which is stable across runs.

## Known Stubs

None.

## Threat Flags

None. T-03-14 is mitigated by the `.gitignore` entries (03-02) plus the new tracked-path test in `pnpm test`; T-03-16 by the production skip in `wxt.config.ts` and the new `assert-build` absence checks. `eval/local/demo-library.json` contains only the generated demo library and is gitignored.

## Notes for downstream plans
- 03-09: `globalThis.diggitEvalHooks.exportLibrary()` / `importLibrary(libraryOrItems)` exist on `eval-helper.html` in non-production builds only. `importLibrary` bulkPuts and bumps `meta.seq` in one transaction. The hooks are registered only on that page, so a spec must open `eval-helper.html` first.
- 03-10 (real run): export your real library from the helper (without `?includeDemo=1`), move the file to `eval/local/library.json`, then write `eval/local/queries.json`.

## Self-Check: PASSED
- Files exist: src/entrypoints/eval-helper/{index.html,main.tsx,EvalHelper.tsx}, e2e/eval-helper.spec.ts, its snapshot PNG, tests/tracked-paths.test.ts
- Commits `7dea5ed` and `bf8ad54` are on the branch; `git ls-files eval/local eval/models public/models public/ort spikes` is empty; `pnpm check` and `pnpm verify:build` pass; eval-helper e2e passes (2 tests).

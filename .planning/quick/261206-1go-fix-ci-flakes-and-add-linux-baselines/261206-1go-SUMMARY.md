---
phase: quick-261206-1go
plan: 01
subsystem: ci
tags: [github-actions, playwright, flaky-tests, screenshots, linux-baselines]
requires: [quick-261206-0qv]
provides:
  - ".github/actions/e2e-setup composite action shared by CI e2e and update-snapshots"
  - ".github/workflows/update-snapshots.yml (workflow_dispatch + update-snapshots label)"
  - "69 e2e/*-snapshots/*-chromium-linux.png baselines generated on ubuntu-latest"
  - "FakeReddit hold()/release() gate"
affects: [ci, playwright.config.ts, e2e]
key-files:
  created:
    - .github/actions/e2e-setup/action.yml
    - .github/workflows/update-snapshots.yml
  modified:
    - .github/workflows/ci.yml
    - playwright.config.ts
    - e2e/fake-reddit-server.ts
    - e2e/platforms.spec.ts
    - e2e/semantic.spec.ts
    - e2e/sync-perf.spec.ts
decisions:
  - "Snapshot comparison is on by default; PW_IGNORE_SNAPSHOTS=1 is the only opt-out and CI does not set it"
  - "No CI-only long-task allowance: none was needed"
  - "No app bug found; no src/ change"
status: complete
commits: 6
plan_head_before: 46f71ca
plan_head_after: 6665335
actuals:
  tasks: 3
  commits: 6
---

# Quick 261206-1go: Fix CI flakes and add Linux baselines Summary

Three e2e flakes from run 47563101209 are fixed at their root, 69 Linux screenshot baselines are generated on the CI runner image and committed, CI now compares screenshots, and the final head has two consecutive green CI attempts. PR #1 has the reply comment and is still open and unmerged.

**PR:** https://github.com/qandeelabbassi/diggit/pull/1 (open, not merged)
**Reply comment:** https://github.com/qandeelabbassi/diggit/pull/1#issuecomment-7445773975

## Commits (all on ci/github-actions)

- 7d60285 ci: add update-snapshots workflow and shared e2e setup action (push 1)
- 65729af test: gate the fake Reddit import so Syncing… is observed deterministically
- e53cd4c test: add linux screenshot baselines generated on ubuntu-latest (69 PNGs)
- 25cdd90 test: wait for the keyword result before counting rows in the swap test
- 87fcc80 test: bound the long-task window by start time in sync-perf
- 6665335 ci: compare screenshots in CI against the linux baselines (push 2 contains 65729af..6665335)

Pushes used: 2 of 5.

## Flakes: root cause and fix

1. **header: Syncing… during import / connect from the sheet (platforms.spec.ts).** The 250-item import is short and the header indicator shows `Syncing…` for roughly 500 ms (throttle in `src/components/sync-indicator.tsx`) before disappearing, so an assertion with 100/250/500/1000 ms poll gaps can miss it entirely; CI reported `element(s) not found` at the first assertion while the later `Synced just now` assertion passed. Not reproducible locally (20 of 20 passed on the unmodified test), so the cause rests on the CI log and the code, not on a captured trace. Fix: `FakeReddit.hold(afterSaved = 1)` parks saved.json responses (computed when the request arrives, answered on `release()`; `close()` releases first). Both tests hold on page 2, assert the indicator and row text, then release. 10 of 10 each.
2. **swap: merged list replaces the keyword list (semantic.spec.ts).** A per-frame sampler (rates 1x, 4x, 6x CPU throttling) showed: browse rows (13) -> 0 rows with "Getting search ready…" (20 to 150 ms) -> 6 keyword rows -> status line naming the query ~500 ms later (its own throttle). The test checked the first row, then counted rows at once, so it could sample the blank frame. All zero-row frames precede the keyword result, matching the first-query `building` design in `src/hooks/use-search.ts`, so per the decision rule it is a test race. Fix: wait for `/results? for “pricing agencies”/`, then the first row, then poll `rows.count()` above zero before reading `keywordCount`. 10 of 10.
3. **sync-perf long task (sync-perf.spec.ts).** Threshold matches the title: the Long Tasks API reports only tasks over 50 ms with whole-ms durations, so `duration: 50` is 50.x ms; no off-by-one, and the test adds no threshold of its own. The failing entry (start 795 ms, 50 ms) could not be classified as in or out of the window from that single number, and it did not recur locally (10 of 10, only the 120 ms calibration entry) or in either green CI attempt, so a proven root cause for that one task was not established. The measurement was made robust and self-explaining: the window is bounded by entry start time (after the calibration entry is delivered plus two frames), `takeRecords()` collects undelivered entries before disconnect, and the attached trace and console line include `windowStart`, `scrollStart`, all raw entries and the import-phase and scroll-phase lists. Both phases must be empty everywhere.

Other transient `Syncing…` assertions in e2e/ (not edited): `e2e/disconnect.spec.ts:176` (uses pacing 1500 and a half-imported library, so it is not racing a short import). The `sink.spec.ts` matches are static kitchen-sink states.

## App bugs

None found; no `src/` change. Observation only: on the first query after browse the list is blank for tens of milliseconds ("Getting search ready…") before the keyword rows appear. This is the existing `building` state, not changed.

## CI-only allowance

None.

## Linux baseline generation

Run https://github.com/qandeelabbassi/diggit/actions/runs/47567233411 (label trigger on the PR branch, 3m48s). Artifact `linux-snapshots` validated before copying: 69 files, all `-chromium-linux.png`, 68 under sink.spec.ts-snapshots and 1 under eval-helper.spec.ts-snapshots, names equal the darwin set one to one. Copied only those; darwin files untouched (no darwin entry in git status or the diff). The `update-snapshots` label was created in the repo and removed from the PR again after the run.

### For your visual review

Compared with the Read tool, Linux next to darwin:
- `disconnect-dialog-destructive-light`: identical layout and wording, Inter rendered, checkbox and red button correct. Only sub-pixel text rasterisation differs (slightly different hinting and weight).
- `disconnect-dialog-destructive-dark`: same, dark surfaces and the lighter red button match.
- `eval-helper-light` (1280x720): same layout, bundled Inter font, focus ring and clear icon present.

Not looked at: the other 66 images. Things worth a glance: wide/long-text screenshots (text wrapping can shift by a pixel with different hinting), the 520 px and 1280 px variants, and any shot with icons or the thumbnail SVGs.

## Final CI

Head 6665335, run 47568586071:
- Attempt 1: https://github.com/qandeelabbassi/diggit/actions/runs/47568586071/attempts/1 - check green, e2e green (151 passed, 7 skipped, 14.1m).
- Attempt 2: https://github.com/qandeelabbassi/diggit/actions/runs/47568586071/attempts/2 - check green, e2e green (151 passed, 7 skipped, 16.5m).
Screenshot comparison was active (no PW_IGNORE_SNAPSHOTS in ci.yml).

## Deviations from Plan

- **Fake server refactor (Rule 3, enabling the gate):** `e2e/fake-reddit-server.ts` request handling was restructured into an `answer()` function so a response can be computed at request time and sent at release. Behaviour for every existing path is unchanged (the e2e suite passes). One whitespace fix (`'/favicon.ico', '/api/me.json'`) rode along.
- **Local one-off failures not reproduced:** the first local `pnpm build:e2e` after Task 1 exited non-zero (with an `eval-helper` run failing in its fixture because of it) and one `pnpm test` run exited non-zero; both passed on immediate re-run, 4 further `pnpm test` runs passed, and the output of the failing runs was not captured. Treated as local noise, but worth watching if it recurs.
- The Task 1 ledger file for `commits:` (protocol 0c) was not created; `plan_head_before` is 46f71ca (HEAD at start).
- SUMMARY is not committed and STATE.md is not updated, per the dispatch constraints.

## Known Stubs

None.

## Self-Check: PASSED

HEAD equals origin/ci/github-actions (6665335); linux PNG count 69 matching darwin names; no darwin file modified; no PW_IGNORE_SNAPSHOTS in ci.yml; PR open.

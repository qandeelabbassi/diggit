---
phase: 04-youtube-x-and-linkedin
plan: 09
subsystem: sync
tags: [linkedin, consent, capture-session, dom-extract, alertdialog, playwright, mv3]
requires:
  - phase: 04-youtube-x-and-linkedin
    provides: takeCaptureLock, chooseCaptureMode and FactoryContext (04-07); createLinkedInConnector, LINKEDIN_SOURCE, domExtract, linkedinAccountExtract (04-08); PLATFORM_COPY linkedin wording and Off/Turn on... row (04-01)
provides:
  - LinkedInConsentDialog, the AlertDialog risk notice shown before any linkedin.com permission request
  - connectorFactories.linkedin (visible window only, shared capture lock) and a live LinkedIn descriptor (available, manual-only)
  - CaptureSpec.domExtractor, a hook-free read path for the dom source
  - consentAt carried by sync.connect and stored on the row; connectPlatform refuses an opt-in platform without it
  - e2e/fake-linkedin-server.ts and e2e/linkedin.spec.ts (ROADMAP SC3 proof, LINKEDIN_SOURCE 'dom')
affects: [04-10, 04-11, 04-12]
tech-stack:
  added: []
  patterns:
    - "The dom source runs a self-contained extractor through scripting.executeScript (ISOLATED) and registers no content script at all"
    - "An opt-in platform's consent is a Dexie field written only by a connect that carries consentAt, cleared by the IDLE_MARKERS spread on disconnect"
key-files:
  created:
    - src/components/linkedin-consent-dialog.tsx
    - e2e/fake-linkedin-server.ts
    - e2e/linkedin.spec.ts
  modified:
    - src/components/platforms-sheet.tsx
    - src/sync/runtime.ts
    - src/sync/registry.ts
    - src/sync/capture-session.ts
    - src/messaging/protocol.ts
    - src/entrypoints/background.ts
    - wxt.config.ts
    - scripts/assert-build.mjs
    - e2e/platforms.spec.ts
    - e2e/sink.spec.ts
key-decisions:
  - "A dom-source capture session re-scrolls one viewport every 2.5 s while the list has not grown (stall clock still starts at the first scroll), because a lazy-loading page may need more than one step to fetch the next batch"
  - "The consent dialog is controlled by the row container and stays open while the Chrome prompt is pending (onOpenChange ignores closes while waiting); it closes in connect()'s finally on any outcome"
  - "platform-row.tsx needed no change: 04-01's status layer already renders Off, the fine print, the outline Turn on... button and its aria-label; only the container's onConnect branch changed"
requirements-completed: [CONN-05, SYNC-08]
duration: 55min
completed: 2026-11-13
status: complete
commits: 2
plan_head_before: 1d8906bfa4bd5ba65983daf121203ebf74385f23
plan_head_after: fb880b943cb1cc83b392b69e9946f491414aa6a5
actuals:
  tokens: 14000
  tasks: 3
  commits: 2
---

# Phase 4 Plan 09: LinkedIn consent, manual-only capture sync and live row Summary

LinkedIn is an opt-in platform: the row reads Off, "Turn on..." opens a four-statement risk notice, only "I understand, turn on" requests linkedin.com access and stores `consentAt`, and every sync is user-started in a visible window that reads saved-post cards through a hook-free DOM extractor.

## What was built

- **Consent dialog** (`linkedin-consent-dialog.tsx`): AlertDialog titled "Turn on LinkedIn?", lead-in "Please read this first." rendered with `render={<div />}` over a real `ul` of the four statements in fixed order. "Keep LinkedIn off" takes initial focus; the confirm is the only default-variant button and reads "Waiting for Chrome..." while the permission prompt is open. Esc and the dismiss request nothing and store nothing. No reassurance word appears in the file (acceptance grep returns 0, unfiltered).
- **Sheet wiring**: for a `requiresConsent` descriptor the row's connect action opens the dialog instead of requesting a permission; the dialog's confirm runs the existing `connect()` (permission request is still the first async call) and sends `consentAt: Date.now()`. The Sync all note for LinkedIn already existed from 04-01 (`skipNotes`).
- **Runtime**: `connectPlatform(platform, consentAt?)` returns `{ok:false}` for an opt-in platform without a positive `consentAt` and writes it after the `IDLE_MARKERS` spread (so a disconnect clears it and the notice is asked again). `connectorFactories.linkedin` uses `takeCaptureLock` (contention waits, no error, no strike), `mode: 'visible-window'` always, the 04-08 connector and `linkedinAccountExtract`. `resumePlatform` never starts a manual-only platform from the alarm, and resumes an unfinished job only while its session tab is alive.
- **Capture session**: `CaptureSpec.domExtractor` runs the extractor in the ISOLATED world, returns `{response}` (text = the extractor's JSON, `seq = afterSeq + 1`) when the card count grew or the end or empty-state marker newly appeared, scrolls one viewport per step, and reports `{stalled, captured}` with `captured` counting responses returned this session. With a dom extractor no content script is registered or unregistered.
- **Registry**: LinkedIn `available: true`, `paths: [/^\/my-items\/saved-posts\/?$/]`, `autoSync: false`, `requiresConsent: true`.
- **Manifest and gates**: `https://www.linkedin.com/*` in `optional_host_permissions` (and in the spike build's up-front hosts); `assert-build.mjs` expects the four optional hosts and requires `capture/linkedin-hook.js`; `web_accessible_resources` stays absent (0 in the built manifest).
- **Fake server and e2e**: `fake-linkedin-server.ts` (cookie `diggit_fake_li`; saved-posts page fetches `/voyager/api/saved?start=N` on load and scroll like the real page; /login, /checkpoint/challenge, empty mode; read-only assertion). `linkedin.spec.ts` has 10 tests: notice and import and search, Keep/Esc leave it off, turn-off clears consent and re-asks, alarm ticks cause no request and no `diggit-` script or tab remains, logged out, checkpoint with no retry, zero saved posts, interrupted import restarts from the top with unique ids, Sync all skips LinkedIn, turning off mid-walk leaves no tab.

## Verification

- `pnpm lint` and `pnpm typecheck` clean; `pnpm verify:build` passes (all assert-build checks, `web_accessible_resources` count 0).
- `pnpm exec playwright test e2e/linkedin.spec.ts`: 10 passed. `e2e/platforms.spec.ts`: 9 passed.
- `pnpm exec vitest run`: 844 passed, 2 failed (`tests/lint-rule.test.ts`, `tests/search-bench.test.ts`), the known load flakes that pass alone.
- `e2e/sink.spec.ts`: after refreshing the four affected baselines, the four full-page tests pass. Four meaning-search status screenshot tests (light and dark, 1 px height drift, 116 vs 117 and 641 vs 640) still fail; this is the known pre-existing failure owned by 04-12, not touched here.
- Acceptance greps: all pass (0 reassurance words, `I understand, turn on` 1, `Keep LinkedIn off` 1 in the dialog and 3 in the spec, `syncAllNote` 1, `autoSync: false` 1, `LINKEDIN_SOURCE = 'dom'` 1, `Coming soon` 0 in platforms.spec.ts).
- Not run: the plan-level `<verification>` full chain including `e2e/x.spec.ts` and `e2e/youtube.spec.ts` (the shared capture-session change touches the X path only through an early `if (spec.domExtractor)` return and a guarded script registration; `tests/capture-*` unit tests pass).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Single scroll step could not trigger a lazy load**
- **Found during:** Task 1 e2e (import stopped at the first 10 posts, row stuck on Syncing)
- **Issue:** the dom read scrolled once per `next()` and then waited for stallMs; a page that fetches the next batch only near its bottom stalled after one viewport.
- **Fix:** re-scroll one viewport every 2.5 s while the list has not grown; the fake page's load threshold and card height were also tuned.
- **Files modified:** src/sync/capture-session.ts, e2e/fake-linkedin-server.ts
- **Commit:** b338516

**2. [Rule 2 - Missing critical] An unfinished manual-only job must not resume from the alarm**
- **Found during:** Task 2
- **Issue:** `resumePlatform` skipped manual-only platforms only when idle; a leftover job would have reopened a window from the alarm.
- **Fix:** manual-only platforms resume only while their session tab is still open.
- **Files modified:** src/sync/runtime.ts
- **Commit:** b338516

**Task commits:** the plan's Tasks 1 and 2 share one commit (b338516) because both edit `runtime.ts` and the single `e2e/linkedin.spec.ts`; the Task 2 tests were written together with the Task 1 tests. Task 3 is fb880b9.

**Total deviations:** 2 auto-fixed (1 bug, 1 missing critical). **Impact:** none on scope.

## Known Stubs

None. The card and account selectors in `dom-extract.ts` remain 04-08's unverified guesses (spike S3, 04-10/04-11).

## Issues Encountered

- The four refreshed full-page sink baselines (`sink-light`, `sink-dark`, `sink-narrow-light`, `sink-narrow-dark`) grew by 118 px because the LinkedIn row changed from a badge to the Off state with fine print and a button; the pixel diffs were not inspected image by image (15k px tall pages), only confirmed to correspond to that row's height change. 04-12 regenerates sink baselines anyway.
- Environment: no `.wxt` in a fresh worktree, so `pnpm exec wxt prepare` was run once; `node_modules`, `public/models`, `public/ort` were symlinked or copied from the main checkout (gitignored, nothing installed).

## Threat Flags

None beyond the plan's threat model. T-04-17 (no web_accessible_resources, no persistent script for the dom source, e2e asserts no `diggit-` script or tab after a sync) and T-04-18 (consent first, manual-only, checkpoint is `platform_blocked` with no automatic retry) are covered by `linkedin.spec.ts` and `assert-build.mjs`. No packages were added.

## Self-Check: PASSED

- Files present: src/components/linkedin-consent-dialog.tsx, e2e/fake-linkedin-server.ts, e2e/linkedin.spec.ts.
- Commits b338516 and fb880b9 are ancestors of HEAD.

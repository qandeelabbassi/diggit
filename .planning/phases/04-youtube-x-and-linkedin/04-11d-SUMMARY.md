---
phase: 04-youtube-x-and-linkedin
plan: 11d
subsystem: connectors
tags: [x, linkedin, youtube, account-name, capture-session, playwright]

requires:
  - phase: 04-youtube-x-and-linkedin
    provides: 04-11a/b/c capture sessions, SideNav_AccountSwitcher_Button on the fake X page, LinkedIn Show-more walk
provides:
  - "xAccountExtract falls back to the side-nav profile link (AppTabBar_Profile_Link) when the switcher shows no handle"
  - "600x720 capture window and a 6 s account wait cap"
  - "LinkedIn Me-menu image alt candidate; YouTube sidebar videoOwnerRenderer fallback with a 1-100 character, no control/format character rule"
  - "Fake X accountNav option and the @diggit_fake e2e cases"
affects: [04-11e live check and open issues for unconfirmed account names]

actuals:
  tokens: 9000
  tasks: 2
  commits: 3
plan_head_before: 96c56a8e640cb8fcaf9d84062b4adc2a81d5fd49
plan_head_after: dd6313f369882d5756e34ffa942d8b29f05dc190

tech-stack:
  added: []
  patterns:
    - "Account extractors stay self-contained (run via executeScript ISOLATED) and the connector's validator is the final gate"

key-files:
  created: []
  modified:
    - src/connectors/x/index.ts
    - src/sync/capture-session.ts
    - e2e/fake-x-server.ts
    - e2e/x.spec.ts
    - tests/x-connector.test.ts
    - src/connectors/linkedin/index.ts
    - src/connectors/youtube/index.ts
    - tests/linkedin-connector.test.ts
    - tests/youtube-connector.test.ts

key-decisions:
  - "YouTube: the header ownerText wins whenever it is non-empty; if it is then unreadable (control character, over 100 characters) the row falls back to 'YouTube account' rather than trying the sidebar, matching the plan wording"
  - "The fake X page's default account element is now the profile link (handle diggit_fake); the previous switcher text (@fakeuser) was replaced, nothing else referenced it"

patterns-established:
  - "Fake X page markup is templated through an <!--ACCOUNT_NAV--> placeholder filled per request from the accountNav mode"

requirements-completed: [CONN-02, CONN-04, CONN-05]

coverage:
  - id: D1
    description: "X row shows the @handle read from the side-nav profile link in a 600px capture window, and 'X account' when the page offers none"
    requirement: CONN-02
    verification:
      - kind: unit
        ref: "tests/x-connector.test.ts#xAccountExtract with a profile link fallback"
        status: pass
      - kind: e2e
        ref: "e2e/x.spec.ts#the X row shows the @handle read from the profile link"
        status: pass
    human_judgment: true
    rationale: "The fake page proves the fallback path; whether real x.com renders the profile link at 600px is only settled by the 04-11e live check"
  - id: D2
    description: "LinkedIn reads the member name from the Me-menu image alt as a third source, validated by NAME_READ"
    requirement: CONN-04
    verification:
      - kind: unit
        ref: "tests/linkedin-connector.test.ts#linkedinAccountExtract: reads the member name from the global nav"
        status: pass
    human_judgment: true
    rationale: "Selectors are unconfirmed against the live LinkedIn page; 04-11e records the live result"
  - id: D3
    description: "YouTube reads the account from the playlist sidebar video owner when the header has none, validated 1-100 characters with no control or format characters"
    requirement: CONN-05
    verification:
      - kind: unit
        ref: "tests/youtube-connector.test.ts#account"
        status: pass
    human_judgment: true
    rationale: "Sidebar shape is synthetic; the live page shape is confirmed in 04-11e"

duration: 11min
completed: 2026-11-16
status: complete
---

# Phase 4 Plan 11d: Account name readers Summary

**X, LinkedIn and YouTube account labels read from every source the page offers (X profile-link fallback in a 600px window, LinkedIn Me-menu image alt, YouTube sidebar video owner), each validated before display with the fixed fallback labels kept.**

## Performance

- **Duration:** 11 min
- **Started:** 2026-11-16T17:57:00Z (approximate)
- **Completed:** 2026-11-16T18:08:31Z
- **Tasks:** 2
- **Files modified:** 9

## Accomplishments
- `xAccountExtract` reads the switcher first, then the first path segment of `a[data-testid="AppTabBar_Profile_Link"]`, rejecting reserved routes (home, explore, notifications, messages, i, settings, search, compose, bookmarks, history) and anything outside 1-15 characters of `[A-Za-z0-9_]`; `HANDLE_READ` in the connector stays the final gate.
- The capture window is 600x720 (X serves its narrow layout without side navigation below 500px) and the account wait cap is 6 s; the read still exits as soon as a name is found.
- Fake X page gained `accountNav` ('profile-link' default, 'switcher', 'none'); the X e2e shows `@diggit_fake` through the profile link and `X account` with none.
- LinkedIn tries the alt of any image inside the Me menu after the nav photo and label; YouTube falls back to the first `videoOwnerRenderer` title under `initialData.sidebar`, with a 1-100 character, no `\p{Cc}`/`\p{Cf}` rule.

## Task Commits

1. **Task 1 (tracer): X @handle from the profile link in a 600px window** - `fa056b9` (feat)
2. **Task 2: LinkedIn and YouTube account readers** - RED `ca275c2` (test), GREEN `dd6313f` (feat)

**Plan metadata:** committed separately (docs: complete plan)

## TDD (Task 2)

- **RED:** `ca275c2` adds tests for the Me-menu image alt, the sidebar owner, trimming/100-character acceptance and the unreadable-header fallback. 4 targeted assertions failed (LinkedIn: null instead of "Sample Member"; YouTube: "YouTube account" instead of "Sample Owner" / the 100-character name, and a control-character header name was accepted). Semantic assessment: the target tests executed and failed on the planned assertions, not on import or syntax errors. The `gsd_run check tdd-red-evidence` classifier was not available in the worktree, so the assessment is from the raw vitest output.
- **GREEN:** `dd6313f` makes them pass (102 tests across the two files).
- **REFACTOR:** none needed.

## Files Created/Modified
- `src/connectors/x/index.ts` - profile-link fallback in `xAccountExtract`
- `src/sync/capture-session.ts` - `WINDOW_SIZE` 600x720, `ACCOUNT_WAIT_CAP_MS` 6_000
- `e2e/fake-x-server.ts` - `accountNav` option via an `<!--ACCOUNT_NAV-->` placeholder
- `e2e/x.spec.ts` - profile-link and no-handle row cases
- `tests/x-connector.test.ts` - switcher-wins, fallback, reserved-route and 16-character rejection cases
- `src/connectors/linkedin/index.ts` - Me-menu image alt candidate
- `src/connectors/youtube/index.ts` - sidebar owner fallback and `ACCOUNT_NAME_READ`
- `tests/linkedin-connector.test.ts`, `tests/youtube-connector.test.ts` - synthetic-data tests

## Decisions Made
- YouTube header owner text wins when present even if later rejected by validation (plan wording); the sidebar is only tried when the header owner is empty.
- Default fake X account element switched from the switcher to the profile link, as the plan specifies.

## Deviations from Plan

None - plan executed exactly as written. One small addition inside the plan's files: a second e2e case (`the X row keeps the fixed X account label when the page offers no handle`) for the plan's "accountNav 'none' shows X account" requirement, kept as its own test.

## Issues Encountered
- `tests/lint-rule.test.ts` timed out once during a full `pnpm check` under load (the known 5 s flake); the immediate re-run passed.

## Verification
- `pnpm exec vitest run tests/x-connector.test.ts` 43 passed; `pnpm exec vitest run tests/linkedin-connector.test.ts tests/youtube-connector.test.ts` 102 passed.
- `pnpm check` (lint, typecheck, tests) passes: 965 passed, 1 skipped.
- `pnpm build:e2e && pnpm exec playwright test e2e/x.spec.ts`: 16 passed, 1 skipped (the newest-only case, `EXPECT_X_PAGING` is true). `e2e/linkedin.spec.ts`: 14 passed.
- `DIGGIT_PHASE_BASE=2d16c62 pnpm exec vitest run tests/reddit-untouched.test.ts` passes.
- Acceptance greps: `AppTabBar_Profile_Link` 1 in `src/connectors/x/index.ts` and 1 in `e2e/fake-x-server.ts`; `width: 600` 1; `@diggit_fake` 1 in `e2e/x.spec.ts`; `videoOwnerRenderer` 1 in source and 1 in the test; `.global-nav__me img` 1.

## Known Stubs

None.

## Next Phase Readiness
Ready for 04-11e. The fake-page and synthetic-data tests do not prove the live selectors: X profile-link visibility at 600px, the LinkedIn Me-menu image and the YouTube sidebar owner must be confirmed in the 04-11e live check, and any name that still cannot be read stays on its fixed fallback label as an open issue.

## Self-Check: PASSED

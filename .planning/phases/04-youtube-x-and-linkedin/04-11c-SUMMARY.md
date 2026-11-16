---
phase: 04-youtube-x-and-linkedin
plan: 11c
subsystem: sync
tags: [linkedin, capture-session, show-more-click, partial-import, cap, hook-filter, vitest, playwright]
requires:
  - phase: 04-youtube-x-and-linkedin
    provides: "04-11a/04-11b: partial stall page, startJob ordering gate, fast skip of known pages, stop at first known item, window-closed note"
provides:
  - "domExtract(from) batches (total, moreButton) and linkedinShowMore, the only click Diggit makes on LinkedIn"
  - "Bounded, paced Show-more loop in the capture session (domAdvance, advanceWaitMs, 2 idle clicks, pendingClick rule, settled end after 5 s)"
  - "LinkedIn stall as a partial import, LINKEDIN_MAX_POSTS cap (hitCap, complete import), epoch:seq:read cursor"
  - "voyagerMessaging filter in the LinkedIn hook; LinkedIn budgetMs 120 s, capHint 5,000 items, hitCapNote"
  - "Fake LinkedIn with button pagination, decoy buttons, stallAfter, setLoadDelayMs, addNewOnTop"
affects: [04-11d, 04-11e]

actuals:
  tokens: 18000
  tasks: 2
  commits: 3

tech-stack:
  added: []
  patterns:
    - "A capture source is advanced by exactly one self-contained, exact-match clicker; ambiguity means no click"
    - "A click waiting for its cards (pendingClick) can only be cleared by new cards or the stall limit, never by a timer or the button vanishing"
    - "Only a settled absence of the load-more button with no pending click reads as the end of the list"

key-files:
  created: []
  modified:
    - src/connectors/linkedin/dom-extract.ts
    - src/connectors/linkedin/schema.ts
    - src/connectors/linkedin/index.ts
    - src/sync/capture-session.ts
    - src/sync/runtime.ts
    - src/sync/registry.ts
    - src/sync/status.ts
    - public/capture/linkedin-hook.js
    - e2e/fake-linkedin-server.ts
    - e2e/linkedin.spec.ts
    - tests/linkedin-connector.test.ts
    - tests/capture-session.test.ts
    - tests/capture-hook.test.ts
    - tests/status.test.ts

key-decisions:
  - "domExtract's offset counts distinct cards (nested duplicates removed page-wide before the batch is cut), so the session's delivered count and the extractor's offset always agree; total is the distinct-card count"
  - "A page that never delivered a card is a stall (captured 0 -> schema_changed), never a settled end: the settled end needs returned > 0"
  - "A visible button that the clicker will not click (ambiguous matches) stalls after stallMs from the last click attempt instead of looping forever"
  - "The cap compares the connector's per-walk read count (items returned) with the same number the engine uses for hitCap, so a capped walk is always recorded as hitCap"
  - "The registry carries the literal 5_000 (importing the connector would pull it into the UI bundle); a unit test pins it to LINKEDIN_MAX_POSTS"

patterns-established:
  - "Settled end: absentSince tracked across reads; button present or new cards reset it"
  - "Fake-time dom-loop tests: fake setTimeout/Date only, one real turn per step so Dexie writes finish"

requirements-completed: [CONN-05, SYNC-04]

coverage:
  - id: D1
    description: "A LinkedIn Sync now reads the whole saved-posts list by clicking only the 'Show more results' button in a bounded, paced loop; decoy 'see more' and 'Unsave' buttons are never clicked and assertReadOnly passes"
    requirement: CONN-05
    verification:
      - kind: e2e
        ref: "e2e/linkedin.spec.ts#Sync now clicks only Show more results until the button is gone and imports every saved post"
        status: pass
      - kind: unit
        ref: "tests/capture-session.test.ts#linkedinShowMore: the only click Diggit makes on LinkedIn"
        status: pass
    human_judgment: false
  - id: D2
    description: "The loop ends at the end of the list after the button stayed gone for 5 s with no click waiting; a button that hides while a batch loads (even 6 s) is not read as the end"
    requirement: CONN-05
    verification:
      - kind: unit
        ref: "tests/capture-session.test.ts#a pending click keeps the end unsettled"
        status: pass
      - kind: unit
        ref: "tests/capture-session.test.ts#a pending click clears when its cards arrive; the button then stays absent for 5 s and the settled end follows"
        status: pass
      - kind: e2e
        ref: "e2e/linkedin.spec.ts#the button hiding while a batch loads is not read as the end"
        status: pass
    human_judgment: false
  - id: D3
    description: "After two clicks with no new cards the walk stops as a partial import ('Imported your newest N items; LinkedIn didn't load more'), never 'couldn't reach LinkedIn', and no failure is counted"
    requirement: SYNC-04
    verification:
      - kind: unit
        ref: "tests/capture-session.test.ts#clicks once per wait and never a third time when nothing loads"
        status: pass
      - kind: unit
        ref: "tests/linkedin-connector.test.ts#maps a stall with nothing captured to schema_changed and a stall after some cards to a partial page"
        status: pass
      - kind: unit
        ref: "tests/status.test.ts#a LinkedIn walk that stalled says LinkedIn did not load more"
        status: pass
      - kind: e2e
        ref: "e2e/linkedin.spec.ts#a stall after the first batch shows a partial import, not a network error"
        status: pass
    human_judgment: false
  - id: D4
    description: "A walk stops at 5,000 saved posts (LINKEDIN_MAX_POSTS) as a cap: the page is cut, next is null, the engine records hitCap (complete import), and the row says Diggit reads up to 5,000"
    requirement: CONN-05
    verification:
      - kind: unit
        ref: "tests/linkedin-connector.test.ts#the 5,000-post cap"
        status: pass
      - kind: unit
        ref: "tests/status.test.ts#a first import that reached the 5,000 post cap says what LinkedIn reads"
        status: pass
    human_judgment: false
  - id: D5
    description: "LinkedIn stays manual-only, LINKEDIN_SOURCE stays 'dom', and the hook ignores voyagerMessaging responses"
    requirement: CONN-05
    verification:
      - kind: unit
        ref: "tests/capture-hook.test.ts#ignores voyagerMessaging responses: private messages are never buffered"
        status: pass
      - kind: unit
        ref: "tests/capture-session.test.ts#a spec with a dom extractor and a hook file never registers a content script"
        status: pass
    human_judgment: false
  - id: D6
    description: "The 04-11b walk order holds for LinkedIn: closing the window mid-import shows the window-closed note, Sync now resumes, and after a complete import Sync now stops at the first known saved post without clicking"
    requirement: CONN-05
    verification:
      - kind: e2e
        ref: "e2e/linkedin.spec.ts#interrupted import restarts from the top without duplicates"
        status: pass
      - kind: e2e
        ref: "e2e/linkedin.spec.ts#after a complete import, Sync now stops at the first known saved post"
        status: pass
    human_judgment: false
  - id: D7
    description: "linkedin.com's real 'Show more results' markup (button text, the scaffold-finite-scroll__load-button class, batch size and timing) matches the selectors and the 2-4 s wait"
    verification: []
    human_judgment: true
    rationale: "Only a live account run confirms LinkedIn's real markup and pacing; 04-11e runs the live check"

duration: 40min
completed: 2026-11-16
status: complete
plan_head_before: 4021a0af168596d00ba785e5dfee80009f4ed866
plan_head_after: f224ced2525ca4709abd16bbf26ec1c83fd5b2f7
commits: 3
---

# Phase 4 Plan 11c: LinkedIn Show-more walk Summary

**A LinkedIn Sync now reads the whole saved-posts list by clicking only the single "Show more results" button in a bounded, paced loop (2-4 s wait, two idle clicks, pending-click rule, settled end after 5 s), reports a stall as an honest partial import, stops at a 5,000-post cap as a complete import, and the hook ignores LinkedIn messaging traffic.**

## Performance

- **Duration:** about 40 min
- **Tasks:** 2 (tracer, TDD)
- **Files modified:** 14 (none created)

## Accomplishments

- **Batch reader and the one clicker (tracer):** `domExtract(from)` returns only the cards after the offset (at most 100), the distinct-card `total` and `moreButton`; `linkedinShowMore()` clicks the one visible, enabled button whose normalised text is exactly "Show more results" (narrowed by `scaffold-finite-scroll__load-button` when several match; none or still ambiguous clicks nothing). Its source has no fetch, XHR or synthetic event.
- **Session loop:** `domAdvance`/`advanceWaitMs` in `CaptureSpec`; the dom branch of `next()` returns new cards, then end-marker/empty responses, then applies the pendingClick rule (only new cards or `stallMs` clear it), at most 2 idle clicks, and reports a settled end only after `SHOW_MORE_SETTLE_MS` (5 s) of the button being gone with no click waiting. `scrollStepInPage`, `DOM_RESCROLL_MS` and the rescroll branch are deleted.
- **Connector:** `endSettled` with `moreButton` false is an exhausted page; the cursor is `epoch:seq:read` (the old two-part form decodes as read 0); a stall after some cards is a `partial` page with reason `stalled`; `LINKEDIN_MAX_POSTS` (5,000, `maxPosts` option for tests) cuts the page and ends the walk with `next` null, not exhausted, which the engine records as `hitCap`.
- **Registry, status, hook:** LinkedIn `budgetMs: 120_000`, `capHint { pages: Infinity, items: 5_000 }`, `hitCapNote`; the hook buffers nothing whose URL contains `voyagerMessaging`.
- **Fake LinkedIn:** button pagination with no load on scroll, decoy "…see more" and "Unsave" buttons wired to write traps, `stallAfter`, `setLoadDelayMs`, `addNewOnTop`, and a `start` field on logged saved requests.

## Task Commits

1. **Task 1 (tracer): Show-more loop, extractor, clicker, connector end and cursor, fake button pagination** - `8e3e291` (feat)
2. **Task 2 RED: failing tests for partial stall, cap, messaging filter** - `b5ae938` (test)
3. **Task 2 GREEN: partial stall, 5,000-post cap, registry, hitCapNote, hook filter, e2e cases** - `f224ced` (feat)

No refactor commit (nothing to clean up).

## TDD Gate Compliance (Task 2)

- **RED (`b5ae938`):** 6 of 7 new/updated tests failed on the planned assertions: the hook buffered 2 messaging entries instead of 0; `ConnectorError: LinkedIn capture-stalled` thrown instead of a partial page; the capped page held 10 items instead of 5, and a batch landing on the cap returned `'1:1:10'` instead of null; `capHint`/`LINKEDIN_MAX_POSTS` undefined; `finePrint` undefined for `hitCap`. Semantic assessment: each failed on the behaviour being added, not on a syntax, fixture or discovery fault. The seventh (status shows the stalled note) already passed because 04-11a's `walkNote` is generic; it is a guard, not RED. `gsd_run check tdd-red-evidence` was not run: the resolver is not available in this worktree shell, so the evidence is the vitest output read directly.
- **GREEN (`f224ced`):** `tests/linkedin-connector.test.ts`, `tests/capture-hook.test.ts`, `tests/status.test.ts` pass (139), then `pnpm check` (949 passed) and the LinkedIn Playwright file (14 passed).
- **REFACTOR:** none.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug, spec] "saved requests only at start 0, 10 and 20" is not true of Turn on**
- **Found during:** Task 1 e2e
- **Issue:** Turning LinkedIn on reads the account in one window and imports in a second, so the fake server legitimately sees `start=0` twice before the two clicks. The plan's literal array `[0, 10, 20]` failed on the real flow (not a loop bug: the clicks are exactly one request each).
- **Fix:** the case asserts the distinct offsets are exactly {0, 10, 20} and that 10 and 20 are each requested once; the second `start=0` is the account-read window.
- **Files modified:** `e2e/linkedin.spec.ts`
- **Committed in:** `8e3e291`

**2. [Rule 2 - Missing critical] A button that is visible but cannot be clicked would loop forever**
- **Found during:** Task 1 (session loop design)
- **Issue:** with an ambiguous page (two matching buttons) the clicker clicks nothing, no click is pending, and the only end is the settled absence, so the call would poll until the slice budget aborted it.
- **Fix:** when the button is present, nothing is pending and `stallMs` has passed since the last click attempt (or the call started), the session returns `{ stalled, captured }`; a page that never delivered a card is a stall (captured 0), never a settled end.
- **Files modified:** `src/sync/capture-session.ts`
- **Committed in:** `8e3e291`

### Notes on plan wording

- The plan's `total` ("all card nodes on the page") is the count of distinct cards, so the session's `returned` offset and the extractor's offset always agree when a card element is nested inside another with the same URN.
- Plan item "remove any handling that assumed every response repeats all cards": the connector had no such explicit handling (each response was already parsed on its own); only a comment was added where the batch semantics matter.
- `pnpm check` hit the known `tests/lint-rule.test.ts` 5 s timeout once under parallel load while the machine was busy; it passes alone and in the next full `pnpm check`.

---

**Total deviations:** 2 auto-fixed (1 spec wording, 1 missing critical stall)
**Impact on plan:** none beyond the plan's `files_modified`; no scope creep.

## Issues Encountered

- The worktree had no `node_modules` or gitignored `public/ort` and `public/models`: `pnpm install --frozen-lockfile --offline` plus copying both from the main checkout (all gitignored, nothing committed, lockfile unchanged).
- No headed browser was used; every Playwright run was headless.

## Verification Results

- `pnpm check` (lint, typecheck, vitest): 949 passed, 1 skipped.
- `DIGGIT_PHASE_BASE=2d16c62 pnpm exec vitest run tests/reddit-untouched.test.ts`: pass.
- `pnpm build:e2e && pnpm exec playwright test e2e/linkedin.spec.ts`: 14 passed; `e2e/x.spec.ts e2e/capture-session.spec.ts`: 21 passed, 1 skipped (the newest-only case).
- Acceptance greps: all satisfied (`Show more results` 3 in dom-extract.ts, `domAdvance: linkedinShowMore` 1, `SHOW_MORE_SETTLE_MS` 2, banned scroll identifiers 0, `a pending click keeps the end unsettled` 1, `Unsave` 2, `LINKEDIN_SOURCE = 'dom'` 1, `autoSync: false` 1, `voyagerMessaging` 1 and 2, `LINKEDIN_MAX_POSTS` 3, `budgetMs: 120_000` 1, `5,000 most recent saved posts` 1).
- Tracer gate: the full Task 1 verify (vitest, `pnpm check`, `pnpm build:e2e`, the LinkedIn Playwright file) passed end to end before Task 2 started.

## Known Stubs

None.

## Threat Flags

None. T-04-37 (a wrong click) is mitigated by exact-text matching, ambiguity clicking nothing, no synthetic events, the decoy unit test and the fake page's write-trap decoys under `assertReadOnly` in every case; T-04-38 (private messages) by the hook filter plus the never-registered dom source; T-04-39 (runaway clicking) by 2 idle clicks, the 2-4 s wait, the 5,000 cap, the 120 s budget and manual-only runs. No new network, auth or file surface.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 04-11e owns the consent copy and privacy notes for the click, the UI-SPEC addendum for "clicks only 'Show more results'" instead of "scrolls", and the live check of coverage D7 (real markup and pacing).
- REQUIREMENTS.md was not touched: `gsd_run requirements.mark-complete` is not available in this worktree; CONN-05 and SYNC-04 are listed in `requirements-completed` for the orchestrator's shared-ID gate.

---
*Phase: 04-youtube-x-and-linkedin*
*Completed: 2026-11-16*

## Self-Check: PASSED

- FOUND: src/connectors/linkedin/dom-extract.ts, src/connectors/linkedin/schema.ts, src/connectors/linkedin/index.ts, src/sync/capture-session.ts, src/sync/runtime.ts, src/sync/registry.ts, src/sync/status.ts, public/capture/linkedin-hook.js, e2e/fake-linkedin-server.ts, e2e/linkedin.spec.ts, tests/linkedin-connector.test.ts, tests/capture-session.test.ts, tests/capture-hook.test.ts, tests/status.test.ts
- FOUND commits: 8e3e291, b5ae938, f224ced (all ancestors of HEAD)

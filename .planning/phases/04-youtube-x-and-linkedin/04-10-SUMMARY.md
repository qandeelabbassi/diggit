---
phase: 04-youtube-x-and-linkedin
plan: 10
subsystem: connectors
tags: [spike, youtube, x, linkedin, sanitiser, live-verification]

requires:
  - phase: 04-youtube-x-and-linkedin
    provides: "04-09 connectors, capture sessions and Platforms sheet that the spike build exercises"
provides:
  - "scripts/sanitize-fixture.mjs: deterministic field-name-driven sanitiser for youtube/x/linkedin recordings"
  - "Spike probes for S1/S2/S3 in src/sync/spike-probe.ts (spike mode only) and 04-SPIKE-RUNBOOK.md"
  - "Live verdicts for YouTube, X and LinkedIn from the user's own Chrome (04-10-SPIKE-RESULTS.md is the verbatim record)"
affects: [04-11, youtube-connector, x-connector, linkedin-connector, sync-status-copy]

actuals:
  tokens: 14000   # approximate, chars/4 over the ~1.3k lines added by the three task commits; not harness tokens
  tasks: 2
  commits: 6      # MEASURED: git rev-list --count 9a9bd3d..HEAD with this SUMMARY commit included (task commits da50601, d51d9d4, 0ce9ed2; merge 7a04e62; results record 3201605; this SUMMARY)

plan_head_before: 9a9bd3d461ac7992e0de8f34cfc2d112230702e5
plan_head_after: 32016053a07cd8bf185c1086c23ee00c0859ade4   # HEAD immediately before this SUMMARY commit (a commit cannot name its own hash)

tech-stack:
  added: []
  patterns:
    - "Spike-mode-only probes that reuse each platform's real capture/transport path, results pasted back by the user"
    - "Recording sanitiser keyed on field names, structure and key order preserved, LinkedIn URN date bits preserved"

key-files:
  created:
    - scripts/sanitize-fixture.mjs
    - scripts/sanitize-fixture.d.mts
    - tests/sanitize-platform-fixture.test.ts
    - .planning/phases/04-youtube-x-and-linkedin/04-SPIKE-RUNBOOK.md
    - .planning/phases/04-youtube-x-and-linkedin/04-10-SPIKE-RESULTS.md
  modified:
    - src/sync/spike-probe.ts
    - src/entrypoints/background.ts
    - tests/tracked-paths.test.ts

key-decisions:
  - "Verdict-only plan: spike outcomes are recorded, no connector code was changed here; applying them is 04-11"
  - "LINKEDIN_SOURCE should be 'dom' (10 cards read live); the json source only saw messaging traffic"
  - "YOUTUBE_CONTINUATION stays open: A2 is yes, A3 could not be exercised because the lists were too short"
  - "No live recordings were saved to spike/raw, so 04-11 cannot produce sanitised live fixtures from this run"

requirements-completed: []

coverage:
  - id: D1
    description: "Deterministic sanitiser for YouTube, X and LinkedIn recordings with a planted-marker test"
    requirement: "CONN-02"
    verification:
      - kind: unit
        ref: "tests/sanitize-platform-fixture.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "Live verdicts for S1, S2 and S3 reported by the user, saved lists confirmed unchanged"
    verification: []
    human_judgment: true
    rationale: "Live-account behaviour can only be observed by the user in their own Chrome"

duration: n/a (Task 1 on 2026-11-13, user-run Task 2 and close-out on 2026-11-14)
completed: 2026-11-14
status: complete
---

# Phase 04 Plan 10: Live spikes for YouTube, X and LinkedIn Summary

**Spike build, deterministic recording sanitiser and runbook shipped, and the user's live run shows YouTube works for first pages, X and LinkedIn deliver only a first page each and need changes before 04-11 can finish them.**

## Performance

- **Tasks:** 2 of 2 (Task 1 tracer, Task 2 user-run checkpoint, approved)
- **Source changes in this close-out:** none. Only this SUMMARY was added.
- **Files touched by the plan:** 8 (see Files Created/Modified)

## Accomplishments

- `scripts/sanitize-fixture.mjs` (`--platform youtube|x|linkedin`) replaces personal values by field name deterministically and keeps structure and key order; the test plants personal markers and checks none survive and the output still parses with each connector.
- Spike probes (spike mode only) run each platform's real capture/transport once and report A2/A3, the X mode table and the LinkedIn card and response results.
- `04-SPIKE-RUNBOOK.md` gives the user exact steps; the user ran S1, S2 and S3 in their own Chrome.
- Read-only behaviour confirmed live: the Watch Later, Liked, X bookmarks and LinkedIn saved posts lists were unchanged on every platform before and after.

## Task Commits

1. **Task 1 (tracer): sanitiser** - `da50601` (feat)
2. **Task 1 (tracer): spike probes** - `d51d9d4` (feat)
3. **Task 1 (tracer): runbook** - `0ce9ed2` (docs)
4. **Task 2: live results recorded verbatim** - `3201605` (docs, committed by the orchestrator; merge commit `7a04e62` brought the worktree work in)

**Plan metadata:** this SUMMARY (docs). STATE.md and ROADMAP.md are left to the orchestrator.

## Spike Verdicts

Authoritative record: `04-10-SPIKE-RESULTS.md`. Nothing below is softened.

| Platform | Verdict |
|---|---|
| S1 YouTube | **Works for first pages.** A2 yes. A3 unconfirmed. The YOUTUBE_CONTINUATION decision stays open for 04-11. |
| S2 X | **Works with changes.** First page (20 items) only in every mode; no mode paginates. |
| S3 LinkedIn | **Works with changes.** Card (dom) source works; pagination is a button; several selectors unconfirmed. |

### S1 YouTube

- A2: tabStayedOnOrigin true, host www.youtube.com, consentRedirect false, **sapisidReadable true**, secure3papisidReadable true, cookieCount 7. (SAPISID readable: yes.)
- Watch Later first page: status 200, not redirected, loggedIn true, delegatedSession false, entryCount 4, entryKinds [playlistVideoRenderer], hasContinuation false.
- Liked first page: status 200, not redirected, loggedIn true, entryCount 0, entryKinds [], hasContinuation false (Liked is empty or hidden; no error).
- initialDataKeys: contents, header, metadata, microformat, responseContext, sidebar, topbar, trackingParams.
- **A3 unconfirmed:** both lists reported "no continuation token on the first page" (WL 4 items, LL 0). The continuation POST was never exercised, so whether YouTube accepts it is unknown. YOUTUBE_CONTINUATION stays open for 04-11 (its plan already keeps `'post'` when S1 could not confirm or refute).
- Real Connect flow: synced 4 items, "Lists: Watch Later", account label fell back to "YouTube account".

### S2 X

Every mode: loggedOut false, first response seen (2.5-3.6 s), status 200, ~178.8 KB JSON, topLevelKeys [data], tweetResults 20, cursorTypes [Top, Bottom], errorCount 0, path `/i/api/graphql/<queryId>/Bookmarks`.

| mode | pageState | firstResponseMs | paginates | steps | account.readable |
|---|---|---|---|---|---|
| hidden-first | hasFocus false, hidden | 2829 | null (no scroll) | n/a | false |
| hidden-scroll | hasFocus false, hidden | 3634 | false | 5 steps, grew false, ~10.4 s each, total 1 | false |
| hidden-scroll-synthetic | hasFocus false, hidden | 2507 | false | 5 steps, grew false, ~10.1 s each, total 1 | **true** |
| visible-scroll | hasFocus false, **visible** | 2533 | false | 5 steps, grew false, ~10.2 s each, total 1 | false |

- A Bottom cursor exists on page 1, so more bookmarks exist, but X never requested page 2 in any mode. No focused window was tested (visible-scroll still reported hasFocus false).
- Handle read 1 of 4 runs (`SideNav_AccountSwitcher_Button` works but unreliably in the small window).
- End-of-list signal: unobserved (never reached).
- Bookmarks now live at `x.com/i/history` under a Bookmarks tab.
- Diggit must not issue the Bookmarks request itself (needs x-client-transaction-id).
- Real Connect flow: opened a small window, imported 20 items, then the row showed "Diggit couldn't reach X. Check your internet connection." Account label "X account".

### S3 LinkedIn

- Mode saved-posts, loggedOut false, pageState hasFocus false / visible, account.readable **false**, firstResponseMs 2944.
- Steps: step 1 grew true (total 1, cards 10), step 2 grew true (total 2, cards 10), steps 3-5 grew false (~10.2 s each, total 2, cards 10). endMarker false and emptyState false on every step.
- `grew` came from captured responses only; the card count stayed at 10, so scrolling loads nothing.
- Both captured responses were `/voyager/api/voyagerMessagingGraphQL/graphql` (200, JSON, elementCount 0): messaging traffic, not saved posts. **LINKEDIN_SOURCE should be `'dom'`** (10 cards read); the json source is unusable as captured and the hook must ignore messaging paths.
- Pagination is a "Show more results" / "Load more" button, not scroll.
- firstCardUrnDate 2026-11-13T14:54:39.184Z: **not yet confirmed** against the date shown on the post.
- End-marker and empty-state selectors: unconfirmed (never matched). "Button gone" is the probable end signal.
- Account name not read.
- `probeLinkedInDiagnostics` not run (cards were above 0).
- Real Connect flow: opened a small window on `linkedin.com/my-items/saved-posts`, imported 10 items, page scrolled to footer, then "Diggit couldn't reach LinkedIn. Check your internet connection." Account label "LinkedIn account".
- User: "both linkedin and x failed after first batch".

## Hand-off to 04-11

Product issues the live run exposed:

1. **Misleading stall copy.** A stall after capture maps to "couldn't reach X/LinkedIn. Check your internet connection." A stall with items already captured should read as a partial import, not a network error.
2. **X pagination is impossible by observation alone.** Decide first-page-only versus a focused-window attempt (no focused window was tested).
3. **LinkedIn needs a bounded "Show more results" click loop.** This is a new page interaction that needs approval; end of list = button gone.
4. **Account-name extractors are unreliable on all three platforms** (YouTube fell back, X read 1 of 4, LinkedIn not read). Keep the "X account" / "LinkedIn account" / "YouTube account" fallbacks and list them as open issues.
5. **No live recordings were saved to `spike/raw`.** 04-11's sanitised live fixtures (`live-wl.json`, `live-bookmarks.json`, `live-saved.json`) cannot be produced from this run; per its own rule those platforms keep synthetic fixtures and no live fixture file. A re-run with the recording export step would be needed if live fixtures are wanted.

Also for 04-11: set LINKEDIN_SOURCE to `'dom'`; make the LinkedIn json hook ignore messaging paths; confirm the URN date against the visible date before relying on it (currently unconfirmed); record the X mode table above in 04-SPIKE.md; leave YOUTUBE_CONTINUATION per the plan's "could not confirm" branch (`'post'`, continuation listed as an open issue); update X's bookmarks start URL to the `x.com/i/history` Bookmarks tab if the connector still targets the old path.

## Decisions Made

None beyond the verdicts above; this plan records outcomes and leaves decisions to 04-11.

## Deviations from Plan

Task 1 (all in the tracer, none needed extra approval):

1. **`tests/tracked-paths.test.ts` modified** (added `spike/raw` to `PRIVATE_DIRS`) so the tracked-paths guard in `pnpm check` also protects the raw spike directory. Not in the plan's `files_modified`. Commit `da50601`.
2. **Probes use `runCaptureProbe`, not `createCaptureSession`.** The probes drive the existing capture probe path rather than constructing a capture session directly. Commit `d51d9d4`.
3. **Recordings are kept in `storage.local`** (read out through the probe/export path) instead of being written straight to a file. In practice this meant no raw files landed in `spike/raw` during the live run (see hand-off item 5).
4. `scripts/sanitize-fixture.d.mts` was added as a type declaration for the new `.mjs` script, and `src/entrypoints/background.ts` got a 7-line change to wire the spike probes. Neither was in the plan's `files_modified`.

Task 2: no deviations; the user ran the spikes and approved. Raw recording export was an optional step the user skipped.

**Total deviations:** 4 minor, all in Task 1. **Impact:** none on scope; the one practical consequence is the missing raw recordings.

## Issues Encountered

Both X and LinkedIn "failed after first batch" in the real Connect flow (see hand-off items 1-3). These are product findings, not spike failures: the spike probes themselves produced the data above.

## Known Stubs

None. No source code was changed in this close-out; the spike probes are spike-mode only.

## Threat Flags

None. T-04-21 and T-04-24 held: the spikes were user-run, saved lists were unchanged, and no raw recording reached git (none were saved).

## User Setup Required

None.

## Next Phase Readiness

04-11 can proceed: it has a verdict per platform. YouTube first pages, X first page, and LinkedIn dom cards are proven live; pagination for X and LinkedIn, A3 for YouTube, account names, and live fixtures remain open items for 04-11 and the phase-level open issues.

---
*Phase: 04-youtube-x-and-linkedin*
*Completed: 2026-11-14*

## Self-Check: PASSED

- Commits da50601, d51d9d4, 0ce9ed2, 3201605 are ancestors of HEAD.
- scripts/sanitize-fixture.mjs, tests/sanitize-platform-fixture.test.ts, 04-SPIKE-RUNBOOK.md and 04-10-SPIKE-RESULTS.md exist.
- STATE.md and ROADMAP.md untouched.

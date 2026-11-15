---
phase: 04-youtube-x-and-linkedin
plan: 11b
type: execute
wave: 8
depends_on: ["04-11a"]
files_modified:
  - src/sync/capture-session.ts
  - src/sync/store.ts
  - src/db/db.ts
  - src/sync/engine.ts
  - src/sync/runtime.ts
  - src/sync/registry.ts
  - src/sync/status.ts
  - e2e/fake-x-server.ts
  - e2e/x.spec.ts
  - tests/capture-walk.test.ts
  - tests/sync-store.test.ts
  - tests/capture-session.test.ts
  - tests/status.test.ts
autonomous: true
requirements: [CONN-02, CONN-05]

estimate:
  tokens: 125000
  raw_tokens: 125000
  tasks: 3
  confidence: low

must_haves:
  truths:
    - "Automatic X runs never scroll, never open a window and never resume a backfill: each one replaces any job with a fresh newest-page read in an inactive tab, commits that one page and stops (one Bookmarks request, zero windows created)"
    - "An automatic (newestOnly) run never clears partialImport (window_closed, stalled or overflow) and never sets firstImportDone, even when its newest page is the end of the list: it always finishes as a drained read (test 'an exhausted newest page keeps the window-closed note' in tests/capture-walk.test.ts)"
    - "A Sync now while firstImportDone is false walks the whole list in the visible window to the end: pages it already fully knew before committing them go by with a 0.5 s gap instead of the 5-10 s pacing, and normal pacing returns at the first page that holds a new item"
    - "ORDERING (correctness trap): a Sync now stops at the first already-known item only when firstImportDone is true, lastFullImport is set and no incomplete-import reason is recorded; with firstImportDone false it never stops early, even when lastFullImport is set (the reconnect case) and even when every item on a page is known. This is proven by the dedicated test 'Sync now stops at the first known item only once firstImportDone is true' in tests/capture-walk.test.ts"
    - "Closing the capture window during a walk that skipped nothing yet unread (a backfill, or an incremental walk past its first page) leaves 'Imported N items; the window was closed. Sync now to continue' on the row; automatic runs keep that note; only a manual run that reaches the end of the list clears it"
    - "SCENARIO: interrupt a first import at 50 and add 5 new bookmarks. An automatic run imports the 5 and keeps the note. Sync now skips the known 50 fast and resumes at 51. After it reaches the end, the next Sync now stops at the first known item. Proven at engine level in tests/capture-walk.test.ts and in the browser in e2e/x.spec.ts ('interrupted at 50')"
    - "After the first import, an automatic run whose newest page holds no known item (and is not the end of the list) records an 'overflow' reason, so the next Sync now is a full walk and picks up everything saved between automatic runs; an automatic run alone sees at most one page (20 on X)"
    - "The capture-window note wording comes from one switch, CAPTURE_WINDOW_MINIMIZABLE, with both wordings written ('Keep it open until …' / 'You can minimize it, but keep it open until …'), and it ends with an estimated time per 100 items from IMPORT_MINUTES_PER_100"
    - "X_PAGING 'newest-only' makes every X run, Sync now included, an inactive-tab newest-page read with no window and honest X copy; 'scroll-last' (the value this plan ships) keeps the visible-window walk"
  artifacts:
    - path: tests/capture-walk.test.ts
      provides: "the ordering-trap test, the 50/+5/51 scenario at engine level, overflow, newest-only reads"
      contains: "only once firstImportDone is true"
    - path: src/sync/store.ts
      provides: "startJob full-walk gate, startNewestRead, anyKnown, endCaptureWalk window-closed note"
      contains: "anyKnown"
    - path: src/sync/engine.ts
      provides: "newestOnly, fastSkipKnown, stopAtFirstKnown slice options and the overflow finish"
      contains: "fastSkipKnown"
    - path: src/sync/status.ts
      provides: "window-closed walk note, windowNoteFor, CAPTURE_WINDOW_MINIMIZABLE, IMPORT_MINUTES_PER_100, xCopyFor"
      contains: "CAPTURE_WINDOW_MINIMIZABLE"
    - path: src/sync/registry.ts
      provides: "X_PAGING switch"
      contains: "X_PAGING"
  key_links:
    - from: src/sync/runtime.ts runPlatformSlice
      to: src/sync/engine.ts runSlice
      via: "newestOnly = handle.captureMode === 'first-response'; fastSkipKnown and stopAtFirstKnown for capture transports"
      pattern: "newestOnly"
    - from: src/sync/capture-session.ts retire, handleCaptureTabRemoved, reapCaptureSessions
      to: src/sync/store.ts endCaptureWalk
      via: "{ visible: session mode is visible-window } -> partialImport reason 'window_closed'"
      pattern: "endCaptureWalk\\([^)]*visible"
    - from: src/sync/store.ts startJob
      to: SyncStateRow.firstImportDone / lastFullImport / partialImport.reason
      via: "incremental only when firstImportDone === true, lastFullImport set, no reason"
      pattern: "firstImportDone === true"
  prohibitions:
    - "Never write to any platform"
    - "Never forge X headers or call X's Bookmarks endpoint directly"
    - "Only the single \"Show more results\" button may be clicked on LinkedIn"
    - "No edits under src/connectors/reddit/"
    - "Raw recordings never committed"
    - "No off-system styling (shadcn tokens only)"
---

<objective>
Make incremental and interrupted imports correct for the capture platforms (X now, LinkedIn through the same seams in 04-11c).
- Automatic runs only read the newest page.
- Sync now walks to the end until the first import is complete, skipping known pages quickly.
- Only after that does a Sync now stop at the first known item.
- An interrupted walk keeps an honest note until a manual run reaches the end.
This plan also adds the two switches the 04-11e live check decides: X_PAGING (the newest-page-only fallback) and CAPTURE_WINDOW_MINIMIZABLE (window-note wording, with an estimated time).

Purpose: CONN-02 and CONN-05 must import the whole saved list and keep it current without silently skipping items. This implements user replan item 4 in full. The ordering rule (stop-at-known only after firstImportDone) is the correctness trap the user called out. It is enforced in startJob and has its own test.
Superseded (user, 2026-11-15): 04-CONTEXT "Post-Research Decisions (plan revision 3)": "X and LinkedIn first imports restart from the top of the list after an interruption ... instead of resuming mid-list". The walk still starts again at the top (cursor null; items still dedupe on their ids, and firstImportDone stays false until one walk completes). What changes:
- Pages already stored go by with a 0.5 s gap instead of the full pacing, so the walk effectively resumes where it stopped.
- The row shows the window-closed note until a manual run reaches the end.
- Automatic runs never continue the walk.
The re-attach rule for a live session tab after a service-worker restart is unchanged. 04-11e records this supersession in the UI-SPEC addendum.
Output: store and engine walk state machine, window-closed note, overflow handling, the two switches with both wordings, the engine-level and browser-level 50/+5/51 scenario.
Scope note (checker revision 1): 13 files and about 125k tokens, above the 10-file and 100k guides. The walk order is one state machine across capture session, store, engine and runtime, and its tracer must reach the row text. The two switches share status.ts, runtime.ts and x.spec.ts with that slice, so moving them out would remove only registry.ts while splitting the scenario test from the code it proves.
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
@~/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@.planning/phases/04-youtube-x-and-linkedin/04-11a-SUMMARY.md
</context>

<tasks>

<task type="tracer">
  <name>Task 1 (tracer): closing the window mid-import leaves the window-closed note; an automatic run reads only the newest page and keeps it</name>
  <files>src/sync/capture-session.ts, src/sync/store.ts, src/db/db.ts, src/sync/engine.ts, src/sync/runtime.ts, src/sync/status.ts, e2e/x.spec.ts, tests/sync-store.test.ts, tests/capture-session.test.ts, tests/status.test.ts</files>
  <read_first>src/sync/capture-session.ts (retire, handleCaptureTabRemoved, reapCaptureSessions, the Live mode field), src/sync/store.ts (endCaptureWalk, startJob, FinishJob, commitPage drained branch), src/sync/engine.ts (SliceDeps, the startIfIdle call, the drained path), src/sync/runtime.ts (ConnectorHandle, chooseCaptureMode, X and LinkedIn factories, runPlatformSlice deps), src/sync/status.ts (walkNote from 04-11a), e2e/x.spec.ts (the case 'closing the import window mid-walk ends it quietly; automatic runs open no window'), tests/sync-store.test.ts (endCaptureWalk cases), tests/capture-session.test.ts</read_first>
  <action>db.ts: widen partialImport.reason to 'stalled' | 'window_closed' | 'overflow'. It stays optional and unindexed with no version bump.

store.ts:
- endCaptureWalk(platform, now, opts) gains an optional opts { visible?: boolean }. Inside its transaction it still clears job and session and sets lastSyncedAt.
- When opts.visible is true and the row still has a job that is a backfill or has pageIndex greater than 0, it also writes partialImport { at: now, lists: [], reason: 'window_closed' }.
- A walk whose job already finished (no job left) gets no note, and neither does an incremental job still on its first page, because nothing past it was skipped.
- Add startNewestRead(platform, { now }). For a connected row it replaces any job with a fresh incremental job: cursor null, pageIndex 0, itemsSeen 0, startedAt now, new id. It returns that job, or undefined when not connected.

capture-session.ts:
- retire passes visible when the live session's mode is visible-window.
- handleCaptureTabRemoved passes visible from the stored session mode.
- reapCaptureSessions passes visible from the stored session mode in both paths. In the path that closes a still-open tab with no live lease, it now also calls endCaptureWalk. Before, it left the job behind, and an automatic run would replace that job and lose the fact that a walk was cut short.

engine.ts:
- Add SliceDeps.newestOnly. When true, the slice starts with startNewestRead instead of startJob and calls getPage once.
- The partial and drained paths behave as today.
- Otherwise it commits that page and returns done, always with a drained finish, even when the page is exhausted or next is null. commitPage clears partialImport on every finish that is neither partial nor drained, so a normal finish here would erase a window_closed, stalled or overflow note. The drained finish also keeps firstImportDone and lastFullImport as they were and marks nothing unlisted.

runtime.ts:
- ConnectorHandle gains captureMode, set by the X and LinkedIn factories from the mode they chose.
- runPlatformSlice passes newestOnly: handle.captureMode === 'first-response'.
- A run that re-attaches to a live visible session keeps walking, as continuation slices do today.

status.ts: walkNote handles 'window_closed'.
- count greater than 0: `Imported ${items(count)}; the window was closed. Sync now to continue`.
- count 0: "The window was closed before anything was imported. Sync now to continue".
- 'overflow' returns undefined, so the synced fine print falls through to the platform's syncedNote.

x.spec.ts: rename and extend the case 'closing the import window mid-walk ends it quietly; automatic runs open no window' to 'closing the import window mid-walk leaves the window-closed note; automatic runs keep it and open no window'.
- After closeCaptureWindow, the row contains "the window was closed. Sync now to continue".
- Each of the two automatic runs makes at most one Bookmarks request and creates zero windows.
- After both runs the row still contains the note, the state's partialImport.reason is 'window_closed' and firstImportDone is false.
- The existing no-error assertions stay.

Tests:
- sync-store: endCaptureWalk with visible and a backfill job writes the note. With visible and an incremental job at pageIndex 0 it writes none. Without visible it writes none. startNewestRead replaces a backfill job with an incremental one.
- capture-session: closing the tab of a visible session calls endCaptureWalk with visible true. The reaper's live-tab, no-lease path ends the walk.
- status: exact strings for both window-closed variants.</action>
  <verify>
    <automated>pnpm exec vitest run tests/sync-store.test.ts tests/capture-session.test.ts tests/status.test.ts && pnpm check && pnpm build:e2e && pnpm exec playwright test e2e/x.spec.ts</automated>
    <fails_when>non-zero exit, "failed" in the vitest summary, or a failed Playwright test</fails_when>
  </verify>
  <acceptance_criteria>
    - grep -c "the window was closed" src/sync/status.ts returns >= 1 (baseline at HEAD: 0)
    - grep -c "startNewestRead" src/sync/store.ts returns >= 1 and grep -c "newestOnly" src/sync/engine.ts returns >= 1 (baseline 0 each)
    - grep -cE "endCaptureWalk\([^)]*visible" src/sync/capture-session.ts returns >= 3 (baseline 0)
    - e2e/x.spec.ts contains "leaves the window-closed note"
    - pnpm exec playwright test e2e/x.spec.ts passes
  </acceptance_criteria>
  <done>An interrupted X import says so on the row, automatic runs read one newest page without a window and keep the note, and every layer from the capture session to the row text is wired.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: walk ordering: full walk until firstImportDone, fast skip of known pages, stop at the first known item only afterwards, overflow</name>
  <files>src/sync/store.ts, src/sync/engine.ts, src/sync/runtime.ts, tests/capture-walk.test.ts, tests/sync-store.test.ts</files>
  <read_first>src/sync/store.ts (startJob, allKnown, commitPage drained branch), src/sync/engine.ts (pacing gap from lastRequestAt, the incremental stop that calls allKnown before commitPage, FinishJob construction), src/sync/runtime.ts (runPlatformSlice deps), tests/sync-engine.test.ts (fake listing connector and fake clock pattern), tests/sync-store.test.ts (the startJob case near line 266 that sets lastFullImport without firstImportDone and expects incremental)</read_first>
  <behavior>
    - 'Sync now stops at the first known item only once firstImportDone is true' (the dedicated ordering test, four cases on a 50-item list read 10 per page):
      - (a) firstImportDone false, lastFullImport set, partialImport unset, no job, 30 items already stored: a Sync now slice with stopAtFirstKnown and fastSkipKnown on calls getPage for all 5 pages and ends with firstImportDone true.
      - (b) firstImportDone true, lastFullImport set, no partialImport, 3 new items on top: exactly one getPage call, the 3 new items are committed and the job is cleared.
      - (c) firstImportDone true but partialImport reason 'window_closed': walks all pages to the end and clears partialImport.
      - (d) a leftover incremental job while firstImportDone is false: startJob replaces it with a backfill job. A leftover backfill job is returned untouched.
    - 'interrupted at 50: an automatic run adds 5 and keeps the note, Sync now skips the known 50 fast and resumes at 51, then stops at the first known item'. 100 items, 10 per page, pacing 4000 ms, fake clock:
      - The walk commits 5 pages, then endCaptureWalk with visible true sets the window-closed note.
      - 5 items are added on top. A newestOnly slice makes one getPage call, the store holds 55 items and the note is kept.
      - A Sync now slice: the recorded waits before pages 1 to 5 are each 500 ms, items 51 to 55 commit on page 5, the wait before page 6 is 4000 ms, the walk reaches the end with 105 items, firstImportDone is true and the note is cleared.
      - 2 more items are added on top. A Sync now makes one getPage call and the store holds 107 items.
    - Overflow: firstImportDone true, a newestOnly slice whose page has 10 items, none known, not exhausted: partialImport reason 'overflow' is written. A newestOnly slice when a 'window_closed' note exists keeps 'window_closed'. The next Sync now is a backfill that walks to the end and clears it.
    - 'an exhausted newest page keeps the window-closed note': partialImport reason 'window_closed', firstImportDone false, and a newestOnly slice whose only page is exhausted (the whole list fits in it). After the slice, partialImport is still 'window_closed', firstImportDone is still false, lastFullImport is unchanged and no item is marked stillListed false. The same holds for 'stalled' and 'overflow' notes.
    - anyKnown([]) is false; anyKnown with one stored item among new ones is true.
    - Reddit-shaped deps (no fastSkipKnown, no stopAtFirstKnown): an incremental walk still stops only on an all-known page, and pacing is unchanged.
  </behavior>
  <action>Write tests/capture-walk.test.ts first, using fake-indexeddb and the fake connector and clock pattern from tests/sync-engine.test.ts, and confirm it fails.

store.ts:
- startJob decides between a full walk and an incremental walk with one gate. An incremental walk is allowed only when all of these hold: existing.firstImportDone === true, existing.lastFullImport is defined, existing.partialImport?.reason is undefined, and forceBackfill is not set. Anything else is a backfill.
- An existing backfill job is always returned untouched.
- An existing incremental job is replaced by a fresh backfill job when the gate requires a full walk.
- Add anyKnown(items): true when at least one item is already stored.
- commitPage: a drained finish carrying overflow writes partialImport { at, lists: [], reason: 'overflow' } only when no partialImport exists. All other drained behaviour is unchanged.
- FinishJob gains overflow.

engine.ts:
- Add SliceDeps.fastSkipKnown and SliceDeps.stopAtFirstKnown.
- Before each commit, compute whether the page was all known and whether any item was known.
- With fastSkipKnown, a backfill job whose previous page in this slice was all known before its commit waits KNOWN_PAGE_GAP_MS (500, exported) instead of the pacing gap. Any page with a new item restores the normal gap for the next request. A new slice starts with the normal gap.
- With stopAtFirstKnown, the incremental stop uses the any-known value instead of allKnown.
- In the newestOnly drained finish from Task 1, set overflow when row.firstImportDone is true, the page has items, none was known before the commit, and the page is not exhausted.

runtime.ts: runPlatformSlice passes fastSkipKnown and stopAtFirstKnown as true when info.transport === 'capture'. Reddit and YouTube keep the existing behaviour.

tests/sync-store.test.ts:
- Set firstImportDone true in the startJob case that expects incremental.
- Add the reconnect trap: lastFullImport set with firstImportDone false gives a backfill.</action>
  <reversibility rating="reversible">firstImportDone keeps its meaning (a backfill reached the end of the list); the gate and the optional, unindexed partialImport.reason are code-only with no Dexie version bump, so both can be changed or removed later without a migration.</reversibility>
  <verify>
    <automated>pnpm exec vitest run tests/capture-walk.test.ts tests/sync-store.test.ts tests/sync-engine.test.ts && pnpm check</automated>
    <fails_when>non-zero exit or "failed" in the vitest summary</fails_when>
  </verify>
  <acceptance_criteria>
    - grep -c "only once firstImportDone is true" tests/capture-walk.test.ts returns 1 (file absent at HEAD)
    - grep -c "interrupted at 50" tests/capture-walk.test.ts returns >= 1
    - grep -c "an exhausted newest page keeps the window-closed note" tests/capture-walk.test.ts returns 1
    - grep -c "anyKnown" src/sync/store.ts returns >= 1 (baseline 0)
    - grep -c "fastSkipKnown" src/sync/engine.ts returns >= 1 and grep -c "stopAtFirstKnown" src/sync/engine.ts returns >= 1 (baseline 0 each)
    - grep -c "firstImportDone === true" src/sync/store.ts returns >= 1
    - pnpm exec vitest run tests/capture-walk.test.ts tests/sync-store.test.ts tests/sync-engine.test.ts passes
  </acceptance_criteria>
  <done>The walk order is enforced by one gate and pinned by a dedicated test. Before the first import completes, Sync now always reaches the end, skipping known pages fast. Afterwards it stops at the first known item, and items saved between automatic runs are never silently lost.</done>
</task>

<task type="auto">
  <name>Task 3: browser scenario 50/+5/51/stop-at-known, the X_PAGING fallback switch and the window-note switch with an estimated time</name>
  <files>e2e/fake-x-server.ts, e2e/x.spec.ts, src/sync/registry.ts, src/sync/runtime.ts, src/sync/status.ts, tests/status.test.ts, tests/capture-walk.test.ts</files>
  <read_first>e2e/fake-x-server.ts (layout, addNewOnTop, request log, page script), e2e/x.spec.ts (helpers automaticRun, watchWindows, windowsCreated, closeCaptureWindow, settled, bookmarkRequests; the window-note assertion near line 271), e2e/youtube.spec.ts (EXPECT_FULL_CONTINUATION pattern), src/sync/status.ts (PLATFORM_COPY x and linkedin, copyFor, FIRST_IMPORT_NOTE), src/sync/runtime.ts (chooseCaptureMode), src/sync/registry.ts, tests/status.test.ts (window-note cases near lines 462 and 484)</read_first>
  <action>fake-x-server.ts:
- Add a perPage layout option, defaulting to TWEETS_PER_PAGE.
- Keep one ordered list: tweets added by addNewOnTop come first, then the base tweets. Slice it into perPage pages and keep cursors as page indexes.
- Add holdFrom(pageIndex), which leaves Bookmarks requests for that page and later ones unanswered, and release().
- Each request-log entry gains at, a millisecond timestamp.

x.spec.ts: add 'interrupted at 50: an automatic run adds 5 and keeps the note, Sync now skips the known 50 fast and resumes at 51, then stops at the first known item'.
- Setup: perPage 10, 100 base bookmarks, setPacing 4000, holdFrom(5).
- First import: connect X and wait for itemCount 50. Call closeCaptureWindow, assert the row contains "Imported 50 items; the window was closed. Sync now to continue", then call release().
- Automatic run: addNewOnTop(5), watchWindows, automaticRun. Assert itemCount 55, one Bookmarks request, zero windows, and the note still on the row.
- Resumed Sync now: click Sync now and assert itemCount 105. From the request log `at` values for this run, the gaps before requests for pages 1 to 5 are each under 2500 ms, and the gap before page 6 is at least 3500 ms. Assert firstImportDone true and the note gone.
- Stop at known: addNewOnTop(2) and click Sync now. Assert itemCount 107 and exactly one Bookmarks request for that run.
- Assert x.assertReadOnly() passes.

Change the window-note assertion near line 271 to check the two parts both wordings share: "Diggit opened a small window on x.com." and "until the import finishes".

registry.ts: export const X_PAGING: 'scroll-last' | 'newest-only' = 'scroll-last'. Comment: 04-11e sets it from the live check, and 'newest-only' is the fallback when X paging is not confirmed (user replan item 1).

runtime.ts: chooseCaptureMode gains a paging parameter defaulting to X_PAGING. For platform 'x' with 'newest-only' it returns 'first-response' even for a user-started run, so every X run is a newest-page read with no window. Everything else is unchanged.

status.ts:
- Export xCopyFor(paging) and build PLATFORM_COPY.x from xCopyFor(X_PAGING).
- 'scroll-last' keeps today's X copy.
- 'newest-only':
  - drops windowNote
  - connectNote reads "Diggit will ask Chrome for access to x.com. It only reads your bookmarks, using the X login you already have."
  - firstImportNote is FIRST_IMPORT_NOTE
  - syncedNote reads "Diggit reads your newest bookmarks each time it syncs. X doesn't let it load older ones yet."
- Export CAPTURE_WINDOW_MINIMIZABLE: Record of 'x' | 'linkedin' to boolean, set to { x: false, linkedin: false }. This is the single switch for the window-note wording, set by the 04-11e live check.
- Export IMPORT_MINUTES_PER_100 set to { x: 1, linkedin: 2 }, estimates from the pacing (X: 5-10 s per 20 plus capture time; LinkedIn: 5-10 s pacing plus a 2-4 s click wait per 10), also set from the 04-11e measurement.
- Export windowNoteFor(platform, minimizable, minutesPer100). The minutes phrase is "about a minute" for 1 and "about N minutes" otherwise.
  - X keep-open: "Diggit opened a small window on x.com. Keep it open until the import finishes. It takes about a minute per 100 bookmarks."
  - X minimizable: "Diggit opened a small window on x.com. You can minimize it, but keep it open until the import finishes. It takes about a minute per 100 bookmarks."
  - LinkedIn keep-open: "Diggit opened a small window on linkedin.com to read your saved posts slowly. Keep it open until it finishes. It takes about 2 minutes per 100 saved posts."
  - LinkedIn minimizable: "Diggit opened a small window on linkedin.com to read your saved posts slowly. You can minimize it, but keep it open until it finishes. It takes about 2 minutes per 100 saved posts."
- PLATFORM_COPY x and linkedin take windowNote from windowNoteFor with the two constants.

x.spec.ts:
- Add const EXPECT_X_PAGING = true, mirroring X_PAGING ('scroll-last' pairs with true).
- Cases that need the visible-window walk call test.skip when EXPECT_X_PAGING is false.
- Add 'newest-only: Sync now reads the newest page in an inactive tab and opens no window', which runs only when EXPECT_X_PAGING is false. It asserts one Bookmarks request, zero windows and the newest-only syncedNote.

tests/status.test.ts:
- Change the two window-note expectations near lines 462 and 484 so they compare against windowNoteFor called with CAPTURE_WINDOW_MINIMIZABLE and IMPORT_MINUTES_PER_100. That way 04-11e can flip a constant without editing a test.
- Pin all four exact strings above through explicit windowNoteFor arguments.
- Add the minutes phrase for 1 and 2, and xCopyFor('newest-only') (no windowNote, the syncedNote text).

tests/capture-walk.test.ts: chooseCaptureMode for x returns 'visible-window' for a user-started run with 'scroll-last' and 'first-response' with 'newest-only'.</action>
  <verify>
    <automated>pnpm exec vitest run tests/status.test.ts tests/capture-walk.test.ts && pnpm check && pnpm build:e2e && pnpm exec playwright test e2e/x.spec.ts e2e/linkedin.spec.ts</automated>
    <fails_when>non-zero exit, "failed" in the vitest summary, or a failed Playwright test</fails_when>
  </verify>
  <acceptance_criteria>
    - grep -c "interrupted at 50" e2e/x.spec.ts returns >= 1 (baseline at HEAD: 0)
    - grep -cE "export const X_PAGING[^=]*= *'scroll-last'" src/sync/registry.ts returns 1 (baseline 0)
    - grep -cE "const EXPECT_X_PAGING = true" e2e/x.spec.ts returns 1 (baseline 0)
    - grep -c "CAPTURE_WINDOW_MINIMIZABLE" src/sync/status.ts returns >= 2 and grep -c "You can minimize it" src/sync/status.ts returns >= 1 (baseline 0 each)
    - grep -c "IMPORT_MINUTES_PER_100" src/sync/status.ts returns >= 2 (baseline 0)
    - tests/status.test.ts pins both CAPTURE_WINDOW_MINIMIZABLE wordings for both platforms: grep -c "You can minimize it, but keep it open until" tests/status.test.ts returns >= 2 and grep -cE "(Keep it open until the import finishes|Keep it open until it finishes)\. It takes about" tests/status.test.ts returns >= 2 (baseline 0 each)
    - grep -c "holdFrom" e2e/fake-x-server.ts returns >= 1 (baseline 0)
    - pnpm exec playwright test e2e/x.spec.ts e2e/linkedin.spec.ts passes
  </acceptance_criteria>
  <done>The full interrupted-import scenario passes in the browser. The X paging fallback and the window-note wording are each one switch, with both outcomes written and tested and an estimated time in the note.</done>
</task>

</tasks>

## Artifacts this phase produces
- `tests/capture-walk.test.ts` (ordering-trap test, 50/+5/51 scenario, overflow, newest-only capture mode)
- `startNewestRead`, `anyKnown`, the full-walk gate in `startJob`, and the window-closed note in `endCaptureWalk` (`src/sync/store.ts`)
- `newestOnly`, `fastSkipKnown`, `stopAtFirstKnown`, `KNOWN_PAGE_GAP_MS` and the overflow finish in `src/sync/engine.ts`
- `X_PAGING` (`src/sync/registry.ts`), `xCopyFor`, `windowNoteFor`, `CAPTURE_WINDOW_MINIMIZABLE`, `IMPORT_MINUTES_PER_100` (`src/sync/status.ts`), `EXPECT_X_PAGING` (`e2e/x.spec.ts`)
- Fake X `perPage`, `holdFrom`/`release`, and timestamped request log

<threat_model>
## Trust Boundaries
| Boundary | Description |
|----------|-------------|
| extension → x.com page | the walk's speed decides how fast X's own page requests its next page |
| stored sync state → next run | the walk-order decision is made from persisted firstImportDone, lastFullImport and partialImport |

## STRIDE Threat Register
| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-04-34 | Tampering (data integrity: silent loss of older items) | startJob gate, engine incremental stop | high | mitigate | One gate allows an incremental walk only when firstImportDone === true, lastFullImport is set and no reason is recorded. Interrupted walks and overflow record a reason that forces a full walk. The dedicated ordering test and the 50/+5/51 scenario (unit and e2e) pin it. |
| T-04-35 | Denial of service (account restriction from fast paging) | fastSkipKnown | medium | mitigate | 500 ms floor between page requests. Fast skip applies only to backfill pages that were fully known before commit. Normal 5-10 s pacing resumes at the first new item. 429 and rate-hint back-off are unchanged, and every request is still X's own page request. |
| T-04-36 | Repudiation (the row hides an incomplete import) | drained finish, overflow | medium | mitigate | Drained finishes keep partialImport. Overflow never overwrites an existing reason. Only a backfill that reaches the end clears it. Covered by the scenario and overflow tests. |
| T-04-SC | Tampering | npm/pip/cargo installs | high | mitigate | No packages added. Any install requires the package-legitimacy gate and a blocking human checkpoint. |
</threat_model>

<verification>
- pnpm check passes.
- DIGGIT_PHASE_BASE=2d16c62 pnpm exec vitest run tests/reddit-untouched.test.ts passes.
- pnpm build:e2e && pnpm exec playwright test e2e/x.spec.ts e2e/linkedin.spec.ts e2e/capture-session.spec.ts e2e/sync.spec.ts passes. e2e/sync.spec.ts is the Reddit regression check for the startJob gate.
</verification>

<success_criteria>
- The ordering truth holds and has its dedicated test.
- The 50/+5/51/stop-at-known scenario passes at engine level and in the browser.
- Automatic runs read only the newest page without a window.
- An interrupted walk keeps its note until a manual run reaches the end.
- X_PAGING and CAPTURE_WINDOW_MINIMIZABLE each flip their behaviour from one constant.
</success_criteria>

<output>
Create `.planning/phases/04-youtube-x-and-linkedin/04-11b-SUMMARY.md` when done
</output>

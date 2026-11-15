---
phase: 04-youtube-x-and-linkedin
plan: 11a
type: execute
wave: 7
depends_on: ["04-10"]
files_modified:
  - src/sync/capture-session.ts
  - src/connectors/x/index.ts
  - src/sync/runtime.ts
  - src/connectors/types.ts
  - src/db/db.ts
  - src/sync/store.ts
  - src/sync/status.ts
  - e2e/fake-x-server.ts
  - e2e/x.spec.ts
  - tests/capture-session.test.ts
  - tests/x-connector.test.ts
  - tests/sync-store.test.ts
  - tests/status.test.ts
autonomous: true
requirements: [CONN-02, SYNC-04]

estimate:
  tokens: 110000
  raw_tokens: 110000
  tasks: 2
  confidence: low

must_haves:
  truths:
    - "On an X Sync now, each capture step scrolls the last loaded post into view (the last [data-testid=\"cellInnerDiv\"], else the last tweet article, else the page bottom) and repeats every 2.5 s while it waits, so X's own page sends its next Bookmarks request; against the fake X page with 400px rows (which the old one-viewport step cannot page) the import reads all 60 bookmarks, past the first 20"
    - "Diggit never forges X headers, never creates an x-client-transaction-id and never calls X's Bookmarks endpoint itself: the advance step only scrolls (a test asserts its source contains no fetch, XMLHttpRequest, sendBeacon, click or dispatchEvent) and the hook only observes"
    - "When /i/bookmarks lands on x.com/i/history (the History page's Bookmarks tab), the capture hook is registered for that page too and the import works the same way (fake X redirect e2e)"
    - "A stall after at least one captured batch commits what was read and the X row shows 'Imported your newest N items; X didn't load more'; it never shows 'Diggit couldn't reach X', no failure is counted, and firstImportDone, lastFullImport and stillListed are unchanged"
    - "A capture with zero responses still maps to the format-change error, and an automatic X run still reads one response in an inactive tab without scrolling (existing x.spec cases pass unchanged)"
  artifacts:
    - path: src/connectors/x/index.ts
      provides: "xScrollLastIntoView advance step; a stall after a captured batch becomes a partial page"
      contains: "scrollIntoView"
    - path: src/sync/capture-session.ts
      provides: "CaptureSpec.advance, run in place of the one-viewport scroll step"
      contains: "advance"
    - path: src/sync/status.ts
      provides: "walk note for a stalled import"
      contains: "didn't load more"
  key_links:
    - from: src/sync/runtime.ts (X capture spec)
      to: src/connectors/x/index.ts
      via: "advance: xScrollLastIntoView, matches include /i/history*"
      pattern: "advance: xScrollLastIntoView"
    - from: src/connectors/x/index.ts (stalled, captured > 0)
      to: src/sync/store.ts commitPage
      via: "Page.partial.reason 'stalled' -> SyncStateRow.partialImport.reason"
      pattern: "reason: 'stalled'"
    - from: src/sync/store.ts partialImport.reason
      to: src/sync/status.ts deriveStatus
      via: "walkNote fine print before partialNote, hitCapNote and syncedNote"
      pattern: "walkNote"
  prohibitions:
    - "Never write to any platform"
    - "Never forge X headers or call X's Bookmarks endpoint directly"
    - "Only the single \"Show more results\" button may be clicked on LinkedIn"
    - "No edits under src/connectors/reddit/"
    - "Raw recordings never committed"
    - "No off-system styling (shadcn tokens only)"
---

<assumption_delta_decision>
- Primary noun: the sync job's "incomplete import" record (`SyncStateRow.partialImport`). Until now it only meant "YouTube read the top of these lists" (`lists`). It now also records why a capture walk stopped early.
- Decision: add-alongside. An optional `reason` field sits next to `lists` (`'stalled'` here; 04-11b adds `'window_closed'` and `'overflow'`). Rationale: promoting a cause-keyed record to primary would migrate stored YouTube rows and change the YouTube partial note path, which 04-06 owns and its e2e pins.
- Accepted debt: two shapes share one optional record. A later promote would be forced by a platform that needs both list-level and cause-level partials on the same walk (for example a multi-list capture platform that stalls on one list).
- Reversibility: reversible. The field is optional and unindexed, so there is no Dexie version bump, and removing it later is a code-only change.
</assumption_delta_decision>

<objective>
Make an X Sync now read past the first batch, and report a stall honestly. Each capture step now scrolls the last loaded post into view, so X's own page asks for its next page. Diggit stays observe-only. The capture also covers bookmarks served under x.com/i/history. A walk that stops loading after some items is a partial import with its own note, not a network error.

Purpose: CONN-02 on real accounts. The 04-10 live run (S2) showed X never requested page 2 in any mode, and the stall after 20 items was shown as "couldn't reach X. Check your internet connection" (04-10-SPIKE-RESULTS.md). SYNC-04: the stall is reported clearly on that platform and is not counted as a failure. This implements user replan items 1 and 3 (X part).
Superseded (user, 2026-11-15): the 04-CONTEXT planner choice (revision 3) "A scroll stall after at least one response (`captured > 0`, deep walk only, always user-started) stays `network` / `capture-stalled`", and the matching 04-UI-SPEC line 162 rule. A stall after a captured batch is now a partial import with its own note and no strike. 04-11e records both supersessions in the UI-SPEC addendum.
Output: the advance seam in the capture session, xScrollLastIntoView, /i/history matching, the partial-stall page and its note, fake X tall rows plus redirect plus stop-paging modes, and e2e and unit coverage.
Scope note (checker revision 1): 13 files and about 110k tokens, above the 10-file and 100k guides. This is one X slice: capture session, connector, store and status, each with its own test file. Splitting it would separate the stall note from the walk it reports and leave a tracer without its far end. Natural reduction applied: the one-viewport scroll step leaves the response path here rather than being kept alongside the new step.
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
@~/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@.planning/phases/04-youtube-x-and-linkedin/04-10-SPIKE-RESULTS.md
</context>

<tasks>

<task type="tracer">
  <name>Task 1 (tracer): X Sync now pages past the first batch by scrolling the last loaded post into view, also under x.com/i/history</name>
  <files>src/sync/capture-session.ts, src/connectors/x/index.ts, src/sync/runtime.ts, e2e/fake-x-server.ts, e2e/x.spec.ts, tests/capture-session.test.ts, tests/x-connector.test.ts</files>
  <read_first>.planning/phases/04-youtube-x-and-linkedin/04-10-SPIKE-RESULTS.md (S2), src/sync/capture-session.ts (CaptureSpec, scrollStepInPage, the response path of next(), DOM_RESCROLL_MS), src/connectors/x/index.ts (xAccountExtract: the pattern for a self-contained injected function), src/sync/runtime.ts (X capture spec factory and its matches), e2e/fake-x-server.ts (page script, layout, load-on-scroll threshold), e2e/x.spec.ts (helpers prepare, call, stateOf, bookmarkRequests), tests/capture-session.test.ts (fake tabs/windows/scripting harness)</read_first>
  <action>capture-session.ts: add an optional `advance` field to CaptureSpec. It is a self-contained function (no closure variables, no imports, because scripting.executeScript serialises it) run with world ISOLATED in the capture tab. In the response path of next() for a visible-window session, when the buffer holds no new response, run spec.advance instead of scrollStepInPage. Run it on the first empty poll, then again every ADVANCE_RETRY_MS until a response arrives or stallMs passes. ADVANCE_RETRY_MS is its own constant (2_500), because 04-11c deletes DOM_RESCROLL_MS.
Remove the one-viewport scrollStepInPage call from the response path (user: "replace the one-viewport scroll step"). A visible-window response-path session without advance no longer scrolls: it waits, then stalls after stallMs. The only such session is LinkedIn's json source. It is inactive (LINKEDIN_SOURCE is 'dom'), and S3 showed scrolling loads nothing there. The scrollStepInPage function itself stays only for the dom rescroll, which 04-11c replaces and deletes. A first-response session never runs advance. A failed executeScript (the tab is navigating) is ignored for that step, the same as the scroll step today.

x/index.ts: export xScrollLastIntoView(). It is self-contained. It takes the last element matching [data-testid="cellInnerDiv"] in document order and calls scrollIntoView with block 'end' on it. If there is none, it does the same with the last article[data-testid="tweet"]. If there is neither, it scrolls document.scrollingElement to its scrollHeight. It only scrolls: no fetch, no XMLHttpRequest, no click, no event dispatch, no header. X's own page sees the last post and requests its next page; Diggit observes that response through the existing hook (per the prohibition on forging X headers or calling the Bookmarks endpoint).

runtime.ts, X factory:
- Pass advance: xScrollLastIntoView.
- Add the origin's /i/history* pattern to matches next to /i/bookmarks*, port stripped the same way. The 04-10 run showed X now serves bookmarks on the History page's Bookmarks tab.
- listUrl stays /i/bookmarks. X routes it to the History tab itself.
- The descriptor paths in registry.ts are not changed. They are only read by the fetch and tab transports.

fake-x-server.ts:
- Render each tweet as a div with data-testid="cellInnerDiv" wrapping an article with data-testid="tweet".
- Give each row a min-height of 400px, so one viewport step (720px) can never reach the page's two-viewport load threshold (20 rows make 8,000px).
- Add historyRedirect(on: boolean). While on, /i/bookmarks answers 302 to /i/history/bookmarks, which serves the same bookmarks page. Add both paths to the allowed set and keep assertReadOnly.

x.spec.ts: add two cases.
- 'Sync now reads past the first 20 bookmarks by scrolling the last post into view': 3 pages = 60 bookmarks. Connect X. Assert itemCount reaches 60, bookmarkRequests is at least 3, and x.assertReadOnly() passes.
- 'bookmarks under /i/history are captured': historyRedirect on, same expectations.
Existing cases must keep passing unchanged.

tests/capture-session.test.ts:
- With advance set, the harness sees executeScript called with that function in world ISOLATED. It runs again after 2.5 s of fake time and the one-viewport step never runs.
- Without advance, a visible-window session runs no scroll step and stalls after stallMs.
- A first-response session runs neither step.

tests/x-connector.test.ts:
- xScrollLastIntoView on a stubbed document calls scrollIntoView on the last cellInnerDiv, then falls back to the article, then to the scroll-to-bottom.
- Its Function.prototype.toString source contains none of: fetch, XMLHttpRequest, sendBeacon, click, dispatchEvent.</action>
  <verify>
    <automated>pnpm exec vitest run tests/capture-session.test.ts tests/x-connector.test.ts && pnpm check && pnpm build:e2e && pnpm exec playwright test e2e/x.spec.ts</automated>
    <fails_when>non-zero exit, "failed" in the vitest summary, or a failed Playwright test</fails_when>
  </verify>
  <acceptance_criteria>
    - grep -c "scrollIntoView" src/connectors/x/index.ts returns >= 1 (baseline at HEAD: 0)
    - grep -c "advance: xScrollLastIntoView" src/sync/runtime.ts returns 1 (baseline 0)
    - grep -c "i/history" src/sync/runtime.ts returns >= 1 (baseline 0)
    - grep -c "cellInnerDiv" e2e/fake-x-server.ts returns >= 1 (baseline 0)
    - grep -c "past the first" e2e/x.spec.ts returns >= 1 (baseline 0)
    - grep -c "xScrollLastIntoView" tests/x-connector.test.ts returns >= 1 (baseline 0)
    - grep -c "scrollStepInPage" src/sync/capture-session.ts returns 2 (baseline 3: the definition and the dom rescroll call stay until 04-11c; the response-path call is gone)
    - grep -c "ADVANCE_RETRY_MS" src/sync/capture-session.ts returns >= 2 (baseline 0)
    - pnpm exec playwright test e2e/x.spec.ts passes, including every case that existed before this task
  </acceptance_criteria>
  <done>An X Sync now walks the whole fake list through 400px rows by scrolling the last post into view, the redirect to /i/history is captured, and Diggit still sends no X request of its own.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: a stall after a captured batch is a partial import with an honest note, never a network error</name>
  <files>src/connectors/types.ts, src/db/db.ts, src/sync/store.ts, src/sync/status.ts, src/connectors/x/index.ts, e2e/fake-x-server.ts, e2e/x.spec.ts, tests/x-connector.test.ts, tests/sync-store.test.ts, tests/status.test.ts</files>
  <read_first>src/connectors/types.ts (Page.partial, CaptureSession results), src/db/db.ts (SyncStateRow.partialImport), src/sync/store.ts (FinishJob, commitPage partial branch, IDLE_MARKERS), src/sync/engine.ts (the partial path in runSlice; read only, it is not changed), src/sync/status.ts (copyFor, items(), deriveStatus synced fine print, the YouTube partialNote), src/connectors/x/index.ts (the stalled branch near the 'capture-stalled' throw), tests/x-connector.test.ts (the case asserting 'capture-stalled'), tests/sync-store.test.ts, tests/status.test.ts</read_first>
  <behavior>
    - X connector: session.next returns stalled with captured 3, and getPage returns a page with items [], next null, childCount 0, skipped 0 and partial lists [] reason 'stalled'. Nothing is thrown.
    - X connector: stalled with captured 0 still throws ConnectorError kind schema_changed with message 'capture-no-response'.
    - Store: commitPage with a partial finish carrying reason 'stalled' writes partialImport with at, lists [] and reason 'stalled'. It clears the job, leaves firstImportDone false and lastFullImport undefined, and sets no item to stillListed false.
    - Status: a synced X row with partialImport reason 'stalled' and count 20 has fine print exactly "Imported your newest 20 items; X didn't load more". With count 1 it is "Imported your newest 1 item; X didn't load more".
    - Status: a YouTube row with partialImport lists ['watch_later'] and no reason keeps its existing partial note text. An X row without partialImport keeps its syncedNote.
  </behavior>
  <action>Write the behaviour tests first and confirm they fail.

types.ts: Page.partial gains an optional reason of type 'stalled', meaning the platform stopped loading more after at least one batch. YouTube's partial keeps only lists.

db.ts: SyncStateRow.partialImport gains an optional reason of type 'stalled'. It is unindexed, so there is no Dexie version bump (assumption-delta decision above: add alongside lists).

store.ts:
- FinishJob.partial carries the optional reason.
- commitPage writes partialImport with at, lists, and the reason when present.
- Everything else about the partial finish stays as it is: job cleared, firstImportDone and lastFullImport untouched, no markUnlisted, no failure counted. The engine's existing partial path then ends the slice as done with no strike.

x/index.ts: in getPage, a stalled result with captured greater than 0 returns the partial page from the behaviour list instead of throwing ConnectorError network. The captured 0 branch is unchanged.

status.ts:
- Add walkNote(label, reason, count). For 'stalled' it returns `Imported your newest ${items(count)}; ${label} didn't load more`, with no trailing period, matching the YouTube partial note style.
- In deriveStatus, the synced fine print order becomes: walkNote when partialImport.reason is set, then the existing partialNote, then hitCapNote, then syncedNote. The X row passes label 'X'.

Superseded (user, 2026-11-15): 04-UI-SPEC line 162 and the 04-CONTEXT planner choice (revision 3) "A scroll stall after at least one response ... stays network / capture-stalled". 04-11e records both in the UI-SPEC addendum.

fake-x-server.ts: add stopPagingAfter(pages: number | null). The page script stops requesting after that many pages and never shows an end of list.

x.spec.ts: add 'a stall after the first batch shows a partial import, not a network error'.
- Set a short capture stall through the existing E2E_STALL_KEY seam and call stopPagingAfter(1). Connect X.
- Assert itemCount 20.
- Assert the X row contains "didn't load more" and does not contain "couldn't reach".
- Assert the state has error undefined, failures 0 (or absent) and firstImportDone false.

Update the existing tests/x-connector.test.ts case that expected 'capture-stalled' so it expects the partial page.</action>
  <verify>
    <automated>pnpm exec vitest run tests/x-connector.test.ts tests/sync-store.test.ts tests/status.test.ts && pnpm check && pnpm build:e2e && pnpm exec playwright test e2e/x.spec.ts</automated>
    <fails_when>non-zero exit, "failed" in the vitest summary, or a failed Playwright test</fails_when>
  </verify>
  <acceptance_criteria>
    - grep -c "didn't load more" src/sync/status.ts returns >= 1 (baseline at HEAD: 0)
    - grep -c "walkNote" src/sync/status.ts returns >= 2 (baseline 0)
    - grep -c "stopPagingAfter" e2e/fake-x-server.ts returns >= 1 (baseline 0)
    - e2e/x.spec.ts contains "not a network error" and "couldn't reach" inside a not.toContainText assertion
    - tests/status.test.ts contains "Imported your newest 20 items; X didn't load more"
    - pnpm exec playwright test e2e/x.spec.ts passes
  </acceptance_criteria>
  <done>A stalled X walk keeps what it read, says so plainly on the X row, counts no failure and never claims the list ended.</done>
</task>

</tasks>

## Artifacts this phase produces
- `CaptureSpec.advance` seam in `src/sync/capture-session.ts` (visible-window only, re-run every 2.5 s); the one-viewport step removed from the response path
- `xScrollLastIntoView` in `src/connectors/x/index.ts`; X capture matches `/i/bookmarks*` and `/i/history*` in `src/sync/runtime.ts`
- `Page.partial.reason` and `partialImport.reason` (`'stalled'`), `walkNote` in `src/sync/status.ts`
- Fake X: `cellInnerDiv` 400px rows, `historyRedirect`, `stopPagingAfter`; new e2e cases in `e2e/x.spec.ts`

<threat_model>
## Trust Boundaries
| Boundary | Description |
|----------|-------------|
| extension → x.com page | Diggit injects one ISOLATED-world scroll function into the capture tab; the page's own code makes every X request |
| x.com page responses → hook → connector | untrusted response bodies cross into the connector, which validates them with zod (unchanged) |

## STRIDE Threat Register
| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-04-32 | Spoofing / Tampering (forged X request) | xScrollLastIntoView, capture hook | high | mitigate | The advance step only scrolls. A unit test asserts its source has no fetch, XMLHttpRequest, sendBeacon, click or dispatchEvent. The hook stays observe-only (existing capture-hook test: no send, no XHR construction). tests/no-write-requests.test.ts runs in pnpm check. The fake X assertReadOnly runs in the new e2e cases. |
| T-04-33 | Tampering (data integrity: a stall read as the end) | x connector stalled branch, commitPage | high | mitigate | A stall becomes a partial page. The engine checks the partial path before every other end, so it never sets firstImportDone or lastFullImport and never marks items unlisted. The sync-store behaviour test asserts all three. |
| T-04-SC | Tampering | npm/pip/cargo installs | high | mitigate | No packages added. Any install requires the package-legitimacy gate and a blocking human checkpoint. |
</threat_model>

<verification>
- pnpm check passes.
- DIGGIT_PHASE_BASE=2d16c62 pnpm exec vitest run tests/reddit-untouched.test.ts passes.
- pnpm build:e2e && pnpm exec playwright test e2e/x.spec.ts e2e/capture-session.spec.ts passes.
</verification>

<success_criteria>
- X Sync now reads past the first 20 bookmarks against the fake with tall rows and the /i/history redirect.
- A stall after a captured batch shows "Imported your newest N items; X didn't load more" with no error and no strike.
- Diggit makes no X request of its own.
</success_criteria>

<output>
Create `.planning/phases/04-youtube-x-and-linkedin/04-11a-SUMMARY.md` when done
</output>

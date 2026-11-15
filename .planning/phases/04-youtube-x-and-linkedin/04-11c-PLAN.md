---
phase: 04-youtube-x-and-linkedin
plan: 11c
type: execute
wave: 9
depends_on: ["04-11b"]
files_modified:
  - src/connectors/linkedin/dom-extract.ts
  - src/connectors/linkedin/index.ts
  - src/connectors/linkedin/schema.ts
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
autonomous: true
requirements: [CONN-05, SYNC-04]

estimate:
  tokens: 115000
  raw_tokens: 115000
  tasks: 2
  confidence: low

must_haves:
  truths:
    - "On a LinkedIn Sync now, the capture session reads the cards on the page, then repeats a bounded loop: click the one 'Show more results' button, wait 2-4 s, read only the new cards. It never clicks anything else: the fake page's decoy 'see more' and 'Unsave' buttons are never clicked and assertReadOnly passes"
    - "The loop ends at the end of the list when the button has stayed gone for 5 s with no click waiting for its cards; a button that disappears while a batch loads (even for 6 s) is not read as the end"
    - "After two clicks with no new cards, the walk stops as a partial import: the LinkedIn row shows 'Imported your newest N items; LinkedIn didn't load more' and never 'Diggit couldn't reach LinkedIn'; no failure is counted"
    - "A walk stops at 5,000 saved posts (LINKEDIN_MAX_POSTS) as a cap, not an error: the import counts as complete (later Sync now runs stop at the first known post) and the row says Diggit reads up to 5,000"
    - "LinkedIn stays manual-only (autoSync false) and LINKEDIN_SOURCE stays 'dom'; the LinkedIn hook ignores voyagerMessagingGraphQL responses"
    - "LinkedIn follows the 04-11b walk order: closing the window mid-import shows the window-closed note, Sync now resumes with known batches skipped fast, and after a complete import Sync now stops at the first known saved post without clicking"
  artifacts:
    - path: src/connectors/linkedin/dom-extract.ts
      provides: "domExtract(from) batches with total and moreButton; linkedinShowMore clicker"
      contains: "Show more results"
    - path: src/sync/capture-session.ts
      provides: "bounded Show-more loop for the dom source (domAdvance, advanceWaitMs, idle-click limit, settled end)"
      contains: "domAdvance"
    - path: public/capture/linkedin-hook.js
      provides: "messaging responses ignored"
      contains: "voyagerMessaging"
  key_links:
    - from: src/sync/runtime.ts (LinkedIn capture spec)
      to: src/connectors/linkedin/dom-extract.ts
      via: "domExtractor: domExtract, domAdvance: linkedinShowMore"
      pattern: "domAdvance: linkedinShowMore"
    - from: src/sync/capture-session.ts settled end response (moreButton false, endSettled true)
      to: src/connectors/linkedin/index.ts
      via: "marked as end of list -> exhausted page"
      pattern: "endSettled"
    - from: src/connectors/linkedin/index.ts (read count in cursor reaches LINKEDIN_MAX_POSTS)
      to: src/sync/engine.ts hitCap outcome
      via: "next null + registry capHint items 5,000"
      pattern: "LINKEDIN_MAX_POSTS"
  prohibitions:
    - "Never write to any platform"
    - "Never forge X headers or call X's Bookmarks endpoint directly"
    - "Only the single \"Show more results\" button may be clicked on LinkedIn"
    - "No edits under src/connectors/reddit/"
    - "Raw recordings never committed"
    - "No off-system styling (shadcn tokens only)"
---

<objective>
Make a LinkedIn Sync now read the whole saved-posts list.
- The capture window clicks only LinkedIn's "Show more results" button, in a bounded, paced loop.
- It reads only the new cards each time.
- It stops at the end of the list, after two clicks that load nothing (an honest partial import), or at a hard cap of 5,000 saved posts.
- The hook ignores LinkedIn messaging traffic.

Purpose: CONN-05 on real accounts. The 04-10 live run (S3) showed scrolling loads nothing (the card count stayed at 10). Pagination is a "Show more results" button. The captured responses were messaging noise. A stall was shown as "couldn't reach LinkedIn". SYNC-04: the stall is reported clearly and counts no failure. This implements user replan items 2 and 3 (LinkedIn part). It reuses the 04-11b walk order unchanged. The consent copy and privacy notes for the click follow in 04-11e.
Superseded (user, 2026-11-15): for LinkedIn, the 04-CONTEXT "Post-Research Decisions (user, 2026-11-12)" line "First import (backfill) and 'Sync now' open a visible Diggit window that scrolls" now reads "clicks only the 'Show more results' button" instead of "scrolls". The visible window, manual-only runs and pacing stay as decided. 04-11e records this in the UI-SPEC addendum.
Output: batch extractor plus clicker, the session loop, end, stall and cap handling, hook filter, fake LinkedIn button pagination with decoys, and e2e and unit coverage.
Scope note (checker revision 1): 14 files and about 115k tokens, above the 10-file and 100k guides. The click loop is one LinkedIn slice (extractor, session, connector, registry, status, hook and fake, with their tests), and its stall, cap and end rules share those files. Natural reduction applied: the old scroll step and dom rescroll are deleted rather than kept beside the loop.
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
@~/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@.planning/phases/04-youtube-x-and-linkedin/04-10-SPIKE-RESULTS.md
@.planning/phases/04-youtube-x-and-linkedin/04-11b-SUMMARY.md
</context>

<tasks>

<task type="tracer">
  <name>Task 1 (tracer): LinkedIn Sync now clicks only "Show more results" until the list ends and imports every saved post</name>
  <files>src/connectors/linkedin/dom-extract.ts, src/connectors/linkedin/schema.ts, src/connectors/linkedin/index.ts, src/sync/capture-session.ts, src/sync/runtime.ts, e2e/fake-linkedin-server.ts, e2e/linkedin.spec.ts, tests/linkedin-connector.test.ts, tests/capture-session.test.ts</files>
  <read_first>.planning/phases/04-youtube-x-and-linkedin/04-10-SPIKE-RESULTS.md (S3), src/connectors/linkedin/dom-extract.ts (domExtract, its self-contained rule, MAX_CARDS), src/connectors/linkedin/schema.ts (DomPage), src/connectors/linkedin/index.ts (CURSOR, getPage, the dom reduce and its marked rule), src/sync/capture-session.ts (CaptureSpec.domExtractor, readDom, the dom branch of next() and its rescroll, seq handling), src/sync/runtime.ts (LinkedIn factory), e2e/fake-linkedin-server.ts (page script, WRITE_TRAPS, ALLOWED_PATHS, setTotal), e2e/linkedin.spec.ts (turnOn, closeCaptureWindow, settled helpers)</read_first>
  <action>dom-extract.ts:
- domExtract takes a from argument (default 0). It returns the cards from that offset, at most 100 per call (the batch replaces the old MAX_CARDS 500 cut-off).
- It also returns total (all card nodes on the page) and moreButton (true when a visible, enabled button whose normalised text is "Show more results" exists).
- It still only reads.
- Export linkedinShowMore(). It is self-contained and runs in the ISOLATED world. It collects visible, enabled button elements whose textContent, trimmed with whitespace collapsed, equals "Show more results" (case-insensitive). If more than one matches, it keeps those with the class scaffold-finite-scroll__load-button.
  - Exactly one left: call .click() on it once.
  - None, or still more than one: click nothing.
  - It returns { present, clicked }.
  - It never clicks or focuses any other element, never dispatches synthetic events, never fetches and never edits the page. This is the only page interaction LinkedIn allows Diggit (prohibition: only the single "Show more results" button may be clicked).

schema.ts: DomPage gains optional total (number), moreButton (boolean) and endSettled (boolean).

capture-session.ts:
- CaptureSpec gains:
  - domAdvance: a self-contained clicker returning present and clicked
  - advanceWaitMs: minMs/maxMs, default 2000/4000
  - domExtractor now receives the from offset via executeScript args
- The live session keeps returned, the count of cards already delivered, reset for a new session or epoch. It calls the extractor with from = returned.
- With spec.domAdvance set, next() for the dom source works like this:
  1. New cards in the batch: advance returned, reset the idle-click count, clear pendingClick, return them as one response (seq advances). The first call returns the initial cards without clicking.
  2. Otherwise the existing end-marker and empty-state responses come first, as today.
  3. pendingClick rule: pendingClick becomes true when domAdvance reports clicked. It clears only when new cards arrive (step 1). If no new cards arrive within stallMs of the first click since the last new cards, the session returns { stalled: true, captured } instead. Nothing else clears it: neither the end of an advanceWaitMs wait nor the button disappearing.
  4. Otherwise, with the button present: if fewer than 2 idle clicks have happened and the current advanceWaitMs wait (a random 2-4 s after the last click) has passed, run domAdvance. A click whose wait passes with no new cards counts as an idle click; pendingClick stays true. After 2 idle clicks it clicks no more and keeps reading until the stallMs limit from step 3, then returns { stalled: true, captured }.
  5. With the button absent and pendingClick true: the button is hidden while a batch loads. This is never a settled end, however long it lasts; it ends with new cards (step 1) or the stallMs limit (step 3).
  6. With the button absent and pendingClick false: if the button has stayed absent for SHOW_MORE_SETTLE_MS (5_000) with no new cards, return once a response whose JSON has cards [], total, moreButton false and endSettled true (seq advances). This is the only path to the end of the list, apart from the existing end-marker and empty-state responses.
- The dom source always has domAdvance now. Delete the dom rescroll branch (lastDomScrollAt), scrollStepInPage and DOM_RESCROLL_MS. 04-11a already removed the response-path call, so no caller is left (user: "replace" the one-viewport scroll step).
- src/sync/spike-probe.ts keeps its own scroll helper and calls domExtract with no argument. The default from of 0 keeps it working, so it is not edited.

runtime.ts, LinkedIn factory: pass domAdvance: linkedinShowMore next to domExtractor. LINKEDIN_SOURCE stays 'dom'. The mode stays visible-window and autoSync stays false.

linkedin/index.ts:
- The dom reduce also marks the end when endSettled is true and moreButton is false.
- Each response's cards are the new batch. Remove any handling that assumed every response repeats all cards.
- The cursor becomes epoch:seq:read, where read is posts returned so far this walk. Extend CURSOR to accept the old two-part form as read 0.

fake-linkedin-server.ts:
- Switch to button pagination with no loading on scroll. The first 10 cards load as today. While more remain, a button with class scaffold-finite-scroll__load-button and text "Show more results" sits under the list.
- Clicking it removes the button, waits loadDelayMs (default 300), GETs /voyager/api/saved?start=N, appends 10 cards and puts the button back if more remain. At the end there is no button and no end-marker element.
- Each card also carries two decoy buttons: "…see more", whose click sends a request to /voyager/api/react, and "Unsave", whose click sends one to /voyager/api/unsave. Both match WRITE_TRAPS, so a wrong click fails assertReadOnly.

linkedin.spec.ts:
- Add 'Sync now clicks only Show more results until the button is gone and imports every saved post': 25 posts, turn on. Assert itemCount 25, firstImportDone true, saved requests only at start 0, 10 and 20, and li.assertReadOnly() passes.
- The existing cases keep passing on button pagination.

tests/linkedin-connector.test.ts: endSettled with moreButton false gives an exhausted page with no items. A batch response maps only its own cards. The old cursor form decodes.

tests/capture-session.test.ts, on the fake harness:
- the first next() returns the initial cards without a click
- one click per wait
- a third click never happens
- 'a pending click keeps the end unsettled': click, the advanceWaitMs wait ends with no new cards and the button still absent, 10 s of fake time pass (twice SHOW_MORE_SETTLE_MS). No settled-end response is returned, pendingClick is still true, and at stallMs the result is stalled.
- a pending click clears when its cards arrive; the button then stays absent for 5 s and the settled-end response follows
- absence for 5 s with no pending click gives the settled-end response
- a spec with domExtractor and hookFile never calls registerContentScripts (the dom source registers no hook)
- the clicker on a stubbed document clicks only the matching button, never the decoys; two ambiguous matches click nothing
- its source has no fetch or XMLHttpRequest</action>
  <verify>
    <automated>pnpm exec vitest run tests/linkedin-connector.test.ts tests/capture-session.test.ts && pnpm check && pnpm build:e2e && pnpm exec playwright test e2e/linkedin.spec.ts</automated>
    <fails_when>non-zero exit, "failed" in the vitest summary, or a failed Playwright test</fails_when>
  </verify>
  <acceptance_criteria>
    - grep -c "Show more results" src/connectors/linkedin/dom-extract.ts returns >= 1 (baseline at HEAD: 0)
    - grep -c "domAdvance: linkedinShowMore" src/sync/runtime.ts returns 1 (baseline 0)
    - grep -c "SHOW_MORE_SETTLE_MS" src/sync/capture-session.ts returns >= 1 (baseline 0)
    - grep -cE "scrollBy|scrollStepInPage|DOM_RESCROLL_MS" src/sync/capture-session.ts returns 0 (baseline at HEAD: 6 lines; after 04-11a: 5)
    - grep -c "a pending click keeps the end unsettled" tests/capture-session.test.ts returns 1 (baseline 0)
    - grep -c "Show more results" e2e/fake-linkedin-server.ts returns >= 1 and grep -c "Unsave" e2e/fake-linkedin-server.ts returns >= 1 (baseline 0 each)
    - grep -cE "LINKEDIN_SOURCE[^=]*= *'dom'" src/connectors/linkedin/index.ts returns 1 (unchanged invariant)
    - grep -A8 "id: 'linkedin'" src/sync/registry.ts | grep -c "autoSync: false" returns 1 (unchanged invariant)
    - pnpm exec playwright test e2e/linkedin.spec.ts passes
  </acceptance_criteria>
  <done>A LinkedIn Sync now walks the fake list to its end by clicking only the load-more button, reads each card once, and touches no decoy or write path.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: LinkedIn stall is a partial import, 5,000-post cap, messaging ignored, interrupted and incremental walks</name>
  <files>src/connectors/linkedin/index.ts, src/sync/registry.ts, src/sync/status.ts, public/capture/linkedin-hook.js, e2e/fake-linkedin-server.ts, e2e/linkedin.spec.ts, tests/linkedin-connector.test.ts, tests/capture-hook.test.ts, tests/status.test.ts</files>
  <read_first>src/connectors/linkedin/index.ts (the stalled branch near 'capture-stalled'), src/connectors/x/index.ts (the 04-11a partial-stall page to mirror), src/sync/engine.ts (capHint and the hitCap outcome; read only), src/sync/registry.ts (LinkedIn descriptor: no budgetMs, capHint null), src/sync/status.ts (PLATFORM_COPY linkedin, Reddit hitCapNote as the model), public/capture/linkedin-hook.js (WANTED), tests/capture-hook.test.ts (linkedin capture hook describe), tests/linkedin-connector.test.ts (the case asserting 'capture-stalled'), e2e/linkedin.spec.ts (the case 'interrupted import restarts from the top without duplicates')</read_first>
  <behavior>
    - Connector: stalled with captured 2 returns a page with items [], next null and partial lists [] reason 'stalled'. Stalled with captured 0 still throws schema_changed.
    - Connector with maxPosts 25 (an option defaulting to LINKEDIN_MAX_POSTS): a walk whose read count reaches 25 returns that page cut to the cap, with next null and not exhausted. The cursor's read count carries across getPage calls.
    - Registry: getPlatform('linkedin').capHint.items equals LINKEDIN_MAX_POSTS, and budgetMs is 120_000.
    - Status: a synced LinkedIn row with lastFullImport outcome hitCap shows "Diggit reads your 5,000 most recent saved posts. It keeps everything it has already imported." A LinkedIn row with partialImport reason 'stalled' and count 20 shows "Imported your newest 20 items; LinkedIn didn't load more".
    - Hook: a response from /voyager/api/voyagerMessagingGraphQL/graphql is not buffered. A /voyager/api/ saved-posts response still is.
  </behavior>
  <action>Write the behaviour tests first and confirm they fail.

linkedin/index.ts:
- Mirror 04-11a: stalled with captured greater than 0 returns the partial page with reason 'stalled' instead of throwing network.
- Export LINKEDIN_MAX_POSTS = 5_000. Accept an optional maxPosts connector option (tests only; defaults to the constant).
- When the cursor's read count plus this page's posts reaches the cap, return the page cut to the cap with next null (not exhausted).
- The engine's existing capHint check then records outcome hitCap. That counts as a complete import, so firstImportDone becomes true and later Sync now runs stop at the first known post, instead of repeating a 5,000-post walk.

registry.ts, LinkedIn descriptor:
- budgetMs: 120_000. Each step is pacing plus a 2-4 s click wait, so the 25 s default slice would idle for the 0.5-min resume alarm between short slices.
- capHint: pages Number.POSITIVE_INFINITY, items 5_000, with a comment naming LINKEDIN_MAX_POSTS. A unit test pins the two values together.

status.ts: add hitCapNote to the LinkedIn copy: "Diggit reads your 5,000 most recent saved posts. It keeps everything it has already imported."

linkedin-hook.js: keep WANTED and add an ignore rule for any URL containing voyagerMessaging. The hook buffers a response only when it matches WANTED and not the ignore rule. It still never issues a request of its own.

fake-linkedin-server.ts:
- Add stallAfter(loads), after which clicks load nothing and the button stays.
- Add loadDelayMs as a setter.
- Add addNewOnTop(count).

linkedin.spec.ts:
- Add 'a stall after the first batch shows a partial import, not a network error'. Short stall via the E2E_STALL_KEY seam, stallAfter(1). Assert itemCount 20, row contains "didn't load more" and not "couldn't reach", error undefined, firstImportDone false.
- Add 'the button hiding while a batch loads is not read as the end'. loadDelayMs 6000. Assert itemCount 25 and firstImportDone true.
- Extend the existing interrupted-import case. After closeCaptureWindow the row contains "the window was closed. Sync now to continue". After Sync now the count equals li.total, the note is gone and there are no duplicate ids.
- Add 'after a complete import, Sync now stops at the first known saved post'. addNewOnTop(3), Sync now. Assert itemCount 28 and no saved request with start greater than 0 during that run.
- Every case ends with li.assertReadOnly().

Update the existing tests/linkedin-connector.test.ts case that expected 'capture-stalled'.</action>
  <verify>
    <automated>pnpm exec vitest run tests/linkedin-connector.test.ts tests/capture-hook.test.ts tests/status.test.ts && pnpm check && pnpm build:e2e && pnpm exec playwright test e2e/linkedin.spec.ts</automated>
    <fails_when>non-zero exit, "failed" in the vitest summary, or a failed Playwright test</fails_when>
  </verify>
  <acceptance_criteria>
    - grep -c "voyagerMessaging" public/capture/linkedin-hook.js returns >= 1 and grep -c "voyagerMessaging" tests/capture-hook.test.ts returns >= 1 (baseline at HEAD: 0 each)
    - grep -c "LINKEDIN_MAX_POSTS" src/connectors/linkedin/index.ts returns >= 1 (baseline 0)
    - grep -A14 "id: 'linkedin'" src/sync/registry.ts | grep -c "budgetMs: 120_000" returns 1 (baseline 0)
    - grep -c "5,000 most recent saved posts" src/sync/status.ts returns 1 (baseline 0)
    - e2e/linkedin.spec.ts contains "stops at the first known saved post" and "not read as the end"
    - pnpm exec playwright test e2e/linkedin.spec.ts passes
  </acceptance_criteria>
  <done>LinkedIn reports a stall as a partial import, stops honestly at its cap, ignores messaging traffic, resumes an interrupted import and stops at the first known post once the first import is complete.</done>
</task>

</tasks>

## Artifacts this phase produces
- `domExtract(from)` batches (`total`, `moreButton`) and `linkedinShowMore` in `src/connectors/linkedin/dom-extract.ts`
- Bounded Show-more loop in `src/sync/capture-session.ts` (`domAdvance`, `advanceWaitMs`, `SHOW_MORE_SETTLE_MS`, idle-click limit, pendingClick rule); `scrollStepInPage`, `DOM_RESCROLL_MS` and the dom rescroll deleted
- `LINKEDIN_MAX_POSTS`, the partial-stall page and the `epoch:seq:read` cursor in `src/connectors/linkedin/index.ts`; LinkedIn `budgetMs` and `capHint` in `src/sync/registry.ts`; LinkedIn `hitCapNote`
- Messaging filter in `public/capture/linkedin-hook.js`
- Fake LinkedIn button pagination with decoys, `stallAfter`, `loadDelayMs`, `addNewOnTop`; new and updated cases in `e2e/linkedin.spec.ts`

<threat_model>
## Trust Boundaries
| Boundary | Description |
|----------|-------------|
| extension → linkedin.com page | Diggit clicks one page control in the capture window; any other click could be a write |
| linkedin.com responses → hook | the MAIN-world hook sees all voyager traffic, including private messaging |

## STRIDE Threat Register
| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-04-37 | Tampering (a write on LinkedIn through a wrong click) | linkedinShowMore | high | mitigate | Exact normalised text "Show more results". Visible and enabled. Ambiguous matches click nothing. No synthetic events. Unit test with decoy buttons. The fake page carries "see more" and "Unsave" decoys wired to write traps, and assertReadOnly runs in every LinkedIn e2e case. |
| T-04-38 | Information disclosure (private messages captured) | linkedin-hook.js | medium | mitigate | The hook ignores any voyagerMessaging URL (capture-hook test); this filter is the mitigation whenever the hook runs. With the shipped source (LINKEDIN_SOURCE 'dom') the hook is never registered: runtime.ts passes hookFile for both sources, but ensureScript in src/sync/capture-session.ts returns before registerContentScripts when the spec has a domExtractor. A new tests/capture-session.test.ts case asserts that registerContentScripts is never called for a dom-source spec. |
| T-04-39 | Denial of service (account restriction from runaway clicking) | capture-session Show-more loop | medium | mitigate | At most 2 clicks without new cards. 2-4 s jittered wait after every click on top of the 5-10 s pacing. Hard cap of 5,000 posts. 120 s slice budget. Manual-only (autoSync false). |
| T-04-SC | Tampering | npm/pip/cargo installs | high | mitigate | No packages added. Any install requires the package-legitimacy gate and a blocking human checkpoint. |
</threat_model>

<verification>
- pnpm check passes.
- DIGGIT_PHASE_BASE=2d16c62 pnpm exec vitest run tests/reddit-untouched.test.ts passes.
- pnpm build:e2e && pnpm exec playwright test e2e/linkedin.spec.ts e2e/x.spec.ts e2e/capture-session.spec.ts passes.
</verification>

<success_criteria>
- LinkedIn Sync now reaches the end of the fake list through "Show more results" clicks only.
- A stall shows the partial-import note.
- The cap is honest.
- Messaging is ignored.
- The 04-11b walk order holds for LinkedIn.
</success_criteria>

<output>
Create `.planning/phases/04-youtube-x-and-linkedin/04-11c-SUMMARY.md` when done
</output>

---
phase: 04-youtube-x-and-linkedin
plan: 11e
type: execute
wave: 11
depends_on: ["04-11d"]
files_modified:
  - src/components/linkedin-consent-dialog.tsx
  - e2e/linkedin.spec.ts
  - .planning/PRIVACY-NOTES.md
  - .planning/phases/04-youtube-x-and-linkedin/04-UI-SPEC.md
  - .planning/phases/04-youtube-x-and-linkedin/04-SPIKE.md
  - src/sync/registry.ts
  - src/sync/status.ts
  - e2e/x.spec.ts
autonomous: false
requirements: [CONN-02, CONN-04, CONN-05]

estimate:
  tokens: 70000
  raw_tokens: 70000
  tasks: 3
  confidence: low

must_haves:
  truths:
    - "The LinkedIn consent notice states the one page interaction, five statements in this fixed order: terms, restriction risk, reads only saved posts slowly when you ask, 'It reads them in a small LinkedIn window, where it clicks only the \"Show more results\" button to load more.', turn it off any time; the four-statement wording in 04-CONTEXT is named as superseded (user, 2026-11-15) in this plan and in the UI-SPEC addendum"
    - ".planning/PRIVACY-NOTES.md states the same click and every other page interaction per platform (Reddit, YouTube, X, LinkedIn), all data on-device"
    - "The UI-SPEC addendum lists every string added in 04-11a to 04-11e and every superseded locked decision with its source (user, 2026-11-15)"
    - "04-SPIKE.md carries exactly one verdict line for each of S1, S2 and S3 and one status (confirmed / refuted / unverified) for each of A1-A14; A3 is recorded as unverified, not refuted, so YOUTUBE_CONTINUATION stays 'post' under the 04-CONTEXT revision-3 rule (switch to 'off' only if S1 refutes A2 or A3); its Known limits say an automatic X run sees at most 20 new bookmarks and more than 20 saved between automatic runs are picked up on the next Sync now"
    - "The 04-11 plan set ends with the user's own Chrome check of X paging past the first batch at x.com/i/history, the LinkedIn 'Show more results' loop to the end, the partial-import note on stall, the interrupted-import resume, minimized-window behaviour (a required yes/no for X) and account names; the results are in 04-SPIKE.md and X_PAGING, CAPTURE_WINDOW_MINIMIZABLE and IMPORT_MINUTES_PER_100 match them"
  artifacts:
    - path: .planning/phases/04-youtube-x-and-linkedin/04-SPIKE.md
      provides: "per-platform verdicts, X mode table, A1-A14 statuses, known limits, open issues, run-2 live check results"
      contains: "Known limits"
    - path: .planning/PRIVACY-NOTES.md
      provides: "per-platform page interactions for the Phase 7 privacy policy (LNCH-03)"
      contains: "Show more results"
    - path: src/components/linkedin-consent-dialog.tsx
      provides: "five-statement LinkedIn notice"
      contains: "Show more results"
  key_links:
    - from: run-2 live check results (04-SPIKE.md)
      to: src/sync/registry.ts X_PAGING, src/sync/status.ts CAPTURE_WINDOW_MINIMIZABLE and IMPORT_MINUTES_PER_100, e2e/x.spec.ts EXPECT_X_PAGING
      via: "checkpoint resume step"
      pattern: "X_PAGING|CAPTURE_WINDOW_MINIMIZABLE"
    - from: src/components/linkedin-consent-dialog.tsx LINKEDIN_NOTICE
      to: e2e/linkedin.spec.ts notice assertion
      via: "toHaveText over the five statements in order"
      pattern: "Show more results"
  prohibitions:
    - "Never write to any platform"
    - "Never forge X headers or call X's Bookmarks endpoint directly"
    - "Only the single \"Show more results\" button may be clicked on LinkedIn"
    - "No edits under src/connectors/reddit/"
    - "Raw recordings never committed"
    - "No off-system styling (shadcn tokens only)"
---

<objective>
Close the 04-11 set:
- State LinkedIn's one page interaction in the consent notice and in new privacy notes.
- Record every new string and every superseded decision in a UI-SPEC addendum.
- Write 04-SPIKE.md with verdicts, assumption statuses, known limits and open issues.
- End with the user checking the new behaviour in their own Chrome. Those results set the X paging fallback, the window-note wording and the time estimate.

Purpose: CONN-02, CONN-04 and CONN-05 on real accounts. This implements the item 2 consent and privacy statement, the item 4 known limit and the item 5 report (04-SPIKE.md; YOUTUBE_CONTINUATION stays 'post' with A3 as an open issue) from the user's replan, plus the End checkpoint. The live-fixture tasks are dropped by user decision (2026-11-15); paging logic is proven by the fakes and fixture DOM pages in 04-11a to 04-11c.
Superseded (user, 2026-11-15): the 04-CONTEXT "LinkedIn Consent and Platforms Sheet" line "Notice copy, plain language: ...; you can turn it off any time" (four statements), and the 04-UI-SPEC consent table (Statements 1-4), become five statements with the click statement fourth.
Split from the former 04-11d (checker revision 1: 16 files) so no plan modifies 15 or more files. 04-11d keeps the account readers.
Output: the five-statement notice, PRIVACY-NOTES.md, the UI-SPEC addendum, 04-SPIKE.md, and the user-run live check with its results applied.
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
@~/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@.planning/phases/04-youtube-x-and-linkedin/04-10-SPIKE-RESULTS.md
@.planning/phases/02-reddit-sync-end-to-end/02-SPIKE.md
</context>

<tasks>

<task type="tracer">
  <name>Task 1 (tracer): the LinkedIn notice names the one click, end to end in the browser, and the privacy notes say the same</name>
  <files>src/components/linkedin-consent-dialog.tsx, e2e/linkedin.spec.ts, .planning/PRIVACY-NOTES.md</files>
  <read_first>src/components/linkedin-consent-dialog.tsx (LINKEDIN_NOTICE), e2e/linkedin.spec.ts (the toHaveText list of the notice statements near lines 113-119), .planning/phases/04-youtube-x-and-linkedin/04-CONTEXT.md (LinkedIn Consent and Platforms Sheet), .planning/phases/04-youtube-x-and-linkedin/04-UI-SPEC.md (LinkedIn consent dialog table, Words never used), .planning/phases/04-youtube-x-and-linkedin/04-11a-SUMMARY.md, 04-11b-SUMMARY.md, 04-11c-SUMMARY.md, 04-11d-SUMMARY.md</read_first>
  <action>linkedin-consent-dialog.tsx: insert a new fourth statement into LINKEDIN_NOTICE: It reads them in a small LinkedIn window, where it clicks only the "Show more results" button to load more.
- It goes after "Diggit only reads your saved posts, slowly, when you ask." and before "You can turn it off any time.", making five statements in that fixed order.
- This supersedes the four-statement notice in 04-CONTEXT and 04-UI-SPEC (user, 2026-11-15).
- Nothing else in the dialog changes. The 04-09 word-list grep on this file must stay at 0, so add no wording beyond this sentence (comments included).

linkedin.spec.ts: the notice assertion lists the five statements in order.

Create .planning/PRIVACY-NOTES.md, the input for the Phase 7 privacy policy and listing (LNCH-03).
- Principles: all data on-device in IndexedDB, no Diggit servers, accounts, analytics or tracking, read-only against every platform.
- One section per platform, covering what is read, when, and every page interaction:
  - Reddit: reads saved items from its JSON listing with the existing login.
  - YouTube: an inactive tab on youtube.com, the page's own data, one read-only browse continuation request per list page.
  - X: automatic runs read the newest page in an inactive tab without scrolling. Sync now opens a small window and scrolls the last loaded post into view so X's page loads the next page. Diggit never sends its own request to X.
  - LinkedIn: off by default, on only after the notice. Runs only on Sync now, in a small window. Clicks only the "Show more results" button and reads the post cards. No response hook on the shipped dom source, and messaging traffic ignored.
- Close with what leaves the device: nothing.</action>
  <verify>
    <automated>pnpm check && pnpm build:e2e && pnpm exec playwright test e2e/linkedin.spec.ts</automated>
    <fails_when>non-zero exit, "failed" in the vitest summary, or a failed Playwright test</fails_when>
  </verify>
  <acceptance_criteria>
    - grep -c "Show more results" src/components/linkedin-consent-dialog.tsx returns 1 (baseline at HEAD: 0)
    - grep -ciE "safe|anonymous|undetectable|protected" src/components/linkedin-consent-dialog.tsx returns 0 (unfiltered on purpose, as in 04-09; 0 at HEAD)
    - grep -c "where it clicks only" e2e/linkedin.spec.ts returns 1 (baseline 0; "Show more results" alone already appears there after 04-11c, so it cannot gate this task)
    - test -f .planning/PRIVACY-NOTES.md and grep -c "Show more results" .planning/PRIVACY-NOTES.md returns >= 1 (file absent at HEAD)
    - pnpm exec playwright test e2e/linkedin.spec.ts passes
  </acceptance_criteria>
  <done>The LinkedIn notice the user accepts names the one click Diggit makes, the e2e checks all five statements in order, and the privacy notes match.</done>
</task>

<task type="auto">
  <name>Task 2: UI-SPEC addendum for all 04-11 copy and supersessions; 04-SPIKE.md with one verdict per spike and one status per assumption</name>
  <files>.planning/phases/04-youtube-x-and-linkedin/04-UI-SPEC.md, .planning/phases/04-youtube-x-and-linkedin/04-SPIKE.md</files>
  <read_first>.planning/phases/04-youtube-x-and-linkedin/04-UI-SPEC.md (line 162, consent table, Enforcement), .planning/phases/04-youtube-x-and-linkedin/04-CONTEXT.md (Post-Research Decisions revision 3; Planner choices revision 3), .planning/phases/04-youtube-x-and-linkedin/04-10-SPIKE-RESULTS.md, .planning/phases/04-youtube-x-and-linkedin/04-RESEARCH.md (Assumptions Log A1-A14 only), .planning/phases/02-reddit-sync-end-to-end/02-SPIKE.md (format), src/sync/status.ts (the copy added in 04-11a to 04-11c)</read_first>
  <action>04-UI-SPEC.md: append a section "Addendum: 04-11 replan (2026-11-15)".

It holds a copy table with:
- the stalled walk note ("Imported your newest {N items}; {Platform} didn't load more")
- both window-closed variants
- the four window-note variants and the minutes-phrase rule (CAPTURE_WINDOW_MINIMIZABLE switch)
- the X newest-only connectNote and syncedNote
- the LinkedIn hitCapNote
- the consent statement list in its five-item order

Then a "Superseded (user, 2026-11-15)" list naming each locked or earlier decision and its replacement:
- 04-CONTEXT planner choice (revision 3) and UI-SPEC line 162: a capture stall after a response was `network`. Now it is a partial import with the walk note and no strike (04-11a, 04-11c).
- 04-CONTEXT revision 3, "first imports restart from the top after an interruption". It still starts at the top, but stored pages pass at a 0.5 s gap, the window-closed note shows, and automatic runs never continue the walk (04-11b).
- 04-CONTEXT tiered capture, "a visible Diggit window that scrolls". For LinkedIn it clicks only "Show more results" instead (04-11c).
- 04-CONTEXT notice copy and the UI-SPEC consent table: four statements become five (this plan).

Last, an Enforcement line: the 04-12 kitchen sink adds the walk notes, the window note in the chosen wording and the five-statement notice.

Create 04-SPIKE.md, modelled on 02-SPIKE.md, in this format so the counts below can be checked:
- Headings "## S1 YouTube", "## S2 X", "## S3 LinkedIn". Directly under each, exactly one line starting with "**Verdict:** " followed by works, works with changes, or open issue.
- The X mode table copied from 04-10-SPIKE-RESULTS.md.
- "## Assumptions": a table with columns ID, Assumption, Status, Evidence and one row per A1-A14, written as | A3 | short assumption | unverified | evidence |. Status is one of confirmed, refuted, unverified.
- Under S1, the line "YouTube continuation: post", with the reason: A2 is confirmed (SAPISID readable). A3 is unverified, not refuted: both lists were too short to produce a continuation token, so the POST was never exercised. The 04-CONTEXT revision-3 rule switches to 'off' only when S1 refutes A2 or A3, so 'post' stays and the continuation is an open issue.
- An "Account name:" line for X, LinkedIn and YouTube, pending run 2.
- "## Known limits":
  - An automatic X run sees at most 20 new bookmarks. More than 20 saved between automatic runs are picked up on the next Sync now (the 04-11b overflow rule makes that Sync now a full walk).
  - LinkedIn reads up to 5,000 saved posts.
  - LinkedIn is manual-only.
- "## Open Issues", each naming its platform:
  - YouTube continuation (A3) unconfirmed on a real long list
  - X end-of-list signal not yet observed live
  - LinkedIn URN date unconfirmed against a post's shown date
  - LinkedIn end-marker and empty-state selectors unconfirmed
  - account names pending run 2
  - no live fixtures committed (dropped by user decision 2026-11-15; paging is covered by fakes)
- "## Run 2 live check": the step list from Task 3's how-to-verify and a results table with columns Check, Result, Note. One row per check: X paging past 20, X end of list, LinkedIn loop to end, Stall note, Interrupted resume, Minimized (X), Minimized (LinkedIn), Account X, Account LinkedIn, Account YouTube, Minutes per 100 (X), Minutes per 100 (LinkedIn), Saved lists unchanged.

Record only yes/no values, counts, minutes and selector names. Never names, handles, post text or URLs of the user's items.</action>
  <verify>
    <automated>pnpm check && grep -cE '^\*\*Verdict:\*\* (works|works with changes|open issue)$' .planning/phases/04-youtube-x-and-linkedin/04-SPIKE.md | grep -qx 3 && grep -cE '^\| A([1-9]|1[0-4]) \|[^|]*\| (confirmed|refuted|unverified) \|' .planning/phases/04-youtube-x-and-linkedin/04-SPIKE.md | grep -qx 14</automated>
    <fails_when>non-zero exit: pnpm check fails, or the verdict count is not exactly 3, or the A1-A14 status count is not exactly 14</fails_when>
  </verify>
  <acceptance_criteria>
    - grep -cE '^\*\*Verdict:\*\* (works|works with changes|open issue)$' 04-SPIKE.md returns 3 (file absent at HEAD)
    - grep -cE '^\| A([1-9]|1[0-4]) \|[^|]*\| (confirmed|refuted|unverified) \|' 04-SPIKE.md returns 14
    - grep -cE '^\| A3 \|[^|]*\| unverified \|' 04-SPIKE.md returns 1, and 04-SPIKE.md contains "not refuted"
    - 04-SPIKE.md contains "YouTube continuation: post", "## Known limits", "at most 20 new bookmarks", "## Open Issues", "Account name:" and "## Run 2 live check"
    - grep -c "Addendum: 04-11 replan" 04-UI-SPEC.md returns 1 (baseline 0), and the addendum contains "Superseded (user, 2026-11-15)" plus the strings "line 162", "restart from the top" and "five"
    - grep -cE "export const YOUTUBE_CONTINUATION[^=]*= *'post'" src/sync/transport-youtube.ts returns 1 (unchanged invariant)
    - test -z "$(git ls-files -- spike spikes)" succeeds
  </acceptance_criteria>
  <done>Every new string and every supersession is in the UI-SPEC. 04-SPIKE.md has one verdict per spike, one status per assumption, A3 recorded as unverified, the known X limit and the open issues, and is ready for the live results.</done>
</task>

<task type="checkpoint:human-verify" gate="blocking">
  <name>Task 3: user checks X paging, the LinkedIn loop, stall and resume notes, minimized windows and account names in their own Chrome</name>
  <what-built>
- X Sync now that scrolls the last post into view, also under x.com/i/history.
- The LinkedIn "Show more results" loop.
- Partial-import and window-closed notes.
- The walk order: automatic newest-page reads; Sync now walks the full list until the first import completes, then stops at the first known item.
- The window-note switch with an estimated time. Both wordings are pinned by unit tests in tests/status.test.ts (04-11b).
- Account readers (04-11d).
- The five-statement LinkedIn notice.
- The "Run 2 live check" list in 04-SPIKE.md.
  </what-built>
  <how-to-verify>Follow "Run 2 live check" in .planning/phases/04-youtube-x-and-linkedin/04-SPIKE.md. The executor does not drive a browser and does not touch real platforms.
1. Build and load. In the main checkout, after this plan's commits are merged, run pnpm exec wxt build --mode spike. Remove any earlier Diggit from chrome://extensions, then choose Load unpacked and pick .output/chrome-mv3-spike.
2. X import. Connect X, or press Sync now. A small window opens on x.com and lands on History → Bookmarks.
   - Confirm the count passes 20 and keeps rising to the end.
   - Note the minutes for the first 100.
   - At the end the row shows Synced, with no "window was closed" or "didn't load more" note.
   - Note the account line: @handle shown, or "X account".
3. Minimized (required for X). During a running X import, minimize the small window for 60 s. Does the count keep rising? Answer yes or no; this decides the window wording.
   For LinkedIn, do the same during step 6. If you choose not to turn LinkedIn on, the LinkedIn wording stays "keep it open", which is correct either way.
4. Interrupted import (spike build only).
   - Disconnect X with delete ticked, then Connect again.
   - Close the small window at about 50. The row shows "Imported 50 items; the window was closed. Sync now to continue".
   - In the service worker console run: await diggitTestHooks.ageSync('x', 26 * 60_000); await diggitTestHooks.fireAlarm('diggit-resume'). No window opens and the note stays.
   - Press Sync now. The count moves quickly past the known items, continues to the end, and the note clears.
   - Press Sync now once more. It finishes almost at once, because it stops at the first known bookmark.
5. Stall note (optional). During an X Sync now, after the first batch, open DevTools on the small window, set Network to Offline and wait about 30 s.
   - The row shows "Imported your newest N items; X didn't load more", not "couldn't reach X".
   - Set Network back to Online.
6. LinkedIn. Press Turn on…. The notice shows five statements; accept it.
   - The window clicks "Show more results" until the button is gone.
   - Compare the count with LinkedIn's saved-posts list.
   - Note the minutes per 100 and the account line.
7. YouTube. Press Sync now and note the account line.
8. Confirm that your X bookmarks, LinkedIn saved posts and YouTube lists are unchanged before and after.</how-to-verify>
  <resume-signal>Reply with one line per check:
- X paging past 20 (yes/no, count reached)
- X end of list reached (yes/no)
- LinkedIn loop to end (yes/no, count vs LinkedIn)
- stall note (seen/skipped)
- interrupted resume (yes/no)
- minimized X (yes/no; required)
- minimized LinkedIn (yes/no/not run)
- account lines (X/LinkedIn/YouTube: name shown or fallback)
- minutes per 100 (X, LinkedIn)
- saved lists unchanged (yes/no)

Every check except minimized X may be "skip". A skipped or failed check becomes an open issue, never a blocker. If minimized X is missing, ask for it before recording anything.</resume-signal>
  <files>.planning/phases/04-youtube-x-and-linkedin/04-SPIKE.md, src/sync/registry.ts, src/sync/status.ts, e2e/x.spec.ts</files>
  <action>Present the steps and wait for the resume signal. Do not run a headed browser or contact a real platform.

On resume, record the results:
- Fill the "Run 2 live check" results table in 04-SPIKE.md. Write "name shown" or "fallback", never the name or handle.
- Update the S2 and S3 verdict lines, the "Account name:" lines and the Open Issues. Confirmed items leave the list; skipped or failed items stay, with the reason.

Then apply the results:
- X paging past 20 is yes: X_PAGING stays 'scroll-last' and EXPECT_X_PAGING stays true.
- X paging past 20 is no:
  - set X_PAGING to 'newest-only' in src/sync/registry.ts
  - set EXPECT_X_PAGING to false in e2e/x.spec.ts
  - add to Known limits: "X imports only its newest page on every sync"
- CAPTURE_WINDOW_MINIMIZABLE.x in src/sync/status.ts: true when minimized X is yes, false when no.
- CAPTURE_WINDOW_MINIMIZABLE.linkedin: true only when minimized LinkedIn is yes; it stays false for no or not run.
- IMPORT_MINUTES_PER_100: the measured minutes, rounded up, minimum 1. Keep the planned values for a skipped measurement.

Then run the verify command. The window-note tests compare against the constants, so they need no edit (04-11b).</action>
  <verify>
    <automated>pnpm exec vitest run tests/status.test.ts tests/capture-walk.test.ts && pnpm check && pnpm build:e2e && pnpm exec playwright test e2e/x.spec.ts e2e/linkedin.spec.ts</automated>
    <fails_when>non-zero exit, "failed" in the vitest summary, or a failed Playwright test</fails_when>
    <human-check>User reports the run-2 results per check, including the required minimized-X yes/no, and confirms the saved lists are unchanged.</human-check>
  </verify>
  <acceptance_criteria>
    - every row of the 04-SPIKE.md "Run 2 live check" table has a result; the "Minimized (X)" row is yes or no, never skip
    - CAPTURE_WINDOW_MINIMIZABLE.x in src/sync/status.ts is true exactly when the "Minimized (X)" row is yes
    - grep -cE "export const X_PAGING[^=]*= *'(scroll-last|newest-only)'" src/sync/registry.ts returns 1, and 'scroll-last' pairs with "const EXPECT_X_PAGING = true" in e2e/x.spec.ts while 'newest-only' pairs with false
    - every open issue in 04-SPIKE.md names its platform
    - test -z "$(git ls-files -- spike spikes)" succeeds
  </acceptance_criteria>
  <done>The user's live results are recorded, the X paging and window-note switches match them, and every unconfirmed item is an open issue.</done>
</task>

</tasks>

## Artifacts this phase produces
- Five-statement LinkedIn notice in `src/components/linkedin-consent-dialog.tsx`
- `.planning/PRIVACY-NOTES.md` (per-platform page interactions, input for Phase 7 LNCH-03)
- UI-SPEC addendum "Addendum: 04-11 replan (2026-11-15)", with copy and supersessions
- `04-SPIKE.md` (one verdict per S1-S3, A1-A14 statuses with A3 unverified, YouTube continuation: post, known limits, open issues, run-2 live results)
- Final values of `X_PAGING`, `CAPTURE_WINDOW_MINIMIZABLE`, `IMPORT_MINUTES_PER_100` and `EXPECT_X_PAGING`

<threat_model>
## Trust Boundaries
| Boundary | Description |
|----------|-------------|
| user's live run → repo docs | live results are written into committed planning files |
| user's accounts → live check | the check runs the shipped walk on the user's real X and LinkedIn accounts |

## STRIDE Threat Register
| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-04-41 | Information disclosure (personal data in committed docs) | 04-SPIKE.md, PRIVACY-NOTES.md | medium | mitigate | Only yes/no values, counts, minutes and selector names are written ("name shown", never the name). No live fixtures. The tracked-paths test and the git ls-files check on the spike directories stay green. |
| T-04-42 | Denial of service (account restriction during the live check) | user's run-2 check | medium | accept | The user's own one-off run on the shipped pacing. LinkedIn runs only after the notice is accepted and may be left out. Every check except minimized X can be skipped and becomes an open issue. |
| T-04-SC | Tampering | npm/pip/cargo installs | high | mitigate | No packages added. Any install requires the package-legitimacy gate and a blocking human checkpoint. |
</threat_model>

<verification>
- pnpm check passes.
- DIGGIT_PHASE_BASE=2d16c62 pnpm exec vitest run tests/reddit-untouched.test.ts passes.
- pnpm build:e2e && pnpm exec playwright test e2e/x.spec.ts e2e/linkedin.spec.ts e2e/youtube.spec.ts passes.
- 04-SPIKE.md passes the verdict count (3) and the A1-A14 status count (14).
</verification>

<success_criteria>
- The LinkedIn notice and the privacy notes state the one click.
- Every 04-11 string and supersession is in the UI-SPEC.
- 04-SPIKE.md carries the verdicts, A1-A14 statuses, the known X limit and the open issues.
- The user's live check is recorded and the switches match it.
</success_criteria>

<output>
Create `.planning/phases/04-youtube-x-and-linkedin/04-11e-SUMMARY.md` when done
</output>

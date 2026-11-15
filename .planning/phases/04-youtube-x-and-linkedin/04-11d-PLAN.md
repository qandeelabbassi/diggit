---
phase: 04-youtube-x-and-linkedin
plan: 11d
type: execute
wave: 10
depends_on: ["04-11c"]
files_modified:
  - src/connectors/x/index.ts
  - src/connectors/linkedin/index.ts
  - src/connectors/youtube/index.ts
  - src/sync/capture-session.ts
  - e2e/fake-x-server.ts
  - e2e/x.spec.ts
  - tests/x-connector.test.ts
  - tests/linkedin-connector.test.ts
  - tests/youtube-connector.test.ts
  - src/components/linkedin-consent-dialog.tsx
  - e2e/linkedin.spec.ts
  - .planning/PRIVACY-NOTES.md
  - .planning/phases/04-youtube-x-and-linkedin/04-UI-SPEC.md
  - .planning/phases/04-youtube-x-and-linkedin/04-SPIKE.md
  - src/sync/registry.ts
  - src/sync/status.ts
autonomous: false
requirements: [CONN-02, CONN-04, CONN-05]

estimate:
  tokens: 95000
  raw_tokens: 95000
  tasks: 3
  confidence: low

must_haves:
  truths:
    - "The X account line shows the @handle from the side-nav account switcher, else from the profile link (a[data-testid=\"AppTabBar_Profile_Link\"]); reserved routes and invalid handles fall back to 'X account'; the capture window is 600px wide so X renders its side navigation"
    - "The LinkedIn and YouTube account readers try more sources (LinkedIn: the photo inside the Me menu; YouTube: the playlist sidebar's video owner); a name that cannot be read keeps the 'LinkedIn account' / 'YouTube account' fallback and is listed as an open issue in 04-SPIKE.md"
    - "The LinkedIn consent notice states the one page interaction, in this order: terms, restriction risk, reads only saved posts slowly when you ask, 'It reads them in a small LinkedIn window, where it clicks only the \"Show more results\" button to load more.', turn it off any time; .planning/PRIVACY-NOTES.md states the same click and every other page interaction per platform"
    - "04-SPIKE.md records a verdict and open issues per platform; YOUTUBE_CONTINUATION stays 'post' and the continuation is an open issue (A3 unconfirmed); its Known limits say an automatic X run sees at most 20 new bookmarks and more than 20 saved between automatic runs are picked up on the next Sync now"
    - "The 04-11 plan set ends with the user's own Chrome check of X paging past the first batch at x.com/i/history, the LinkedIn 'Show more results' loop to the end, the partial-import note on stall, the interrupted-import resume, minimized-window behaviour and account names; the results are in 04-SPIKE.md and X_PAGING, CAPTURE_WINDOW_MINIMIZABLE and IMPORT_MINUTES_PER_100 match them"
  artifacts:
    - path: .planning/phases/04-youtube-x-and-linkedin/04-SPIKE.md
      provides: "per-platform verdicts, X mode table, assumptions, known limits, open issues, run-2 live check results"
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
    - from: src/connectors/x/index.ts xAccountExtract
      to: src/sync/capture-session.ts account read in open()
      via: "executeScript ISOLATED within ACCOUNT_WAIT_CAP_MS, validated by HANDLE_READ"
      pattern: "AppTabBar_Profile_Link"
  prohibitions:
    - "Never write to any platform"
    - "Never forge X headers or call X's Bookmarks endpoint directly"
    - "Only the single \"Show more results\" button may be clicked on LinkedIn"
    - "No edits under src/connectors/reddit/"
    - "Raw recordings never committed"
    - "No off-system styling (shadcn tokens only)"
---

<objective>
Finish the 04-11 work.
- Account names: fix the readers where the page allows it, and widen the capture window so X shows its side navigation.
- State LinkedIn's one page interaction in the consent notice and in new privacy notes.
- Record every new string in a UI-SPEC addendum.
- Write 04-SPIKE.md, with verdicts, known limits and open issues.
- End with the user checking the new paging, notes and resume behaviour in their own Chrome. The results set the X paging fallback and the window-note wording.

Purpose: CONN-02, CONN-04 and CONN-05 on real accounts. This implements user replan item 5 (keep the original 04-11 work: 04-SPIKE.md, YOUTUBE_CONTINUATION stays 'post' as an open issue, account-name fallbacks), the item 2 consent and privacy statement, the item 4 known limit, and the End checkpoint. The live-fixture tasks are dropped by user decision (2026-11-15). Paging logic is proven by fakes, fixture DOM pages and the fake servers in 04-11a to 04-11c.
Scope note: 16 files is an upper bound. Task 3's resume step changes at most three one-line constants (X_PAGING, CAPTURE_WINDOW_MINIMIZABLE, IMPORT_MINUTES_PER_100) plus EXPECT_X_PAGING, and only when the live results call for it.
Output: account readers, the five-statement consent notice, PRIVACY-NOTES.md, the UI-SPEC addendum, 04-SPIKE.md, and the user-run live check with its results applied.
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
  <name>Task 1 (tracer): account names on X, LinkedIn and YouTube, with X's handle read end to end from the profile link</name>
  <files>src/connectors/x/index.ts, src/connectors/linkedin/index.ts, src/connectors/youtube/index.ts, src/sync/capture-session.ts, e2e/fake-x-server.ts, e2e/x.spec.ts, tests/x-connector.test.ts, tests/linkedin-connector.test.ts, tests/youtube-connector.test.ts</files>
  <read_first>.planning/phases/04-youtube-x-and-linkedin/04-10-SPIKE-RESULTS.md (account lines for S1, S2, S3; initialDataKeys), src/connectors/x/index.ts (xAccountExtract, HANDLE_READ, FALLBACK_ACCOUNT), src/connectors/linkedin/index.ts (linkedinAccountExtract, NAME_READ), src/connectors/youtube/index.ts (account from header ownerText), src/connectors/youtube/schema.ts (findText), src/sync/capture-session.ts (WINDOW_SIZE, ACCOUNT_WAIT_CAP_MS, the account read in open()), e2e/fake-x-server.ts (page markup), e2e/x.spec.ts</read_first>
  <action>x/index.ts, xAccountExtract (stays self-contained):
- Keep the SideNav_AccountSwitcher_Button read first.
- If that finds no handle, read the href of a[data-testid="AppTabBar_Profile_Link"] and take its first path segment.
- Reject the reserved routes home, explore, notifications, messages, i, settings, search, compose, bookmarks and history, and anything outside 1-15 characters of [A-Za-z0-9_]. Otherwise return it with a leading @.
- The connector's HANDLE_READ check stays the final gate, and a failed read stays 'X account'.

capture-session.ts:
- WINDOW_SIZE width becomes 600 (height 720). Below 500px X serves its narrow layout without side navigation, and the 04-10 S2 run read the handle only 1 of 4 times at 480px.
- ACCOUNT_WAIT_CAP_MS becomes 6_000. The read still exits as soon as a name is found.

linkedin/index.ts, linkedinAccountExtract: after the two existing selectors, also try the alt of any img inside .global-nav__me. Same trimming. NAME_READ stays the gate.

youtube/index.ts:
- When header ownerText is empty, find the first videoOwnerRenderer under initialData.sidebar (S1's initialDataKeys include sidebar; the Watch Later and Liked sidebars name the playlist owner, the signed-in user) and use findText on its title.
- Trim the result. Accept 1-100 characters with no control or format characters, otherwise 'YouTube account'.

fake-x-server.ts: add an accountNav option: 'profile-link' (default; renders a[data-testid="AppTabBar_Profile_Link"] with href /diggit_fake), 'switcher' (renders the SideNav switcher with @diggit_fake) or 'none'.

x.spec.ts: add 'the X row shows the @handle read from the profile link'.
- Default fake: the row contains "@diggit_fake".
- accountNav 'none': the row contains "X account".

Tests:
- x-connector: the switcher wins, the profile-link fallback works, /home and /i are rejected, and a 16-character handle is rejected.
- linkedin-connector: the new candidate is read, and a control-character name falls back.
- youtube-connector: the header wins, the sidebar videoOwnerRenderer fallback works (synthetic initialData built in the test, no live data), and an empty or overlong name falls back.</action>
  <verify>
    <automated>pnpm exec vitest run tests/x-connector.test.ts tests/linkedin-connector.test.ts tests/youtube-connector.test.ts && pnpm check && pnpm build:e2e && pnpm exec playwright test e2e/x.spec.ts</automated>
    <fails_when>non-zero exit, "failed" in the vitest summary, or a failed Playwright test</fails_when>
  </verify>
  <acceptance_criteria>
    - grep -c "AppTabBar_Profile_Link" src/connectors/x/index.ts returns >= 1 and grep -c "AppTabBar_Profile_Link" e2e/fake-x-server.ts returns >= 1 (baseline at HEAD: 0 each)
    - grep -c "videoOwnerRenderer" src/connectors/youtube/index.ts returns >= 1 (baseline 0)
    - grep -c "width: 600" src/sync/capture-session.ts returns 1 (baseline 0)
    - grep -c "@diggit_fake" e2e/x.spec.ts returns >= 1 (baseline 0)
    - pnpm exec playwright test e2e/x.spec.ts passes
  </acceptance_criteria>
  <done>The X row shows the real @handle from the fake page through the new fallback, and each platform reads its account name from every source the page offers. A failed read stays on the fixed fallback label.</done>
</task>

<task type="auto">
  <name>Task 2: LinkedIn notice and privacy notes name the one click; UI-SPEC addendum for all 04-11 copy; 04-SPIKE.md with verdicts, known limits and open issues</name>
  <files>src/components/linkedin-consent-dialog.tsx, e2e/linkedin.spec.ts, .planning/PRIVACY-NOTES.md, .planning/phases/04-youtube-x-and-linkedin/04-UI-SPEC.md, .planning/phases/04-youtube-x-and-linkedin/04-SPIKE.md</files>
  <read_first>src/components/linkedin-consent-dialog.tsx (LINKEDIN_NOTICE), e2e/linkedin.spec.ts (the toHaveText list of the notice statements near lines 113-119), .planning/phases/04-youtube-x-and-linkedin/04-UI-SPEC.md (LinkedIn consent dialog table, line 162, Words never used, Enforcement), .planning/phases/04-youtube-x-and-linkedin/04-10-SPIKE-RESULTS.md, .planning/phases/04-youtube-x-and-linkedin/04-RESEARCH.md (Assumptions Log A1-A14 only), .planning/phases/02-reddit-sync-end-to-end/02-SPIKE.md (format), .planning/phases/04-youtube-x-and-linkedin/04-11a-SUMMARY.md, 04-11b-SUMMARY.md, 04-11c-SUMMARY.md, src/sync/status.ts (the copy added in 04-11a to 04-11c)</read_first>
  <action>linkedin-consent-dialog.tsx: insert a new fourth statement into LINKEDIN_NOTICE: It reads them in a small LinkedIn window, where it clicks only the "Show more results" button to load more. It goes after "Diggit only reads your saved posts, slowly, when you ask." and before "You can turn it off any time.", making five statements in that fixed order. Nothing else in the dialog changes. The 04-09 word-list grep on this file must stay at 0, so add no new wording beyond this sentence (comments included).

linkedin.spec.ts: the notice assertion lists the five statements in order.

Create .planning/PRIVACY-NOTES.md, the input for the Phase 7 privacy policy and listing (LNCH-03).
- Principles: all data on-device in IndexedDB, no Diggit servers, accounts, analytics or tracking, read-only against every platform.
- Then one section per platform covering what is read, when, and every page interaction:
  - Reddit: reads saved items from its JSON listing with the existing login.
  - YouTube: an inactive tab on youtube.com, the page's own data, and one read-only browse continuation request per list page.
  - X: automatic runs read the newest page in an inactive tab without scrolling. Sync now opens a small window and scrolls the last loaded post into view so X's page loads the next page. Diggit never sends its own request to X.
  - LinkedIn: off by default, turned on only after the notice. Runs only on Sync now, in a small window, where it clicks only the "Show more results" button and reads the post cards. No response hook on LinkedIn, and messaging traffic is ignored.
- Close with what leaves the device: nothing.

04-UI-SPEC.md: append a section "Addendum: 04-11 replan (2026-11-15)" with a copy table covering:
- the stalled walk note ("Imported your newest {N items}; {Platform} didn't load more")
- both window-closed variants
- the four window-note variants and the minutes-phrase rule (CAPTURE_WINDOW_MINIMIZABLE switch)
- the X newest-only connectNote and syncedNote
- the LinkedIn hitCapNote
- the consent statement list in its new five-item order
Below the table:
- A Superseded line: the line-162 rule (a capture stall after a response shows the network sentence) is replaced by the partial-import walk note with no strike, by user decision 2026-11-15.
- An Enforcement line: the 04-12 kitchen sink adds the walk notes, the window note in the chosen wording and the five-statement notice.

Create 04-SPIKE.md, modelled on 02-SPIKE.md:
- Headings S1, S2 and S3, each with a verdict: works / works with changes / open issue.
- The X mode table copied from 04-10-SPIKE-RESULTS.md.
- A1-A14 from the RESEARCH Assumptions Log, each confirmed, refuted or unverified, using the 04-10 results.
- Under S1 the line "YouTube continuation: post", with A2 confirmed and A3 unverified (both lists were too short for a continuation).
- An "Account name:" line for X, LinkedIn and YouTube (pending the run-2 check).
- A "Known limits" section:
  - An automatic X run sees at most 20 new bookmarks. More than 20 saved between automatic runs are picked up on the next Sync now (the 04-11b overflow rule forces that Sync now to walk the full list).
  - LinkedIn reads up to 5,000 saved posts.
  - LinkedIn is manual-only.
- An "Open Issues" list:
  - YouTube continuation (A3) unconfirmed on a real long list
  - X end-of-list signal not yet observed live
  - LinkedIn URN date unconfirmed against a post's shown date
  - LinkedIn end-marker and empty-state selectors unconfirmed
  - account names pending run 2
  - no live fixtures committed (dropped by user decision 2026-11-15; paging is covered by fakes)
- A "Run 2 live check" section holding the step list from Task 3's how-to-verify and an empty results table, with one row per check and columns result and note.
Record only yes/no values, counts, minutes and selector names. Never names, handles, post text or URLs of the user's items.</action>
  <verify>
    <automated>pnpm check && pnpm build:e2e && pnpm exec playwright test e2e/linkedin.spec.ts</automated>
    <fails_when>non-zero exit, "failed" in the vitest summary, or a failed Playwright test</fails_when>
  </verify>
  <acceptance_criteria>
    - grep -c "Show more results" src/components/linkedin-consent-dialog.tsx returns 1 (baseline at HEAD: 0)
    - grep -ciE "safe|anonymous|undetectable|protected" src/components/linkedin-consent-dialog.tsx returns 0 (unfiltered on purpose, as in 04-09; 0 at HEAD)
    - grep -c "Show more results" e2e/linkedin.spec.ts returns >= 1 (baseline 0)
    - test -f .planning/PRIVACY-NOTES.md and grep -c "Show more results" .planning/PRIVACY-NOTES.md returns >= 1 (file absent at HEAD)
    - grep -c "Addendum: 04-11 replan" .planning/phases/04-youtube-x-and-linkedin/04-UI-SPEC.md returns 1 (baseline 0)
    - test -f .planning/phases/04-youtube-x-and-linkedin/04-SPIKE.md, and it contains "S1", "S2", "S3", "Known limits", "Open Issues", "at most 20 new bookmarks", "YouTube continuation: post", "Account name:" and "Run 2 live check"
    - grep -cE "export const YOUTUBE_CONTINUATION[^=]*= *'post'" src/sync/transport-youtube.ts returns 1 (unchanged invariant)
    - test -z "$(git ls-files -- spike spikes)" succeeds
    - pnpm exec playwright test e2e/linkedin.spec.ts passes
  </acceptance_criteria>
  <done>The LinkedIn notice and the privacy notes name the one click Diggit makes. Every new string is in the UI-SPEC. 04-SPIKE.md holds the verdicts, the known X limit and the open issues, and is ready for the live results.</done>
</task>

<task type="checkpoint:human-verify" gate="blocking">
  <name>Task 3: user checks X paging, the LinkedIn loop, stall and resume notes, minimized windows and account names in their own Chrome</name>
  <what-built>X Sync now that scrolls the last post into view (also under x.com/i/history). The LinkedIn "Show more results" loop. Partial-import and window-closed notes. The walk order (automatic newest-page reads; Sync now full walk until the first import completes, then stop at the first known item). The window-note switch with an estimated time. Account readers. The five-statement LinkedIn notice. The "Run 2 live check" list in 04-SPIKE.md.</what-built>
  <how-to-verify>Follow "Run 2 live check" in .planning/phases/04-youtube-x-and-linkedin/04-SPIKE.md. The executor does not drive a browser and does not touch real platforms.
1. In the main checkout (after this plan's commits are merged), run pnpm exec wxt build --mode spike. Remove any earlier Diggit from chrome://extensions, then Load unpacked from .output/chrome-mv3-spike.
2. X: Connect X, or Sync now. A small window opens on x.com and lands on History → Bookmarks. Confirm the count passes 20 and keeps rising to the end, and note the minutes for the first 100. At the end the row shows Synced with no "window was closed" or "didn't load more" note. Note the account line (@handle shown, or "X account").
3. Minimized: during a running import, minimize the small window for 60 s. Does the count keep rising? Check this for X and for LinkedIn.
4. Interrupted import: in the spike build only, Disconnect X with delete ticked, then Connect again. Close the small window at about 50. The row shows "Imported 50 items; the window was closed. Sync now to continue". In the service worker console run: await diggitTestHooks.ageSync('x', 26 * 60_000); await diggitTestHooks.fireAlarm('diggit-resume'). No window opens and the note stays. Then press Sync now. The count moves quickly past the known items, continues to the end, and the note clears. Press Sync now once more; it finishes almost at once (it stops at the first known bookmark).
5. Stall note (optional): during an X Sync now, after the first batch, open DevTools on the small window, set Network to Offline, and wait about 30 s. The row shows "Imported your newest N items; X didn't load more", not "couldn't reach X". Set Network back to Online.
6. LinkedIn: press Turn on…. The notice shows five statements; accept it. The window clicks "Show more results" until the button is gone. Compare the count with LinkedIn's saved-posts list. Note the minutes per 100 and the account line.
7. YouTube: press Sync now and note the account line.
8. Confirm that your X bookmarks, LinkedIn saved posts and YouTube lists are unchanged before and after.</how-to-verify>
  <resume-signal>Reply with one line per check: X paging past 20 (yes/no, count reached), X end of list reached (yes/no), LinkedIn loop to end (yes/no, count vs LinkedIn), stall note (seen/skipped), interrupted resume (yes/no), minimized keeps going (X yes/no, LinkedIn yes/no), account lines (X/LinkedIn/YouTube: name shown or fallback), minutes per 100 (X, LinkedIn), saved lists unchanged (yes/no). Use "skip" for any check you do not run; a skipped or failed check becomes an open issue, never a blocker.</resume-signal>
  <files>.planning/phases/04-youtube-x-and-linkedin/04-SPIKE.md, src/sync/registry.ts, src/sync/status.ts, e2e/x.spec.ts</files>
  <action>Present the steps and wait for the resume signal. Do not run a headed browser or contact a real platform.

On resume, fill the "Run 2 live check" results table in 04-SPIKE.md with the user's answers. Write "name shown" or "fallback", never the name or handle. Then update the S2/S3 verdicts, the "Account name:" lines and the Open Issues: confirmed items leave the list, skipped or failed items stay with the reason.

Apply the results:
- X paging past 20 is yes: X_PAGING stays 'scroll-last' and EXPECT_X_PAGING stays true.
- X paging is no: set X_PAGING to 'newest-only' in src/sync/registry.ts and EXPECT_X_PAGING to false in e2e/x.spec.ts. Add to Known limits "X imports only its newest page on every sync".
- For each of x and linkedin, set CAPTURE_WINDOW_MINIMIZABLE in src/sync/status.ts to true only when the user saw the count keep rising while minimized; otherwise leave it false.
- Set IMPORT_MINUTES_PER_100 to the measured minutes, rounded up with a minimum of 1. Keep the planned values for a skipped measurement.

Then run the verify command.</action>
  <verify>
    <automated>pnpm exec vitest run tests/status.test.ts tests/capture-walk.test.ts && pnpm check && pnpm build:e2e && pnpm exec playwright test e2e/x.spec.ts e2e/linkedin.spec.ts</automated>
    <fails_when>non-zero exit, "failed" in the vitest summary, or a failed Playwright test</fails_when>
    <human-check>User reports the run-2 results per check and confirms the saved lists are unchanged.</human-check>
  </verify>
  <acceptance_criteria>
    - 04-SPIKE.md "Run 2 live check" table has a result (yes, no or skip) in every row
    - grep -cE "export const X_PAGING[^=]*= *'(scroll-last|newest-only)'" src/sync/registry.ts returns 1, and 'scroll-last' pairs with "const EXPECT_X_PAGING = true" in e2e/x.spec.ts while 'newest-only' pairs with false
    - every open issue in 04-SPIKE.md names its platform
    - test -z "$(git ls-files -- spike spikes)" succeeds
  </acceptance_criteria>
  <done>The user's live results are recorded, the X paging and window-note switches match them, and every unconfirmed item is an open issue.</done>
</task>

</tasks>

## Artifacts this phase produces
- Account readers: X profile-link fallback, LinkedIn Me-menu photo, YouTube sidebar owner; capture window 600x720, account wait 6 s
- Five-statement LinkedIn notice in `src/components/linkedin-consent-dialog.tsx`
- `.planning/PRIVACY-NOTES.md` (per-platform page interactions, input for Phase 7 LNCH-03)
- UI-SPEC addendum "Addendum: 04-11 replan (2026-11-15)"
- `04-SPIKE.md` (S1-S3 verdicts, X mode table, A1-A14, YouTube continuation: post, known limits, open issues, run-2 live results)
- Final values of `X_PAGING`, `CAPTURE_WINDOW_MINIMIZABLE`, `IMPORT_MINUTES_PER_100` and `EXPECT_X_PAGING`

<threat_model>
## Trust Boundaries
| Boundary | Description |
|----------|-------------|
| platform page DOM → account label | page text becomes a label shown in the extension UI |
| user's live run → repo docs | live results are written into committed planning files |

## STRIDE Threat Register
| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-04-40 | Tampering (hostile account label) | xAccountExtract, linkedinAccountExtract, YouTube account | low | mitigate | HANDLE_READ (X), NAME_READ (LinkedIn) and a 1-100 character, no-control-character rule (YouTube). Reserved X routes are rejected. Labels render as React text only. |
| T-04-41 | Information disclosure (personal data in committed docs) | 04-SPIKE.md, PRIVACY-NOTES.md | medium | mitigate | Only yes/no values, counts, minutes and selector names are written ("name shown", never the name). No live fixtures. The tracked-paths test and the git ls-files check on the spike directories stay green. |
| T-04-42 | Denial of service (account restriction during the live check) | user's run-2 check | medium | accept | The user's own one-off run on the shipped pacing. LinkedIn runs only after the notice is accepted. Every check can be skipped and becomes an open issue. |
| T-04-SC | Tampering | npm/pip/cargo installs | high | mitigate | No packages added. Any install requires the package-legitimacy gate and a blocking human checkpoint. |
</threat_model>

<verification>
- pnpm check passes.
- DIGGIT_PHASE_BASE=2d16c62 pnpm exec vitest run tests/reddit-untouched.test.ts passes.
- pnpm build:e2e && pnpm exec playwright test e2e/x.spec.ts e2e/linkedin.spec.ts e2e/youtube.spec.ts passes.
- 04-SPIKE.md records a verdict for S1, S2 and S3 and the run-2 results.
</verification>

<success_criteria>
- Account names are read wherever the page offers them, or listed as open issues.
- The LinkedIn notice and the privacy notes state the one click.
- 04-SPIKE.md carries the verdicts, the known X limit and the open issues.
- The user's live check is recorded and the switches match it.
</success_criteria>

<output>
Create `.planning/phases/04-youtube-x-and-linkedin/04-11d-SUMMARY.md` when done
</output>

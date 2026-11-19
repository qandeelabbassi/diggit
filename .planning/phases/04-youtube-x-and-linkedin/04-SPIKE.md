# Phase 4 Live Spike: Outcome

Recorded 2026-11-16 from the 04-10 live spike (user-run, 2026-11-14, spike build) and the 04-11 replan. Run 2 (the 04-11e live check in the user's own Chrome) fills the last table; until then every live-only item is open. Raw recordings were not saved; no real name, handle, post text or URL of the user's items is in this repo, and no live fixture is committed (dropped by user decision 2026-11-15; paging is covered by the fakes and fixture DOM pages in 04-11a to 04-11c). Only yes/no values, counts, minutes and selector names are recorded here.

Source: `04-10-SPIKE-RESULTS.md`.

## S1 YouTube

**Verdict:** open issue

The first page of both lists works from an inactive tab (Watch Later 4 items, Liked empty, status 200, no redirect, signed in). Deep lists are not exercised.

YouTube continuation: post

Reason: A2 is confirmed (SAPISID readable). A3 is unverified, not refuted: both lists were too short to produce a continuation token, so the POST was never exercised. The 04-CONTEXT revision-3 rule switches `YOUTUBE_CONTINUATION` to 'off' only when S1 refutes A2 or A3, so 'post' stays and the continuation is an open issue.

Account name: YouTube, pending run 2 (the row fell back to "YouTube account" in 04-10; 04-11d added the sidebar owner source).

## S2 X

**Verdict:** open issue

X shows its bookmarks under History, then Bookmarks. Every mode read the first response (20 bookmarks, about 2.5 to 3.6 s) and none paginated: X never requested page 2 from a one-viewport scroll or from a hidden tab. 04-11a replaced the scroll with scrolling the last loaded post into view, proven against the fake page only; whether real X pages on that scroll is the run 2 check. Diggit never sends the Bookmarks request itself (it needs x-client-transaction-id).

| mode | pageState | firstResponseMs | paginates | steps | account.readable |
|---|---|---|---|---|---|
| hidden-first | hasFocus false, hidden | 2829 | null (no scroll) | n/a | false |
| hidden-scroll | hasFocus false, hidden | 3634 | false | 5 steps, grew false, about 10.4 s each, total 1 | false |
| hidden-scroll-synthetic | hasFocus false, hidden | 2507 | false | 5 steps, grew false, about 10.1 s each, total 1 | true |
| visible-scroll | hasFocus false, visible | 2533 | false | 5 steps, grew false, about 10.2 s each, total 1 | false |

Common to every mode: signed in, status 200, about 178.8 KB JSON, 20 tweet results, cursor types Top and Bottom (a Bottom cursor exists on page 1, so more bookmarks exist), no errors. End-of-list signal: not observed (never reached). Handle read in 1 of 4 runs.

Account name: X, pending run 2 (the row fell back to "X account" in 04-10; 04-11d added the side-nav profile link source and a 600 px window).

## S3 LinkedIn

**Verdict:** works with changes

The card source works (10 cards per batch, first response about 2.9 s) but scrolling loads nothing: pagination is a "Show more results" button. The captured network responses were messaging traffic, not saved posts, so the json source is not used. The shipped source is the dom reader (`LINKEDIN_SOURCE = 'dom'`) with exactly one click, the "Show more results" button (04-11c), and the hook ignores messaging paths. The stall after the first batch in 04-10 read as "couldn't reach LinkedIn"; it is now a partial import with its own note.

Account name: LinkedIn, pending run 2 (the row fell back to "LinkedIn account" in 04-10; 04-11d added the Me-menu image alt source).

## Assumptions

| ID | Assumption | Status | Evidence |
|----|------------|--------|----------|
| A1 | X Bookmarks responses hold about 20 tweets | confirmed | 04-10: 20 tweet results on every first response |
| A2 | SAPISID and __Secure-3PAPISID are readable through document.cookie | confirmed | 04-10: sapisidReadable true, secure3papisidReadable true |
| A3 | YouTube browse continuation needs the SAPISIDHASH Authorization header from the page origin | unverified | 04-10: both lists too short for a continuation token, POST never exercised; not refuted |
| A4 | hl=en makes YouTube relative-date text English without changing the language preference | unverified | Not observed; the first page held 4 items and the date text was not recorded |
| A5 | LinkedIn activity URN id shifted right by 22 bits equals epoch ms | unverified | 04-10: first card date read 2026-11-13 but the user has not compared it with the date LinkedIn shows |
| A6 | A consent interstitial can appear on youtube.com for fresh EU sessions | unverified | 04-10: consentRedirect false on the user's session; the interstitial itself was not seen |
| A7 | Watch Later holds at most 5,000 items | unverified | Only 4 items in the user's Watch Later; the cap was not reached |
| A8 | Logged-out x.com/i/bookmarks lands on a login flow | unverified | 04-10 ran signed in (loggedOut false); the logged-out path is covered by the fake only |
| A9 | X returns x-rate-limit-reset and the hook can read response headers | unverified | Not recorded in 04-10 |
| A10 | LinkedIn can detect patched XMLHttpRequest or fetch | unverified | Not testable from the spike; mitigated by shipping the dom source with no response hook |
| A11 | X's web client issues its GraphQL calls via XHR | unverified | The hook (which covers XHR and fetch) captured the Bookmarks response; which transport X used was not recorded |
| A12 | Opening x.com covers bookmarks for users whose cookies were set on twitter.com | unverified | Resolved by user decision 2026-11-12 (x.com only, no twitter.com permission); not tested live |
| A13 | Dynamically registered file content scripts need no web_accessible_resources | confirmed | 04-10: the hook captured on real x.com and linkedin.com; assert-build forbids web_accessible_resources and passes |
| A14 | Hidden-tab pagination on x.com and linkedin.com stalls like the local test page | confirmed | 04-10: hidden-scroll never paginated (grew false, total 1); the visible one-viewport scroll stalled too, which 04-11a and 04-11c replace |

## Known limits

- An automatic X run sees at most 20 new bookmarks. More than 20 saved between automatic runs are picked up on the next Sync now (the 04-11b overflow rule makes that Sync now a full walk).
- LinkedIn reads up to 5,000 saved posts.
- LinkedIn is manual-only: it never runs on the alarm and Sync all skips it.

## Open Issues

- YouTube: continuation (A3) unconfirmed on a real long list; `YOUTUBE_CONTINUATION` stays 'post'.
- X: end-of-list signal not yet observed live.
- X: paging past the first 20 bookmarks by scrolling the last post into view is unconfirmed on the real page (run 2).
- LinkedIn: URN date unconfirmed against a post's shown date (A5).
- LinkedIn: end-marker and empty-state selectors unconfirmed; the end is read as the button staying gone for 5 s.
- LinkedIn: the real "Show more results" markup and batch pacing are unconfirmed (run 2).
- X, LinkedIn and YouTube: account names pending run 2.
- All platforms: no live fixtures committed (dropped by user decision 2026-11-15; paging is covered by fakes).
- X: a long Sync now import fails part-way with "Diggit couldn't reach X" and the window closes (run 2, 2026-11-19; it pages fine at first). Likely cause: the X read throws `network` on the first failed page read (`drain` in `src/sync/capture-session.ts`), while LinkedIn's `readDom` treats a failed read as "nothing yet" and lets the stall timer decide. The user saw it more often after the small window changed state ("converted to popup"); not confirmed as the trigger. The internal reason is not recorded, so which of `capture-script-failed` / `capture-load-timeout` fired is unverified. Fix: retry a failed read like `readDom`, record the reason code, and make the error row say Sync now continues the full import (an automatic retry reads only the newest 20).

## Run 2 live check

The user runs these steps in their own Chrome; the executor does not drive a browser and does not touch real platforms. Every check except "Minimized (X)" may be skipped; a skipped or failed check stays an open issue.

1. Build and load. In the main checkout, after the 04-11 commits are merged, run `pnpm exec wxt build --mode spike`. Remove any earlier Diggit from chrome://extensions, then choose Load unpacked and pick `.output/chrome-mv3-spike`.
2. X import. Connect X, or press Sync now. A small window opens on x.com and lands on History, then Bookmarks. Confirm the count passes 20 and keeps rising to the end. Note the minutes for the first 100. At the end the row shows Synced, with no "window was closed" or "didn't load more" note. Note the account line (handle shown, or "X account").
3. Minimized (required for X). During a running X import, minimize the small window for 60 s. Does the count keep rising? Answer yes or no; this decides the window wording. For LinkedIn, do the same during step 6; if LinkedIn stays off, its wording stays "keep it open", which is correct either way.
4. Interrupted import (spike build only). Disconnect X with delete ticked, then Connect again. Close the small window at about 50 items. The row shows "Imported 50 items; the window was closed. Sync now to continue". In the service worker console run `await diggitTestHooks.ageSync('x', 26 * 60_000); await diggitTestHooks.fireAlarm('diggit-resume')`: no window opens and the note stays. Press Sync now: the count moves quickly past the known items, continues to the end, and the note clears. Press Sync now once more: it finishes almost at once, because it stops at the first known bookmark.
5. Stall note (optional). During an X Sync now, after the first batch, open DevTools on the small window, set Network to Offline and wait about 30 s. The row shows "Imported your newest N items; X didn't load more", not "couldn't reach X". Set Network back to Online.
6. LinkedIn. Press Turn on…. The notice shows five statements; accept it. The window clicks "Show more results" until the button is gone. Compare the count with LinkedIn's saved-posts list. Note the minutes per 100 and the account line.
7. YouTube. Press Sync now and note the account line.
8. Confirm that your X bookmarks, LinkedIn saved posts and YouTube lists are unchanged before and after.

Results (yes/no, counts, minutes and "name shown" or "fallback" only; never names, handles, post text or URLs):

| Check | Result | Note |
|-------|--------|------|
| X paging past 20 | pending | |
| X end of list | pending | |
| LinkedIn loop to end | pending | |
| Stall note | pending | |
| Interrupted resume | pending | |
| Minimized (X) | pending | required: yes or no |
| Minimized (LinkedIn) | pending | |
| Account X | pending | |
| Account LinkedIn | pending | |
| Account YouTube | pending | |
| Minutes per 100 (X) | pending | |
| Minutes per 100 (LinkedIn) | pending | |
| Saved lists unchanged | pending | |

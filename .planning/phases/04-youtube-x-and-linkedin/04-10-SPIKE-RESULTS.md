# 04-10 Spike results (user-run, 2026-11-14)

Recorded by the orchestrator from the user's own Chrome (spike build `.output/chrome-mv3-spike`). Raw recordings were NOT saved to `spike/raw/` (optional step skipped). Values below are the probe outputs the user pasted, trimmed of nothing that matters for 04-11.

## Saved lists unchanged before and after
User confirmed: **yes, all unchanged** (Watch Later, Liked, X bookmarks, LinkedIn saved posts).

## Real Connect flow (before the probes, via the Platforms sheet)
- Reddit: synced 273 items (baseline).
- YouTube: connected, synced 4 items, "Lists: Watch Later", account label fell back to "YouTube account".
- X: opened a small window on `x.com/i/history` (bookmarks now live under a "History" page with a Bookmarks tab), imported 20 items, then row showed "Diggit couldn't reach X. Check your internet connection." (capture-stalled mapped to `network` — misleading copy). Account label "X account".
- LinkedIn: opened a small window on `linkedin.com/my-items/saved-posts`, imported 10 items, page scrolled to footer, then "Diggit couldn't reach LinkedIn. Check your internet connection." Account label "LinkedIn account".
- User: "both linkedin and x failed after first batch".

## S1 YouTube — works (first page); A3 unconfirmed
- A2: tabStayedOnOrigin true, host www.youtube.com, consentRedirect false, **sapisidReadable true**, secure3papisidReadable true, cookieCount 7.
- WL first: status 200, not redirected, loggedIn true, delegatedSession false, entryCount 4, entryKinds [playlistVideoRenderer], hasContinuation false.
- LL first: status 200, not redirected, loggedIn true, entryCount 0, entryKinds [], hasContinuation false (Liked is empty or hidden; no error).
- initialDataKeys: contents, header, metadata, microformat, responseContext, sidebar, topbar, trackingParams.
- **A3: wl and ll both "no continuation token on the first page"** — continuation POST NOT exercised (lists too short). Stays an open issue.

## S2 X — first page only; no mode paginates
Every mode: loggedOut false, first response seen (2.5–3.6 s), status 200, ~178.8 KB JSON, topLevelKeys [data], tweetResults 20, cursorTypes [Top, Bottom], errorCount 0, path `/i/api/graphql/<queryId>/Bookmarks`.

| mode | pageState | firstResponseMs | paginates | steps | account.readable |
|---|---|---|---|---|---|
| hidden-first | hasFocus false, hidden | 2829 | null (no scroll) | — | false |
| hidden-scroll | hasFocus false, hidden | 3634 | false | 5 steps, grew false, ~10.4 s each, total 1 | false |
| hidden-scroll-synthetic | hasFocus false, hidden | 2507 | false | 5 steps, grew false, ~10.1 s each, total 1 | **true** |
| visible-scroll | hasFocus false, **visible** | 2533 | false | 5 steps, grew false, ~10.2 s each, total 1 | false |

- A Bottom cursor exists on page 1, so more bookmarks exist; X never requested page 2 in any mode (no focused window was tested — visible-scroll still reported hasFocus false).
- Handle read 1 of 4 runs (`SideNav_AccountSwitcher_Button` works but unreliably in the small window).
- End-of-list signal: not observed (never reached).
- Diggit must not issue the Bookmarks request itself (needs x-client-transaction-id).

## S3 LinkedIn — card source works; pagination is a "Show more results" button
- mode saved-posts, loggedOut false, pageState hasFocus false / visible, account.readable **false**, firstResponseMs 2944.
- Steps: step1 grew true (total 1, cards 10), step2 grew true (total 2, cards 10), steps 3–5 grew false (~10.2 s each, total 2, cards 10). endMarker false and emptyState false on every step.
- `grew` came from captured responses only; **card count stayed at 10** — scrolling loads nothing.
- Captured responses (2): both `/voyager/api/voyagerMessagingGraphQL/graphql`, 200, JSON, elementCount 0 — **messaging traffic, not saved posts**. The json source is not usable as captured; the hook should ignore messaging paths.
- **User observed: LinkedIn shows a "Load more" / "Show more results" button** — pagination needs a button click, not scroll.
- firstCardUrnDate: 2026-11-13T14:54:39.184Z (user has not yet confirmed it matches the date shown on the post — record as unconfirmed).
- End-marker / empty-state selectors: unconfirmed (never matched). Probably "button gone" is the end signal.
- probeLinkedInDiagnostics was not run (cards were > 0).

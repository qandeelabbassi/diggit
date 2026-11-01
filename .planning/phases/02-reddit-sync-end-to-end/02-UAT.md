---
status: diagnosed
phase: 02-reddit-sync-end-to-end
source: [02-01-SUMMARY.md, 02-02-SUMMARY.md, 02-03-SUMMARY.md, 02-04-SUMMARY.md, 02-05-SUMMARY.md, 02-06-SUMMARY.md, 02-07-SUMMARY.md, 02-08-SUMMARY.md, 02-09-SUMMARY.md, 02-10-SUMMARY.md, 02-11-SUMMARY.md, 02-12-SUMMARY.md, 02-13-SUMMARY.md]
started: 2026-11-01T17:03:11Z
updated: 2026-11-01T17:26:36Z
---

## Current Test

[testing complete]

## Tests

### 1. Cold Start Smoke Test
expected: A fresh production build is already in `.output/chrome-mv3`. In chrome://extensions remove any old Diggit, then "Load unpacked" from that folder. The extension loads with no errors on its card. Its Details page shows no Reddit site access granted yet. Opening the full page shows the demo library, and a search returns results instantly.
result: pass

### 2. Connect asks for Reddit access only at that moment
expected: While logged in to Reddit, open the Platforms sheet and click Connect on Reddit. Chrome's permission prompt for reddit.com appears now (not before). After you allow it, the row shows u/{your username} and "Syncing…" with a growing count, then "Synced just now · N saved items", and a finish toast appears once.
result: pass

### 3. Saved posts and comments are searchable
expected: Search a distinctive word from one of your saved posts and from one saved comment. Both appear near the top as Reddit rows (u/author, r/subreddit, "Posted …"; the comment reads "Comment on {post title}"). Opening a row goes to that item on Reddit.
result: pass

### 4. Diggit never changes anything on Reddit
expected: Your Reddit saved list (reddit.com/user/{you}/saved) is identical before and after the sync: same items, same order, nothing unsaved, no votes, comments or follows added.
result: pass

### 5. Sync now picks up a new save
expected: Save a new post on Reddit, then press "Sync now" for Reddit (or "Sync all"). Within a few seconds the count goes up by one, the status reads "Synced just now", and the new post is searchable. No duplicates of older items appear.
result: pass

### 6. Logged out shows a plain error and recovers
expected: Log out of Reddit and press Sync now. The Reddit row shows a plain-language logged-out message with a "Log in to Reddit" action and the header shows an attention icon; item count is unchanged. Clicking Log in opens Reddit in a new tab; after you log in and switch back to Diggit, one sync runs and the row returns to "Synced just now". Switching tabs again later does not trigger more syncs.
result: pass

### 7. Offline is reported as a network problem, not a dead end
expected: Turn off Wi-Fi and press Sync now. The row shows a connection-type error (not "Diggit needs an update" or a stopped state), and items stay searchable with the count unchanged. Turn Wi-Fi back on and press Sync now (or wait): it recovers to "Synced just now".
result: pass

### 8. Import resumes after an extension restart
expected: Disconnect Reddit with "delete items" ticked, then Connect again. While it says "Syncing…", click the reload icon on Diggit in chrome://extensions and reopen the full page. Within about a minute the import continues on its own and finishes with the same total as before, with no duplicate rows.
result: pass

### 9. Disconnect keeping data
expected: Click "Disconnect Reddit". A dialog opens with "Keep Reddit connected" focused and an unticked option to delete items. Confirm without ticking it. The row reads "Not connected" and your Reddit items are still searchable.
result: pass

### 10. Disconnect deleting data
expected: Reconnect Reddit (count returns to the same total, no duplicates). Disconnect again, tick the delete option: the confirm button turns into the destructive "Disconnect Reddit and delete items". After confirming, Reddit items no longer appear in search, demo items (if Demo library is on) are untouched, and a success toast shows.
result: issue
reported: "some ui issues with disconnect dialog [screenshot: with \"Also delete Reddit's 272 items\" ticked, the footer band and the destructive \"Disconnect Reddit and delete items\" button extend past the dialog's right edge]"
severity: cosmetic

### 11. Importing and first-run states look right
expected: With Demo library off and no platform connected, the page invites you to "Connect a platform". During a first import with an empty library you see the disabled "Importing from Reddit…" field, skeleton rows and "Importing your Reddit saves". Spacing, tone and layout look intentional in both light and dark mode.
result: pass

### 12. A normalised page, its job cursor and meta.seq commit in one transaction, idempotently, with no text degradation, and an aborted commit leaves everything unchanged
expected: A normalised page, its job cursor and meta.seq commit in one transaction, idempotently, with no text degradation, and an aborted commit leaves everything unchanged
result: pass
source: automated
coverage_id: 02-01 D1

### 13. Phase 1 demo data survives the Dexie v1 to v2 upgrade; real and demo rows stay independent
expected: Phase 1 demo data survives the Dexie v1 to v2 upgrade; real and demo rows stay independent
result: pass
source: automated
coverage_id: 02-01 D2

### 14. A recorded-shape saved page becomes reddit:t3_/t1_ NormalizedItems with kind, title, text, author, context, nsfw, dateKind 'posted', integer-ms sortDate and a fixed-origin url
expected: A recorded-shape saved page becomes reddit:t3_/t1_ NormalizedItems with kind, title, text, author, context, nsfw, dateKind 'posted', integer-ms sortDate and a fixed-origin url
result: pass
source: automated
coverage_id: 02-02 D1

### 15. An unrecognised response is an error, never 0 items: envelope failure, unparseable body and mostly-unparseable pages throw schema_changed; unknown kinds are counted in Page.skipped
expected: An unrecognised response is an error, never 0 items: envelope failure, unparseable body and mostly-unparseable pages throw schema_changed; unknown kinds are counted in Page.skipped
result: pass
source: automated
coverage_id: 02-02 D2

### 16. Every Reddit response maps to a defined outcome (login redirect and non-JSON 200 and 401/403 -> auth_required, 429 -> rate_limited with retryAfterSec, 5xx -> network, other 4xx -> unknown) and the account name is validated and encoded before it reaches a URL
expected: Every Reddit response maps to a defined outcome (login redirect and non-JSON 200 and 401/403 -> auth_required, 429 -> rate_limited with retryAfterSec, 5xx -> network, other 4xx -> unknown) and the account name is validated and encoded before it reaches a URL
result: pass
source: automated
coverage_id: 02-02 D3

### 17. A saved post or comment on the fake Reddit server is imported by sync.connect as reddit:t3_/t1_ items (isDemo 0) and is found by a unique comment word in the full page with the Reddit badge and an https://www.reddit.com/ link
expected: A saved post or comment on the fake Reddit server is imported by sync.connect as reddit:t3_/t1_ items (isDemo 0) and is found by a unique comment word in the full page with the Reddit badge and an https://www.reddit.com/ link
result: pass
source: automated
coverage_id: 02-03 D1

### 18. Every request reaching the fake server is an allowed GET carrying the session cookie, the write traps are never hit and the saved list is unchanged (SYNC-07)
expected: Every request reaching the fake server is an allowed GET carrying the session cookie, the write traps are never hit and the saved list is unchanged (SYNC-07)
result: pass
source: automated
coverage_id: 02-03 D2

### 19. Saved comments render a muted, unhighlighted `Comment on ` + parent title; posts and comments show u/author, r/subreddit, Posted {when}; link posts and removed bodies render at 128px with no snippet and no `undefined`
expected: Saved comments render a muted, unhighlighted `Comment on ` + parent title; posts and comments show u/author, r/subreddit, Posted {when}; link posts and removed bodies render at 128px with no snippet and no `undefined`
result: pass
source: automated
coverage_id: 02-12 D1

### 20. First import with an empty library shows the disabled `Importing from Reddit…` field, five skeleton rows and `Importing your Reddit saves`, never `Nothing saved here yet`; the first committed page enables and focuses the field once; the suffix appears while items are present
expected: First import with an empty library shows the disabled `Importing from Reddit…` field, five skeleton rows and `Importing your Reddit saves`, never `Nothing saved here yet`; the first committed page enables and focuses the field once; the suffix appears while items are present
result: pass
source: automated
coverage_id: 02-12 D2

### 21. `Connect a platform` opens the Platforms sheet and focus returns to it on close; a connected, idle, empty library keeps `Nothing saved here yet` with the row reading `Synced {when} · 0 items`
expected: `Connect a platform` opens the Platforms sheet and focus returns to it on close; a connected, idle, empty library keeps `Nothing saved here yet` with the row reading `Synced {when} · 0 items`
result: pass
source: automated
coverage_id: 02-12 D3

### 22. Toggling Demo library never adds, moves or removes real Reddit items and the Reddit count excludes demo items
expected: Toggling Demo library never adds, moves or removes real Reddit items and the Reddit count excludes demo items
result: pass
source: automated
coverage_id: 02-12 D4

### 23. Items arriving from a sync do not move the selected row or the scroll position
expected: Items arriving from a sync do not move the selected row or the scroll position
result: pass
source: automated
coverage_id: 02-12 D5

### 24. Kitchen sink renders every Phase 2 state in UI-SPEC Enforcement (header indicator states, 14 Reddit row states with the u/{accountName} line, Coming soon rows, Sync all enabled and disabled, Reddit result rows, first run Connect a platform, importing state, status suffix) in light and dark, wide and 520px, with zero axe violations and an on-scale type check
expected: Kitchen sink renders every Phase 2 state in UI-SPEC Enforcement (header indicator states, 14 Reddit row states with the u/{accountName} line, Coming soon rows, Sync all enabled and disabled, Reddit result rows, first run Connect a platform, importing state, status suffix) in light and dark, wide and 520px, with zero axe violations and an on-scale type check
result: pass
source: automated
coverage_id: 02-13 D1

### 25. At 520px Platforms is an icon button that keeps its name, Syncing… is hidden but announced, the sheet leaves a gutter, nothing scrolls sideways
expected: At 520px Platforms is an icon button that keeps its name, Syncing… is hidden but announced, the sheet leaves a gutter, nothing scrolls sideways
result: pass
source: automated
coverage_id: 02-13 D2

### 26. Under reduced motion document.getAnimations() is empty with a syncing row, the sheet open, and each disconnect dialog variant open; axe passes on each open overlay
expected: Under reduced motion document.getAnimations() is empty with a syncing row, the sheet open, and each disconnect dialog variant open; axe passes on each open overlay
result: pass
source: automated
coverage_id: 02-13 D3

### 27. Reddit rows with long subreddit, author and title keep 128px, meta truncates, badge and date stay inside the row, no `undefined`
expected: Reddit rows with long subreddit, author and title keep 128px, meta truncates, badge and date stay inside the row, no `undefined`
result: pass
source: automated
coverage_id: 02-13 D4

### 28. A 1,000-item fake-Reddit import then scroll records no long task over 50 ms; the status count reads 1,000 saved items; the list stays virtualised; the fake server saw only allowed GETs and its list is unchanged
expected: A 1,000-item fake-Reddit import then scroll records no long task over 50 ms; the status count reads 1,000 saved items; the list stays virtualised; the fake server saw only allowed GETs and its list is unchanged
result: pass
source: automated
coverage_id: 02-13 D5

### 29. Full phase gate pnpm check && pnpm verify:build && pnpm e2e exits 0
expected: Full phase gate pnpm check && pnpm verify:build && pnpm e2e exits 0
result: pass
source: automated
coverage_id: 02-13 D6

## Summary

total: 29
passed: 28
issues: 1
pending: 0
skipped: 0
blocked: 0

## Gaps

- gap_id: G-02-10
  truth: "The disconnect dialog's footer and both buttons stay inside the dialog, including the destructive 'Disconnect Reddit and delete items' state"
  status: failed
  reason: "User reported: some ui issues with disconnect dialog (screenshot: footer band and destructive button overflow the dialog's right edge when the delete checkbox is ticked)"
  severity: cosmetic
  test: 10
  root_cause: "AlertDialogContent caps width at data-[size=default]:sm:max-w-sm (24rem); AlertDialogFooter switches to sm:flex-row with no wrap, and the two whitespace-nowrap buttons ('Keep Reddit connected' + 'Disconnect Reddit and delete items') need more than 24rem minus padding, so the footer band (-mx-4) and the destructive button overflow the content box"
  artifacts:
    - path: "src/components/disconnect-dialog.tsx"
      issue: "AlertDialogContent used at the default max-w-sm width with a long destructive label; no width or wrap override"
    - path: "src/components/ui/alert-dialog.tsx"
      issue: "generated shadcn primitive: content max-w-sm at sm+, footer sm:flex-row without wrap (do not edit; shadcn-owned)"
  missing:
    - "Override the dialog width in disconnect-dialog.tsx with the same variant key so tailwind-merge replaces it (e.g. className='data-[size=default]:sm:max-w-md'), and/or let the footer wrap, so both buttons fit inside the dialog in every state"
    - "A Playwright check or kitchen-sink screenshot that the destructive state's footer and buttons stay inside the dialog box"
  debug_session: ""


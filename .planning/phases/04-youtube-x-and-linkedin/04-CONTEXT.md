# Phase 4: YouTube, X and LinkedIn - Context

**Gathered:** 2026-11-12
**Status:** Ready for planning

<domain>
## Phase Boundary

User's YouTube Watch Later and Liked videos, X bookmarks and (opt-in) LinkedIn saved posts sync through the shared Phase 2 sync engine and are searchable alongside Reddit (keyword + semantic from Phase 3). Connectors are added least to most fragile: YouTube, then X, then LinkedIn. Each is a self-contained connector under `src/connectors/<platform>/`; one platform's failure never affects the others, and repeated failures pause only the failing platform. Adding the three connectors changes no file in `src/connectors/reddit/` and Reddit's tests pass unchanged. Requirements: CONN-02, CONN-04, CONN-05, SYNC-04, SYNC-08.

Out of scope here: loading remote thumbnails (Phase 5 Full View decides `img-src`), settings page (Phase 5), overlay (Phase 6), deep content (transcripts, linked articles).

</domain>

<decisions>
## Implementation Decisions

### How Each Platform Is Read
- YouTube: same-origin fetch from a youtube.com tab (content script / `scripting.executeScript`), reading the logged-in page data (`ytInitialData`) plus `youtubei` continuation requests with the site's own client context. Confirm in a research/live spike first, as Reddit did in Phase 2.
- X: passive capture. A Diggit-opened x.com bookmarks tab; a MAIN-world script observes the site's own GraphQL Bookmarks responses while Diggit paginates (scrolls) slowly. Never forge or replay `x-client-transaction-id`; never hard-code GraphQL `queryId`s.
- LinkedIn: passive capture in a tab, same pattern as X, only while a sync runs. Declare no `web_accessible_resources` matching linkedin.com; inject no persistent DOM nodes, classes or content scripts beyond what sync needs.
- If a live spike cannot read a platform: do not stop the phase. Build the connector, UI and tests against recorded fixtures and a local fake server, and record the live transport as an open issue (same rule as Reddit in Phase 2).
- All transports stay read-only: GET-only / observe-only, path allow-lists per platform, zod-validated payloads mapped to the shared error taxonomy (`auth_required`, `rate_limited`, `schema_changed`, `network`, `platform_blocked`, `unknown`).

### What Gets Indexed
- YouTube: title, description snippet as shown in the list, channel as author/context, duration, thumbnail URL. One item per video (`youtube:<videoId>`): a video in both Watch Later and Liked is a single item with a `lists` tag recording which list(s) it is in.
- YouTube thumbnails: store the URL now; do not load remote images until Phase 5 decides `img-src`/privacy (consistent with the Phase 2 decision).
- X: tweet text (full long-tweet / `note_tweet` text when present), author name + `@handle`, quoted tweet text appended; dedupe on tweet ID (`x:<tweetId>`). Image/link-only tweets are kept with whatever text exists.
- Placeholders: "[Private video]" / "[Deleted video]" and deleted/unavailable tweets are dropped as unusable and counted as skipped. Date: `posted` unless the platform exposes save time (then `saved`). LinkedIn dedupe on activity URN (`linkedin:<urn>`).

### Failure Isolation and Sync Pace
- Isolation: every platform runs with its own lease and sync-state row inside its own try/catch; the 30-min alarm iterates connectors independently, so one throw never skips the others. Proven by an e2e test with X logged out while YouTube and Reddit keep syncing and every item stays searchable.
- Repeated failures: extend the existing per-platform counters. After 3 consecutive failed automatic runs (any kind except rate-limit, which keeps its back-off), that platform pauses auto-sync and shows "Paused after repeated errors" with a Try again action; "Sync now" resumes it.
- Tab-based sync uses an inactive background tab opened by Diggit, closed when the slice ends; never steals focus.
- Pace: YouTube and X auto-sync every 30 min like Reddit; X uses slower page pauses (5–10 s jittered). LinkedIn has no background sync: it syncs only on Connect and on "Sync now".

### LinkedIn Consent and Platforms Sheet
- LinkedIn row in the Platforms sheet shows "Off" with "Turn on…". Clicking opens an AlertDialog with the risk notice; only "I understand, turn on" requests linkedin.com host access (user gesture) and connects.
- Notice copy, plain language: LinkedIn's terms don't allow automated access; LinkedIn may restrict accounts it believes are automated; Diggit only reads your saved posts, slowly, when you ask; you can turn it off any time.
- Consent stored once with a timestamp; turning LinkedIn off (disconnect) clears it, so turning it on again re-shows the notice.
- X and YouTube rows become live with the same Connect / Sync now / Disconnect controls as Reddit; each row shows the account name; YouTube shows which lists synced.

### Post-Research Decisions (user, 2026-11-12)
- Tiered capture for X and LinkedIn (supersedes "inactive background tab + scroll" for deep walks): research showed hidden tabs fire no scroll/IntersectionObserver events. Automatic X syncs read only the first response the page makes on load in an inactive tab (no scrolling). First import (backfill) and "Sync now" open a visible Diggit window that scrolls while the user is present. LinkedIn has no automatic sync, so it always uses the visible path.
- YouTube may make exactly one read-only POST: `/youtubei/v1/browse` continuation, allow-listed in its own file, with a test proving no other non-GET request exists anywhere. The Reddit/shared transports stay GET-only.
- YouTube dates: approximate posted date converted from the list's "N units ago" text (request with `hl=en`), `dateKind: 'posted'`.
- `network` errors do not count toward the 3-strike pause (they keep the existing back-off only). `auth_required`, `schema_changed`, `platform_blocked` and `unknown` count.
- X automatic cadence stays 30 min (first-response-only read, so cheap).
- SC5 "its tests pass unchanged" means Reddit's connector tests (`reddit-connector.test.ts`, `sanitize-fixture.test.ts`, `transport-fallback.test.ts`) and `src/connectors/reddit/*` are untouched. Shared runtime/UI tests that assumed X is "Coming soon" (`sync-disconnect.test.ts`, `e2e/platforms.spec.ts`, `e2e/sink.spec.ts`) may be updated.
- Content scripts are registered with `scripting.registerContentScripts` (not WXT `registration: 'runtime'`, which adds install-time host permissions), with a reaper for orphaned capture tabs/scripts on every SW start.
- Real-item thumbnails stay hidden (no i.ytimg.com loads) until Phase 5.

### Post-Research Decisions (user, 2026-11-12, plan revision 2)
- File layout (user decision; was a planner note under Claude's Discretion): each platform's pure parsing (schema, normalize, classify, and LinkedIn's saved-post card extractor `dom-extract.ts`) lives in `src/connectors/<platform>/`; the shared capture infrastructure (`src/sync/capture-session.ts`, used by X and LinkedIn) and the YouTube transport (`src/sync/transport-youtube.ts`, which drives a youtube.com tab via `scripting`/`tabs`) live in `src/sync/`; the MAIN-world page hook scripts live in `public/capture/` (`x-hook.js`, `linkedin-hook.js`, plain packaged files for `scripting.registerContentScripts`). This layout counts as "one self-contained connector" for SYNC-08. Per-platform factories in `src/sync/runtime.ts` and descriptors in `src/sync/registry.ts` remain the only other per-platform touch points. Reason: the connector ESLint boundary forbids `browser`/`chrome`/network globals and `@/sync`/`@/db` imports under `src/connectors/`.
- X host permission (user decision; resolves RESEARCH A12): X uses `https://x.com/*` as its only optional host. No `twitter.com` host permission is declared anywhere in the manifest. A user who is logged out on x.com (including one whose session exists only on twitter.com) gets the normal `auth_required` "Log in to X" state. A build/manifest check fails if any `twitter.com` host appears.

### Post-Research Decisions (user, 2026-11-12, plan revision 3)
- X and LinkedIn first imports restart from the top of the list after an interruption (SW kill that loses the session tab, browser close) instead of resuming mid-list (user decision). This is an accepted deviation from CONN-06 resume semantics for capture platforms. It is safe because items dedupe on `x:<tweetId>` / `linkedin:<urn>` (upsert): a restart re-reads items already stored without duplicating them, and the restarted walk reaches the whole list again, so nothing is lost. `firstImportDone` stays false until one walk completes. While the session tab is still alive (SW restart only), the session re-attaches with the same epoch and continues. Plans 04-04, 04-05 and 04-09 state this as a CONN-06 note.
- YouTube observe-only fallback accepted in advance (user decision): if live spike S1 refutes A2 or A3, 04-11 switches `YOUTUBE_CONTINUATION` to `'off'` automatically (first page per list, "imported the first part" note). Consequence, accepted: YouTube stays in a permanent partial state (`firstImportDone` is never true for YouTube, the partial note stays on the row), and the 04-11 SUMMARY must say so.

### Planner choices (plan revision 3, Claude's Discretion)
- Capture with no matching response: a capture read (either tier) that captures zero matching responses (X Bookmarks, LinkedIn `/voyager/api/saved`, or, for LinkedIn DOM, zero cards with no end marker and no empty-state element) within `stallMs` is never `drained`. `drained` requires at least one captured response this session. The login/checkpoint URL check runs first (`auth_required` / `platform_blocked`). Otherwise the session returns `{stalled: true, captured: 0}` and the connector throws `ConnectorError('schema_changed', 'capture-no-response')`. Because `schema_changed` counts toward the 3-strike pause, repeated empty automatic reads (for example a renamed X Bookmarks operation) pause X with "Paused after repeated errors" after 3 runs. A scroll stall after at least one response (`captured > 0`, deep walk only, always user-started) stays `network` / `capture-stalled` (keeps its place, no strike). No new error kind is added.
- Empty lists: an X Bookmarks response with an empty timeline (no tweet entries) is a valid, content-proven end (`exhausted`), so a user with zero bookmarks gets a successful empty sync. A LinkedIn saved list with zero cards plus an end marker or empty-state element is likewise a successful empty sync, not a stall.
- Capture-lock contention: a run that cannot take the capture lock starts no slice, records no error, consumes no strike and never counts toward `FAILURE_PAUSE_AT`. Automatic runs are skipped until the next alarm. User-started runs wait for the lock (the row shows the normal syncing state) and then run.
- Account names: X and LinkedIn read the account name from page content through an ISOLATED-world `accountExtractor` run by the capture session (X: the `@handle` in the side-nav account switcher; LinkedIn: the member name in the global nav "Me" menu). The value is validated before use. If the selector finds nothing, the row shows the fixed label "X account" / "LinkedIn account". Spikes S2 and S3 confirm the selectors. If a spike cannot confirm one, the fallback stays and 04-11 records it as an open issue.

### Claude's Discretion
- Refactoring the Reddit-specific parts of `src/sync/registry.ts`, `src/sync/runtime.ts`, `src/sync/status.ts`, the Platforms UI and `wxt.config.ts` into a per-platform descriptor (origin, permission, path allow-list, transport kind, cadence) — allowed, since SC5 only forbids changing `src/connectors/reddit/`.
- Dexie schema additions (e.g. YouTube `lists`, pause state, LinkedIn consent), message names, fake-server structure for the three platforms.
- YouTube continuation failure mode (planner, plan revision 2): a refused `/youtubei/v1/browse` continuation after a successful first page is an honest partial import, not `auth_required`, and does not count toward the 3-strike pause. Defined in 04-06; engine/store/status primitives in 04-01, connector mapping in 04-03; 04-11 applies the S1 outcome (keep the POST, or switch to observe-only first pages).

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/connectors/types.ts`: `Connector` (`account`, `getPage`), `Transport` (GET-only), `NormalizedItem` (platform already includes x/youtube/linkedin), `ConnectorError` + `toErrorKind`.
- `src/connectors/reddit/` (classify, schema, normalize, index): template for each new connector.
- `src/sync/engine.ts`, `store.ts`, `backoff.ts`: resumable slices, leases, Retry-After/back-off, consecutive-failure counters (`consecutive403`, `consecutiveUnknown`, `UNKNOWN_STOP_AT`).
- `src/sync/transport-tab.ts`, `transport-fallback.ts`: existing in-tab fetch transport to generalise for YouTube.
- `src/components/platforms-sheet.tsx`, `platform-row.tsx`, `disconnect-dialog.tsx`, `sync-indicator.tsx`: platform UI; `PLATFORMS` list already has X/YouTube/LinkedIn as `available: false`.
- `src/db/db.ts`: item already has `media?: { kind: 'video'; thumbnail; duration }`.

### Established Patterns
- Optional host permission requested in the Connect click handler; build check rejects install-time `host_permissions`.
- ESLint import boundary: `connectors/*` may not import `db/` or each other.
- zod at every connector boundary; parse failure → `schema_changed`, never "0 items"; accumulate, never mirror (`stillListed`, `lastSeenAt`).
- Recorded sanitised fixtures for Vitest contract tests; Playwright e2e against a local fake server with localhost host permission in e2e builds; test hooks only in non-production builds.

### Integration Points
- `src/sync/runtime.ts` and `src/sync/registry.ts` are Reddit-only today (`if (platform !== 'reddit') throw`); they become per-platform dispatch.
- `src/entrypoints/background.ts` (alarms, permission `onRemoved` handling), `wxt.config.ts` (optional_host_permissions, CSP), `scripts/assert-build.mjs` (build gates).
- Search/embedding pipeline from Phase 3 picks up new items automatically via Dexie.

</code_context>

<specifics>
## Specific Ideas

- Order of work: YouTube, then X, then LinkedIn (least to most fragile); LinkedIn can be split out if the phase runs heavy (STATE.md concern).
- Prove SC5 mechanically: a check that `git diff` of the phase touches nothing under `src/connectors/reddit/`, and Reddit's test files run unchanged.
- Live smoke tests at UAT with the user's real accounts (saved lists unchanged before and after).

</specifics>

<deferred>
## Deferred Ideas

- Loading YouTube thumbnails and the `img-src` / privacy decision (Phase 5 Full View).
- Hide-NSFW setting, configurable sync cadence (later settings phase).
- LinkedIn background sync (revisit only if manual-only proves too limiting).

</deferred>

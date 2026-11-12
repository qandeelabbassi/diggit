# Phase 4: YouTube, X and LinkedIn - Research

**Researched:** 2026-11-12
**Domain:** Chrome MV3 connectors over undocumented, logged-in platform surfaces (in-page fetch, passive network capture), generalising a Reddit-only sync engine to four platforms
**Confidence:** MEDIUM overall. Repo/engine analysis is HIGH (files read this session). YouTube parsing is MEDIUM (verified against yt-dlp source, no live account). X is MEDIUM-LOW (parser shapes verified against an open-source exporter, capture mechanics unproven live). LinkedIn is LOW (no verified endpoint or DOM contract found; spike-first).

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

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
- Pace: YouTube and X auto-sync every 30 min like Reddit; X uses slower page pauses (5-10 s jittered). LinkedIn has no background sync: it syncs only on Connect and on "Sync now".

### LinkedIn Consent and Platforms Sheet
- LinkedIn row in the Platforms sheet shows "Off" with "Turn on…". Clicking opens an AlertDialog with the risk notice; only "I understand, turn on" requests linkedin.com host access (user gesture) and connects.
- Notice copy, plain language: LinkedIn's terms don't allow automated access; LinkedIn may restrict accounts it believes are automated; Diggit only reads your saved posts, slowly, when you ask; you can turn it off any time.
- Consent stored once with a timestamp; turning LinkedIn off (disconnect) clears it, so turning it on again re-shows the notice.
- X and YouTube rows become live with the same Connect / Sync now / Disconnect controls as Reddit; each row shows the account name; YouTube shows which lists synced.

### Claude's Discretion
- Refactoring the Reddit-specific parts of `src/sync/registry.ts`, `src/sync/runtime.ts`, `src/sync/status.ts`, the Platforms UI and `wxt.config.ts` into a per-platform descriptor (origin, permission, path allow-list, transport kind, cadence) — allowed, since SC5 only forbids changing `src/connectors/reddit/`.
- Dexie schema additions (e.g. YouTube `lists`, pause state, LinkedIn consent), message names, content-script file layout, fake-server structure for the three platforms.

### Deferred Ideas (OUT OF SCOPE)
- Loading YouTube thumbnails and the `img-src` / privacy decision (Phase 5 Full View).
- Hide-NSFW setting, configurable sync cadence (later settings phase).
- LinkedIn background sync (revisit only if manual-only proves too limiting).
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| CONN-02 | X bookmarks imported via the existing logged-in session | X response shape (verified against twitter-web-exporter), MAIN-world XHR/fetch hook, capture session + connector split, hidden-tab finding (Pitfall 1) |
| CONN-04 | YouTube Watch Later and Liked imported | `ytInitialData`/`ytcfg` extraction, lockupViewModel + legacy renderer shapes, continuation POST + SAPISIDHASH, combined two-list cursor, `lists` merge |
| CONN-05 | LinkedIn saved posts, off by default, after risk notice | Consent flow + storage, no-WAR/no-persistent-injection rules, capture-vs-DOM spike, URN-derived date |
| SYNC-04 | A failing platform never stops the others; repeated failures pause only that platform | Isolation gaps found in `resumeIfNeeded`, new `consecutiveFailures` counter in `recordError`/`isAutoRetryStopped`, status `paused` state |
| SYNC-08 | New platform = one self-contained connector, no existing connector changed | Descriptor registry, additive-only changes to shared types/engine, SC5 mechanical check, list of shared tests that need edits |
</phase_requirements>

## Summary

The shared sync engine, store and Dexie schema are reusable almost as-is, but five things in the repo are Reddit-shaped and will silently misbehave for the new platforms if left alone: (1) `runtime.ts`/`registry.ts` throw for anything but Reddit; (2) the engine's `hitCap` heuristic (10 pages or 900 items) would flag any X backfill of 200+ bookmarks as "capped"; (3) the engine treats an empty page past the start as a stale cursor and restarts the walk once, which for a capture connector means a full second scroll through the list; (4) `resumeIfNeeded` awaits platforms one after another, so a multi-minute X tab session would starve YouTube and Reddit; (5) `result-row.tsx` would render any real YouTube item's `media.thumbnail` as a remote `<img>` (only Reddit is exempted), a privacy leak CONTEXT forbids. All five fixes are additive and optional-parameter changes in shared files, so `src/connectors/reddit/**` and its tests stay untouched.

The biggest technical risk is how X and LinkedIn get paginated. I measured locally that in a hidden/occluded Chromium tab, programmatic `scrollTo` moves `scrollY` but fires zero `scroll` events and zero IntersectionObserver callbacks, and `requestAnimationFrame` stops. CONTEXT's "inactive background tab + scroll" will therefore very likely stall on infinite-scroll pages. Headless Playwright cannot reproduce this (it reports every tab visible), so it cannot be settled in CI. Recommended design: tiered capture. Incremental syncs read only the first response the page issues on load (needs no scrolling, works hidden); deep walks (first backfill, Sync now) run in a visible window while the user is present. This departs from CONTEXT's "never steals focus" and needs a user decision plus a live spike.

YouTube avoids that problem entirely because its connector uses in-page `fetch`, like the existing Reddit tab transport. The one real conflict with CONTEXT is that `youtubei` continuation is a POST (read-only in effect) while CONTEXT says "GET-only / observe-only". LinkedIn has no verified endpoint, so it must be built behind a capture abstraction that accepts either captured JSON or DOM cards, with the real shape fixed by a user-run live spike.

**Primary recommendation:** Land the shared seams first (additive types, engine options, descriptor registry, per-platform status copy, failure counter, UI generalisation, thumbnail guard), then YouTube (in-page transport), then X and LinkedIn on one `CaptureSession` abstraction; gate X/LinkedIn deep walks on a live spike checkpoint and treat unconfirmed shapes as fixtures-first with the transport recorded as an open issue.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Parse/validate platform payloads, normalise to `NormalizedItem` | Connector (pure TS, `src/connectors/<p>/`) | — | ESLint boundary: no db/sync/browser/fetch imports |
| Make the platform request (YouTube) | Platform tab (ISOLATED world via `scripting.executeScript`) | Service worker orchestrates | Needs page origin cookies and `document.cookie` for SAPISID |
| Observe the platform's own responses (X, LinkedIn) | Platform tab (MAIN-world hook, classic script in `public/`) | Service worker polls via `executeScript` | Only the page can read its own XHR/fetch bodies |
| Tab/window lifecycle, content-script registration, reaper | Service worker (`src/sync/capture-session.ts`) | — | `browser.tabs/scripting/windows` live only here |
| Slices, leases, back-off, failure counters, pause | Service worker + Dexie (`engine.ts`, `store.ts`) | — | Already the owner; stays platform-agnostic |
| Per-platform descriptor (origin, permission, transport, cadence, pacing, cap hint, copy) | Shared config (`src/sync/registry.ts`) | UI reads it | One place SYNC-08 extension happens |
| Platforms sheet rows, LinkedIn consent dialog | Extension page (React/shadcn) | Service worker (permission re-check) | Permission prompt needs user gesture in the page |
| Item persistence (`lists` merge, dedupe) | IndexedDB via `store.ts` | — | Source of truth; search/embeddings derive from it |

## Standard Stack

### Core
No new runtime dependencies are needed. Everything below is already in `package.json` [VERIFIED: package.json read this session].

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| zod | 4.4.3 (installed) | Validate every YouTube/X/LinkedIn payload at the connector boundary | Existing pattern (`src/connectors/reddit/schema.ts`); parse failure becomes `schema_changed` |
| dexie | 4.4.6 | Sync state and items | Existing; new fields are non-indexed so no schema version bump is required (see Dexie section) |
| wxt | 0.21.5 (installed) | Build; plain `public/` files for the page hook | `registration: 'runtime'` is NOT usable here (see Pitfall 3) |
| @webext-core/messaging | 4.0.0 | `sync.connect/run/disconnect` already exist | Reuse; add no new message types unless the LinkedIn consent needs one |
| vitest / @playwright/test | 5.0.5 / 1.64.1 | Contract tests, fake-server e2e | Existing infrastructure |

### Supporting
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| Web Crypto `crypto.subtle.digest('SHA-1')` | built in | SAPISIDHASH for YouTube continuation | Inside the injected in-page function only; never hand-roll SHA-1 |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| In-page `fetch` + POST for YouTube continuation | Passive capture of the site's own continuation while scrolling | Works with CONTEXT's "observe-only" wording but inherits the hidden-tab stall (Pitfall 1); the in-page POST is the only YouTube path that works hidden |
| Plain `public/` hook script | WXT `defineUnlistedScript` | Unlisted build wraps `main()` in an IIFE assigned to a global var named after the entrypoint (unconfirmed, not built this session); a global is page-visible in the MAIN world. A hand-written IIFE has no leak |
| `registerContentScripts` hook | `executeScript({world:'MAIN', injectImmediately:true})` after tab create | Docs state injectImmediately "is not a guarantee that injection will occur prior to page load", so the first Bookmarks response can be missed |

**Installation:** none. **Package Legitimacy Audit:** no external packages are added in this phase, so no `package-legitimacy check` run is required. If the plan adds any, run the gate first.

## Architecture Patterns

### System Architecture Diagram

```
Alarm 30 min / Sync now / Connect
        |
        v
 resumeIfNeeded()  --each connected platform, in parallel, own try/catch-->  runPlatform(p)
        |                                                                         |
        |  skip: backoff | failedVersion | consecutiveFailures>=3 | autoSync=false  v
        |                                                                  buildConnector(p)  (registry descriptor)
        |                                                                  /        |            \
        |                                                       reddit: sw-fetch   youtube:        x / linkedin:
        |                                                       (+tab fallback)    in-page tab      CaptureSession
        |                                                                          fn (GET + POST)  (tab/window + hook)
        v                                                                                |
   runSlice (engine: lease, pacing, page loop, commitPage, recordError) <----- Connector.getPage(cursor) ----+
        |                                                                                 pure parse: zod -> NormalizedItem
        v
   Dexie: items (+lists, media) / syncState (+consecutiveFailures, session, consentAt) / meta.seq
        |
        v
   search worker + embedding backfill pick up new rows via meta.seq (unchanged from Phase 3)

 Capture path (X, LinkedIn):
   SW: registerContentScripts(MAIN hook, document_start, persistAcrossSessions:false) -> tabs/windows.create(list URL)
   page: hook wraps XMLHttpRequest/fetch, matches allow-listed URL, stores {seq,url,status,text} in a hidden buffer
   SW: poll executeScript(MAIN, drain from seq N) ; scroll step (when a visible context exists) ; classify login/checkpoint redirects
   end of session / error / disconnect: unregister script, close tab, clear session row
```

### Recommended Project Structure
```
src/connectors/
  types.ts                 # additive: NormalizedItem.lists?/media?, Page.exhausted?, CaptureSession, CapturedResponse
  shared.ts                # optional: pure helpers (text caps, placeholder check); needs one lint carve-out
  youtube/{index,schema,normalize,classify,dates}.ts
  x/{index,schema,normalize,classify}.ts
  linkedin/{index,schema,normalize,classify}.ts
src/sync/
  registry.ts              # PlatformInfo becomes a descriptor; REDDIT_* exports stay
  runtime.ts               # buildConnector dispatch, parallel resumeIfNeeded, dispose, reaper hook
  status.ts                # copy table keyed by platform, 'paused' kind
  transport-youtube.ts     # in-page GET + allow-listed POST (new fetch-capable file)
  capture-session.ts       # tabs/windows/scripting for X and LinkedIn
public/capture/{x,linkedin}-hook.js   # classic scripts, own IIFE, no globals
e2e/fake-{youtube,x,linkedin}-server.ts
tests/fixtures/{youtube,x,linkedin}/*.json   # synthetic first, sanitised live recordings later
scripts/sanitize-fixture.mjs (generalise sanitize-reddit-fixture.mjs, do not edit the Reddit one)
```

### Pattern 1: Capture session behind the Connector interface
**What:** The connector stays pure and receives an injected session; the cursor is a capture sequence number, not a site cursor.
**When to use:** X and LinkedIn (and YouTube if the user later prefers observe-only).
```typescript
// src/connectors/types.ts (additive)
export interface CapturedResponse { seq: number; url: string; status: number; text: string }
export interface CaptureSession {
  /** Opens or re-attaches the list page, arms the hook, detects login/checkpoint walls. */
  open(signal: AbortSignal): Promise<{ epoch: string; account?: string }>;
  /** Next captured list response with seq > afterSeq, driving one polite scroll step if needed. */
  next(afterSeq: number, signal: AbortSignal): Promise<{ response: CapturedResponse } | { end: true } | { stalled: true }>;
}
// Page gains: exhausted?: boolean  (authoritative end; an empty page is NOT a stale cursor)
```
Cursor format `"<epoch>:<seq>"`. The page buffer keeps raw responses until the session ends and `next` reads non-destructively from `seq`, so a service worker kill between drain and commit loses nothing (Dexie commit is the only ack). An epoch mismatch (tab was closed) means start from the top; items are idempotent upserts and known rows keep their `savedOrder`.

### Pattern 2: In-page request function (YouTube)
**What:** Same as `getInPage` in `src/sync/transport-tab.ts` [VERIFIED: file read, lines 14-33]: a self-contained function passed to `scripting.executeScript` (ISOLATED world), no closures. It adds one allow-listed POST.
```typescript
// Runs inside the youtube.com tab. Self-contained. Source of header recipe:
// yt-dlp _make_sid_authorization / generate_api_headers [CITED: yt-dlp youtube/_base.py]
async function browseInPage(args: { listUrl: string; continuation: string | null; ctx: unknown }) {
  const sha1 = async (s: string) =>
    [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s)))]
      .map((b) => b.toString(16).padStart(2, '0')).join('');
  const cookie = (n: string) => document.cookie.split('; ').find((c) => c.startsWith(n + '='))?.slice(n.length + 1);
  if (args.continuation === null) {
    const res = await fetch(args.listUrl, { method: 'GET', credentials: 'include', redirect: 'manual' });
    // opaqueredirect (status 0) = bounced to accounts.google.com => auth_required
    const html = await res.text();
    // extract: <script id="yt-initial-data"> first, else `ytInitialData =` ; ytcfg.set({...});
    // return only the parsed JSON subsets, never the 1 MB HTML
  }
  const origin = location.origin;                    // https://www.youtube.com
  const ts = Math.floor(Date.now() / 1000);
  const sid = cookie('SAPISID') ?? cookie('__Secure-3PAPISID');
  // Authorization: `SAPISIDHASH ${ts}_${await sha1(`${ts} ${sid} ${origin}`)}`, X-Origin: origin,
  // X-Goog-AuthUser: ytcfg SESSION_INDEX, X-Youtube-Client-Name/Version from ytcfg,
  // body {context: INNERTUBE_CONTEXT, continuation}. POST path must equal /youtubei/v1/browse.
}
```
All hash/header details above come from yt-dlp's client; whether the site requires them from the page origin is unverified (Assumption A3, spike S1).

### Pattern 3: Two lists, one platform
YouTube has no per-list incremental stop in the engine (it stops at the first page whose items are all known, `allKnown`). If WL's first page is all known the job would end before Liked is checked. Recommended: connector cursor is a JSON string `{wl: token|null|'done', ll: token|null|'done'}` and **every `getPage` fetches the next page of each non-exhausted list** (at most two requests, with a short connector-internal pause), so the first combined page always covers both lists' tops. Cost: in an incremental walk with many new items in one list only, the other list's pages are fetched needlessly; acceptable (new saves are rare). Note `commitPage` slots `savedOrder` as `slot - job.pageIndex * 100`: a combined page can hold up to 200 items, so orders interleave. `savedOrder` is only a tie-break (grep: no UI reads it), so this is acceptable, but record it.

### Anti-Patterns to Avoid
- **WXT `registration: 'runtime'` content scripts:** adds `matches` to `host_permissions` [VERIFIED: node_modules/wxt/dist/internal/manifest.mjs:197-201, and types.d.mts "The content script's `matches` is added to `host_permissions`"]. That is an install-time host grant; `assert-build.mjs` forbids `host_permissions` and it would put linkedin.com in the install warning.
- **`<all_urls>`/static `content_scripts` for capture:** forbidden by `assert-build` (`content_scripts`, `web_accessible_resources` keys must be absent).
- **Mirroring a captured list:** a stalled/aborted capture must never be read as the end of the list (see Pitfall 1); only an authoritative end sets `exhausted`.
- **Sequential awaits across platforms in `resumeIfNeeded`:** one slow tab session starves the rest.
- **Replaying or minting site request headers for X/LinkedIn** (`x-client-transaction-id`, queryId, CSRF): locked out by CONTEXT.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| SHA-1 for SAPISIDHASH | own hash | `crypto.subtle.digest` | Built in, async, correct |
| Payload validation | `if` chains | zod, loose envelope + per-entry parse (Reddit pattern) | One odd child must be skipped+counted; a broken envelope is `schema_changed` |
| Back-off, leases, resume | per-connector retry loops | existing `engine.ts`/`store.ts`/`backoff.ts` | Already tested; connectors only throw `ConnectorError` |
| Tab login detection | text scraping | URL/redirect checks (same-origin URL visible with host permission) + `ytcfg.LOGGED_IN` | Reddit's `classify` precedent |
| Date math for LinkedIn | HTML timestamp scraping | activity URN snowflake: `ms = BigInt(id) >> 22n` (A5) | Absolute and locale-free; verify against one real post in the spike |
| Fixtures with personal data | hand edits | generalised `scripts/sanitize-reddit-fixture.mjs` approach (field-name-driven, deterministic) | Phase 2 precedent; never commit raw recordings (`spike/raw/` is gitignored) |

**Key insight:** the platforms change without notice, so the durable assets are the parse layer's tolerance (loose envelope, per-entry skip, `schema_changed` on mostly-failed pages) and the error taxonomy, not any endpoint constant.

## Runtime State Inventory
Not a rename/refactor phase. Omitted. (One related note: dynamically registered content scripts and Diggit-opened tabs/windows are runtime state that survive a service worker kill; handled by the reaper in Pitfall 4.)

## Platform Findings

### YouTube (CONN-04) - confidence MEDIUM
- **First page:** logged-in `https://www.youtube.com/playlist?list=WL` and `list=LL` HTML carries `ytInitialData` and `ytcfg.set({...})`. Extraction recipes from yt-dlp: `ytInitialData` via `<script id="yt-initial-data">` first, else the assignment regex `(?:window\s*\[\s*["\']ytInitialData["\']\s*\]|ytInitialData)\s*=`; ytcfg via `ytcfg\.set\s*\(\s*({.+?})\s*\)\s*;` [CITED: github.com/yt-dlp/yt-dlp youtube/_base.py]. ytcfg keys to read: `LOGGED_IN`, `SESSION_INDEX`, `DELEGATED_SESSION_ID`, `DATASYNC_ID`, `INNERTUBE_CONTEXT`, client name/version, visitor data.
- **Item shapes (support both):** legacy `playlistVideoRenderer` (`videoId`, title via `runs`/`simpleText`, `shortBylineText` runs with `browseEndpoint.browseId`, `lengthSeconds`/`lengthText`, `thumbnail`) and new `lockupViewModel`. RustyPipe reports playlist pages returning `lockupViewModel` inside `itemSectionRenderer` with `continuationItemViewModel` for pagination, still handling the older `playlistVideoListRenderer`; its regression fixture is dated 2026-06-25 [CITED: codeberg.org/ThetaDev/rustypipe/pulls/78]. Verified lockup paths [CITED: yt-dlp youtube/_tab.py `_extract_lockup_view_model`]: `contentId` (video id), `contentType == 'LOCKUP_CONTENT_TYPE_VIDEO'`, `metadata.lockupMetadataViewModel.title.content`, `metadata.lockupMetadataViewModel.metadata.contentMetadataViewModel.metadataRows[].metadataParts[]` (channel: `.text.content`; channel id: `commandRuns[0].onTap.innertubeCommand.browseEndpoint.browseId`), thumbnail `contentImage.thumbnailViewModel.image.sources`, duration from `contentImage.thumbnailViewModel.overlays[]` `thumbnailBadgeViewModel.text`. Parse by recursively locating those keys, not by fixed depth.
- **Continuation:** POST `https://www.youtube.com/youtubei/v1/browse` with body `{context, continuation: <token>}`; items arrive under `onResponseReceivedActions[].appendContinuationItemsAction.continuationItems` (fallback `continuationContents`); stop on missing or repeated token [CITED: yt-dlp `_entries`]. Token location: `continuationItemRenderer.continuationEndpoint.continuationCommand.token` (renderer name for the new view-model form is unverified: find any `continuationCommand.token` under the trailing item).
- **Headers the site's own client sends** (yt-dlp mirrors them): `Authorization: SAPISIDHASH <ts>_<sha1("<ts> <SAPISID> <origin>")>` (also `SAPISID1PHASH`/`SAPISID3PHASH` variants; falls back to `__Secure-3PAPISID`), `X-Origin`, `X-Goog-AuthUser` (= `SESSION_INDEX`), `X-Goog-PageId` for brand accounts (= `DELEGATED_SESSION_ID`), `X-Goog-Visitor-Id`, `X-Youtube-Client-Name/Version`, `X-Youtube-Bootstrap-Logged-In` [CITED: yt-dlp _base.py]. Whether cookies alone suffice from the page origin: not found in any source -> Assumption A3, spike S1. One secondary 2026 survey says PO tokens are enforced for some clients (player/stream), not browse [CITED: laoujin.github.io survey, secondary; MEDIUM-LOW].
- **Account:** page URL without `authuser` loads the browser's default account, matching what the user sees. Display name for the row is not in a confirmed field (WL header owner text is likely); fall back to a stable label if absent. Brand accounts need `DELEGATED_SESSION_ID`. Spike S1 confirms.
- **Logged out:** `ytcfg.LOGGED_IN` false, or the list fetch bounces cross-origin (use `redirect:'manual'` so it surfaces as `opaqueredirect`, status 0). EU consent redirect (`consent.youtube.com`) should map to a dedicated copy ("open YouTube once and accept the notice"), not `schema_changed` (A6).
- **Placeholders:** `[Private video]` / `[Deleted video]` already in `PLACEHOLDERS` in `src/embed/embed-text.ts` [VERIFIED: file read]; the connector drops them (skipped++), and drops items with no `videoId`.
- **Dates:** the list exposes no absolute date (no save time, no publish timestamp found). Options in Open Question 3. Recommended: request with `hl=en` (URL param and `context.client.hl`) and parse "N unit(s) ago" into an approximate `posted` date; unparseable falls back to first-seen time with `dateKind: 'saved'`.
- **Caps:** Watch Later is widely reported to hold at most 5,000 items (A7, unverified); do not reuse the Reddit cap heuristic.

### X (CONN-02) - confidence MEDIUM-LOW
- **Response shape** [CITED: prinsss/twitter-web-exporter `src/modules/bookmarks/api.ts`, `src/utils/api.ts`]: URL regex `/\/graphql\/.+\/Bookmarks/`; instructions at `data.bookmark_timeline_v2.timeline.instructions`; the `TimelineAddEntries` instruction's `entries`; keep entries with `content.entryType === 'TimelineTimelineItem'`; tweet at `entry.content.itemContent.tweet_results.result`. `__typename` variants: `Tweet` (needs `legacy`), `TweetWithVisibilityResults` (unwrap `result.tweet`), `TweetTombstone` (`tombstone.text.text`, drop), `TweetUnavailable` (drop), unknown (count as invalid). Full text: `note_tweet.note_tweet_results.result.text`, else `legacy.full_text`. Author handle: `core.user_results.result.core.screen_name` (current form; the exporter has no legacy fallback, so accept `legacy.screen_name` too). Quoted: `quoted_status_result.result`. Retweet: `legacy.retweeted_status_result.result`. Cursor entries (`TimelineTimelineCursor`, bottom) are not tweets; the exporter ignores them, the site uses them internally.
- **Transport of the site's own calls:** the exporter hooks only `XMLHttpRequest.prototype.open` and reads the body on `load` [CITED: twitter-web-exporter `src/core/extensions/manager.ts`], which implies X's web client uses XHR for GraphQL. Hook XHR and `fetch`, both, for resilience.
- **Date:** `legacy.created_at` (absolute, e.g. `Wed Oct 10 20:19:24 +0000 2018` form; `Date.parse` handles it) -> `dateKind: 'posted'`. Bookmark time is not exposed.
- **Logged out:** `/i/bookmarks` ends on a login flow URL (`/i/flow/login` or `/login`, A8); same-origin so `tab.url` is readable with the host grant.
- **Rate limit:** capture status/headers of each response; 429 -> `rate_limited` using `x-rate-limit-reset` (epoch seconds, A9).
- **End of list:** only an authoritative end counts: a response with zero tweet entries, or an unchanged bottom cursor. A scroll that yields no new response is `stalled` (error), never `exhausted`.
- **Account name:** not in the Bookmarks response. Candidate sources: the profile link in the nav DOM, or a captured self-profile call. Unconfirmed (spike S2); fall back to a stable placeholder so the engine's account-switch check does not thrash.
- **Never forge:** do not set `x-client-transaction-id`, do not hard-code queryIds (CONTEXT). The capture only reads responses the page already requested.

### LinkedIn (CONN-05) - confidence LOW
- **What is verified:** there is no public API for saved posts; the page is `linkedin.com/my-items/saved-posts/`, newest first, infinite scroll; existing tools read the rendered cards (headline, author, text, timestamps) by auto-scrolling, no documented cap [CITED: contextbolt.com guides, secondary]. I could not find any source naming the underlying network endpoint or JSON schema (searches for `voyagerSearchDashClusters`/`SEARCH_MY_ITEMS_SAVED_POSTS` returned nothing). Any endpoint name in earlier planning notes is a hypothesis.
- **Consequence:** the LinkedIn connector must accept either captured JSON or DOM-extracted cards behind the same `CaptureSession`, with the choice made by the live spike S3. Build the connector against a synthetic fixture and keep the transport as an open issue if the spike cannot run (CONTEXT rule).
- **Extension fingerprinting:** BleepingComputer reports LinkedIn's script probes 6,236 extensions by requesting resources tied to each extension ID (mid-April 2026 snapshot) [CITED: bleepingcomputer.com via search results]. The mechanism needs `web_accessible_resources`; Diggit declares none and `assert-build` enforces that. A patched `XMLHttpRequest`/`fetch` in the MAIN world is itself detectable by a determined page (A10): that is an argument for DOM extraction in the ISOLATED world on LinkedIn if the spike shows card markup is stable.
- **Date:** activity URN snowflake `>> 22` gives epoch ms (A5), dedupe key `linkedin:<urn>`. Item types are mixed (posts, articles, jobs, events): keep posts, count the rest as skipped.
- **Pace/consent:** manual only (Connect, Sync now); 3-6 s jitter is a reasonable default, 5-10 s like X is safer (discretion). Consent dialog copy and storage are in CONTEXT; storage design in the Dexie section.

## Integrating with the existing engine

### What stays untouched
`src/connectors/reddit/**`; `tests/reddit-connector.test.ts`, `tests/sanitize-fixture.test.ts`, `tests/transport-fallback.test.ts` (they import `createRedditConnector` and `REDDIT_*`). Keep these exports exactly: `REDDIT_API_ORIGIN`, `REDDIT_PATHS`, `REDDIT_PERMISSION_ORIGIN`, `REDDIT_TRANSPORT`, `REDDIT_TAB_FALLBACK` (registry); `E2E_ORIGIN_KEY`, `RESUME_ALARM`, `SYNC_ALARM`, `runPlatform`, `connectPlatform`, `disconnect`, `handleAccessRemoved`, `requestRun`, `resumeIfNeeded` (runtime); `createFetchTransport`/`createTabTransport` signatures; `deriveStatus(row, ctx)` with Reddit copy byte-identical when no platform is given.

### Additive changes to shared files (all optional parameters, defaults preserve Reddit)
| File | Change | Why |
|------|--------|-----|
| `connectors/types.ts` | `NormalizedItem.lists?: string[]`, `media?: {kind:'video'; thumbnail: string; duration?: string}`; `Page.exhausted?: boolean`; `CaptureSession` types | YouTube lists/thumbnail; capture end signal |
| `sync/store.ts` `toRow` | carry `media`; merge `lists` as a set union with the stored row | Same video in WL and LL is one row |
| `sync/engine.ts` | `SliceDeps.capHint?: {pages:number; items:number} \| null` (default current 10/900); `SliceDeps.requestTimeoutMs?` (default 20 s); empty-page restart only when `!page.exhausted` | Heuristics are Reddit-specific; see Pitfalls 2 and 5 |
| `sync/store.ts` `recordError`, `isAutoRetryStopped`, `commitPage`, `IDLE_MARKERS` | `consecutiveFailures` counter | SYNC-04 |
| `db/db.ts` | optional `Item.lists`, `SyncStateRow.consecutiveFailures/session/consentAt` | non-indexed, no `db.version(5)` needed |
| `sync/registry.ts` | descriptor fields | SYNC-08 |
| `result-row.tsx` | hide `item.media` for every real item (not only Reddit) | privacy, Pitfall 6 |

Verbatim facts verified in the files read this session:
- `src/sync/store.ts:7` `const UNKNOWN_STOP_AT = 3;` and `isAutoRetryStopped` currently stops only for `failedVersion === version` or `row.error?.kind === 'unknown' && (row.consecutiveUnknown ?? 0) >= UNKNOWN_STOP_AT`. `auth_required` and `network` have no stop counter today, so a logged-out X would be retried every 30 minutes forever without the new counter.
- `src/sync/engine.ts` `const CAP_PAGES = 10;` and `const CAP_ITEMS = 900;`, outcome `hitCap` when `page.next === null && (job.pageIndex + 1 >= CAP_PAGES || walked >= CAP_ITEMS)`. X returns about 20 tweets per Bookmarks request in the exporter-era shape (A11), so a 250-bookmark library is "10+ pages" and would be mislabelled `hitCap`. `status.ts` `HIT_CAP_NOTE` is also Reddit-specific text.
- `engine.ts`: `const emptyPastStart = page.items.length === 0 && job.pageIndex > 0;` followed by a one-time restart from `cursor: null`. Pinned by `tests/sync-engine.test.ts` ("an empty page at pageIndex > 0 restarts the walk from the top once"), so the Reddit behaviour must remain the default.
- `engine.ts` `budgetMs = deps.budgetMs ?? 25_000`, `REQUEST_TIMEOUT_MS = 20_000`, default `pacing = { minMs: 2000, maxMs: 5000 }`. Descriptor supplies per-platform values: tab platforms need a longer `budgetMs` (suggest 120 s; the service worker stays alive while it keeps awaiting extension API calls, each of which resets the 30 s idle timer per CLAUDE.md section 5) and `pacing` 5-10 s for X.
- `runtime.ts` `buildConnector` has `if (platform !== 'reddit') throw new Error(\`No connector for ${platform}\`);` and `resumeIfNeeded` awaits `runPlatform(info.id)` inside a `for` loop; `runPlatformSlice` calls `buildConnector` outside the engine's catch, so a throw there rejects the whole loop. Fix: `Promise.allSettled` over platforms, each wrapped.
- `eslint.config.js`: network globals (`fetch`, `XMLHttpRequest`) are restricted in `src/**` except `src/sync/transport-fetch.ts` and `src/sync/transport-tab.ts`. Add exactly `src/sync/transport-youtube.ts` to the ignore list, and keep `public/**` hook scripts outside the `src` rule; extend the `public/**/*.js` globals block with `window`, `XMLHttpRequest`, `fetch`, `Symbol`.
- `connectors/**` lint: only `@/connectors/types` and own files may be imported. A `src/connectors/shared.ts` needs a one-line allow (`!@/connectors/shared`); `tests/lint-rule.test.ts` has cases for "another connector by alias" that must still fail.

### Tab lifecycle and the engine's slices
- One session per platform, persisted as `syncState.session = {tabId, windowId?, epoch, startedAt, mode}`; it lives for the job, not the slice. A slice ending `more` keeps it; `done`, `error`, `aborted`, disconnect close it. `buildConnector` returns `{connector, dispose}` and `runPlatformSlice` calls `dispose(result.status)` in `finally`.
- Reaper on every service worker start: close sessions with no job, unregister every `diggit-*` dynamic content script (`getRegisteredContentScripts`), and listen to `tabs.onRemoved` to abort the slice if the user closes the tab. Dynamic scripts persist across service worker restarts until unregistered; `persistAcrossSessions` defaults to true [CITED: developer.chrome.com scripting API], so set it false explicitly.
- `account()` for a capture connector = `session.open()`; it is called once per slice, so `open()` must be idempotent (re-attach).
- Serialize tab-based platforms with a single global mutex (X and LinkedIn do not run at once), but let Reddit and YouTube run in parallel with them.

### SYNC-04 plug-in
1. `recordError`: increment `consecutiveFailures` for every kind except `rate_limited`, for automatic runs only; a user-initiated run restarts the count at 1 (same pattern as `consecutiveUnknown`: `(opts.userInitiated ? 0 : existing) + 1`). `commitPage` clears it with the other markers.
2. `isAutoRetryStopped`: also true when `(row.consecutiveFailures ?? 0) >= 3`. `resumeIfNeeded` already consults it, and `Sync now` (user-initiated) bypasses it.
3. `status.ts`: new kind `paused` ("Paused after repeated errors", actions `syncNow` labelled "Try again" and `disconnect`), attention true. Reddit's existing state strings must not change.
4. `resumeIfNeeded` with `autoSync: false` (LinkedIn): never starts an incremental job; resumes an unfinished user-started job only if its session tab is still alive.
5. Test the 3-failure pause per kind (`auth_required`, `network`, `schema_changed`, `unknown`) at the store level, then the e2e isolation test below.

Risk to flag: `network` counts toward the pause under CONTEXT's "any kind except rate-limit". A laptop offline for 90 minutes pauses every platform until the user clicks Try again. Following CONTEXT; see Open Question 4.

## Dexie and permissions

- **No Dexie version bump.** `db.ts` indexes are `items: 'id, sortDate, platform, isDemo, [platform+isDemo]'` and `syncState: 'platform'` [VERIFIED: db.ts read]; every new field (`Item.lists`, `SyncStateRow.consecutiveFailures`, `session`, `consentAt`) is unindexed. Dexie only needs a version for index changes.
- **Consent:** `consentAt` on the LinkedIn `syncState` row; add `consentAt: undefined` (and `session`, `consecutiveFailures`) to `IDLE_MARKERS` so `disconnectPlatform` and `markDisconnected` clear it (both spread `IDLE_MARKERS`) [VERIFIED: store.ts:416-427, 451-461, 475]. `connectPlatform` also spreads `IDLE_MARKERS` into the new connected row, so write `consentAt` AFTER that spread or pass it in the patch.
- **Manifest** (`wxt.config.ts`): `optional_host_permissions` becomes `['https://www.reddit.com/*', 'https://www.youtube.com/*', 'https://x.com/*', 'https://www.linkedin.com/*']` (A12 resolved by user decision 2026-11-12: `https://x.com/*` only, no `twitter.com` host; logged out on x.com means the normal `auth_required` "Log in to X" state; assert-build fails on any `twitter.com` host). `scripting` is already present; do NOT add `tabs` (`assert-build` forbids it; `tabs.create`/`tabs.get` work without it and `tab.url` is exposed for hosts the extension holds). `windows.create` needs no permission.
- **CSP:** `connect-src 'self' https://www.reddit.com` stays. YouTube/X/LinkedIn requests are made by page code or the page, never by the service worker, so no `connect-src` growth (keep the privacy claim narrow). If the plan chooses a service-worker GET for the first YouTube page it must add the host, which is why in-page is recommended.
- **`assert-build.mjs`:** update the expected optional hosts list, add `capture/*-hook.js` to required files, keep forbidding `host_permissions`, `content_scripts`, `web_accessible_resources`, `cookies`, `tabs`, localhost; add a scan that the hooks contain no `.send(`/`.open(` call of their own and no `chrome-extension://`.
- **e2e manifest:** the e2e build already holds `http://localhost/*` and `http://127.0.0.1/*` up front; `registerContentScripts` `matches` and `tabs` URLs come from a per-platform resolved origin (generalise `E2E_ORIGIN_KEY` to a per-platform key while keeping `resolveRedditOrigin`).
- **Permission revoke:** `handleAccessRemoved` is Reddit-only (`origin === REDDIT_PERMISSION_ORIGIN`); generalise by matching any descriptor's `permissionOrigin`, keeping the Reddit behaviour and its tests.

## UI generalisation (the Platforms sheet is Reddit-hard-coded)
Read this session: `platforms-sheet.tsx` calls `useSyncStatus('reddit')` once and hands that row to every `PlatformRow`; `connect()` requests `REDDIT_PERMISSION_ORIGIN`; `PlatformRow` renders "Log in to Reddit", "Sync now for Reddit", "Disconnect Reddit" literally and "Coming soon" when `!info.available`; `disconnect-dialog.tsx` is titled and worded for Reddit and sends `platform: 'reddit'`; `sync-indicator.tsx` has `'Reddit needs attention'`; `App.tsx:119` computes attention from `useDerivedStatus('reddit')` only; `platform-row.tsx` `ERROR_KINDS` is a literal list.
- Make each row a self-contained container (`useSyncStatus(info.id)` inside it), pass `info` into `deriveStatus` via `ctx.platform`, and drive all wording from a copy table keyed by platform (label, domain, noun, login URL, connect note, hit-cap note, error sentences). Keep Reddit strings identical (`tests/status.test.ts` pins them, e.g. `'Diggit will ask Chrome for access to reddit.com. It only reads your saved posts and comments, using the Reddit login you already have.'`).
- Header attention: aggregate across platforms; `SyncIndicator` needs a names list for 1 platform and a count for several.
- LinkedIn row: state "Off" and a "Turn on…" primary action that opens an `AlertDialog` (already generated: `components/ui/alert-dialog.tsx`); the confirm button's click handler must call `browser.permissions.request` first, before any `await` (gesture rule already noted in `connect()` comments).
- YouTube row: show which lists synced (store `lists` seen in the last walk on the row or derive from item counts; discretion).
- Tests that currently assert "Coming soon": `e2e/platforms.spec.ts:82-95` and `e2e/sink.spec.ts:164-166`. They are about the sheet, not the Reddit connector, and must be updated when the rows go live. Likewise `tests/sync-disconnect.test.ts` "refuses a platform that has no connector" calls `disconnect('x', true)` and expects `'No connector for x'`; with X live that must change to a non-existent platform value. Confirm this reading of SC5 with the user (Open Question 7).
- Thumbnails: `result-row.tsx:124` is `const media = isReddit && item.isDemo === 0 ? undefined : item.media;`. A real YouTube item would render `<img src={media.thumbnail}>` from i.ytimg.com. The extension-page CSP has no `img-src`/`default-src`, so it would load, contacting YouTube for every displayed result. Change to `item.isDemo === 0 ? undefined : item.media` (demo items use local SVGs) until Phase 5 decides.

## Common Pitfalls

### Pitfall 1: Scroll-driven capture stalls in a hidden or occluded tab
**What goes wrong:** An inactive tab (or an unfocused window covered by other windows) does not render. Programmatic `scrollTo` changes `scrollY` but no `scroll` event, no IntersectionObserver callback and no `requestAnimationFrame` runs, so infinite-scroll pages never request the next page. The sync looks "stuck" or, worse, "finished".
**Evidence:** local experiment, Playwright's Chromium build (chromium-1248) launched as a plain process with no CDP, macOS: page reported `visibilityState: "hidden"`; over 12 s `scrollTo` took `scrollY` from 2100 to 10500 while `scroll` stayed at its initial count, IntersectionObserver callbacks stayed at 1 (never intersecting) and rAF stopped. [VERIFIED: spikes/hidden-tab/raw.mjs, run once headed before the coordinator asked me to stop headed runs; no headed re-run was done after.] The same run showed a window launched behind other apps reporting `hidden`, i.e. occlusion counts. Headless Playwright cannot reproduce it: in `spikes/hidden-tab/run.mjs` (headless) an inactive tab (`active:false`) still reports `visibilityState: "visible"`, rAF and IO keep running. [VERIFIED: same spike dir.] So CI cannot detect this problem.
**Not yet verified:** whether x.com or linkedin.com pagination actually depends on `scroll`/IO (likely) or can be driven by a synthetic `window.dispatchEvent(new Event('scroll'))` (in the headed CDP run a manual dispatch did fire handlers synchronously, but those pages were forced visible by Playwright). -> spike S2.
**How to avoid:** tiered modes in the session: (a) `first-response` (no scroll; works hidden): incremental syncs read only the first list response the page issues at load; (b) `visible-window` (deep walk): a small normal-state window opened by Diggit, used only for the first backfill or an explicit Sync now, with progress copy "Keep this window open while Diggit imports your bookmarks"; (c) `hidden-tab + synthetic scroll` only if S2 proves it works. If a visible walk stalls (no new response in 20-30 s, no authoritative end), end the slice with a `network`-class error and the job intact. Never set `exhausted` from a stall.
**Warning signs:** `scroll` counter stays 0 in the fake page during manual testing, backfills that finish at ~20 items, "reached end" at suspiciously small counts.

### Pitfall 2: Reddit-shaped cap heuristic mislabels X and YouTube
**What goes wrong:** `CAP_PAGES = 10` / `CAP_ITEMS = 900` produce `hitCap` and the Reddit-worded note for ordinary libraries. **How to avoid:** `capHint` per descriptor (`null` for none); copy per platform. **Warning:** status fine print mentioning "1,000 saves" on an X row.

### Pitfall 3: WXT runtime registration widens install permissions
`registration: 'runtime'` silently adds `host_permissions` (verified in node_modules). Use plain `public/` scripts registered through `scripting.registerContentScripts` with `persistAcrossSessions:false`. Registered file scripts should not need `web_accessible_resources` (A13: confirm by the `assert-build` result, which forbids that key).

### Pitfall 4: Orphaned tabs, windows and registered scripts
A service worker killed mid-session leaves a tab and a MAIN-world script registered for x.com/linkedin.com, which then injects into every later visit (bad for LinkedIn). **How to avoid:** session row, reaper on every worker start, `tabs.onRemoved` handling, unregister in `dispose`.

### Pitfall 5: Empty final page triggers a second full walk
The engine reads an empty page at `pageIndex > 0` as a stale cursor and restarts once. Capture connectors end with an empty response. **How to avoid:** `Page.exhausted` skips the restart; leave Reddit's default untouched.

### Pitfall 6: Remote thumbnails
See UI section. Also keep `media.thumbnail` out of search text and embeddings (it is not read by `buildEmbedText`; verified).

### Pitfall 7: Sequential platforms and the shared resume alarm
`RESUME_ALARM` is one shared name; `otherSlicesRunning()` already guards the clear. Running platforms in parallel is consistent with it, but make sure the new descriptor budgets (minutes) do not make `SLICE_SAFETY_ALARM_MIN = 1` fire mid-slice: the alarm just triggers `resumeIfNeeded`, which skips platforms with a live lease (`hasLiveLease`), so it is harmless; add a test.

### Pitfall 8: Account switch with unreliable names
Engine compares `account.name` to `row.accountName` each slice and drops the cursor on a mismatch. If X/YouTube names are sometimes missing and sometimes present, the job thrashes. Return a stable placeholder when undetectable and never alternate.

### Pitfall 9: Page-visible traces
MAIN-world hook: no globals, no `postMessage`, no DOM nodes, buffer behind a `Symbol.for` key, wrapped functions keep `name`/`length`, call the original with unmodified arguments and return the original result untouched, swallow only its own errors. On LinkedIn also consider DOM-only extraction (no patching) per A10.

## Code Examples

### MAIN-world hook (classic script, own IIFE, no globals)
```javascript
// public/capture/x-hook.js  (registered with world:'MAIN', runAt:'document_start')
(() => {
  const KEY = Symbol.for('diggit.capture');
  if (window[KEY]) return;
  const buf = []; let seq = 0;
  Object.defineProperty(window, KEY, { value: buf, enumerable: false });
  const wanted = (u) => /\/graphql\/[^/]+\/Bookmarks(\?|$)/.test(String(u));
  const push = (url, status, text) => { if (wanted(url)) buf.push({ seq: ++seq, url: String(url), status, text }); };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.addEventListener('load', () => { try { push(url, this.status, this.responseText); } catch {} });
    return open.apply(this, arguments);          // original args, original result
  };
  const f = window.fetch;
  window.fetch = function (input) {
    const p = f.apply(this, arguments);
    p.then((r) => { try { if (wanted(r.url || input)) r.clone().text().then((t) => push(r.url || input, r.status, t)); } catch {} }, () => {});
    return p;
  };
})();
```
Source pattern: twitter-web-exporter XHR hook (see Platform Findings). The SW drains with `scripting.executeScript({target:{tabId}, world:'MAIN', func: (k, after) => window[Symbol.for(k)].filter(r => r.seq > after), args:['diggit.capture', afterSeq]})` [CITED: Chrome scripting API: args must be JSON-serializable; a returned Promise is awaited].

### Registering the hook only for the session
```typescript
await browser.scripting.registerContentScripts([{
  id: 'diggit-capture-x', js: ['capture/x-hook.js'], matches: [`${origin}/i/bookmarks*`],
  world: 'MAIN', runAt: 'document_start', persistAcrossSessions: false,
}]);
// dispose(): await browser.scripting.unregisterContentScripts({ ids: ['diggit-capture-x'] }).catch(() => undefined);
// Note: unregistering does not remove scripts already injected into open tabs [CITED: Chrome scripting API]; close the tab.
```
`registerContentScripts` requires the `scripting` permission plus host permissions covering `matches` (satisfied by the granted optional host) [CITED: Chrome scripting API].

### Loose X entry parse (zod, per-entry skip)
```typescript
// Envelope strict enough to detect a format change; each entry parsed on its own.
const Env = z.object({ data: z.object({ bookmark_timeline_v2: z.object({ timeline: z.object({
  instructions: z.array(z.unknown()) }) }) }) });
// entry: entryType === 'TimelineTimelineItem' -> itemContent.tweet_results.result
// unwrap TweetWithVisibilityResults.tweet; drop TweetTombstone/TweetUnavailable (skipped++);
// text = note_tweet?.note_tweet_results?.result?.text ?? legacy.full_text; append quoted text;
// handle = core.user_results.result.core.screen_name ?? ...legacy.screen_name;
// 'invalid' children share > 20% of the page, or a non-empty page with 0 usable items => schema_changed (Reddit rule).
```

### Descriptor
```typescript
export interface PlatformInfo {
  id: Platform; label: string; available: boolean;
  permissionOrigin: string; apiOrigin: string;
  transport: 'sw-fetch' | 'in-page' | 'capture';
  autoSync: boolean; pacing?: { minMs: number; maxMs: number };
  budgetMs?: number; capHint?: { pages: number; items: number } | null;
  requiresConsent?: boolean; loginUrl: string;
}
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `playlistVideoRenderer` rows in playlist pages | `lockupViewModel` in `itemSectionRenderer`, `continuationItemViewModel` | seen in live fixtures 2026-06 (RustyPipe) | Parser must handle both; yt-dlp falls back lockup-first, renderer second |
| `legacy.screen_name` for tweet author | `core.user_results.result.core.screen_name` | by current twitter-web-exporter | Accept both |
| Extension content-script manifest declaration | Runtime registration with `scripting` | MV3 | Only `scripting.registerContentScripts` avoids install-time host warnings (WXT's own runtime mode does not) |

**Deprecated/outdated:** the YouTube Data API for Watch Later (not exposed; secondary sources), `Plasmo`, anything relying on a hard-coded GraphQL `queryId`.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | X Bookmarks pages are about 20 tweets per response | Integrating | Cap heuristic note only; pacing maths for backfill time |
| A2 | `SAPISID`/`__Secure-3PAPISID` are readable through `document.cookie` (not HttpOnly) | Pattern 2 | YouTube continuation impossible from the page; fall back to observe-only. Plan revision 2: until S1 confirms, a refused continuation is an honest partial import (04-06), never `auth_required`, never a pause strike; 04-11 switches to observe-only first pages if refuted |
| A3 | YouTube browse continuation needs the SAPISIDHASH `Authorization` header from the page origin (cookies alone insufficient) | YouTube | If not needed, simpler; if more is needed (PO token for browse), continuation fails -> deep YouTube history unreachable. Plan revision 2: a 400/401/403/redirect on the continuation is reported as a partial import (04-06), not `auth_required`; 04-11 applies the S1 verdict |
| A4 | `hl=en` in URL and `context.client.hl` makes relative-date text English and does not alter the user's language preference | YouTube dates | Date parsing silently falls back to first-seen dates |
| A5 | LinkedIn activity URN id `>> 22` equals epoch ms; a YouTube list never exposes an absolute date | LinkedIn/YouTube | Wrong LinkedIn dates; check against a known post in S3 |
| A6 | A consent interstitial (`consent.youtube.com`) can appear for fresh EU sessions | YouTube | Misclassified as `schema_changed` |
| A7 | Watch Later holds at most 5,000 items | YouTube | Only affects cap copy |
| A8 | Logged-out `/i/bookmarks` lands on `/i/flow/login` or `/login` on x.com | X | Login detection misses; shows `network` instead of `auth_required` |
| A9 | X returns `x-rate-limit-reset` epoch seconds and the XHR hook can read response headers | X | Back-off falls back to the exponential default |
| A10 | LinkedIn can detect patched `XMLHttpRequest`/`fetch` | LinkedIn | If true, MAIN hook raises restriction risk; prefer DOM extraction |
| A11 | X's web client issues GraphQL via XHR (inferred from the exporter hooking only XHR) | X | Hook both (already recommended) |
| A12 | Opening `https://x.com/*` covers bookmarks for users whose cookies were set on twitter.com | Permissions | **RESOLVED (user decision 2026-11-12):** x.com only; no `twitter.com` host permission; a user logged out on x.com gets `auth_required` "Log in to X"; build check rejects any `twitter.com` host |
| A13 | Dynamically registered file content scripts need no `web_accessible_resources` | Pitfall 3 | `assert-build` would fail; add WAR scoped to nothing on linkedin.com is NOT acceptable, so this must hold |
| A14 | Hidden-tab pagination on x.com/linkedin.com stalls the same way as the local test page | Pitfall 1 | If it works, the CONTEXT background-tab design is fine and tiered mode is unneeded |

**Needs user confirmation before becoming locked:** A3, A10, A14 and the policy items in Open Questions 1-4.

## Open Questions (RESOLVED)

1. **Hidden tab vs visible window for X/LinkedIn deep walks**
   - Known: hidden/occluded tabs fire no scroll/IO events (local test); headless CI cannot show it; CONTEXT says inactive background tab, never steals focus.
   - Unclear: whether real x.com/linkedin.com paginate in a hidden tab (A14).
   - Recommendation: user-run spike S2 (a headed Chrome with the spike build, their own account); if it stalls, adopt tiered modes: incremental in a hidden tab (first response only), deep walks in a visible window with clear progress copy. This changes the "never steals focus" decision for Connect/Sync now only; needs explicit sign-off.
   - **RESOLVED:** user adopted tiered capture — 04-CONTEXT.md Post-Research Decisions, "Tiered capture for X and LinkedIn". Spike S2 (plans 04-10/04-11) still records the live mode table.
2. **YouTube continuation is a POST.** CONTEXT: "GET-only / observe-only" and also "youtubei continuation requests". Recommendation: allow exactly one read-only POST (`/youtubei/v1/browse`, body keys limited to `context`+`continuation`) in a dedicated `transport-youtube.ts`, enforced by a unit test, a fake-server write-trap, and an ESLint carve-out for that one file; document it as a deliberate exception to "no method field". Confirm with the user.
   - **RESOLVED:** 04-CONTEXT.md Post-Research Decisions, "YouTube may make exactly one read-only POST" (implemented in plan 04-06).
3. **YouTube dates.** No absolute date is exposed. Recommendation: approximate `posted` from "N units ago" with `hl=en`; fallback first-seen with `dateKind:'saved'`. Alternative: always first-seen `saved` (honest but everything backfilled shows "today"). Confirm.
   - **RESOLVED:** 04-CONTEXT.md Post-Research Decisions, "YouTube dates: approximate posted date ... dateKind: 'posted'" (plan 04-03 Task 3).
4. **`network` failures counting toward the 3-strike pause** (CONTEXT says any kind but rate-limit). Overnight Wi-Fi loss pauses everything. Keep per CONTEXT, or exclude `network`? Confirm.
   - **RESOLVED:** 04-CONTEXT.md Post-Research Decisions, "`network` errors do not count toward the 3-strike pause" (plan 04-01 Task 1).
5. **X every 30 minutes opens a real tab** (page load, tab-strip flicker, repeated hits on x.com). Descriptor makes cadence a number; confirm 30 min stays, or use a longer X interval.
   - **RESOLVED:** 04-CONTEXT.md Post-Research Decisions, "X automatic cadence stays 30 min (first-response-only read, so cheap)" (plan 04-07).
6. **LinkedIn data contract is unknown.** Network capture or DOM cards. Decided by S3; build the connector against a synthetic fixture first.
   - **RESOLVED (deferred to spike S3):** the connector accepts both sources against synthetic fixtures with `LINKEDIN_SOURCE = 'dom'` as the default (plan 04-08); spike S3 (04-10) decides the value and 04-11 applies it. If S3 cannot run, the synthetic-fixture connector ships and the live transport is an open issue (04-CONTEXT.md "If a live spike cannot read a platform: do not stop the phase").
7. **SC5 scope.** Interpreting "its tests pass unchanged" as the Reddit connector's tests (`reddit-connector`, `sanitize-fixture`, `transport-fallback`). The shared-runtime test line in `sync-disconnect.test.ts` that uses `'x'` as the "no connector" example, and the two e2e "Coming soon" assertions, must be edited. Confirm that is acceptable.
   - **RESOLVED:** 04-CONTEXT.md Post-Research Decisions, "SC5 'its tests pass unchanged' means Reddit's connector tests ... Shared runtime/UI tests that assumed X is 'Coming soon' ... may be updated".

## Spikes for the plan (live-account items are a user checkpoint, like Phase 2's 02-05)

| ID | Question | Who/how | Pass criterion | Fallback |
|----|----------|---------|----------------|----------|
| S1 | YouTube: does the in-page GET of `list=WL`/`LL` return logged-in `ytInitialData`; does continuation POST need SAPISIDHASH; which shape (`lockupViewModel` vs `playlistVideoRenderer`); any absolute date; account name field; logged-out and consent signals | User, own account, spike build, no scratch outside the repo | 2+ pages of WL and LL parse; logged-out gives a clear signal | Fixtures + fake server; record transport as open issue |
| S2 | X: does the MAIN hook see the first Bookmarks response in an inactive tab; does hidden-tab scrolling (with and without synthetic `scroll` dispatch) paginate; visible-window pagination; end-of-list signal; handle source; XHR vs fetch | User, headed Chrome | Mode table filled in (hidden-first-response, hidden-scroll, visible-window) | Tiered modes (Open Question 1) |
| S3 | LinkedIn: network endpoint and JSON, or stable DOM card markers; pagination trigger; URN date check | User, headed Chrome, throwaway-risk acknowledged | One verified extraction path with sanitised sample | Fixture-only connector, transport an open issue |
| S4 (automatable, headless) | Hook install-before-first-request via `registerContentScripts`, buffer drain, kill-and-resume by `seq`, reaper | Playwright against fake X page | Passes in CI | n/a |

Recorded raw data from S1-S3 stays in a gitignored directory (`spike/raw/`, already ignored); sanitise with a generalised script before committing any fixture.

Spike scripts left in the repo (gitignored under `spikes/`; remove or keep deliberately): `spikes/hidden-tab/run.mjs` (headless Playwright with the e2e extension; inconclusive by design because Playwright reports every tab visible) and `spikes/hidden-tab/raw.mjs` (spawns a real headed Chromium without CDP against a local fixture page only; both scripts were run headed (several times, including the CDP-based one) before the coordinator's stop instruction, then the system-temp profiles it created were deleted; it now keeps its profile inside the repo at `spikes/hidden-tab/.profile-*` and removes it on start, not re-run since being rewritten). Headed runs are permitted only for results that need a real visible/inactive tab. One question is still open for a headed local-fixture run (no real platforms): whether a visible-but-unfocused, non-occluded popup window (`windows.create({focused:false})`) keeps firing scroll/IO events (the second headed run was inconclusive because the window launched behind other apps reported `hidden`). Fold that into spike S2.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node / pnpm | build, tests | ✓ | engines `>=22.12`, `pnpm@10.34.9` per package.json | — |
| Playwright Chromium (headless) | e2e | ✓ | `chromium-1248` and `chromium-1169` in the Playwright cache | — |
| Built e2e extension | e2e | ✓ | `.output/chrome-mv3-e2e` present (rebuild with `pnpm build:e2e` after changes) | — |
| Live X/YouTube/LinkedIn accounts | spikes S1-S3 | user only | — | Fixtures + fake servers |
| `gsd-tools` research seams (`research-plan`, `package-legitimacy`) | tooling | not used | — | built-in WebSearch/WebFetch used; no packages added |

## Validation Architecture
Skipped: `workflow.nyquist_validation` is `false` in `.planning/config.json` [VERIFIED: file read]. Test approach in brief (for the planner's task design):
- **Vitest contract tests** per connector against fixtures: envelope break -> `schema_changed`; non-empty page with no usable item -> `schema_changed`; placeholders/tombstones skipped and counted; login/redirect -> `auth_required`; 429 -> `rate_limited`; lists merge (item in both lists is one row with both tags); cursor encode/decode; SAPISIDHASH deterministic for a fixed `ts`; hook unit test with fake `XMLHttpRequest`/`fetch` classes in Node; store tests for `consecutiveFailures`; engine tests for `capHint`, `exhausted`, per-platform pacing.
- **SC5 mechanical check:** a Vitest/CI test that `git diff --name-only <phase base>..HEAD -- src/connectors/reddit` is empty and the three Reddit test files are byte-identical.
- **Playwright e2e:** `e2e/fake-youtube-server.ts` (HTML with `ytcfg.set` + `ytInitialData`, POST `/youtubei/v1/browse`, write traps on edit/like endpoints, `assertReadOnly` allowing POST only to that path), `fake-x-server.ts` (page that issues its own XHR on load and on scroll; login redirect without cookie), `fake-linkedin-server.ts`. Use distinct session cookie names per fake (cookies are shared across ports on one host). The isolation spec: X logged out (and 3 automatic failures -> "Paused after repeated errors") while Reddit and YouTube sync and every item stays searchable; "Sync now" resumes. Headless cannot show hidden-tab behaviour (Pitfall 1), so label e2e capture specs accordingly.

## Security Domain

Enabled (`security_enforcement` true, ASVS level 1 in config).

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (uses the user's existing sessions) | — |
| V3 Session Management | partial | SAPISID read in-page only; never stored, logged or messaged; hash computed per request |
| V4 Access Control | yes | `sender.id === runtime.id` on every `bgMsg` handler (existing); host access only via optional permission requested in a gesture; re-check `permissions.contains` in `connectPlatform` (existing) |
| V5 Input Validation | yes | zod at every boundary; treat tab-returned data (executeScript results, hook buffer) as untrusted page content; text only, length-capped (`MAX_TEXT_CHARS`-style), IDs regex-validated before use in URLs; `safeHref` keeps https-only links |
| V6 Cryptography | partial | `crypto.subtle` SHA-1 only for the protocol header; no custom crypto |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Hostile page forges the capture buffer | Spoofing/Tampering | Parse with zod, text only, no HTML rendering, URL rebuilt from validated IDs (never trust a captured permalink) |
| Write request through a platform transport | Tampering | Path allow-lists, single allow-listed POST, fake-server write traps, ESLint network-global rule, source-scan tests |
| Orphaned injected script keeps running on a platform | Information disclosure | `persistAcrossSessions:false`, reaper, dispose |
| Extension fingerprinting on LinkedIn | Information disclosure | No `web_accessible_resources`, no persistent injection, `assert-build` guard |
| Remote image requests leak what the user sees | Information disclosure | Hide `media` for real items until Phase 5 |
| Credentials or tokens in logs | Information disclosure | Log error kinds only (existing `recordError` stores `{kind, at, retryAt}`) |
| Account restriction from automation | Denial of service (to the user) | Slow jittered pacing, no retries on challenge/checkpoint (`platform_blocked`), LinkedIn manual-only, consent copy never says "safe" |

## Project Constraints (from CLAUDE.md)
- Chrome desktop MV3; all data on-device; read-only against all platforms; no Diggit servers or telemetry.
- UI: shadcn/ui components and tokens only; app code has no arbitrary Tailwind values (lint-enforced); no new off-system styling.
- Stack pinned: WXT 0.21, React 19, TypeScript 6.0.x, Tailwind 4, Dexie 4.4.6, zod; pnpm on Node 24.
- Optional host permissions requested at connect time; no `<all_urls>`; no content scripts declared in the manifest.
- Offscreen document hosts search/embeddings; service worker is a stateless dispatcher with resumable, Dexie-persisted jobs; register listeners synchronously.
- GSD workflow: file edits go through a GSD command; this document is research output only.
- User memory: stay inside the repo (no installs, downloads or scratch dirs outside it); no headed browser runs (coordinator instruction this session).

## Sources

### Primary (HIGH confidence)
- Repo files read this session: `04-CONTEXT.md`, `REQUIREMENTS.md`, `STATE.md`, `research/PITFALLS.md` (lines 1-485), `02-CONTEXT.md`, `02-SPIKE.md`, `02-PATTERNS.md`, `src/connectors/types.ts`, `src/connectors/reddit/*`, `src/sync/{runtime,registry,engine,store,status,backoff,transport-fetch,transport-tab,transport-fallback}.ts`, `src/entrypoints/background.ts`, `src/db/db.ts`, `src/components/{platforms-sheet,platform-row,disconnect-dialog,sync-indicator,platforms-button,result-row}.tsx`, `src/embed/embed-text.ts`, `src/hooks/use-sync-status.ts`, `wxt.config.ts`, `scripts/assert-build.mjs`, `eslint.config.js`, `package.json`, `tests/{status,sync-connect,sync-disconnect,sync-runtime-alarm,sync-engine}.test.ts`, `e2e/{fake-reddit-server,fixtures,platforms.spec}.ts`
- `node_modules/wxt/dist/types.d.mts` and `dist/internal/manifest.mjs` (runtime registration adds `host_permissions`)
- developer.chrome.com/docs/extensions/reference/api/scripting (registerContentScripts, world, persistAcrossSessions, injectImmediately, args serialization)
- Local experiments: `spikes/hidden-tab/raw.mjs` (headed, once), `spikes/hidden-tab/run.mjs` (headless)

### Secondary (MEDIUM confidence)
- yt-dlp `yt_dlp/extractor/youtube/_base.py` and `_tab.py` on GitHub (ytInitialData/ytcfg extraction, auth headers, lockupViewModel paths, continuation flow)
- codeberg.org/ThetaDev/rustypipe/pulls/78 (lockupViewModel in playlist pages, 2026-06-25 fixture)
- prinsss/twitter-web-exporter `src/modules/bookmarks/api.ts`, `src/utils/api.ts`, `src/core/extensions/manager.ts` (Bookmarks shape, XHR hook)
- developer.chrome.com content-scripts concepts (worlds, window.postMessage)
- BleepingComputer / Tom's Hardware reports on LinkedIn extension probing (via search results)

### Tertiary (LOW confidence, marked for validation)
- contextbolt.com saved-posts guides (page is JS-rendered infinite scroll, no cap documented)
- laoujin.github.io YouTube auth survey (PO tokens, WL notes)
- Any LinkedIn/X endpoint naming not tied to a source above

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, no new packages; existing infrastructure read directly.
- Engine/registry/UI changes: HIGH, based on files read; behaviour changes are additive.
- YouTube: MEDIUM, parse shapes from yt-dlp and RustyPipe; continuation auth unverified.
- X: MEDIUM-LOW, response shape from an open-source exporter; capture-in-hidden-tab unproven.
- LinkedIn: LOW, no verified data contract.
- Pitfalls: MEDIUM-HIGH; Pitfall 1 measured locally but not on the real sites.

**Research date:** 2026-11-12
**Valid until:** 7 days for platform-internal shapes (they change without notice); 30 days for the repo-side integration findings.

# Phase 2: Reddit Sync End to End - Research

**Researched:** 2026-11-01
**Domain:** MV3 service-worker sync engine + Reddit cookie-session JSON connector, Dexie v2 schema, optional host permissions, Playwright E2E for sync/resume
**Confidence:** MEDIUM overall. Chrome platform mechanics and in-repo facts are HIGH. Everything about what Reddit's logged-in `.json` endpoints do today is MEDIUM-LOW: it cannot be verified without a live account, and Reddit changed its JSON access rules two weeks ago (see Summary). The plan must start with a live-account spike.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Reddit Connection and Data**
- Transport: the service worker fetches Reddit's own JSON listing (`/user/{me}/saved.json`, 100 per page, `after` cursor; username from the logged-in session, e.g. `/api/me.json`) using the user's existing session cookies. Access comes from an **optional** host permission for `reddit.com` requested via `chrome.permissions.request` in the Connect click handler (user gesture). No install-time host permission. This must be confirmed in the phase research spike (cookies sent from SW, no Origin rejection, rate-limit headers); if it fails, fall back to an injected same-origin fetch in a Reddit tab behind the same Transport interface.
- Indexed fields: posts (`t3_`) → title, selftext body, subreddit (as `context`), author. Comments (`t1_`) → comment body as `text`, parent post title (`link_title`) as `title`, subreddit, author. `[removed]` / `[deleted]` bodies are dropped (title-only). NSFW flag (`over_18`) is stored; NSFW items show normally in the full page (an overlay hide setting comes later).
- Date: posted date (`dateKind: 'posted'`, `created_utc`), because Reddit does not expose save time. Listing order is kept as a secondary "saved order" field for later use.
- No remote thumbnails for Reddit in Phase 2: text rows only, no `img-src` CSP change, nothing loaded from Reddit image servers. Revisit for YouTube in Phase 5.

**Sync Engine Behaviour**
- Background sync every 30 min while Chrome is open via `chrome.alarms` (`persistAcrossSessions` set explicitly; verified/recreated on every SW start). Backfill runs in short resumable slices with a 30 s resume alarm; progress (cursor + page of items) is committed in the same Dexie transaction so an SW kill loses at most one page; a lease prevents two SW wake-ups running the same connector.
- Pace: one request at a time per platform, 2–5 s jittered pause between pages. On 429/5xx honour `Retry-After`, otherwise exponential back-off (1 min doubling to max 1 h), persisted in Dexie so it survives restarts.
- Incremental sync stops once a whole page contains only already-known items (stop-on-overlap) or at the end of the listing. Backfill records `reachedEnd` vs `hitCap` (Reddit's ~1,000 limit) honestly.
- Accumulate, never mirror: items absent from Reddit's listing are never deleted; track `lastSeenAt` / `stillListed`. Only an explicit user delete removes data. Dedupe on Reddit fullname (`reddit:t3_xxx` / `reddit:t1_xxx`).

**Status and Controls in the Full Page**
- A "Platforms" button in the existing header opens a shadcn Sheet listing each platform (Reddit active; X, YouTube, LinkedIn shown as "Coming soon") with Connect / Sync now / Disconnect per platform and "Sync all" at the top. Phase 6 grows this into the control centre.
- Status wording: "Not connected" · "Syncing… 340 items" · "Synced 5 min ago · N items" · error sentence plus an action button, e.g. "Log in to Reddit" (opens reddit.com/login), "Reddit asked Diggit to slow down. Retrying at 14:05", "Diggit needs an update for Reddit". The header shows a compact indicator while anything syncs.
- Disconnect: AlertDialog with checkbox "Also delete Reddit's N items from Diggit", unchecked by default. Disconnecting removes the optional host permission and stops syncing.
- Demo library and real data are independent: the existing Demo switch controls only `isDemo` items and never touches real Reddit items.

**Safety and Testing**
- Read-only enforced in code: the shared Transport allows GET only, and a unit test fails on any other method. An ESLint import-boundary rule keeps `connectors/*` from importing `db/` or each other (connectors are pure: fetch page → normalise).
- Every Reddit response is parsed with a zod schema. Parse failure → `schema_changed` ("Diggit needs an update"), with no writes and no "0 items". A login redirect / HTML / 401/403 maps to `auth_required`, not `schema_changed`. Shared error taxonomy: `auth_required`, `rate_limited`, `schema_changed`, `network`, `platform_blocked`, `unknown`, each with a human sentence and next step.
- Tests: sanitised recorded Reddit JSON fixtures drive Vitest contract tests (parser, normaliser, state machine, back-off, merge/no-duplicate, no-delete-on-absence). Playwright E2E runs against a local fake Reddit server (e2e builds add a localhost host permission), covering import, resume after SW termination, no duplicates, re-sync, schema-change and logged-out states, and disconnect + delete.
- Live verification: a manual smoke test at UAT with the user's real Reddit account (saves import; the saved list is identical before and after).

**UI Lint Decision (user, 2026-11-01, during UI-SPEC review)**
- The generated shadcn `sheet.tsx` and `alert-dialog.tsx` overlays keep `bg-black/10`; a two-file ESLint override exempts exactly those files from the black/white colour ban (the user chose this over swapping in a token scrim).

### Claude's Discretion
- Dexie schema additions (e.g. `syncState`, per-item `lastSeenAt`/`stillListed`/`nsfw`/`savedOrder`) and the version upgrade, connector/transport/registry file layout, message names, exact alarm names, and lease duration — within the decisions above.

### Deferred Ideas (OUT OF SCOPE)
- Importing Reddit's data-export file to extend history beyond the 1,000 cap (later).
- "Hide NSFW in overlay" setting (Phase 4/6).
- Visible "no longer on Reddit" row flag (data tracked now; UI later).
- User-configurable sync cadence (Phase 6 settings).
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| CONN-01 | Connect/disconnect each platform individually; site access asked only at connect | `optional_host_permissions` + `permissions.request` inside the page click handler (no await before it), `permissions.remove` on disconnect, `permissions.onRemoved` listener (Standard Stack, Pattern 4, Pitfall 7) |
| CONN-03 | Reddit saved posts and comments imported with existing logged-in session | Transport/credentials findings, endpoint list, zod schemas, normaliser mapping, spike protocol (Pattern 1, 2, Spike) |
| CONN-06 | Full-history import on first connect; resumes after browser close/extension restart without loss or duplicates | Checkpointed job + lease + atomic page commit + resume alarm + stale-cursor handling (Pattern 3, Pitfalls 3-5) |
| SYNC-01 | Background sync, polite pace, backs off | `alarms` (30 min + 30 s resume), jittered pacing, persisted back-off, `Retry-After: 0` gotcha (Pattern 3, Pitfall 2) |
| SYNC-02 | "Sync now" for one or all platforms | `sync.run` message, lease makes double-start safe (Pattern 5) |
| SYNC-03 | Per-platform status: connected, syncing + count, last synced, plain-language error | `syncState` row + Dexie `liveQuery`, count via compound index, error taxonomy mapping table (Pattern 6) |
| SYNC-05 | Format change → "Diggit needs an update"; never "0 items", never deletes | Envelope-vs-item zod strategy, zero-item guard, stillListed only after a complete walk (Pattern 2, Pitfalls 4, 9) |
| SYNC-06 | Items stay searchable after dropping off the list; re-syncs never duplicate | Accumulate-merge function, `reddit:t3_/t1_` primary key, never degrade stored text (Pattern 7) |
| SYNC-07 | Never changes anything on any platform | GET-only transport with origin+path allowlist, ESLint `no-restricted-globals`/imports, fake-server request log assertion (Pattern 8) |
| SET-02 | Delete one platform's data, offered on disconnect | Single transaction delete via `[platform+isDemo]` + `meta.seq` bump (Pattern 4) |
</phase_requirements>

## Summary

The transport decision in CONTEXT (service-worker `fetch` with `credentials: 'include'` under a runtime-granted optional host permission) is plausible in Chrome, but **it cannot be confirmed from this desk and the Reddit side has just become volatile**. What I could confirm: (1) Chromium's own browser test treats a request as same-site for SameSite cookies when the initiator is an extension with access to the target URL (tested for extension pages, not explicitly for service workers); (2) a service worker is not CORS-limited for hosts it holds permission for, but `fetch()` defaults to `credentials: 'same-origin'`, so `credentials: 'include'` is mandatory; (3) logged-out requests to `www.reddit.com/api/me.json` and `/user/*/saved.json` currently return **403 `text/html`** with `retry-after: 0` and `server: snooserv` (I reproduced this with curl this session), and multiple October 2026 sources report Reddit stopped serving JSON to signed-out visitors on or about 2026-10-16, with an unconfirmed Reddit announcement about deprecating JSON endpoints without authentication. Nothing I found tests a logged-in cookie session from an extension. So the risk is not "does the SW send cookies" (likely yes) but "does Reddit still serve cookie-authenticated `www.reddit.com/*.json` at all, and does it distinguish a logged-out user from a blocked client".

Consequently the plan must (a) open with a **live-account transport spike** (human-in-the-loop, one task, early) that records real responses for logged-in, logged-out and the 1,000-cap end, and (b) build the connector against a `Transport` interface with two implementations (`sw-fetch`, primary; `tab-fetch` via `scripting.executeScript` in an open reddit.com tab, fallback) chosen by one constant, so the spike result flips an import, not an architecture. Everything else in the phase (engine, store, scheduler, status UI, tests) is independent of the spike outcome and can be planned and built in parallel with fixtures that the spike later replaces with sanitised real recordings.

The rest of the phase is conventional but has several correctness traps worth designing in: an atomic page-commit (items + cursor + `meta.seq` in one Dexie transaction, no network awaits inside), an expiring lease, never degrading stored text when Reddit later shows `[deleted]`, marking `stillListed=false` only after a complete walk, treating an empty page from a resumed cursor as a stale cursor rather than the end of the list, and `Retry-After: 0` (observed) not being a licence to retry immediately.

**Primary recommendation:** Plan Wave 0 as (1) Dexie v2 + `zod` + manifest changes + shadcn adds, (2) a manual live-Reddit transport spike behind the `Transport` interface that also produces sanitised fixtures, (3) the pure engine/connector/store with an injected clock, sleep, random and failpoints; then SW glue, then UI, then E2E (fake Reddit server, real `Target.closeTarget` SW kill with a logic-level fallback).

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Permission prompt (`permissions.request`) | Extension page (`app.html`) | — | Needs a user gesture; the service worker has none. Page requests, then messages the SW |
| Sync orchestration, alarms, lease, back-off | Service worker | Dexie (persisted state) | SW is the only always-available context with `alarms`/`permissions` events; it must be stateless, all state in Dexie |
| Fetching Reddit pages | Service worker (`Transport`) | Reddit tab via `scripting` (fallback only) | Host permission is held by the extension origin; no content script needed |
| Parsing / normalising responses | Pure modules in `src/connectors/reddit` | — | No `browser.*`, no Dexie: Node-testable, import-boundary enforced |
| Persisting items, cursor, status | Dexie (`items`, `syncState`, `meta`) | — | Dexie is the source of truth (Phase 1); one transaction per page |
| Making items searchable | Offscreen search Worker (existing) | — | Already reconciles on `meta.seq`; no new wiring |
| Status display, Connect/Sync/Disconnect UI | Extension page (`app.html`) | Dexie `liveQuery` | UI reads `syncState` and a compound-index count, writes only through SW messages (plus the permission call) |
| Disconnect + delete data | Service worker (single transaction) | Page (confirms, revokes permission) | Revoke + delete + stop jobs must be sequenced against a possibly running slice |

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| zod | 4.6.7 (pin exact) | Validate every Reddit response at the boundary | Planned in STACK.md, not yet installed [VERIFIED: `ls node_modules` and `grep '"zod"' package.json` this session: absent]. `npm view zod version` = 4.6.7 |
| dexie / dexie-react-hooks | 4.4.6 / 4.4.0 (installed) | `syncState` table, live status, atomic page commit | Already the Phase 1 source of truth [VERIFIED: package.json] |
| @webext-core/messaging | 4.0.0 (installed) | `sync.*` messages on the existing `bgMsg` | Existing disjoint-protocol pattern [VERIFIED: src/messaging/protocol.ts:1-26] |
| WXT | 0.21.5 (installed) | `manifest` as a function of `mode` (e2e/spike host permissions) | WXT docs: "You can also define the manifest as a function ... based on the target browser, mode, and more." [CITED: wxt.dev/guide/essentials/config/manifest.html] |

### Supporting
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| shadcn components `sheet`, `alert-dialog`, `checkbox`, `item` (+ `separator`) | CLI 4.22.1 (`pnpm dlx shadcn@4.22.1 add ...`) | Platforms sheet, disconnect dialog | UI-SPEC registry check returned 200 for all five on 2026-11-01 [CITED: 02-UI-SPEC.md Component Inventory] |
| Node `http` (built-in) | Node 24.22.2 | Fake Reddit server for Playwright | No dependency needed |
| @playwright/test | 1.64.1 (installed) | E2E, `browser.newBrowserCDPSession()` for SW kill | Already installed |
| fake-indexeddb | 6.2.6 (installed) | Store/engine tests in Node | Already wired via `setupFiles` in vitest.config.ts |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| SW `fetch` transport | Injected fetch in a reddit.com tab (`scripting.executeScript`) | Needs `scripting` permission and an open Reddit tab; sends Origin = reddit.com and is exactly what the site's own code looks like. Keep as the spike-gated fallback behind the same interface |
| Reddit OAuth API | — | Out of scope: needs an app registration/secret in the shipped extension, and BigIdeasDB reports new public API access is no longer accepted as of 2026-10-31 [CITED: search result, bigideasdb.com; not independently verified] |
| `chrome.storage.local` for sync state | Dexie `syncState` | Dexie lets the page `liveQuery` it and lets the page-commit be one atomic transaction with items. Use Dexie |

**Installation:**
```bash
pnpm add zod@4.6.7 --save-exact
pnpm dlx shadcn@4.22.1 add sheet alert-dialog checkbox item
```

**Version verification:** `npm view zod version` returned `4.6.7`, `time.modified` 2026-10-12, `time.created` 2020-03-07 [VERIFIED: npm registry].

## Package Legitimacy Audit

| Package | Registry | Age | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| zod | npm | 6.6 yrs (created 2020-03-07) | ~443M/wk | github.com/colinhacks/zod | SUS (reason `too-new`: only because the 4.6.7 version was published 2026-10-12) | Approved by judgement: long-established, named in STACK.md, no postinstall. Per the gate the planner still adds a `checkpoint:human-verify` before the install; it is a formality |

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** zod (version-age signal only, see above)

The shadcn components are repo-owned copies from the official registry (no new npm packages beyond what `shadcn add` writes; check the diff of `package.json` after the add).

## Architecture Patterns

### System Architecture Diagram

```
 app.html (extension page)                     chrome://extensions / OS
 ┌──────────────────────────┐                  (user may revoke site access)
 │ Platforms sheet          │                         │ permissions.onRemoved
 │  Connect click ──────────┼─ permissions.request ──►│  (Chrome prompt, gesture)
 │  Sync now / Sync all     │            │granted     ▼
 │  Disconnect dialog       │            ▼       ┌─────────────────────────────┐
 │  useLiveQuery(syncState, │──bgMsg──► SERVICE WORKER (stateless dispatcher)   │
 │   compound-index count)  │ sync.connect│       │ top-level listeners:          │
 └───────────▲──────────────┘ sync.run    │       │  alarms.onAlarm, onStartup,   │
             │ liveQuery      sync.disconnect     │  onInstalled, permissions.    │
             │                            │       │  onRemoved, bgMsg handlers    │
   ┌─────────┴───────────┐                ▼       │ every wake: ensureAlarms()    │
   │ DEXIE `diggit` v2   │◄── page commit ─┤       │  + resumeIfNeeded()           │
   │ items / syncState / │   (ONE tx:      │       └──────────────┬───────────────┘
   │ meta(seq)           │   items+cursor  │                      │ acquire lease (CAS in Dexie)
   └─────────▲───────────┘   +seq bump)    │                      ▼
             │ liveQuery(meta.seq)         │       ┌─────────────────────────────┐
   ┌─────────┴───────────┐                 │       │ SYNC ENGINE (pure, injected  │
   │ OFFSCREEN search    │                 └───────┤ clock/sleep/random/failpoints)│
   │ Worker (unchanged)  │                         │ runSlice(): loop pages until  │
   └─────────────────────┘                         │ budget/end/error/abort        │
                                                   └───────┬─────────────┬────────┘
                                                           │ getPage(cursor)
                                      ┌────────────────────▼───┐   ┌─────▼──────────────┐
                                      │ CONNECTOR reddit (pure)│   │ TRANSPORT (GET-only,│
                                      │ buildUrl → parse(zod)  │──►│ origin+path allowlist)│
                                      │ → normalise → Page     │   │ sw-fetch | tab-fetch │
                                      │ or ConnectorError{kind}│   └─────┬───────────────┘
                                      └────────────────────────┘         │ HTTPS, credentials:'include'
                                                                         ▼
                                                              www.reddit.com (or fake server in e2e)
 Alarms: `diggit-sync` every 30 min (persistAcrossSessions:true), `diggit-resume` one-shot 30 s
```

### Recommended Project Structure
```
src/
├── connectors/
│   ├── types.ts            # Connector, Transport, Page, ConnectorError, ErrorKind (pure)
│   └── reddit/
│       ├── schema.ts       # zod: listing envelope, t3, t1, me
│       ├── normalize.ts    # t3/t1 -> NormalizedItem (placeholder filter, markdown-light)
│       ├── classify.ts     # (status, content-type, url, body-sniff) -> ErrorKind
│       └── index.ts        # createRedditConnector({ origin, transport })
├── sync/
│   ├── engine.ts           # runSlice(deps): pure orchestration
│   ├── store.ts            # Dexie: lease CAS, commitPage, merge, markUnseen, disconnect
│   ├── backoff.ts          # pure: nextDelay(attempts, retryAfter, jitter)
│   ├── status.ts           # pure: SyncStateRow -> UI status (sentence kind, action)
│   ├── transport-fetch.ts  # the ONLY file that calls fetch() (lint-enforced)
│   ├── transport-tab.ts    # fallback, built only if the spike requires it
│   └── registry.ts         # PLATFORMS array: meta + connector factory (Phase 5 adds rows)
├── db/db.ts, items.ts      # v2 schema; bumpSeq shared
└── entrypoints/background.ts  # thin: listeners + calls into src/sync
tests/                      # fixtures in tests/fixtures/reddit/*.json (sanitised)
e2e/                        # fake-reddit-server.ts, sync.spec.ts
```

### Pattern 1: Transport interface, GET-only, allowlisted
**What:** `Transport.get(url, { signal }) => Promise<RawResponse>` where `RawResponse = { status, url, redirected, contentType, headers, text() }`. There is no method parameter. The implementation checks `new URL(url).origin === allowedOrigin` and a per-connector path allowlist before calling `fetch`. It is the only code that references `fetch`.
**When to use:** every connector request, including Phase 5.
**Example:**
```typescript
// src/sync/transport-fetch.ts  (the only file allowed to call fetch; see ESLint rule below)
export function createFetchTransport(allow: { origin: string; paths: RegExp[] }): Transport {
  return {
    async get(url, { signal }) {
      const u = new URL(url);
      if (u.origin !== allow.origin || !allow.paths.some((p) => p.test(u.pathname))) {
        throw new Error('Transport: blocked request');          // never reaches the network
      }
      const res = await fetch(u, {
        method: 'GET',
        credentials: 'include',   // fetch() defaults to 'same-origin': cookies would NOT be sent without this
        cache: 'no-store',
        redirect: 'follow',       // detect login redirects via res.redirected / res.url
        signal,
      });
      return {
        status: res.status,
        url: res.url,
        redirected: res.redirected,
        contentType: res.headers.get('content-type') ?? '',
        header: (n) => res.headers.get(n),
        text: () => res.text(),
      };
    },
  };
}
```
Do not set `User-Agent`, `Origin`, `Referer` or any `x-reddit-*` header and do not use `declarativeNetRequest` to rewrite headers: forging is ban-bait and a Web Store "deceptive behaviour" risk [CITED: .planning/research/PITFALLS.md "Never imitate or forge"].

### Pattern 2: Connector = URL builder + zod parse + normalise + classify (pure)
**Endpoints (to be confirmed by the spike):**
- `GET {origin}/api/me.json` → logged-in `{ "kind": "t2", "data": { "name": "..." , ... } }` [ASSUMED]; logged-out historically `{}` with HTTP 200 [ASSUMED], today probably 403 HTML (see Pitfall 1).
- `GET {origin}/user/{name}/saved.json?limit=100&raw_json=1[&after={fullname}]` returns a `Listing` of mixed `t3` and `t1` children, newest save first [ASSUMED: matches PRAW/Reddit docs and the third-party reports below]. Always send `raw_json=1` (otherwise `&amp;`, `&lt;` entities appear in titles and bodies) [ASSUMED, long-standing Reddit behaviour].
- Username validation before URL building: `^[A-Za-z0-9_-]{3,20}$` [ASSUMED Reddit username rule], then `encodeURIComponent`.

**Listing shape to encode (field names from the community-maintained Reddit JSON wiki: `link_title` "appears when a comment is shown outside its thread, such as on user pages", `over_18`, `selftext`, relative `permalink`) [CITED: github.com/reddit-archive/reddit/wiki/json, via search result; wiki is old/community-maintained]:**
```typescript
// src/connectors/reddit/schema.ts  -- minimal REQUIRED fields only; extra keys are stripped by zod
import { z } from 'zod';
const num = z.number();                       // created_utc is epoch SECONDS, may be a float [ASSUMED]
export const T3 = z.object({
  kind: z.literal('t3'),
  data: z.object({
    name: z.string().regex(/^t3_[a-z0-9]+$/),
    title: z.string(),
    selftext: z.string().default(''),
    subreddit: z.string(),
    author: z.string(),                       // '[deleted]' for removed accounts (string, not null) [ASSUMED: verify in fixtures]
    created_utc: num,
    permalink: z.string().startsWith('/'),
    url: z.string().default(''),
    over_18: z.boolean().default(false),
  }),
});
export const T1 = z.object({
  kind: z.literal('t1'),
  data: z.object({
    name: z.string().regex(/^t1_[a-z0-9]+$/),
    body: z.string(),
    link_title: z.string().default(''),
    subreddit: z.string(),
    author: z.string(),
    created_utc: num,
    permalink: z.string().startsWith('/'),
    over_18: z.boolean().default(false),      // present on comments in user listings? [ASSUMED] -> default false is the safe parse
  }),
});
export const Listing = z.object({
  kind: z.literal('Listing'),
  data: z.object({ after: z.string().nullable(), children: z.array(z.unknown()) }),
});
```
**Two-level parse (SYNC-05):** (1) parse the envelope with `Listing`; failure → `schema_changed`. (2) parse each child with the matching schema. Unknown `kind` or per-child failure is counted. If more than 20% of children in a page fail (or all of a page with ≥1 child fail) → `schema_changed`; otherwise skip the failed children and add the count to `syncState.skipped` for diagnostics. One odd post must not brick sync, and a field Reddit adds or removes from fields we don't require must not trip the alarm. Page-level `schema_changed` means **no write at all for that page** and the job cursor does not advance. [Recommendation; the 20% threshold is discretionary.]

**Normaliser mapping** (CONTEXT):
| Item field | t3 post | t1 comment |
|---|---|---|
| `id` | `reddit:${name}` (`reddit:t3_abc`) | `reddit:${name}` (`reddit:t1_xyz`) |
| `kind` (new) | `'post'` | `'comment'` |
| `title` | `title` | `link_title` (omit when empty) |
| `text` | `selftext` unless `[removed]`/`[deleted]`/empty → `''` | `body` unless `[removed]`/`[deleted]` → `''` |
| `context` | `subreddit` (UI adds `r/`) | `subreddit` |
| `author` | `author` | `author` |
| `url` | `https://www.reddit.com${permalink}` (fixed web origin, NOT the injected API origin) | same |
| `sortDate` / `dateKind` | `Math.round(created_utc*1000)` / `'posted'` | same |
| `nsfw` | `over_18` | `over_18` |

Build `url` from a hard-coded `https://www.reddit.com` so the e2e fake-server origin never leaks into stored items (and `safeHref` accepts only https) [VERIFIED: src/lib/safe-href.ts requires `protocol === 'https:'`].

### Pattern 3: Checkpointed job, atomic page commit, lease, slices
**What:** one `syncState` row per platform holds the job. A slice = loop { renew lease → wait pacing → `connector.getPage(cursor)` → **one Dexie transaction**: merge items, advance cursor/counters, bump `meta.seq` → check budget }. No `fetch`/`sleep`/messaging inside the transaction (Dexie transactions auto-commit when awaiting non-Dexie promises).
```typescript
// src/sync/store.ts (sketch)
await db.transaction('rw', db.items, db.syncState, db.meta, async () => {
  await mergeItems(page.items, { runStartedAt, orderBase });   // Pattern 7
  await db.syncState.update('reddit', {
    'job.cursor': page.next, 'job.pageIndex': job.pageIndex + 1,
    'job.itemsSeen': job.itemsSeen + page.items.length,
    'lease.expiresAt': now + LEASE_MS,
  });
  await bumpSeq();                                            // same as src/db/items.ts bumpSeq
});
```
**Why this resumes:** the cursor only moves in the same commit that stored the page that cursor produced. A kill before commit re-fetches that page (idempotent upsert, no dup); a kill after commit continues at the next cursor.

**Slice budget and SW lifetime:** SW idle timeout is 30 s; any extension API call resets it; a single `fetch()` response taking more than 30 s kills it [CITED: STACK.md §5, Chrome SW lifecycle docs]. Recommend: per-request `AbortSignal.timeout(20_000)`; slice wall-clock budget about 25 s; call a trivial extension API (`browser.runtime.getPlatformInfo()`) after each page as a keep-alive; when the budget is spent and the job is not finished, create the one-shot `diggit-resume` alarm (30 s) and return. With 2-5 s pacing a 1,000-item import (10 pages) is about 40-60 s of pacing, so 2-3 slices. Never rely on `setTimeout` to keep the SW alive.

**Lease:** `lease: { holder: string; expiresAt: number }` in the row; acquire by compare-and-set inside a `rw` transaction on `syncState` (free, or `expiresAt < now`, or same holder). Duration 45 s, renewed with every page commit. A killed SW leaves the lease until expiry, so `diggit-resume` finding a live lease just re-arms itself for another 30 s. Release (clear) on clean slice end, error, or abort. [Recommendation; duration is Claude's discretion per CONTEXT.]

**Resume on every wake:** at SW top level (not awaited before listener registration) run `ensureAlarms()` and `resumeIfNeeded()`: connected, a job exists or the periodic alarm is due, not backing off (`backoff.until <= now`), lease free. Pacing is persisted too (`lastRequestAt`), so any trigger (action click, message) honours the 2-5 s gap.

**Job modes:** `backfill` (cursor walk from the top, ends at `after === null`; records `reachedEnd` or `hitCap`) and `incremental` (walk from the top, stop when a whole page is already known). Use `backfill` until the first complete walk. `hitCap` heuristic: `after === null` reached after 10 or more pages **or** the walk's `itemsSeen >= 900` [ASSUMED; a developer report saw paging stop at 938 items, PRAW-based reports say the listing tops out around 1,000 at 100 per request: CITED search result, github.com/avinashbot/redd/issues/47 and contextbolt.com; unofficial]. Otherwise `reachedEnd`.

**Back-off:** `delay = max(retryAfterSeconds (if > 0), min(60 s * 2^(attempts-1), 3600 s)) + jitter`; persist `backoff: { attempts, until }`; reset on a successful page. **`Retry-After: 0` was observed on a 403 from Reddit this session** [VERIFIED: curl, logged-out request to `/api/me.json`, header `retry-after: 0`], so a value of 0 or NaN must be treated as absent, never as "retry now". Read `x-ratelimit-remaining`/`x-ratelimit-reset` if present and pause until reset when remaining is below 2 (cap 10 min), but never depend on them existing [ASSUMED they are sent on www `.json`; the spike records what is actually present].

**Per-error behaviour (keep the cursor on every error so the next run resumes):**
| Kind | Auto-retry | State |
|---|---|---|
| `rate_limited` (429) | yes, at `backoff.until` via a one-shot alarm | `Sync now` disabled until then |
| `network` (fetch TypeError, 5xx, timeout) | yes, same back-off | — |
| `platform_blocked` | yes, hours-scale back-off (start 1 h) | `Sync now` disabled until then |
| `auth_required` | only the regular 30 min alarm tries again (one cheap `me.json`); plus the page's on-focus sync after "Log in to Reddit" | job and items kept |
| `schema_changed` | no, until the extension version changes (`syncState.failedVersion !== runtime.getManifest().version`) | paused; "Check for updates" |
| `unknown` | back-off, and stop after 3 consecutive failures until a manual `Sync now` | — |

### Pattern 4: Connect / disconnect / permission lifecycle
- Manifest (`wxt.config.ts`, function form): add `alarms` to `permissions`; `optional_host_permissions: ['https://www.reddit.com/*']`. `unlimitedStorage`, `offscreen`, `storage` stay [VERIFIED: wxt.config.ts:12]. Add `host_permissions: ['http://localhost/*']` (and `http://127.0.0.1/*`) **only when `mode === 'e2e'`** (and a `spike` mode, see Spike). Reddit redirects `reddit.com` to `www.reddit.com`; request only `www` directly.
- **Connect handler (page):** `permissions.request({ origins: [origin + '/*'] })` must be the first async call in the click handler. Chrome: "Permissions must be requested from inside a user gesture, like a button's click handler." [CITED: developer.chrome.com/docs/extensions/reference/api/permissions]. Any `await` before it (for example a message round trip) can lose the gesture. On `true`, `bgMsg.sendMessage('sync.connect', { platform: 'reddit' })`; on `false`/reject show the `Permission declined` state.
- **SW `sync.connect`:** re-verify with `permissions.contains` (do not trust the message), fetch `/api/me.json`, store `accountName`, create the row `connected: true`, create alarms, start a backfill slice. Returns immediately; the page watches Dexie.
- **`permissions.onRemoved`** (top-level listener): if the removed origins include the platform origin → mark the platform disconnected (`connected: false`, clear job and lease, keep items), clear alarms for it. This covers the user revoking site access in `chrome://extensions`. It also fires when our own `remove` runs; the handler must be idempotent.
- **Disconnect (`sync.disconnect {deleteData}`) in the SW:** (1) set `connected=false` and `cancelRequested`, abort the in-flight slice via `AbortController` (engine treats abort as normal: no error row afterwards, UI-SPEC open item 13); (2) one Dexie `rw` transaction: clear job/lease/backoff, and if `deleteData`, `db.items.where('[platform+isDemo]').equals(['reddit', 0]).delete()` then `bumpSeq()`; (3) `permissions.remove({ origins })` last, tolerating `false`/rejection when the permission is already gone. In **e2e builds the localhost permission is a required host permission and cannot be removed** ("you tried to remove required permissions" [CITED: permissions docs sample comment]); skip the remove call when `import.meta.env.MODE === 'e2e'`.
- `permissions.request` for an already-held permission resolves without prompting ("calling `permissions.request()` usually adds the permission back without prompting the user" [CITED: same docs]) which is what lets e2e exercise the Connect flow without a native prompt. A declined prompt cannot be driven by Playwright; add a non-production page hook (`diggitPageHooks.denyPermission`) in `src/lib/test-hooks.ts`, following the existing pattern [VERIFIED: src/lib/test-hooks.ts:1-80].

### Pattern 5: Messages (`bgMsg` additions)
Add to `BackgroundProtocol` (SW-only; keep the sender-id check the existing handler uses [VERIFIED: background.ts `if (sender.id !== browser.runtime.id) throw ...`]):
```typescript
'sync.connect'(data: { platform: Platform }): { ok: boolean };
'sync.run'(data: { platform: Platform | 'all' }): { started: Platform[] };   // skips syncing/backing-off platforms
'sync.disconnect'(data: { platform: Platform; deleteData: boolean }): { deleted: number };
```
The UI never receives sync progress over messages: it reads `syncState` and the item count through `useLiveQuery` (UI-SPEC performance rule: one count + one row per platform, not the items table).

### Pattern 6: Dexie v2
```typescript
// src/db/db.ts additions (keep db.version(1) as is [VERIFIED: db.ts:32])
export interface Item { /* existing */ 
  kind?: 'post' | 'comment';      // undefined (demo rows) renders as a post
  nsfw?: boolean;                 // not indexed: booleans are not valid keys, and nothing queries it
  lastSeenAt?: number;            // epoch ms of the last listing that contained it
  stillListed?: boolean;
  savedOrder?: number;            // higher = saved more recently (see below)
}
db.version(2).stores({
  items: 'id, sortDate, platform, isDemo, [platform+isDemo]',
  meta: 'key',
  syncState: 'platform',
});
```
- **Live count (UI-SPEC open item 8):** `db.items.where('[platform+isDemo]').equals(['reddit', 0]).count()`. Required because demo rows are also `platform: 'reddit'` with `isDemo: 1` (`reddit:demo-07` [VERIFIED: db.ts doc comment on `id`]), so counting by `platform` alone is wrong.
- No `upgrade()` function needed: new item fields are optional, adding an index re-indexes existing rows, `syncState` starts empty.
- **versionchange (Phase 1 note):** the file deliberately has no versionchange handler, so Dexie's default closes the old connection and lets the other context's upgrade proceed [VERIFIED: db.ts last comment; CITED: dexie.org/docs/Dexie/Dexie.on.versionchange "has a built-in default implementation that will close the database immediately and log to console"]. Extension updates and reloads tear down every extension context (SW, pages, offscreen), so a v1 connection never coexists with a v2 upgrade in production; in dev reload the default handler applies. Every context imports the same `src/db/db.ts`, so all declare v2. Tests: update `tests/db.test.ts` `beforeEach` to also `clear()` `syncState`.
- **`savedOrder`:** within a backfill assign `-(pageIndex*100 + indexInPage)` (stable under resume, 0 = newest); for items first seen in an incremental run assign `max(existing)+k` descending so the newest save is highest. Never recomputed for known items. [Recommendation.]
- `syncState` row (discretion): `{ platform, connected, accountName?, job?: { id, mode, cursor, pageIndex, itemsSeen, startedAt }, lease?, backoff?, error?: { kind, at, retryAt? }, lastRequestAt?, lastSyncedAt?, lastFullImport?: { at, outcome: 'reachedEnd'|'hitCap' }, failedVersion?, skipped }`.

### Pattern 7: Merge = accumulate, never mirror, never degrade
`mergeItems(incoming, run)`: `bulkGet` existing ids, then for each incoming item:
- new: write with `lastSeenAt = now`, `stillListed = true`, `savedOrder`.
- existing: overwrite `title`, `author`, `context`, `nsfw`; **keep the stored `text` when incoming `text` is empty** (a post the author later deletes shows `[deleted]` in the listing, which the normaliser turns into `''`; overwriting would destroy content the user could previously search; this is the SYNC-06 spirit). Update `lastSeenAt`, set `stillListed = true`; keep `savedOrder`.
- After a **complete** walk (`after === null` reached in one job that started at `job.startedAt`) **and** `itemsSeen > 0`: items of this platform with `isDemo = 0` and `lastSeenAt < job.startedAt` get `stillListed = false` (never deleted). Never run this after incremental stop-on-overlap, error, abort, or a first page with zero children when the store already has items (a legitimately emptied list is rare; an unexplained empty page is not trusted, and the status keeps showing the Dexie count, never `0` from the response).

### Pattern 8: Read-only enforcement (SYNC-07)
1. **Types:** `Transport` has `get` only (Pattern 1).
2. **Runtime:** origin + path allowlist inside the transport; method hard-coded `'GET'`.
3. **Lint (ESLint 10 flat config, new block):**
```js
{
  files: ['src/connectors/**/*.ts'],
  rules: {
    'no-restricted-imports': ['error', { patterns: [
      { group: ['@/db', '@/db/*', '**/db/*', 'dexie'], message: 'Connectors are pure: no database access.' },
      { group: ['@/sync', '@/sync/*', '**/sync/*'], message: 'Connectors must not import the engine.' },
      { group: ['@/connectors/*', '../*'], message: 'Connectors must not import each other.' },   // allow './' own files; shared code via @/connectors/types only (exception below)
    ] }],
    'no-restricted-globals': ['error', 'fetch', 'browser', 'chrome', 'XMLHttpRequest', 'WebSocket'],
  },
},
{
  files: ['src/**/*.{ts,tsx}'],
  ignores: ['src/sync/transport-fetch.ts', 'src/sync/transport-tab.ts'],
  rules: { 'no-restricted-globals': ['error', 'fetch', 'XMLHttpRequest'] },
},
```
The pattern for "not each other" needs `@/connectors/types` allowed: use the `patterns` `group` negation (`'!@/connectors/types'`) or place the shared types in `src/connectors-api/types.ts`. Add a Vitest source-scan test (see `tests/lint-rule.test.ts` for the existing style) asserting every `fetch(` in `src/` lives in the two transport files, and a transport unit test asserting `fetch` is called with `method: 'GET'` and that a non-allowlisted URL throws before `fetch`.
4. **E2E:** the fake Reddit server records `(method, path, headers)` for every request; the spec asserts all methods are `GET`, no path outside `/api/me.json` and `/user/*/saved.json`, and that the server's saved list is deep-equal before and after (SYNC-07 / success criterion 5).

### Pattern 9: E2E against a fake Reddit server (and what it can prove)
- **Server:** `e2e/fake-reddit-server.ts` using Node `http` on a random port, serving `/api/me.json` and paged `/user/:name/saved.json` from sanitised fixtures (1,000 items for the cap test), with switches: `logout()` (403 HTML, matching the observed real logged-out response), `rateLimit()` (429 + `Retry-After`), `schemaChange()` (valid JSON, wrong shape), `drop(ids)` (items vanish from the list), `add(items)`. It logs every request for the read-only assertion.
- **Origin injection (non-production only):** the connector takes `origin` as an argument. In `mode !== 'production'`, the SW reads `e2e.redditOrigin` from `browser.storage.local` (set by a `diggitTestHooks.setRedditOrigin(url)` call), so it survives SW kills; production always uses `https://www.reddit.com`. The e2e manifest holds `host_permissions: ['http://localhost/*']` [VERIFIED as an approach: STACK.md "E2E builds add `host_permissions: ['http://localhost/*']`"].
- **Cookie behaviour check (automates the first half of the spike):** the fake server sets/expects a `reddit_session`-like cookie. The test adds it with `context.addCookies([{ name, value, domain: 'localhost', path: '/', sameSite: 'Lax' }])` and asserts the SW's request arrives with a `Cookie` header and records the `Origin`/`Sec-Fetch-Site` header values. That proves Chrome's behaviour for an extension SW with host permission and `credentials: 'include'`; it does **not** prove Reddit accepts it. [This test is a plan item, not yet run.]
- **SW kill for the resume test.** Chrome's own guide stops the worker by finding its `service_worker` target and closing it (`Target.closeTarget`), shown there with Puppeteer's `worker.close()` [CITED: developer.chrome.com/docs/extensions/how-to/test/test-serviceworker-termination-with-puppeteer]. Playwright has no `Worker.close()`; the Playwright docs say it keeps the same `Worker` object across suspend/restart [CITED: playwright.dev/docs/chrome-extensions]. Recommended Playwright route [ASSUMED, to be proven in the first E2E task]: launch with `--remote-debugging-port=0` (append to the existing `args` in `e2e/fixtures.ts` [VERIFIED: fixtures.ts launchPersistentContext args]), read the port from `DevToolsActivePort` in the user-data dir, `chromium.connectOverCDP(...)`, `browser.newBrowserCDPSession()`, `Target.getTargets` → `Target.closeTarget` for the target whose `type === 'service_worker'` and URL starts with `chrome-extension://<id>`. Fallbacks: (a) the same call through `context.newCDPSession(page)` if the page session accepts Target commands; (b) idle the SW 30+ s (slow, tag `@slow`); (c) logic-level kill: engine failpoints (throw after fetch / after commit) in Vitest with a fresh engine instance and the same fake-indexeddb, which proves the resume invariants without Chrome. **Do (c) regardless**; treat the real-kill E2E as a bonus gate. Note DevTools attached to the SW can prevent suspension [CITED: Chrome eyeo article via search result].
- After the kill, wake the SW with a runtime message (`sync.run`) rather than waiting for the 30 s alarm; the engine's resume-on-wake logic does the rest. Assertions: item count equals fixture size, ids unique, `meta.seq` advanced, no item twice, job cursor consumed.

### Anti-Patterns to Avoid
- **Mirroring:** never `delete where not in listing` (violates SYNC-06). Only the explicit disconnect-with-delete path deletes.
- **Network inside a Dexie transaction:** the transaction auto-commits when an unrelated promise is awaited; fetch first, then one short transaction.
- **Trusting 200 with an unexpected body:** a 200 whose body is not the expected JSON is `auth_required` (HTML/login) or `schema_changed` (JSON, wrong shape), never an empty page.
- **Process state in SW memory:** "is syncing", pace timers and counters live in Dexie.
- **Reading cookies or adding the `cookies` permission:** not needed; session cookies are attached by the browser [CITED: PITFALLS.md "Never persist cookie values"].
- **Hand-editing generated `components/ui/*`**: use the two-file lint override for `sheet.tsx` and `alert-dialog.tsx` as decided.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Response validation | Manual `typeof` checks | zod schemas at the connector boundary | Gives the `schema_changed` signal with field paths for diagnostics |
| Live status in the UI | Custom message broadcast of progress | Dexie `liveQuery` / `useLiveQuery` on `syncState` | Already works across contexts (Phase 1 search worker uses it) |
| Typed messaging | Raw `runtime.sendMessage` | existing `bgMsg` (`@webext-core/messaging`) | Keeps the disjoint-protocol + sender check pattern |
| Relative times / counts | New formatters | extend `src/lib/dates.ts` (`syncedAgo` next to `rel()`), `Intl.NumberFormat`/`Intl.PluralRules` | UI-SPEC open item 7; unit-test boundaries 59 s, 60 s, 59 min, 60 min, 23 h, 24 h |
| Safe links | Ad hoc href checks | `safeHref` and building permalinks from a fixed https origin | A malicious/odd `permalink` can never produce `javascript:` |
| Sheet/dialog/checkbox | Custom overlays | shadcn `sheet`, `alert-dialog`, `checkbox`, `item` | Sole component system (lint-enforced) |

**Key insight:** the hard part here is not parsing Reddit, it is making every interruption (SW kill, permission revoke, logout, 429, format change, user disconnect mid-sync) land in a defined persisted state with no data loss. Put the logic in pure, clock-injected modules and test the interruptions there.

## Common Pitfalls

### Pitfall 1: Reddit's October 2026 JSON restrictions and 403 ambiguity
**What goes wrong:** the plan assumes cookie-authenticated `www.reddit.com/*.json` works, and a 403 is ambiguous between "logged out" and "client blocked".
**Why it happens:** Reddit stopped serving JSON to signed-out visitors around 2026-10-16 (several Apify changelogs [CITED: apify.com/foxlabs/reddit-user-scraper/changelog]); on 2026-10-20 Redlib saw 403s on comment/thread paths while listings, `about.json`, `/user/<name>/comments.json` and `/api/v1/me` still worked for logged-out OAuth tokens, and a reported Reddit announcement about deprecating JSON endpoints without authentication was linked but not confirmed [CITED: github.com/redlib-org/redlib/issues/591]. I reproduced: logged-out `GET /api/me.json` and `/user/spez/saved.json` → `HTTP/2 403`, `content-type: text/html`, `retry-after: 0`, `server: snooserv` [VERIFIED: curl this session, 2026-11-01]. A logged-out 403 and a bot-block 403 share the same shape.
**How to avoid:** spike first (below). Classification default: `401`/`403` → `auth_required` (cheap to recover: log in, Sync now). Escalate to `platform_blocked` only when a 403 repeats 3 consecutive times across at least two user-initiated syncs after the Reddit tab was visited, or when the spike finds a distinguishing body marker. Persist only the kind, never the body. Pin the decision table in a Vitest `classify.test.ts` driven by recorded fixtures.
**Warning signs:** spike shows 403 even when logged in → switch the transport constant to `tab-fetch` and re-spike; if that also 403s, escalate to the user (scope decision: HTML-page scraping is out of scope).

### Pitfall 2: `Retry-After: 0` and tight loops
Observed `retry-after: 0` on a 403 (above). Treat `<= 0`/`NaN` as absent and always apply the exponential floor; cap attempts per run (stop the slice after one failed page).

### Pitfall 3: Stale or invalid resume cursor
`after=t3_xxx` points at the last item of the previous page. If that item is unsaved before the resume, Reddit can answer with an empty page, which looks like the end of the list and would wrongly trigger `stillListed=false` and a false `reachedEnd`. Rule: an empty page at `pageIndex > 0` with a non-null cursor restarts the walk once from the top (new `startedAt`, upserts are idempotent); if the restarted walk's first page is empty and the store has items, finish without touching `stillListed` ([ASSUMED] Reddit behaviour; verify in the spike by unsaving an item and requesting `after=` it).

### Pitfall 4: Zero is not a result
A successful response with zero children, a parse failure, or a login page must never be written as "0 items" or used to mark items unlisted. The status count always comes from Dexie (`[platform+isDemo]` count), never from a response.

### Pitfall 5: Atomicity and the lease
Items written in one transaction and the cursor in another means a kill between them either skips a page (cursor first) or duplicates work (items first). Duplicates are harmless because the upsert is keyed; skips are not. Always commit both in one transaction and let the cursor advance only there.

### Pitfall 6: Alarms and SW startup
`persistAcrossSessions: true` keeps an alarm "until the extension updates" [CITED: developer.chrome.com alarms docs], so an extension update clears it: recreate on `onInstalled` and verify with `alarms.get` on every SW start, as the docs recommend ("Call `get`, and call `create` if the alarm is missing"). Set `persistAcrossSessions` explicitly (Chrome 150+ default is true). STACK.md states a 30 s minimum period (Chrome 120+) while the page text I fetched says alarms fire at most once per second; plan for 30 s, never smaller. Register `alarms.onAlarm`, `permissions.onRemoved`, `runtime.onStartup`, `runtime.onInstalled` and message handlers synchronously at the top of `defineBackground`'s callback (existing pattern [VERIFIED: background.ts "Listeners are registered synchronously"]).

### Pitfall 7: Losing the user gesture
`permissions.request` after an `await` in the click handler may fail with "This function must be called during a user gesture". Make it the first statement; compute everything else before (the origin is a constant).

### Pitfall 8: Required vs optional permission in test builds
The localhost host permission is required in e2e builds, so `permissions.remove` rejects. Skip it in e2e (Pattern 4), and make the production path tolerant of `false`.

### Pitfall 9: Degrading stored content
Overwriting `text` with `''` after the author deletes a post, or re-marking everything unlisted after a partial walk, silently destroys what the product promises to keep (Pattern 7).

### Pitfall 10: Account switch
If the user logs into a different Reddit account, `me.json` returns a different `name`. PITFALLS recommends stop-and-ask; the UI-SPEC has no copy for it. Recommendation: update `accountName`, keep syncing (accumulate), and flag as an Open Question for the user rather than invent UI. [RESOLVED by the user 2026-11-01: accumulate, and the sheet shows the current username; see Open Questions Q3.]

### Pitfall 11: Markdown and size in `selftext`
`selftext`/`body` are raw markdown (`**bold**`, `[text](url)`), shown as the 2-line snippet and indexed as tokens. A light normaliser (strip link targets and emphasis markers, collapse whitespace) improves snippets without hurting search; cap stored text at about 10,000 characters to bound index memory at 1,000+ items (discretionary; the snippet is capped at 320 in the UI per STATE.md).

## Code Examples

### Error classification (pure, table-driven)
```typescript
// src/connectors/reddit/classify.ts  -- statuses below are the proposal; the spike confirms them
export function classify(r: { status: number; contentType: string; redirectedToLogin: boolean;
                              retryAfter: number | null }): ErrorKind | 'ok' {
  if (r.redirectedToLogin) return 'auth_required';
  if (r.status === 429) return 'rate_limited';
  if (r.status === 401 || r.status === 403) return 'auth_required';   // escalation to platform_blocked lives in the engine (needs history)
  if (r.status >= 500) return 'network';
  if (r.status >= 400) return 'unknown';
  if (!/json/i.test(r.contentType)) return 'auth_required';           // 200 + HTML: login/interstitial, NOT schema_changed
  return 'ok';                                                         // then zod decides schema_changed
}
```

### Dexie commit with unique ids (merge test shape)
```typescript
// tests/sync-store.test.ts
it('re-running the same page twice yields no duplicates and keeps text', async () => {
  await commitPage(pageWith(['t3_a', 't3_b']), run);
  await commitPage(pageWith(['t3_a', 't3_b'], { text: '' }), run);     // author deleted body
  expect(await db.items.count()).toBe(2);
  expect((await db.items.get('reddit:t3_a'))!.text).toBe('original body');
});
```

### Manifest as a function of mode
```typescript
// wxt.config.ts  [CITED: wxt.dev manifest config: function form receives { browser, manifestVersion, mode, command }]
manifest: ({ mode }) => ({
  name: 'Diggit',
  permissions: ['unlimitedStorage', 'offscreen', 'storage', 'alarms'],
  optional_host_permissions: ['https://www.reddit.com/*'],
  ...(mode === 'e2e' || mode === 'spike' ? { host_permissions: ['http://localhost/*', 'http://127.0.0.1/*'] } : {}),
  action: { default_title: 'Diggit' },
}),
```
The `spike` build additionally lists `https://www.reddit.com/*` under `host_permissions` so the probe can run without driving the native prompt (the prompt flow is verified manually once in the real build).

## Live-Account Spike (plan as the first, human-in-the-loop task)

Purpose: confirm or refute the transport; produce real fixtures. Cannot be automated (needs the user's logged-in Chrome).
1. Build `wxt build --mode spike` (dev-only `diggitTestHooks.probeReddit()` on the SW). Load unpacked in the user's everyday Chrome profile (logged into Reddit).
2. Probe `A` (`sw-fetch`, `credentials: 'include'`): `GET /api/me.json` and `GET /user/{name}/saved.json?limit=100&raw_json=1`. Record per probe: status, `content-type`, `res.redirected`/`res.url`, which of `x-ratelimit-remaining|used|reset` and `retry-after` exist, top-level JSON keys, first child's `kind` and key list (keys only, no values), whether `after` is a fullname.
3. Walk with `after=` to the end at the real pace: count requests, total children, whether it ends with `after: null`, whether it ends at about 1,000 (cap) or earlier, and what a page after the last one returns.
4. Probe `B` (`tab-fetch`: `scripting.executeScript` in an open `www.reddit.com` tab, ISOLATED world): same two calls; compare.
5. Log out in the Reddit tab, repeat `me.json` and `saved.json` for both transports: record status, content type, redirect, body length and whether any text distinguishes it from a block page (record title/headings only).
6. Unsave one item, request `after=` that item's fullname: record the response (stale cursor behaviour, Pitfall 3).
7. Record whether the SW request carried an `Origin` header and what it was (check via the fake local server in the automated cookie test, step in Pattern 9, rather than Reddit).
8. A sanitiser script (`scripts/sanitize-reddit-fixture.mjs`) rewrites usernames, ids, titles, bodies and permalinks deterministically into `tests/fixtures/reddit/*.json`; raw recordings stay out of git (`.gitignore`). Fixture set must include: a text post, a link post (empty selftext), a crosspost/gallery/poll/video post if present, a comment, a `[removed]` post body, a `[deleted]`/`[removed]` comment, a `[deleted]` author, an NSFW post, a long title, a page with `after: null`, the logged-out response, and `me.json` for logged-in and logged-out.
Outcome table for the planner: `sw-fetch` works → ship it, drop `transport-tab.ts`; `sw-fetch` 403 but `tab-fetch` works → set the constant to `tab`, add the `scripting` permission (and keep the Connect UX: if no Reddit tab is open the status needs a new sentence, escalate to the user); neither works → stop and escalate (decision for the user, not the planner). [Decided by the user 2026-11-01, CONTEXT Post-Research Decisions: do not stop; finish against the fake server and fixtures and record the live transport as an open issue. See Open Questions Q1.]

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Logged-out public `reddit.com/*.json` for scraping | Reddit returns 403 HTML to signed-out visitors | reported 2026-10-16, observed 2026-11-01 | Reddit-JSON designs must prove they work with a real session; spike gates the transport |
| Alarms cleared on browser restart | `persistAcrossSessions` (Chrome 150+, default true in Chrome) | Chrome 150 | Set explicitly; still cleared on extension update |
| MV2 persistent background | Stateless SW dispatcher + Dexie job state + alarms | MV3 | The whole Pattern 3 |

**Deprecated/outdated:** the Reddit community JSON wiki describes old behaviour and warns the API can change without notice [CITED: search result, github.com/rouh4n/reddit/wiki/API]; treat field names as a starting hypothesis until fixtures confirm them.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | A cookie-authenticated `www.reddit.com/api/me.json` and `/user/{name}/saved.json` still return JSON to a real logged-in browser session in Nov 2026 | Summary, Pattern 2 | The whole transport fails; mitigated by the early spike and tab-fetch fallback |
| A2 | Chrome sends SameSite=Lax cookies on a service-worker `fetch` with `credentials:'include'` to a host with extension host permission (Chromium test covers extension pages; SW not explicitly tested) | Summary, Pattern 9 | Cookies missing → every request looks logged out; automated cookie test + spike detect it |
| A3 | Logged-out `/api/me.json` returned `{}` with 200 historically; today it is 403 HTML | Pattern 2 | Classification table wrong; fixtures from the spike override |
| A4 | Listing field names/types (`name`, `title`, `selftext`, `link_title`, `body`, `over_18` on comments, `author` string `'[deleted]'`, `created_utc` float seconds, relative `permalink`) | Pattern 2 | zod too strict (false `schema_changed`) or too loose; fixtures settle it |
| A5 | `after` becomes `null` at about 10 pages / ~1,000 items; `hitCap` heuristic `pages >= 10 or itemsSeen >= 900` | Pattern 3 | Wrong "hit cap" note in status; cosmetic |
| A6 | `x-ratelimit-*` headers are present on www `.json` responses | Pattern 3 | None; code treats them as optional |
| A7 | Reddit username rule `^[A-Za-z0-9_-]{3,20}$` | Pattern 2 | A valid user rejected → `unknown`; relax to `{1,40}` if the spike shows otherwise |
| A8 | Empty page from a stale `after` cursor | Pitfall 3 | Spike step 6 verifies; the guard is harmless if Reddit behaves differently |
| A9 | `Target.closeTarget` via `newBrowserCDPSession` terminates an extension SW in Playwright | Pattern 9 | Falls back to the logic-level kill tests |
| A10 | A 403 repeating 3 times after a Reddit tab visit signals a block rather than logout | Pitfall 1 | Wrong sentence shown ("log in" vs "blocked"); low harm, user can retry |
| A11 | `requestUpdateCheck()` works in unpacked/e2e builds and returns a promise with `status` (docs list `throttled`/`no_update`/`update_available`; no note about unpacked builds) | Open Questions | "Check for updates" toast wrong in dev; UI-SPEC already has a Web Store link fallback |
| A12 | The 20% per-page child-failure threshold for `schema_changed` | Pattern 2 | Discretionary tuning |

## Open Questions (RESOLVED)

1. **Does cookie-authenticated Reddit JSON work, via which transport?** RESOLVED (process: CONTEXT Post-Research Decisions + `02-SPIKE.md`).
   - Known: logged-out is 403; October 2026 reports of Reddit moving JSON behind authentication.
   - Resolution: the live-account spike (plan 02-05, human action in the user's logged-in Chrome) measures `sw-fetch` and `tab-fetch`; plan 02-06 records the outcome table and the chosen `REDDIT_TRANSPORT` value in `02-SPIKE.md`. The user decided the "neither works" branch in advance (CONTEXT Post-Research Decisions): the phase does not stop; engine, connector, UI and tests are finished against the fake Reddit server and recorded fixtures, and the live transport is recorded as an open issue in `02-SPIKE.md` and STATE.md. No planning question remains open; only the measured value is pending, and every branch has a defined action.
2. **403 semantics (logged out vs blocked).** RESOLVED (plans 02-02, 02-08; UI-SPEC Copywriting).
   - Resolution: adopt the Pitfall 1 heuristic as written. 401/403, a redirect to `/login` or a non-JSON 200 classify as `auth_required` (`You're logged out of Reddit…`, `Log in to Reddit`). Three consecutive 403s across at least two user-initiated syncs escalate to `platform_blocked` with a 1 h starting back-off (`Reddit is blocking requests from Diggit right now…`). Both sentences already exist in the approved UI-SPEC, so no new wording is needed. Plan 02-06 may tighten the classifier only if the spike recordings show a reliable discriminator (e.g. a distinct block-page title); that changes classification inputs, never copy.
3. **Account switch** (Pitfall 10). RESOLVED (CONTEXT Post-Research Decisions, user 2026-11-01).
   - Resolution: accumulate. The previous account's items stay; the new account's saves are added; `syncState.accountName` updates on each run (plan 02-09). The Platforms sheet shows the current username as `u/{accountName}` (UI-SPEC Copywriting, added 2026-11-01; rendered in plan 02-10).
4. **`Check for updates`** (UI-SPEC open item 3). RESOLVED (plans 02-04, 02-10).
   - Resolution: keep `browser.runtime.requestUpdateCheck()`. `update_available` maps to `Update found. Diggit will apply it shortly.`; every other outcome (`no_update`, `throttled`, a rejected promise, or the API being absent in an unpacked/e2e build) maps to `Diggit is up to date. A fix for Reddit isn't released yet.`, so the button never dead-ends; the button is disabled for 5 s after a click. The E2E in plan 02-10 asserts that the e2e build shows one of the two toasts. The UI-SPEC Web Store link fallback is not adopted in Phase 2 because Diggit has no Web Store listing URL until Phase 7; it is revisited at submission.
5. **Header attention for `platform_blocked`** (UI-SPEC open item 4). RESOLVED (CONTEXT Post-Research Decisions, user 2026-11-01).
   - Resolution: `platform_blocked` raises the header attention icon and text as well as the sheet row; attention kinds are `auth_required`, `schema_changed`, `unknown`, `platform_blocked` (plans 02-04, 02-10).
6. **Fake-server cookie test and permission-prompt flow** cannot prove the native prompt. RESOLVED (live UAT in plan 02-13; automated coverage in plans 02-05 and 02-10).
   - Resolution: the cookie-on-SW-fetch question is measured automatically against the fake server (plan 02-05 spike-probe spec annotates Origin and Sec-Fetch-Site) and live in the spike. The native prompt is verified once by the user in the end-of-phase UAT on the real production build (plan 02-13 `human-check`: Connect Reddit → accept the prompt). E2E covers the granted path (e2e builds hold the localhost permission) and the declined path through the `denyPermission` page hook (plan 02-10).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | build/test | ✓ | 24.22.2 | — |
| pnpm | install | ✓ | 10.34.9 | — |
| Chromium for Playwright (`channel: 'chromium'`) | E2E | ✓ (Phase 1 e2e ran; not re-probed) | Playwright 1.64.1 | — |
| Network to `registry.npmjs.org`, `ui.shadcn.com` | `zod`, `shadcn add` | ✓ (npm view succeeded) | — | — |
| A real Reddit account, logged in, in a desktop Chrome | Spike + UAT | ✗ in this environment (user-provided) | — | None for the spike; blocking human step. All other work proceeds on fixtures |
| Live reachability of `www.reddit.com` | observation only | ✓ (403 for logged-out curl) | — | — |

**Missing dependencies with no fallback:** a logged-in Reddit session for the spike/UAT (user action).

## Security Domain

Nyquist validation is disabled in `.planning/config.json` (`workflow.nyquist_validation: false`), so no Validation Architecture section; `security_enforcement` is true (ASVS level 1), so this section applies.

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (no Diggit accounts) | Never read, store, log or forward Reddit cookies; browser attaches them |
| V3 Session Management | no | — |
| V4 Access Control | yes | Message handlers verify `sender.id === browser.runtime.id`; sync messages only on SW protocol; permission re-checked with `permissions.contains` |
| V5 Input Validation | yes | zod at the boundary; username regex + `encodeURIComponent`; permalink only from fixed https origin; `safeHref` |
| V6 Cryptography | no | none needed |
| V8 Data Protection | yes | Data stays in IndexedDB; no network except Reddit GETs; diagnostics hold error kinds only (no bodies, cookies, item text) |
| V10 Malicious Code | yes | No remote code; no new CSP sources; `credentials: 'include'` only to the allowlisted origin |
| V13 API | yes | GET-only transport, origin+path allowlist |

### Known Threat Patterns for this stack

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Hostile post/comment content (HTML, scripts, huge text) | Tampering / XSS | React renders text; stored as plain text; `<mark>` highlight util is existing; cap text size |
| `javascript:`/odd URLs via `permalink` or `url` | Spoofing | Build from fixed `https://www.reddit.com` + validated path; `safeHref` |
| Username/path injection into the saved URL | Tampering | Validate `[A-Za-z0-9_-]`, encode, path allowlist in the transport |
| Over-broad host permission | Elevation of privilege | Only `https://www.reddit.com/*`, optional, requested at Connect, removed at Disconnect |
| Accidental write to Reddit | Tampering | Pattern 8 (types, runtime, lint, E2E request log) |
| Cookie/PII leakage in logs or diagnostics | Information disclosure | Persist `{kind, at}` only; never log URLs with usernames beyond platform name |
| Rapid retries triggering account action | Denial of service (self) | Persisted back-off, `Retry-After: 0` ignored, one request at a time, lease |
| Message spoofing from another extension | Spoofing | `sender.id` check |

## Sources

### Primary (HIGH confidence)
- In-repo files read this session: `src/db/db.ts` (lines 3, 14, 19, 32), `src/db/items.ts`, `src/messaging/protocol.ts`, `src/entrypoints/background.ts`, `src/lib/safe-href.ts`, `src/lib/test-hooks.ts`, `wxt.config.ts`, `eslint.config.js`, `e2e/fixtures.ts`, `src/search/engine.ts` (fields `['title', 'author', 'context', 'text']`), `package.json`
- curl to `https://www.reddit.com/api/me.json` and `/user/spez/saved.json` (2026-11-01): 403, `text/html`, `retry-after: 0`, `server: snooserv`
- https://developer.chrome.com/docs/extensions/reference/api/permissions (user gesture, `onRemoved`, `remove`, request-without-prompt note)
- https://developer.chrome.com/docs/extensions/reference/api/alarms (`persistAcrossSessions`, `get`/`create` on SW start)
- https://developer.chrome.com/docs/extensions/reference/api/runtime (`requestUpdateCheck` statuses)
- https://wxt.dev/guide/essentials/config/manifest.html (manifest function form)
- https://dexie.org/docs/Dexie/Dexie.on.versionchange (default close behaviour)
- npm registry (`zod` 4.6.7, created 2020-03-07)

### Secondary (MEDIUM confidence)
- https://chromium.googlesource.com/chromium/src/+/0c45f14dd57a8edd6b43e5b51a1a08611fdb4aa6/chrome/browser/extensions/extension_samesite_cookies_browsertest.cc (extension pages with host access get SameSite cookies)
- https://developer.chrome.com/docs/extensions/how-to/test/test-serviceworker-termination-with-puppeteer ; https://playwright.dev/docs/chrome-extensions
- https://apify.com/foxlabs/reddit-user-scraper/changelog (signed-out JSON 403 from 2026-10-16)
- https://github.com/redlib-org/redlib/issues/591 (2026-10-20 403 pattern, unconfirmed Reddit announcement)
- `.planning/research/STACK.md`, `PITFALLS.md`, `ARCHITECTURE.md` (project-level research; STACK §5 for SW lifetimes)

### Tertiary (LOW confidence)
- https://github.com/reddit-archive/reddit/wiki/json and rouh4n/reddit wiki mirrors (field names, old)
- https://contextbolt.com/blog/reddit-saved-posts-limit/ , https://github.com/avinashbot/redd/issues/47 (~1,000 cap, 938 anecdote; unofficial)
- https://bigideasdb.com (HTTP 429 when fetched; claims only seen as search-result snippets, including "public API access closed 2026-10-31")

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, everything but `zod` is already installed and in use
- Architecture (engine, store, lease, slices, Dexie v2, lint, messaging): HIGH, standard MV3 patterns over verified in-repo code
- Reddit endpoint behaviour and shapes: LOW-MEDIUM, secondary sources plus one observed logged-out response; needs the spike
- E2E SW-kill mechanics: MEDIUM, documented for Puppeteer, Playwright route unproven
- Pitfalls: MEDIUM-HIGH

**Research date:** 2026-11-01
**Valid until:** 2026-11-08 for anything about Reddit (volatile); 30 days for the Chrome/Dexie/WXT parts

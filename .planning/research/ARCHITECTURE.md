# Architecture Research

**Domain:** Privacy-first MV3 Chrome extension that syncs saved items from logged-in web sessions (X, Reddit, YouTube, LinkedIn) and provides instant on-device hybrid (keyword + semantic) search
**Researched:** 2026-10-19
**Confidence:** MEDIUM overall. Extension-platform mechanics (MV3 lifecycle, offscreen, activeTab) are HIGH (official docs). Per-platform private-endpoint details are MEDIUM/LOW: they are undocumented, rotate without notice, and could only be cross-checked against open-source tools and community write-ups. Every connector needs a hands-on network-capture spike before its phase is planned.

---

## Standard Architecture

### System Overview

The shape that fits MV3 is a **thin, restartable orchestrator (service worker)**, a **long-lived compute host (offscreen document)**, **on-demand injected UI (overlay)**, and **on-demand injected fetch helpers (platform tabs)**. IndexedDB is the only durable source of truth. Every in-memory structure (search index, caches, queues) must be rebuildable from it.

```
┌──────────────────────────────────────────────────────────────────────────┐
│                          UI SURFACES (no business logic)                  │
│  ┌────────────────┐  ┌────────────┐  ┌──────────────────────────────┐    │
│  │ Overlay        │  │ Popup      │  │ Full page (app.html)         │    │
│  │ (injected,     │  │ (fallback  │  │ search+filters, status,      │    │
│  │ shadow root)   │  │ palette)   │  │ settings, onboarding         │    │
│  └───────┬────────┘  └─────┬──────┘  └──────────────┬───────────────┘    │
│          │ search port     │ search port            │ RPC + search port   │
├──────────┴─────────────────┴────────────────────────┴────────────────────┤
│                         MESSAGING (typed protocol)                        │
│        RPC (request/response)            Ports (stream, cancellable)      │
├───────────────────────────────┬──────────────────────────────────────────┤
│  SERVICE WORKER (orchestrator)│  OFFSCREEN DOCUMENT (compute host)       │
│  - alarms, event listeners    │  ┌─────────────────┐ ┌────────────────┐  │
│  - sync engine + scheduler    │  │ Search worker   │ │ Embedding      │  │
│  - connector runner           │  │ BM25 + vector   │ │ worker         │  │
│  - settings, permissions      │  │ matrix + RRF    │ │ local ONNX or  │  │
│  - ensureOffscreen()          │  │ display cache   │ │ user-key cloud │  │
│  - command -> inject overlay  │  └────────┬────────┘ └───────┬────────┘  │
│           │                   │           │ change-feed pull │           │
│           │ transports        │           │                  │           │
├───────────┴───────────────────┴───────────┴──────────────────┴───────────┤
│                          DATA LAYER (Dexie / IndexedDB)                   │
│  ┌────────┐ ┌────────────┐ ┌───────────┐ ┌───────────┐ ┌──────────────┐  │
│  │ items  │ │ embeddings │ │ syncState │ │ syncRuns  │ │ meta (seq,   │  │
│  │        │ │ (blobs)    │ │ per conn. │ │ (log)     │ │ versions)    │  │
│  └────────┘ └────────────┘ └───────────┘ └───────────┘ └──────────────┘  │
│  chrome.storage.local: settings (incl. opt-in API key)                    │
├──────────────────────────────────────────────────────────────────────────┤
│                    CONNECTORS (isolated plugins)                          │
│  ┌────────┐ ┌────────┐ ┌──────────┐ ┌──────────┐                         │
│  │ reddit │ │ youtube│ │ x        │ │ linkedin │   + future (ig, tiktok) │
│  └───┬────┘ └───┬────┘ └────┬─────┘ └────┬─────┘                         │
│      └──────────┴───────────┴────────────┘                                │
│        Transport: ServiceWorkerTransport | TabTransport (injected fn)     │
└──────────────────────────────────────────────────────────────────────────┘
          │ (credentialed HTTPS, read-only GET/browse only)
          ▼
   x.com   reddit.com   youtube.com   linkedin.com      [+ api.openai.com if opted in]
```

### Component Responsibilities

| Component | Responsibility | Typical Implementation | Must survive termination? |
|-----------|----------------|------------------------|---------------------------|
| **Service worker** | Owns *scheduling and orchestration only*: alarms, sync state machine, running connector slices, settings, permission flows, spawning offscreen, handling the keyboard command, relaying when needed. Holds **no** state that is not in IDB / `storage.session`. | WXT `defineBackground`; all listeners registered synchronously at top level; Dexie for state | Yes: designed to be killed at any moment |
| **Offscreen document** | Long-lived compute host: embeddings worker, search index (BM25 + vector matrix), fusion, display-record cache. Reasons: `WORKERS` (+ `DOM_PARSER` if HTML fallback parsing is needed). Single instance per extension. | `offscreen.html` + two module Web Workers | Rebuilds from IDB on (re)creation |
| **Search worker** (inside offscreen) | Keyword index, columnar vector store, RRF, filters, returns ready-to-render result records. Never blocked by embedding batches. | Orama (or MiniSearch) for text + own `Float32Array` matrix | Rebuilt from IDB |
| **Embedding worker** (inside offscreen) | `EmbeddingProvider` implementations (local Transformers.js; opt-in OpenAI-compatible). Batch embeds pending items; embeds queries with priority. | Transformers.js + bundled ONNX/WASM; chunked batches with a priority queue | Resumes from "pending embeddings" query |
| **Overlay (content UI)** | Command-palette UI in a shadow root, injected **on demand** via `scripting.executeScript` after the shortcut (activeTab). Talks to extension only through a search port. | WXT `createShadowRootUi`, registered `runtime` (not declared) | Ephemeral |
| **Popup** | Same palette UI as fallback where injection is impossible (chrome://, Web Store, PDF viewer, etc.) | Shared React palette component | Ephemeral |
| **Full page (`app.html`)** | Search with filters, platform status, sync trigger, settings, onboarding | React + shadcn/ui | Ephemeral |
| **Connectors** | One folder per platform. Implement `detect / list page / normalize`; never touch DB, scheduling or each other. | Pure TS modules behind a registry | n/a (stateless; cursor lives in `syncState`) |
| **Transports** | How a connector's HTTP actually executes: from the service worker, or inside a platform tab (injected function in the page's own origin). | Two implementations of one `Transport` interface | n/a |
| **Data layer** | Single schema owner. Upsert/dedupe, change-feed sequence, tombstones, migrations. | Dexie 4 (works in SW, offscreen, pages) | Durable |
| **Settings** | Provider choice, opt-in key, sync cadence, per-platform enable. | `chrome.storage.local` (+ `onChanged`), versioned object | Durable |

---

## Recommended Project Structure

```
src/
├── entrypoints/                 # WXT entrypoints only: thin wiring, no logic
│   ├── background.ts            # SW: register listeners, delegate to sync/ + messaging/
│   ├── offscreen/               # index.html + main.ts: spawns workers, bridges messages
│   ├── overlay.content.ts       # registration: 'runtime' (injected by SW on command)
│   ├── popup/                   # fallback palette
│   └── app/                     # full page: search, platforms, settings, onboarding
├── core/                        # Pure domain (no chrome.*, no DOM): importable everywhere
│   ├── saved-item.ts            # SavedItem type, id helpers, searchable-text builder
│   ├── errors.ts                # ConnectorError taxonomy + human messages
│   └── time.ts, hash.ts
├── db/                          # Dexie schema, versions/migrations, repos, change feed
├── connectors/
│   ├── types.ts                 # Connector, Transport, Page, ConnectorError contracts
│   ├── registry.ts              # the ONLY place that lists connectors
│   ├── reddit/ youtube/ x/ linkedin/   # each: index.ts, api.ts, parse.ts, fixtures/, *.test.ts
│   └── _testing/                # fake connector, fixture replay transport
├── sync/
│   ├── engine.ts                # slice runner: page loop + atomic checkpoint
│   ├── state-machine.ts         # per-connector status transitions (pure, unit-tested)
│   ├── scheduler.ts             # alarms, due-selection, jitter
│   ├── throttle.ts              # token bucket, backoff, Retry-After
│   └── transports/              # sw-transport.ts, tab-transport.ts, tab-host.ts
├── search/
│   ├── host.ts                  # offscreen-side service: load, apply change feed, answer queries
│   ├── keyword.ts               # BM25/prefix/typo wrapper (Orama or MiniSearch) behind SearchIndex
│   ├── vector-store.ts          # contiguous Float32Array matrix + columnar metadata
│   ├── fusion.ts                # RRF + boosts + thresholds
│   └── worker.ts
├── embeddings/
│   ├── provider.ts              # EmbeddingProvider interface + EmbeddingSpace id
│   ├── local.ts openai.ts       # additive providers
│   └── queue.ts                 # pending selection, priority (query > batch), chunking
├── messaging/                   # typed protocol (discriminated unions), rpc + port helpers
├── settings/                    # schema, defaults, migrations, permission helpers
└── ui/                          # shadcn components, tokens, palette, shared hooks
```

### Structure Rationale

- **`core/` has no `chrome.*` and no DOM.** It is imported by SW, offscreen workers, overlay and tests, and keeps the schema in one place.
- **`connectors/` may import only `core/` and the `Transport` type.** Enforce with an ESLint import-boundary rule (no `connectors/x` -> `connectors/reddit`, no `db/` imports). This is what makes "adding a platform is additive and cannot affect the others" a checkable property, not a convention.
- **`registry.ts` is the single list of connectors.** Adding Instagram = new folder + one registry line.
- **`entrypoints/` thin.** WXT entrypoints stay wiring so logic is testable in Vitest without a browser.

---

## Architectural Patterns

### Pattern 1: Restartable orchestrator with durable checkpoints ("assume the SW dies")

**What:** The SW keeps no authoritative state in memory. All sync progress is a row in `syncState`, written in the **same IndexedDB transaction** as the page of items it produced. Work is done in bounded *slices*, with an alarm-driven loop to resume.
**When to use:** Always, for every sync job. MV3 SW terminates after 30 s idle, on any single event/API call over 5 min, or on a `fetch()` response taking >30 s (official lifecycle docs, HIGH).
**Trade-offs:** More ceremony than a `while(cursor)` loop; but a killed worker loses at most one in-flight page, and the repeat is idempotent (upsert by id).

```typescript
// sync/engine.ts (sketch)
async function runSlice(connector: Connector, st: SyncState, budget: Budget) {
  while (!budget.exhausted() && st.cursor !== DONE) {
    await throttle.wait(connector.id);                       // pacing, jitter
    const page = await connector.listPage({ cursor: st.cursor, mode: st.phase }, transport);
    const items = page.items.map(i => i);                    // already normalized by connector
    await db.transaction('rw', db.items, db.syncState, db.meta, async () => {
      const { inserted, updated, knownStreak } = await items_.upsertMany(items); // bumps change seq
      st = advance(st, page, { inserted, updated, knownStreak });                // pure fn
      await db.syncState.put(st);                            // checkpoint == data, atomically
    });
    if (st.phase === 'incremental' && st.knownStreak >= STOP_AFTER_KNOWN) break;
    notifyIndexer();                                         // optional hint; indexer also polls feed
  }
  await scheduleNext(st);                                    // alarm: resume in 30s or next periodic
}

// on SW startup AND on every alarm: recover first
async function recover() {
  for (const st of await db.syncState.toArray())
    if (st.status === 'syncing' && st.leaseExpiresAt < Date.now())
      await db.syncState.put({ ...st, status: 'interrupted', nextAttemptAt: Date.now() });
}
```

Notes: use a short **lease** (`leaseExpiresAt`, refreshed per page) so two SW wake-ups never run the same connector; use `chrome.storage.session` only for ephemeral flags. Alarms may fire as often as every 30 s (Chrome 120+) so a 30 s "resume" alarm is a legal continuation mechanism. Outbound messages from the offscreen doc reset the SW idle timer (Chrome 109+), so active embedding progress reports incidentally keep the SW warm; do not rely on it.

### Pattern 2: Change feed (sequence-numbered outbox) between data layer and offscreen indexer

**What:** Every item mutation gets a monotonically increasing `seq` (counter row in `meta`, bumped in the same transaction). Deletions write a tombstone with a seq. The offscreen indexer stores `lastIndexedSeq` and pulls `items where seq > lastIndexedSeq` (and tombstones) on a notification **and** at startup. Embedding queue = items whose embedding row is missing or whose `textHash` differs.
**When to use:** Whenever one context writes and another derives structures from it. Replaces fragile "SW tells offscreen what changed" messages (lost if the receiver doesn't exist yet).
**Trade-offs:** One extra index on `seq`; in exchange index/embedding state is always recoverable and messages are only hints.

### Pattern 3: Transport abstraction + ordered strategies per connector (resilience to private-API drift)

**What:** A connector never calls `fetch` itself. It receives a `Transport` and may declare an ordered list of **strategies** (direct replay -> captured-request replay -> DOM/page-data parse). The engine tries the next strategy on `schema_drift`, and reports a specific status if all fail.
**When to use:** All four connectors; these endpoints rotate (X GraphQL queryIds, LinkedIn version-pinned queryIds, YouTube `ytcfg`/renderer shapes).
**Trade-offs:** More code per connector; but this is the single biggest lever on "one platform breaking never breaks the rest" and on time-to-fix.

```typescript
// connectors/types.ts
export interface Connector {
  id: 'x' | 'reddit' | 'youtube' | 'linkedin';          // string-literal union grows additively
  label: string;
  hostOrigins: string[];                                 // for optional_host_permissions
  transport: 'service-worker' | 'tab';                   // default; engine may override per settings
  completeness: 'full' | 'windowed';                     // windowed: remote lists are capped (Reddit ~1000)
  throttle: { minIntervalMs: number; jitterMs: number; pageSize: number; maxPagesPerSlice: number };

  /** Cheap authenticated probe. Never throws for "not logged in": returns the state. */
  detect(t: Transport): Promise<{ state: 'logged_in' | 'logged_out' | 'unknown'; account?: string }>;

  /** One page. cursor is opaque to the engine. Throws ConnectorError with a code. */
  listPage(args: { cursor: string | null; collection?: string; limit: number }, t: Transport):
    Promise<{ items: SavedItemInput[]; nextCursor: string | null; parseStats: { ok: number; failed: number } }>;
}

export type ConnectorErrorCode =
  | 'NOT_LOGGED_IN' | 'PERMISSION_MISSING' | 'RATE_LIMITED' | 'NETWORK'
  | 'SCHEMA_DRIFT' | 'CURSOR_INVALID' | 'CAPTURE_NEEDED' | 'BLOCKED' | 'UNKNOWN';
```

### Pattern 4: Capture-and-replay of the page's own request (for X and LinkedIn)

**What:** Instead of hard-coding GraphQL `queryId`, `features`, and headers, observe the platform's **own** request for the saved list once (URL with `queryId`/`features`/`fieldToggles`, plus headers), store that *template* in `syncState.template`, and replay it with only the cursor/offset changed. Open-source X tooling does exactly this: one X bookmarks script wraps `XMLHttpRequest` to capture the page's `/Bookmarks?` request (URL + headers), then pages with `fetch(credentials:'include')`, reading the `Bottom` cursor, 800 ms between pages and a 60 s wait on HTTP 429 (verified in gist source, MEDIUM-HIGH). Another extension-style tool (twitter-web-exporter) matches `/graphql/<id>/Bookmarks` responses passively as the page loads them.
**When to use:** Any endpoint whose request contract is pinned to a rotating client build.
**Trade-offs:** Requires a platform tab to be opened to the list page at least once per template expiry (and when replay returns 404/400). Capture hook must be installed before page scripts run: register a `world: 'MAIN'`, `runAt: 'document_start'` script via `scripting.registerContentScripts` for the platform origin only for the duration of the capture, then reload/navigate the list page. Alternative capture: `webRequest.onSendHeaders` observe-only (adds the `webRequest` permission, which is more scrutinized). **Prefer the MAIN-world hook; revisit only if hooks prove brittle.**

### Pattern 5: Two-phase progressive search results

**What:** On each keystroke: (1) instantly return keyword (BM25 + prefix) results from the in-memory index; (2) when the query embedding returns, fuse and re-emit. Debounce the embedding (~120-150 ms), LRU-cache query vectors, cancel stale queries by `queryId`.
**When to use:** Always, to satisfy "instant at 10k+" regardless of model latency (WASM query embed ~tens of ms, longer on cold worker).
**Trade-offs:** UI must tolerate a re-rank (keep stable ordering for top result unless fusion clearly changes it; animate nothing).

### Pattern 6: On-demand injection (activeTab) rather than permanent content scripts

**What:** The overlay is not a declared content script. The `commands` shortcut press grants `activeTab` (official, HIGH); the SW calls `scripting.executeScript` to inject the WXT shadow-root UI into the current tab. If injection throws (restricted page, no URL), call `chrome.action.openPopup()` (Chrome 127+, HIGH) as fallback.
**When to use:** Always for the overlay. Gives the strongest Web Store posture: no `<all_urls>` host permission, no code running on every page.
**Trade-offs:** First invocation per page pays an injection cost (tens of ms; mitigate by keeping the bundle small and mounting hidden React root lazily; second invocation toggles the already-injected UI). Access lasts only until the user navigates away on that tab; re-injection on next press is trivial.

---

## Extension Contexts and Messaging

### Who talks to whom

| From | To | Mechanism | Payload |
|------|----|-----------|---------|
| Overlay / popup / app | Offscreen search host | **Port** (`runtime.connect({name:'search'})`), messages `{type:'query', qid, text, filters, limit}` -> stream `{type:'results', qid, phase:'keyword'\|'fused', hits, tookMs}` | Hits carry full display record (title, snippet w/ highlight ranges, platform, url, author, savedAt) so the UI never needs IDB |
| Overlay | SW | One-shot RPC: `openUrl`, `getPlatformStatus` (UI badges) | Small |
| App / popup | SW | RPC: `syncNow(connectorId?)`, `getStatus`, `setSettings`, `requestPermission`, `rebuildIndex` | Small; status also readable live via Dexie `liveQuery` on `syncState` |
| SW | Offscreen | RPC `ensureOffscreen`, `embedBatch` control, `rebuildIndex`; **mostly pull-based via change feed** | Hints only |
| Offscreen | SW | Progress events (`embedProgress`, `indexReady`) | Small |
| Connector | Platform | Transport (below) | n/a |

Rules:
- **All message shapes are one typed discriminated union** in `messaging/`. Use a thin typed layer (own, or `@webext-core/messaging`); do not scatter string literals.
- **Overlay content script cannot read the extension's IndexedDB** (it would hit the page origin's IDB) and cannot call `chrome.tabs`. Everything goes through messages. This is a feature: the page never sees item data except what is rendered.
- **Offscreen docs only get `chrome.runtime`** (official docs, HIGH): no `storage`, `tabs`, `cookies`, `alarms`. Settings reach it by message or by reading Dexie (IDB is available). Reasons list has no ML reason; use `WORKERS`; one offscreen document per extension.
- **Direct overlay -> offscreen delivery:** `runtime.sendMessage`/`connect` from a content script is delivered to all extension pages' listeners, so the offscreen doc can answer directly, with the SW as an unconcerned bystander (MEDIUM: confirm in the first spike; if not delivered, SW relays the port, an extra hop of ~1 ms). Handle "receiving end does not exist" by asking the SW to `ensureOffscreen()` and retrying once.
- **Always `ensureOffscreen()` before use** (check via `runtime.getContexts` / `offscreen.hasDocument` where available). Pre-warm on `runtime.onStartup`/`onInstalled` so the index is loaded before the first shortcut press.

### Search index hosting decision

| Option | Verdict |
|--------|---------|
| Index in service worker | **No.** Dies after 30 s idle; every search after idle would pay rebuild. |
| Index in each UI surface | **No.** Duplicates memory, overlay can't reach IDB, cold start on every invocation. |
| **Index in offscreen doc (search worker)** | **Yes.** One warm instance, all surfaces query it over ports. |
| Persisted index snapshot (Orama `save()`/`load()` binary) | **Later optimization.** Start with rebuild-from-IDB at startup; add snapshot keyed by `(schemaVersion, indexVersion, lastSeq)` only if measured cold-start > ~1.5 s at 10k. |

---

## Connector Architecture and Per-Platform Findings

### Transports (how a request actually leaves the extension)

| Transport | How | Pros | Cons |
|-----------|-----|------|------|
| `ServiceWorkerTransport` | `fetch(url, {credentials:'include'})` from the SW; cookies attach because the extension holds host permission for the origin. Any csrf-from-cookie header needs the cookie value -> `cookies` permission. Requests carry `Origin: chrome-extension://...` (may need `declarativeNetRequest` `modifyHeaders` to normalize if a site rejects it). | No tab needed; works while no platform tab exists; simplest. | Fingerprint differs from the real web client (Origin, Sec-Fetch-*, no client-generated headers) -> higher block/flag risk; needs `cookies` (and maybe DNR) permission; SW fetch >30 s response can kill the worker. |
| `TabTransport` | `chrome.scripting.executeScript({target:{tabId}, world, func, args})` runs a **self-contained function inside the platform tab**; it `fetch`es same-origin, reads non-HttpOnly cookies from `document.cookie` (ct0, JSESSIONID, SAPISID), reads page globals in `MAIN` world (`ytcfg`), and returns JSON. No declared content scripts, no `cookies` permission. | Indistinguishable from the site's own traffic (same origin, TLS, Sec-Fetch headers) -> best account safety and drift tolerance; enables capture-and-replay; fewer permissions. | Needs a tab: reuse an existing one, else `tabs.create({active:false})` -> navigate -> run -> close (opt-in setting "allow background tabs for sync"); a flashing tab is a UX cost; logged-out redirect must be detected. |

`TabHost` (in `sync/transports/`): find an existing tab on the origin (prefer non-active, not discarded) else create one inactive in the last-focused window; wait for `status==='complete'`; close only tabs it created; never steal focus; time-box; if the user disallows background tabs, that connector syncs only on manual "Sync now" or when a tab of that platform is already open, and the UI says so.

**Recommendation (opinionated):** declare transport per connector, default **`tab` for X, LinkedIn, YouTube** and **`service-worker` for Reddit**, and keep the abstraction so a connector can flip once spikes show which is reliable. Account safety (stated project risk) and capture-and-replay both favor the in-page path; Reddit's plain listing JSON is the lowest-risk to call from the SW.

### Host permissions

Declare **all platform origins as `optional_host_permissions`**, requested per platform when the user clicks Connect during onboarding (also a natural consent moment, and it lets Web Store reviewers see minimal install-time permissions).

| Platform | Origins | Install-time vs runtime |
|----------|---------|--------------------------|
| X | `https://x.com/*`, `https://twitter.com/*` (legacy redirect) | optional |
| Reddit | `https://www.reddit.com/*`, `https://old.reddit.com/*` (only if a fallback needs it) | optional |
| YouTube | `https://www.youtube.com/*` (innertube is `/youtubei/v1/` on the same host) | optional |
| LinkedIn | `https://www.linkedin.com/*` | optional |
| Cloud embeddings | `https://api.openai.com/*` (or user base URL) | optional, requested only when the user opts in |

Install-time permissions: `storage`, `unlimitedStorage`, `alarms`, `offscreen`, `scripting`, `activeTab`. Add `cookies` **only if** a connector ends up on the SW transport and needs a cookie value. Keyboard shortcut via `commands`. Extension CSP: `script-src 'self' 'wasm-unsafe-eval'` for the ONNX/WASM runtime; bundle ONNX/WASM assets and set `env.backends.onnx.wasm.wasmPaths` locally (MV3 blocks remote code). **Bundle the quantized embedding model in the package** if size allows (~25-35 MB class for 384-d small models): no `huggingface.co` host permission, no first-run download failures, and "nothing leaves the browser" is literally true.

### Per-platform access strategy

Confidence key: **HIGH** = official docs or verified source; **MEDIUM** = multiple open-source tools agree; **LOW** = single/unverified source, must spike.

#### Reddit (saved posts + saved comments) - start here, easiest

- **Endpoint:** `GET https://www.reddit.com/user/<username>/saved.json?limit=100&after=<fullname>&raw_json=1` (optionally `type=links|comments`). Posts are kind `t3`, comments `t1` in the same listing. Username from `GET /api/me.json` (also yields a modhash if ever needed as `X-Modhash`). Cursor = `after` fullname. Listings are paged with `after`, `limit<=100` (Reddit API docs via mirror, MEDIUM).
- **Auth:** session cookies (`reddit_session`, `token_v2`) with `credentials:'include'`; a community tool reports `.json` requires authentication since mid-2026 and cookies expire after days (LOW-MEDIUM, single source). Browser-origin session is the natural fit; no bearer needed in the cookie path but **spike must confirm whether `token_v2` must be sent as `Authorization: Bearer` to `oauth.reddit.com`** (as the web app does) if plain cookie `.json` is refused.
- **Critical constraint: Reddit listings cap at ~1000 entries** (saves and saved comments share it; ~10 pages of 100; no page 1001; older saves silently drop off) (MEDIUM: two vendor sources + Reddit's open-sourced listing code). Architectural consequences: (1) connector declares `completeness:'windowed'`; (2) **never prune local items that fall outside the window**; Diggit's local store becomes the long-term archive; (3) incremental sync cadence matters (a heavy saver can lose items between syncs); (4) first-run onboarding should say so honestly.
- **Normalize:** `t3` -> title, selftext/url, subreddit, author, permalink, created, over_18 flag; `t1` -> body, link_title, subreddit, permalink, author. Body of saved comments is included in listing.
- **Transport:** `service-worker`. **Fragility: LOW-MEDIUM** (stable public JSON shape, but auth rules are shifting).

#### YouTube (Watch Later + Liked)

- **Endpoint:** Innertube `POST https://www.youtube.com/youtubei/v1/browse` with body `{context, browseId}`; Watch Later = `browseId: "VLWL"`, Liked videos = `"VLLL"` (playlist ids `WL` / `LL` prefixed with `VL`). Next pages: `POST .../browse` with `{context, continuation: <token>}` where the token comes from the trailing `continuationItemRenderer` -> `continuationEndpoint.continuationCommand.token` (innertube conventions per YouTube.js/yt-dlp, MEDIUM; exact `browseId`s should be confirmed in spike).
- **Auth/headers (verified from yt-dlp source, HIGH for the formula):** `Authorization: SAPISIDHASH <ts>_<sha1("<ts> <SAPISID> <origin>")>` (origin `https://www.youtube.com`; yt-dlp also sends `SAPISID1PHASH`/`SAPISID3PHASH` variants using `__Secure-1PAPISID`/`__Secure-3PAPISID`), plus `X-Origin`, `X-Goog-AuthUser: 0`, `X-Youtube-Bootstrap-Logged-In: true`, `X-YouTube-Client-Name/Version`, JSON body `context.client` with `clientName: "WEB"`, `clientVersion`, `hl`. Best source for `context`/`clientVersion`/visitor data: **`window.ytcfg.data_.INNERTUBE_CONTEXT`** read in a youtube.com tab (`MAIN` world) - another reason for `tab` transport. Fallback source: fetch `/playlist?list=WL` HTML and regex out `ytInitialData`/`ytcfg.set({...})` (SW has no DOMParser; use regex or offscreen `DOM_PARSER`).
- **Parsing hazards:** renderer shapes change (`playlistVideoRenderer` has been migrating toward `lockupViewModel`); write a tolerant parser that supports both and counts failures. **Watch Later/Liked expose no "saved at" timestamp**: only list position. Item `savedAt` is therefore `firstSeenAt` with `savedAtPrecision:'synced'` plus `listIndex` for ordering (data model note below). Same videoId may appear in both lists -> one item, two `collections`.
- **Transport:** `tab`. **Fragility: MEDIUM** (innertube is stable but shape/versions drift; auth hashing is well-trodden).

#### X / Twitter (bookmarks)

- **Endpoint:** web-app GraphQL `GET https://x.com/i/api/graphql/<queryId>/Bookmarks?variables=<json>&features=<json>[&fieldToggles=<json>]` (response `data.bookmark_timeline_v2.timeline.instructions[]` -> entries `TimelineTweet`; cursor entry type `TimelineTimelineCursor` with `cursorType: "Bottom"`) (twitter-web-exporter source + gist, MEDIUM-HIGH). `variables` includes `count` and `cursor`; the `queryId` is a build-pinned hash that **rotates** and `features` is a large flags object that must match the client build.
- **Headers:** `authorization: Bearer <web client token>` (public, embedded in the web app's JS bundle; extract at runtime from the page rather than hard-coding if possible), `x-csrf-token: <ct0 cookie>` (non-HttpOnly), `x-twitter-auth-type: OAuth2Session`, `x-twitter-active-user: yes`, cookies via `credentials:'include'`. `x-client-transaction-id` is required on some X endpoints (Followers, SearchTimeline, ...) and generators exist; **whether Bookmarks needs it is unverified (LOW)** - the capture-and-replay approach sidesteps the question because replayed headers come from a real page request.
- **Strategy order:** (1) **Template replay** (Pattern 4): capture the page's `Bookmarks` request once, replay with new cursor; pace >= ~1 s between pages, long wait on 429. (2) **Passive scroll capture** fallback: open `/i/bookmarks`, auto-scroll, parse the page's own responses (what twitter-web-exporter does); slower and visible but immune to queryId/feature/transaction-id drift. (3) never DOM-scrape rendered tweets unless both fail (loses fields).
- **Normalize:** `rest_id`, `legacy.full_text` (or `note_tweet` for long posts - handle both), author `core.user_results.result.legacy.screen_name/name`, `created_at`, media URLs (store, don't fetch), quoted/retweeted text appended to `text`. Bookmark time is not exposed per-tweet -> same `savedAt` rule as YouTube (order = list position).
- **Transport:** `tab`. **Fragility: HIGH** (rotating IDs, feature flags, anti-automation). Ship strategies 1+2 from day one.

#### LinkedIn (saved posts)

- **Endpoint (LOW: no verified public write-up of the saved-posts query found):** Voyager GraphQL `GET https://www.linkedin.com/voyager/api/graphql?includeWebMetadata=true&variables=(...)&queryId=<voyagerSearchDashClusters...>` using the "my items / saved posts" search intent (page lives at `/my-items/saved-posts/`). `queryId`s are **version-pinned**; 404/500 means re-capture from the UI (Tessl Voyager notes, MEDIUM for the general mechanics, LOW for the saved-posts specifics). Pagination is **offset-based** (`start`, `count`), not a cursor.
- **Headers (MEDIUM):** `csrf-token: <JSESSIONID cookie value>` (e.g. `ajax:123...`, strip surrounding quotes), `x-restli-protocol-version: 2.0.0`, `accept: application/vnd.linkedin.normalized+json+2.1`, `x-li-lang`, (and `x-li-track` JSON the web app sends), plus `li_at`/`JSESSIONID` cookies. JSESSIONID is readable from `document.cookie` in the tab.
- **Response shape:** normalized JSON: `included[]` holds entities referenced by URN (`*`-prefixed reference fields), so the parser must build a URN map and resolve references; do not assume nested objects.
- **Strategy order:** (1) Template replay from the saved-posts page's own request (Pattern 4 - effectively mandatory here because the variables grammar and queryId must come from the page); (2) DOM scrape of `/my-items/saved-posts/` with auto-scroll (what the "LinkedIn Saves Exporter" extension does) as fallback.
- **Throttle: strictest** (3-6 s + jitter between requests, small `count`, low `maxPagesPerSlice`, never parallel); LinkedIn is the platform most aggressive about automation and its ToS prohibit scraping, so backfill should be slow and visibly "gentle" in UI. This is also a Web Store/legal risk to disclose, not just a technical one.
- **Transport:** `tab`. **Fragility: HIGH.** Build **last**.

### Connector isolation guarantees (and how they are enforced)

1. Import boundary lint (above). Connectors cannot see DB or each other.
2. The engine runs connectors **sequentially, each in try/catch, with its own `syncState` row**; an exception becomes a `ConnectorError` stored on that row, never propagated.
3. Search reads only `items`; a broken connector merely stops adding new items.
4. **Tolerant parsing:** parse per item; skip + count failures (`parseStats`). Declare `SCHEMA_DRIFT` only if the page structure is missing or failures exceed a threshold (e.g., >50% of a page), so one weird post doesn't flip status.
5. **Fixture tests:** each connector ships sanitized recorded responses; `normalize` golden tests run in CI. A broken platform shows up as a failing fixture update, not a user bug report. There is no telemetry, so provide a "Copy diagnostics" action (status, error code, strategy used, parseStats, no content) for user bug reports.

---

## Sync Engine

### Backfill vs incremental

- All four lists return **newest-saved first** (MEDIUM: expected from product behavior; verify YouTube Watch Later default order in spike).
- **Backfill** (`phase:'backfill'`): walk from head to end of list, checkpointing `cursor` per page. Resume = continue from stored cursor. If a cursor is rejected (`CURSOR_INVALID`; YouTube continuation tokens and X cursors can expire), restart from head: idempotent upserts make this safe.
- **Incremental** (`phase:'incremental'`): walk from head, stop after `knownStreak >= N` consecutive already-known items (N ~ 8, tolerant to small reorderings). New saves appear at the top, so this is typically 1 page.
- **Mutation during walk:** new saves shift offset-paged lists (LinkedIn `start/count`) causing duplicates/skips mid-backfill. Duplicates are harmless (upsert); skips are caught by the next incremental + a periodic full re-walk.
- **Reconcile unsaves** only for `completeness:'full'` connectors after a *complete, error-free* walk (e.g., weekly): items not seen get `missingSince`. Do **not** hard-delete in v1 (user expectation is an open product question); never do this for Reddit (`windowed`).
- First sync order: connectors ordered by risk ascending (Reddit, YouTube, X, LinkedIn) so users see value fast and risky ones can fail without blocking.

### Status state machine (per connector, persisted in `syncState.status`)

```
                 grant host perm
 disconnected ───────────────────▶ detecting
      ▲                                │ logged_in         logged_out
      │ user disconnects               ▼                       │
      │                          idle(connected) ◀──────┐      ▼
      │                           │        ▲            │   needs_login ──(user logs in; detect OK)──▶ idle
      │             schedule/manual│        │ success    │
      │                            ▼        │            │
      └────────────────────── syncing(backfill|incremental) ──▶ interrupted (SW killed; auto-resume)
                                   │  │  │
            429/blocked ───────────┘  │  └─ SCHEMA_DRIFT/CAPTURE_NEEDED ─▶ broken (needs update or re-capture; other strategies tried first)
        rate_limited(nextAttemptAt)   └─ NETWORK ─▶ retrying(backoff) ──▶ error(after N) ──▶ (next scheduled attempt)
```

`syncState` row: `{ connectorId, status, phase, cursor, template?, strategy, pagesDone, itemsSeen, itemsAdded, knownStreak, leaseExpiresAt, lastSuccessAt, lastAttemptAt, nextAttemptAt, backoffLevel, errorCode, errorDetail, backfillCompletedAt, lastFullWalkAt }`. The state machine is a **pure function** (`transition(state, event) -> state`) with exhaustive unit tests; UI maps `(status, errorCode)` -> human sentences from a single table in `core/errors.ts`.

### Throttling, backoff, scheduling

- **Per-connector pacing** (`minIntervalMs + jitter`), default ~1-2 s (Reddit/YouTube/X), 3-6 s (LinkedIn); connectors run **one at a time**, never in parallel across or within a platform.
- **Backoff:** exponential with jitter on `RATE_LIMITED`/5xx (base 60 s -> cap ~1-2 h), honor `Retry-After`; 401/403 -> `NOT_LOGGED_IN` (no retry until detect succeeds); after 3 consecutive failures stop retrying until the next scheduled tick. **Manual "Sync now" bypasses the schedule but not pacing**, and shows a warning if it overrides an active rate-limit window.
- **Slices:** `maxPagesPerSlice` per wake (e.g., LinkedIn 10, others 30) then re-arm a 30 s-60 s alarm; backfill therefore spreads naturally and each slice stays well inside the 5 min event cap.
- **Cadence:** a single `chrome.alarms` periodic tick (e.g., every 30 min) selects due connectors; per-connector incremental interval ~60-120 min with jitter; recreate the alarm defensively on SW start (`alarms.get`). Skip when offline; optionally skip when the browser is idle-locked (`chrome.idle` needs permission; skip in v1).
- "While Chrome is open" is inherent to alarms; document it, don't fight it.

---

## Data Model and Storage

### Normalized item schema

```typescript
// core/saved-item.ts
export type PlatformId = 'x' | 'reddit' | 'youtube' | 'linkedin';

export interface SavedItem {
  id: string;                 // `${platform}:${externalId}`: dedupe key & PK
  platform: PlatformId;
  externalId: string;         // tweet rest_id | reddit fullname (t3_/t1_) | videoId | activity URN
  kind: 'post' | 'comment' | 'video' | 'tweet';
  collections: string[];      // e.g. ['watch_later','liked'] | ['bookmarks'] | ['saved']  (set-merged on upsert)
  url: string;                // canonical link back to original
  title?: string;             // video/post title
  text: string;               // body / tweet text / description (what the platform shows)
  authorName?: string;
  authorHandle?: string;
  container?: string;         // subreddit / channel name
  createdAt?: number;         // when the original was posted (ms)
  savedAt: number;            // best-known save time; may be firstSeenAt (see precision)
  savedAtPrecision: 'exact' | 'synced';   // YouTube/X: only list position known -> 'synced'
  listIndex?: number;         // position at last sighting (for ordering ties when precision='synced')
  media?: { type: 'image'|'video'|'link'; url: string; thumb?: string }[];
  firstSeenAt: number;
  lastSeenAt: number;
  missingSince?: number;
  textHash: string;           // hash of searchable text; change => reindex + re-embed
  seq: number;                // change-feed sequence (monotonic, indexed)
  schemaVersion: number;
}
export type SavedItemInput = Omit<SavedItem, 'firstSeenAt'|'lastSeenAt'|'textHash'|'seq'|'schemaVersion'>;
```

- **Dedupe:** identity is `platform:externalId`. Upsert merges `collections`, keeps `firstSeenAt`, refreshes mutable fields, bumps `seq` only if `textHash` or searchable fields changed. **No cross-platform URL dedupe in v1** (a link saved on X and Reddit are two saved items; potential later "related" grouping).
- **Searchable text** (built in `core`, one function used for BM25 and embeddings): `title`, `text`, `authorName/handle`, `container`, platform label. Embedding input is truncated to the model's window (~256-512 tokens); **one vector per item in v1** (no chunking, consistent with "index what the platform shows").

### IndexedDB layout (Dexie 4)

| Store | Key / indexes | Notes |
|-------|---------------|-------|
| `items` | PK `id`; idx `platform`, `savedAt`, `[platform+savedAt]`, `seq`, `missingSince` | Small rows; scans for rebuild are fast. No vectors here. |
| `embeddings` | PK `[itemId+spaceId]`; idx `spaceId`; value `{vec: Float32Array/ArrayBuffer, textHash, dim, createdAt}` | Separate store keeps `items` iteration cheap; `spaceId` e.g. `local:<model>@<rev>` or `openai:text-embedding-3-small:512`. |
| `tombstones` | PK `id`; idx `seq` | For deletes to reach the indexer via the change feed. |
| `syncState` | PK `connectorId` | Checkpoints + status (above). |
| `syncRuns` | auto PK; bounded to last ~50/connector | Diagnostics ("Copy diagnostics"), not content. |
| `meta` | PK `key` | `seq` counter, `schemaVersion`, `activeSpaceId`, `lastIndexedSeq` snapshot hints. |

- **Single-writer discipline:** the **SW writes** `items`/`syncState`/`tombstones`; the **offscreen embedding worker writes** `embeddings`; the search worker is read-only. IndexedDB transactions serialize cross-context writes; no locking code needed.
- `unlimitedStorage` permission to avoid quota eviction surprises (10k items ~ tens of MB incl. vectors; 100k ~ hundreds of MB).
- Dexie migrations versioned from day one; `schemaVersion` on rows allows lazy upgrade. Embedding `spaceId` change = new vectors; old space deleted after the new one is complete.
- Cross-context live updates: Dexie `liveQuery` for UI status panels (uses BroadcastChannel; fine in extension pages); explicit port messages for search.

### Embedding storage and index persistence/rebuild

- **Source of truth = `items` + `embeddings` in IDB. The search index is a cache.**
- On offscreen start: stream `items` into the keyword index (batched inserts of ~500-1000), load vectors for the active `spaceId` into **one contiguous `Float32Array(N*dim)`** plus parallel columnar arrays (`platformId: Uint8Array`, `savedAt: Float64Array`, `rowToItemId: string[]`). 10k x 384 x 4 B = **~15 MB**; 100k = ~150 MB (then consider int8 quantization).
- Rows whose vectors are not ready are keyword-searchable immediately and become semantic-searchable as embedding proceeds (UI shows "semantic index 7,412 / 10,000").
- Then `consume change feed` from `lastIndexedSeq` continuously; periodic compaction when tombstones > 10 %.
- Optional snapshot (later): serialize keyword index + matrix to IDB keyed by `(indexVersion, spaceId, lastSeq)`; on start load snapshot and replay feed from `lastSeq`. Orama's `save/load` binary persistence exists but requires an identical schema and has no migration (docs, MEDIUM); measure before adopting.

---

## Search Pipeline

```
keystroke
   │  (overlay/popup/app) debounce 0ms for keyword, ~130ms for embed; cancel by qid
   ▼
Port.postMessage({type:'query', qid, text, filters:{platforms[], from, to}, limit})
   ▼                                          ── OFFSCREEN: search worker ──
 parse query (trim, quoted phrases, `platform:` shortcuts optional)
   ├── keyword leg: BM25 + prefix + light typo tolerance, `where` filters → top K=100 (ranked ids)
   │        ──► EMIT phase:'keyword' (top 20 hydrated from display cache)   [target < 30 ms @10k]
   └── semantic leg (async): embed query via embedding worker (priority) → cached LRU
            brute-force dot product over matrix rows passing columnar filters → top K=100
            drop rows below min-cosine floor (avoids "nearest junk")
   ▼
 fuse: RRF score(id) = Σ w_leg / (60 + rank_leg(id)),  w_keyword = w_semantic = 1.0 (tunable)
       small boosts: exact-phrase in title/text, recency tiebreak, field match
   ▼
 EMIT phase:'fused'  hits[] = {id, score, display:{title, snippet+highlight ranges, platform, url, author, savedAt}}
```

Decisions and rationale:
- **Fuse ranks with RRF in our own code (~20 lines)**, not Orama's built-in hybrid mode: scores from BM25 and cosine are on different scales; rank-based fusion needs no normalization and is easy to tune/test. Run the keyword leg and vector leg separately and fuse.
- **Vector leg as flat brute force on a contiguous typed array.** At 10k x 384 it is a few million multiply-adds (single-digit ms); at 100k still tens of ms in a worker. Exact (no ANN recall loss, no index to persist), trivial pre-filtering by platform/date through the columnar arrays, and the whole store is one blob. This **deliberately narrows the proposed "Orama hybrid" to "Orama (or MiniSearch) for the keyword leg only"** behind a `SearchIndex` interface; confirm with a benchmark spike at 10k/50k synthetic items and keep Orama's vector search as the alternative if parity is shown.
- **Hydrated display records in the worker** (`Map<id, Display>`, ~5 MB at 10k): one round trip delivers everything the overlay renders; the overlay never touches IDB.
- **Never queue keystroke work behind batch embedding.** The search worker and embedding worker are separate. Inside the embedding worker, batch embedding runs in small chunks (e.g., 8-16 items) and yields to a query-priority queue between chunks. If measured contention remains, instantiate a second small model session for queries only.
- **Where it runs:** offscreen doc (warm, persistent). Pre-warm at browser start. Overlay <-> offscreen over a port: transport adds ~1-3 ms.
- **Latency budget (target):** keyword phase first paint < 50 ms from keystroke; fused phase < 250 ms with warm model.

---

## Embeddings and Settings

- `interface EmbeddingProvider { id; spaceId; dim; maxInputTokens; embed(texts: string[], kind: 'doc'|'query'): Promise<Float32Array[]> }`. Local provider (Transformers.js in the embedding worker; WASM default, WebGPU opportunistic since WebGPU is reachable from offscreen/page contexts but not the SW) is the default. Prefix handling for models that need `query:`/`passage:` lives inside the provider.
- **Opt-in cloud provider** (OpenAI-compatible with user key): enabling it (a) shows a plain-language disclosure that item text leaves the device, (b) requests optional host permission for the API origin (Chrome's own permission prompt doubles as consent), (c) records consent timestamp, (d) creates a **new `spaceId`** and re-embeds in the background (batches of ~100, 429 backoff, cost note: ~1M tokens for ~10k short items is cents on small embedding models), (e) keeps keyword + old-space semantic search working until the new space is complete, then swaps `activeSpaceId`.
- **Key handling:** stored in `chrome.storage.local` only (never `sync`, never exposed to content scripts, only SW/offscreen read it); honest disclosure that extension storage is not a secret vault. Queries are embedded with the **same** provider/space; if the cloud provider is unreachable at query time, degrade to keyword-only with a visible notice, never silently to a different space.
- **Settings schema:** `{ version, embedding:{ provider:'local'|'openai', model, dims, apiKey?, baseUrl?, consentAt? }, sync:{ intervalMin, allowBackgroundTabs, enabled:{[platform]:boolean} }, ui:{ theme } }` with a migration function; `storage.onChanged` is the change signal for SW/offscreen.

---

## Data Flow

### Key Data Flows

1. **Sync (write path):** alarm/`syncNow` -> SW scheduler picks due connector -> `engine.runSlice` -> `connector.listPage(transport)` -> [Transport: SW fetch or injected fn in platform tab] -> normalize -> **one IDB transaction**: upsert items + bump `seq` + write checkpoint -> hint to offscreen. Failure at any step -> `ConnectorError` -> `syncState` transition -> backoff/alarm.
2. **Index (derive path):** offscreen search host reads change feed (`seq > lastIndexedSeq`) -> updates keyword index, display cache, matrix rows -> embedding queue picks items missing/stale vectors -> embedding worker writes `embeddings` -> search host appends rows to matrix. All pull-based and resumable.
3. **Query (read path):** shortcut -> SW injects overlay (or `openPopup` fallback) -> overlay opens search port to offscreen -> keystrokes stream queries -> keyword results immediately, fused results when query embedding returns -> user selects -> overlay asks SW `openUrl`.
4. **Connect/onboarding:** UI requests optional host permission for a platform (user gesture) -> SW runs `detect()` via transport -> status shown (`logged_in` / `needs_login`) -> start backfill.
5. **Settings change (provider switch):** UI -> storage -> SW notices -> new `spaceId` -> offscreen re-embeds -> swap on completion.

### State Management

- Durable: IDB (domain data, sync state), `storage.local` (settings).
- Ephemeral: `storage.session` (leases, "sync in progress" UI hints), in-memory caches in offscreen (index, display cache, query vector LRU).
- UI state: React local state + Dexie `liveQuery` for status; search state is just the latest streamed results for the current `qid`.

---

## Scaling Considerations

The scale axis here is **items per user**, not users (no backend).

| Items | Architecture adjustments |
|-------|--------------------------|
| ~1k | Everything trivially instant; index rebuild < 0.3 s. |
| ~10k (target) | Keyword + brute-force vectors single-digit-to-low-tens ms. Vectors ~15 MB. Cold rebuild from IDB 1-2 s: pre-warm offscreen at startup. First embedding backfill: 10k x ~20-50 ms (WASM, small model) = ~4-8 min of background CPU: chunk, throttle to avoid fan spin, show progress. |
| ~100k | Matrix ~150 MB: quantize to int8 or reduce dims; snapshot persistence becomes necessary; consider ANN only if brute-force > ~50 ms. Unlikely for saved-item corpora. |

### Scaling Priorities

1. **First bottleneck:** initial embedding of the backfill (minutes of CPU), not search. Mitigate with progressive availability (keyword first), chunked priority queue, WebGPU when available.
2. **Second bottleneck:** cold-start index rebuild after browser restart. Mitigate with pre-warm; then snapshot.

---

## Anti-Patterns

### Anti-Pattern 1: Holding state in SW globals / long `while` loops in the SW

**What people do:** `for await (page of fetchAll())` in the background script with progress in a variable.
**Why it's wrong:** SW is killed at 30 s idle / 5 min event; progress and half-built batches vanish; users see "stuck forever".
**Do this instead:** Slices + transactional checkpoints + lease + recovery on wake (Pattern 1).

### Anti-Pattern 2: Search index (or embeddings model) in the service worker

**What people do:** Instantiate Orama/Transformers.js in `background.ts` because it is "the background".
**Why it's wrong:** Cold rebuild/model load after every termination; no WebGPU; blocks event handling.
**Do this instead:** Offscreen document hosting two workers; rebuild from IDB.

### Anti-Pattern 3: Connectors that fetch, write DB, or schedule themselves

**What people do:** Each platform module grows its own fetch/retry/storage code.
**Why it's wrong:** Failures and quirks leak across platforms; inconsistent backoff; untestable.
**Do this instead:** Connector = pure `detect/listPage/normalize` with injected `Transport`; engine owns retries, checkpoints, status.

### Anti-Pattern 4: Hard-coding private endpoint constants (queryIds, feature flags, client versions)

**What people do:** Paste a `queryId` from DevTools into source.
**Why it's wrong:** It rotates (X, LinkedIn explicitly version-pinned); the extension breaks silently and needs a Web Store update (review latency of days) to fix.
**Do this instead:** Capture-and-replay templates stored in `syncState`, ordered fallback strategies, tolerant parsing, specific `CAPTURE_NEEDED`/`SCHEMA_DRIFT` statuses, fixture tests. Remote-config hot fixes are **not** an option under MV3 / privacy stance (no remote code, no server).

### Anti-Pattern 5: Mirroring remote lists blindly (delete what you don't see)

**What people do:** After a sync, delete local items absent from the response.
**Why it's wrong:** Reddit's 1000-item window (and partial/failed walks) would delete the user's archive.
**Do this instead:** Soft `missingSince`, only after complete clean walks, only for `completeness:'full'` connectors.

### Anti-Pattern 6: Permanent `<all_urls>` content script for the overlay; broad install-time host permissions

**What people do:** Declare content scripts on every page and host permissions for four platforms at install.
**Why it's wrong:** Largest Web Store review risk, scary install prompt, runs code on every page.
**Do this instead:** `activeTab` + `scripting` injection on shortcut; `optional_host_permissions` per platform at connect time.

### Anti-Pattern 7: Mixing score scales (BM25 + cosine) with a weighted sum

**What people do:** `0.5*bm25 + 0.5*cosine`.
**Why it's wrong:** Scales differ per query; results unstable and untunable.
**Do this instead:** Rank-based fusion (RRF) with per-leg filters and a cosine floor.

### Anti-Pattern 8: Parallel multi-platform sync bursts / ignoring politeness

**What people do:** `Promise.all(connectors.map(sync))`, no jitter.
**Why it's wrong:** Looks like automation; risks account flags (explicit project risk).
**Do this instead:** Sequential, paced, jittered, low page caps; honor 429/Retry-After.

---

## Integration Points

### External Services

| Service | Integration Pattern | Notes |
|---------|---------------------|-------|
| X web GraphQL (`/i/api/graphql/<id>/Bookmarks`) | Tab transport; template capture + replay; passive-scroll fallback | Rotating queryId/features; public web bearer + `ct0`; transaction-id uncertainty; HIGH fragility |
| Reddit listing JSON (`/user/<u>/saved.json`) | SW transport, cookie session; `after` cursor | ~1000-item cap; auth rules shifting; confirm cookie vs bearer in spike |
| YouTube Innertube (`/youtubei/v1/browse`) | Tab transport; `ytcfg` context; SAPISIDHASH auth; continuation tokens | No saved-at timestamps; renderer migration |
| LinkedIn Voyager GraphQL | Tab transport; template capture; offset paging; csrf from JSESSIONID | Strictest throttle; ToS risk; HIGH fragility |
| Embeddings API (opt-in) | `fetch` from offscreen/SW with user key; optional host permission | New `spaceId`; consent + disclosure; batch + backoff |
| Hugging Face (model download) | **Avoid**: bundle the quantized model | Removes host permission and first-run failure mode |

### Internal Boundaries

| Boundary | Communication | Notes |
|----------|---------------|-------|
| UI <-> search host (offscreen) | Port, streamed, cancellable by `qid` | Direct from content scripts to be confirmed (else SW relay) |
| UI <-> SW | Typed RPC + Dexie `liveQuery` for status | UI never imports `sync/` internals |
| SW <-> offscreen | Change feed (pull) + hint messages | Messages are hints; correctness lives in IDB |
| Engine <-> connector | `listPage(args, transport)` only | Connector has no DB/clock/alarms |
| Connector <-> Transport | `Transport.fetchJson/executeInTab` | Transport owns cookies/headers/tab lifecycle |
| Embedding worker <-> search worker | Via search host (matrix append on `embeddings` commit) | Separate threads to protect keystroke latency |

---

## Suggested Build Order (dependency-driven)

Dependencies: **Data layer** <- everything. **Search host** needs only data (can be built/benchmarked on synthetic items before any connector exists). **Sync engine** needs data + transports; **connectors** need engine contract. **Embeddings** need data + offscreen host; **overlay/popup/app** need the search port. **Settings/opt-in provider** needs embedding provider interface. **Store submission** needs everything stable.

1. **Foundation + data layer:** WXT scaffold, manifest/permission skeleton (incl. CSP for WASM), typed messaging layer, Dexie schema + repos + change feed (`seq`, tombstones), `SavedItem` + `searchableText`, fixture/seed generator for 10k+ synthetic items, ESLint boundaries. *Also start the per-platform network-capture spikes here as a parallel research track.*
2. **Search core on synthetic data:** offscreen host, `ensureOffscreen`, search worker with keyword leg + columnar vector store + RRF (with random/pre-computed vectors), port protocol, minimal full-page search UI. **Validate "instant at 10k/50k"** and the direct content-script -> offscreen messaging assumption.
3. **Sync engine skeleton + fake connector:** state machine (pure, tested), slice runner with transactional checkpoint, lease + recovery, alarms scheduler, throttle/backoff, `TabHost`/transports, status UI; **kill-the-service-worker-mid-backfill test**.
4. **Reddit connector end to end** (SW transport; simplest; real data early; exercises windowed-completeness logic and the onboarding permission flow).
5. **Embeddings pipeline (local):** provider interface, Transformers.js in offscreen worker (bundled model/WASM), pending-embedding queue with query priority, progressive semantic availability, hybrid fusion tuned on a **half-memory query eval set built from real Reddit data**. *This is the core-value phase and deserves its own research/tuning.*
6. **Overlay + popup palette:** UI-SPEC first; shadow-root injection via activeTab, popup fallback via `openPopup`, shadcn-in-shadow-DOM setup (tokens on `:host`, portals, rem->px), keyboard shortcut handling.
7. **YouTube connector** (tab transport introduction; `ytcfg` + SAPISIDHASH; `savedAt` precision rules).
8. **X connector** (template capture + replay + passive-scroll fallback; highest drift handling).
9. **LinkedIn connector** (strictest throttle; template capture; DOM fallback).
10. **Full page & onboarding & settings:** filters, per-platform status/diagnostics, Sync now, onboarding with platform detection, opt-in cloud embedding provider (new `spaceId`, consent, optional permission).
11. **Hardening & launch:** index snapshot (if measured need), cold-start pre-warm tuning, permission audit, privacy disclosure/policy, Web Store listing, connector health fixtures refresh.

Phases 7-9 can overlap with 6 and 10 once phases 3-4 are done; connector order is by ascending fragility so the product is useful early and the hardest platforms get the most remaining schedule.

---

## Research Flags (what needs deeper, hands-on research before planning)

| Area | Why | Suggested form |
|------|-----|----------------|
| X Bookmarks (queryId/features/transaction-id/bearer sourcing) | Rotating, partially unverified, anti-automation | Capture spike in logged-in browser; confirm replay works with/without `x-client-transaction-id`; confirm MAIN-world hook timing |
| LinkedIn saved-posts query (queryId + variables grammar, normalized `included[]` shape, page size limits) | No verified public write-up found | Capture spike; fixtures; decide DOM fallback |
| Reddit auth (cookie `.json` vs `oauth.reddit.com` + `token_v2`), 1000 cap behavior | Auth rules reportedly changed mid-2026 (single source) | Spike; verify saved comments, `type` filters, cursor end |
| YouTube `VLWL`/`VLLL` renderer shapes (`lockupViewModel`), order, continuation expiry | Renderer migration; no timestamps | Spike; tolerant parser |
| SW-transport vs tab-transport viability per platform | Decides `cookies`/DNR permission needs and background-tab UX | Per-platform A/B in spikes |
| Direct content-script -> offscreen messaging; offscreen lifetime in practice | Docs imply but don't state delivery to offscreen | 1-hour spike in phase 2 |
| Embedding model choice (English-only vs multilingual; q8 size; 256 vs 512 token window) and WASM vs WebGPU speed | Quality vs bundle size vs speed | Benchmark + eval set in phase 5 |
| Orama vs MiniSearch keyword leg; Orama snapshot costs | Confirm with numbers at 10k/50k | Benchmark in phase 2 |

---

## Sources

- Chrome for Developers, Offscreen API reference (reasons list incl. `WORKERS`/`DOM_PARSER`; one document per extension; only `runtime` API; no lifetime limit except audio): https://developer.chrome.com/docs/extensions/reference/api/offscreen (HIGH)
- Chrome for Developers, Extension service worker lifecycle (30 s idle, 5 min event, 30 s fetch; alarms min 30 s since Chrome 120; offscreen messages reset timers; persist via storage/IDB): https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle (HIGH)
- Chrome for Developers, activeTab (keyboard command grants it; works with `scripting`; not on chrome:// pages): https://developer.chrome.com/docs/extensions/develop/concepts/activeTab (HIGH)
- Chrome for Developers, `chrome.action` (`openPopup()` available from Chrome 127): https://developer.chrome.com/docs/extensions/reference/api/action (HIGH)
- yt-dlp YouTube extractor base (SAPISIDHASH formula and innertube headers): https://github.com/yt-dlp/yt-dlp/blob/master/yt_dlp/extractor/youtube/_base.py (HIGH for auth scheme)
- twitter-web-exporter Bookmarks module (matches `/graphql/<id>/Bookmarks`, `data.bookmark_timeline_v2.timeline.instructions`): https://github.com/prinsss/twitter-web-exporter (MEDIUM-HIGH)
- X bookmarks capture-and-replay script (XHR hook, header replay, `Bottom` cursor, 800 ms pacing, 60 s on 429): https://gist.github.com/yassinezaanouni/df154cd460cd7d781bb6c71aa75d29ec (MEDIUM)
- Voyager endpoint notes (csrf-token = JSESSIONID, restli headers, version-pinned queryId, `start/count` paging): https://tessl.io/registry/ai-ecoverse/skills/0.3.1/files/skills/linkedin/references/endpoints.md (MEDIUM; saved-posts specifics LOW)
- LinkedIn Saves Exporter (page-scroll approach, DOM fallback evidence): https://chromewebstore.google.com/detail/gjodnbfdffddoliaimeoaanjfldemnmn (LOW-MEDIUM)
- Reddit saved-listing ~1000 cap and shared saves/comments listing: https://contextbolt.com/blog/reddit-saved-posts-limit/ (MEDIUM; vendor source, consistent with Reddit's open-sourced listing behavior)
- Reddit `.json` auth/cookie claims (`reddit_session`, `token_v2`): https://cdn.jsdelivr.net/npm/pi-reddit-research@0.1.3/README.md (LOW-MEDIUM, single source)
- Transformers.js in MV3 extension (offscreen for WebGPU, `wasm-unsafe-eval`, bundle ONNX/WASM, `wasmPaths`): https://huggingface.co/blog/transformersjs-chrome-extension and https://medium.com/@GenerationAI/transformers-js-onnx-runtime-webgpu-in-chrome-extension-13b563933ca9 (MEDIUM)
- Orama persistence (`save`/`load`, binary plugin, schema must match, batch inserts): https://docs.orama.com/open-source/plugins/plugin-data-persistence (MEDIUM)
- Community notes on X `x-client-transaction-id` coverage and queryId rotation: https://github.com/she-llac/twitter-graphql-scraper and https://github.com/iSarabjitDhiman/XClientTransaction (LOW-MEDIUM)

---
*Architecture research for: privacy-first MV3 saved-items search extension (Diggit)*
*Researched: 2026-10-19*

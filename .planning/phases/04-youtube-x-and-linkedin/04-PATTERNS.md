# Phase 4: YouTube, X and LinkedIn - Pattern Map

**Mapped:** 2026-11-12
**Files analyzed:** 27 (new and modified)
**Analogs found:** 25 / 27 (all analog paths verified git-tracked via `git ls-files`)

Post-Research Decisions in CONTEXT.md supersede earlier transport wording: tiered capture (X auto = first response only, no scroll; backfill and Sync now = visible window; LinkedIn always visible), one allow-listed YouTube POST in its own file, `network` errors excluded from the 3-strike pause, `scripting.registerContentScripts` (never WXT runtime registration).

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `src/connectors/youtube/{index,schema,normalize,classify,dates}.ts` | connector | request-response (in-page fetch, 2-list cursor) | `src/connectors/reddit/{index,schema,normalize,classify}.ts` | exact |
| `src/connectors/x/{index,schema,normalize,classify}.ts` | connector | capture / event-driven | `src/connectors/reddit/*` | role-match |
| `src/connectors/linkedin/{index,schema,normalize,classify}.ts` | connector | capture | `src/connectors/reddit/*` | role-match |
| `src/connectors/types.ts` (modify, additive) | model | n/a | itself | exact |
| `src/sync/transport-youtube.ts` | service / transport | request-response (in-page GET + one POST) | `src/sync/transport-tab.ts` | exact |
| `src/sync/capture-session.ts` | service | event-driven (tabs/windows/scripting) | `src/sync/transport-tab.ts` (tab and executeScript calls) | partial |
| `public/capture/{x,linkedin}-hook.js` | content script (MAIN world) | event-driven | `public/theme-init.js` (plain classic script in `public/`) | partial |
| `src/sync/registry.ts` (modify: descriptor) | config | n/a | itself | exact |
| `src/sync/runtime.ts` (modify: dispatch, parallel resume, reaper) | service | request-response | itself | exact |
| `src/sync/store.ts` (modify: lists merge, `consecutiveFailures`) | service | CRUD | itself (`recordError` / `isAutoRetryStopped` / `IDLE_MARKERS`) | exact |
| `src/sync/engine.ts` (modify: `capHint`, `exhausted`, timeout) | service | batch | itself | exact |
| `src/sync/status.ts` (modify: per-platform copy, `paused`) | utility | transform | itself | exact |
| `src/db/db.ts` (modify: optional fields, no version bump) | model | CRUD | itself | exact |
| `src/components/platforms-sheet.tsx`, `platform-row.tsx`, `disconnect-dialog.tsx`, `sync-indicator.tsx`, `App.tsx` | component | request-response | themselves (Reddit hard-coded) | exact |
| LinkedIn consent dialog (new component) | component | request-response | `src/components/disconnect-dialog.tsx` + `components/ui/alert-dialog.tsx` | role-match |
| `src/components/result-row.tsx` (modify thumbnail guard) | component | transform | itself (line ~124) | exact |
| `src/entrypoints/background.ts` (modify: reaper, tabs.onRemoved) | entrypoint | event-driven | itself | exact |
| `wxt.config.ts`, `scripts/assert-build.mjs`, `eslint.config.js` | config | n/a | themselves | exact |
| `e2e/fake-{youtube,x,linkedin}-server.ts` | test util | request-response | `e2e/fake-reddit-server.ts` | exact |
| `tests/{youtube,x,linkedin}-connector.test.ts` | test | transform | `tests/reddit-connector.test.ts` | exact |
| `tests/fixtures/{youtube,x,linkedin}/*.json` + `scripts/sanitize-fixture.mjs` | fixture | batch | `scripts/sanitize-reddit-fixture.mjs` (do not edit) | role-match |
| `tests/sync-store.test.ts`, `sync-engine.test.ts`, `status.test.ts` additions | test | CRUD | themselves | exact |
| `e2e/isolation.spec.ts` (X logged out, YouTube + Reddit sync) | test | e2e | `e2e/sync-errors.spec.ts`, `e2e/sync.spec.ts` | role-match |
| SC5 check (git diff touches nothing in `src/connectors/reddit/`) | test/script | transform | `scripts/assert-build.mjs` | partial |

## Pattern Assignments

### `src/connectors/youtube/index.ts` (connector, request-response)

**Analog:** `src/connectors/reddit/index.ts`

Imports and options (lines 1-23): the connector imports only `@/connectors/types` and its own siblings; transport and origin are injected.
```typescript
import { ConnectorError, type Connector, type NormalizedItem, type Page, type RawResponse, type Transport } from '@/connectors/types';
import { classify } from './classify';
import { normalizeChild } from './normalize';
import { Listing, Me } from './schema';
const MAX_FAILED_SHARE = 0.2;
export interface RedditConnectorOptions { origin: string; transport: Transport; }
```
Error mapping (lines 53-63): classify first, then throw `ConnectorError(kind, msg, {status, retryAfterSec})`; JSON parse failure is `schema_changed` (lines 25-34).

Per-item loop plus failure thresholds (lines 94-119), copy exactly for YouTube and X:
```typescript
for (const child of children) {
  const result = normalizeChild(child);
  if (result.ok) { items.push(result.item); continue; }
  skipped += 1;
  if (result.reason === 'invalid') invalid += 1;
}
if (invalid > 0 && invalid / children.length > MAX_FAILED_SHARE) throw new ConnectorError('schema_changed', ...);
if (children.length > 0 && items.length === 0) throw new ConnectorError('schema_changed', ...);
return { items, next: after, childCount: children.length, skipped, ...(rateHint ? { rateHint } : {}) };
```
Factory returns `{ platform: 'reddit', account, getPage }` with `accountName` cached in a closure (lines 49-51, 80, 122).

YouTube deviations: the cursor is a JSON string `{wl, ll}` and each `getPage` fetches both lists (RESEARCH Pattern 3); the "Transport" is a richer in-page transport (see `transport-youtube.ts`), so define a YouTube-specific transport interface in `types.ts` or the connector file, not `Transport` (GET-only must stay intact). Drop "[Private video]"/"[Deleted video]" and count as `skipped` (not `invalid`). Parse `playlistVideoRenderer` and `lockupViewModel` by recursive key search. Set `lists`, `media {kind:'video', thumbnail, duration}`, `dateKind: 'posted'`.

**normalize.ts analog:** `src/connectors/reddit/normalize.ts` lines 1-60. Copy: fixed web-origin constant so stored URLs never carry the injected test origin (`REDDIT_WEB_ORIGIN`), `MAX_TEXT_CHARS = 10_000`, `NormalizeResult = {ok:true,item}|{ok:false,reason}`, never-throw `safeParse` per child.

**schema.ts analog:** `src/connectors/reddit/schema.ts` lines 1-60: loose envelope with `z.array(z.unknown())` children, each child parsed separately with `.default()` guards, minimal required fields only.

**classify.ts analog:** `src/connectors/reddit/classify.ts` lines 1-37: pure table-driven `classify(res): {kind:'ok'}|{kind:ErrorKind; retryAfterSec?}`; redirect-to-login becomes `auth_required` (YouTube: `opaqueredirect`/status 0 or `ytcfg.LOGGED_IN` false; consent.youtube.com gets its own copy).

---

### `src/sync/transport-youtube.ts` (transport, request-response)

**Analog:** `src/sync/transport-tab.ts` (lines 1-90)

Self-contained in-page function (no closures), cloneable result type (lines 4-33):
```typescript
async function getInPage(url: string): Promise<TabResult> {
  const res = await fetch(url, { method: 'GET', credentials: 'include', cache: 'no-store', redirect: 'follow' });
  ...
}
```
Allow-list guard before any tab work (lines 47-51):
```typescript
if (target.origin !== allow.origin || !allow.paths.some((path) => path.test(target.pathname))) {
  throw new Error('Transport: blocked request');
}
signal.throwIfAborted();
```
Tab lookup and error taxonomy (lines 53-76): `tabs.query({url})`, missing tab is `ConnectorError('network','no-youtube-tab')`, `scripting.executeScript({target:{tabId}, world:'ISOLATED', func, args})`, script failure is `network`.

YouTube deviation: the single allowed POST goes to exactly `/youtubei/v1/browse` and lives only in this file (a test proves no other non-GET exists: grep `method:` across `src/`). ESLint: add exactly `src/sync/transport-youtube.ts` to the network-global ignore list in `eslint.config.js` (next to `transport-fetch.ts` and `transport-tab.ts`). `redirect: 'manual'` for the first page so a bounce to accounts.google.com is detectable. Compute SAPISIDHASH with `crypto.subtle.digest('SHA-1')` inside the injected function.

Test analog: `tests/transport-tab.test.ts`, `tests/transport.test.ts`.

---

### `src/sync/capture-session.ts` (service, event-driven) and `public/capture/{x,linkedin}-hook.js`

**Analog (partial):** `src/sync/transport-tab.ts` for `browser.tabs.*` and `scripting.executeScript` usage and the `network` error mapping. No existing analog for `registerContentScripts`, `windows.create` or a MAIN-world hook: use RESEARCH.md "Code Examples" (hook IIFE with `Symbol.for('diggit.capture')`, `registerContentScripts({id:'diggit-capture-x', world:'MAIN', runAt:'document_start', persistAcrossSessions:false})`, drain via `executeScript({world:'MAIN', func, args})`). Hook files are classic scripts in `public/` like `public/theme-init.js`; extend the `public/**/*.js` globals block in `eslint.config.js` (`window`, `XMLHttpRequest`, `fetch`, `Symbol`). Session shape and `CaptureSession` interface: RESEARCH Pattern 1. Cursor `"<epoch>:<seq>"`; `Page.exhausted` is set only on an authoritative end; a stall is a `network`-class error with the job intact. Tiering: auto X = first response only, no scroll; backfill and Sync now = visible window.

Connectors `x/index.ts` and `linkedin/index.ts` copy the Reddit structure above but take an injected `CaptureSession` instead of `Transport`; ids `x:<tweetId>` and `linkedin:<urn>`; parse X entries per RESEARCH "Loose X entry parse" (envelope strict, entries per-entry, tombstone/unavailable dropped as skipped).

---

### `src/sync/registry.ts` (config)

**Analog:** itself (lines 1-38). Keep every `REDDIT_*` export byte-identical (Reddit tests import them). Extend `PlatformInfo { id; label; available }` additively into a descriptor (`permissionOrigin`, `apiOrigin`, `transport`, `autoSync`, `pacing`, `budgetMs`, `capHint`, `requiresConsent`, `loginUrl`); flip `available: true` for x/youtube/linkedin. Add per-platform path allow-lists in the same shape as:
```typescript
export const REDDIT_PATHS: RegExp[] = [/^\/api\/me\.json$/, /^\/user\/[A-Za-z0-9_-]{3,20}\/saved\.json$/];
```

### `src/sync/runtime.ts` (service)

**Analog:** itself.
- `buildConnector` (lines 85-90) has `if (platform !== 'reddit') throw`: replace with per-platform dispatch returning `{connector, origin, dispose?}`; keep the Reddit branch unchanged.
- `connectPlatform` (lines 99-110) has `if (platform !== 'reddit') return {ok:false}` and `permissions.contains({origins:[`${origin}/*`]})`: generalise via descriptor.
- `E2E_ORIGIN_KEY = 'e2e.redditOrigin'` (line 27) and `resolveRedditOrigin` (lines 56-62): keep, add per-platform keys following the same pattern (production/spike mode returns the real origin; otherwise read `browser.storage.local`).
- `resumeIfNeeded` (line 334) currently awaits platforms sequentially: change to `Promise.allSettled` with each platform wrapped (SYNC-04). Serialize X and LinkedIn with a mutex but run Reddit and YouTube in parallel.
- `handleAccessRemoved` (line 298) matches `REDDIT_PERMISSION_ORIGIN` only: match any descriptor's `permissionOrigin`.
- Preserve exports listed in RESEARCH "What stays untouched" (`SYNC_ALARM`, `RESUME_ALARM`, `runPlatform`, `connectPlatform`, `disconnect`, `handleAccessRemoved`, `requestRun`, `resumeIfNeeded`, `E2E_ORIGIN_KEY`).

### `src/sync/store.ts` (service, CRUD)

**Analog:** itself.
- `UNKNOWN_STOP_AT = 3` (line 7); `recordError` counter pattern (lines 373-399):
```typescript
consecutiveUnknown = (opts.userInitiated ? 0 : (existing?.consecutiveUnknown ?? 0)) + 1;
```
Add `consecutiveFailures` the same way for every kind except `rate_limited` and `network` (Post-Research Decision), automatic runs only; user run restarts at 1.
- `isAutoRetryStopped` (lines 411-413): add `|| (row.consecutiveFailures ?? 0) >= 3`.
- `IDLE_MARKERS` (lines 417-424, spread at 458 and 475): add `consecutiveFailures: undefined`, `session: undefined`, `consentAt: undefined` so disconnect clears consent. `connectPlatform` spreads `IDLE_MARKERS`: write `consentAt` after that spread.
- `toRow` (line ~56): carry `media`, merge `lists` as a set union with the existing row.
- Test analog: `tests/sync-store.test.ts`.

### `src/sync/engine.ts` (service, batch)

**Analog:** itself. Additive optional deps only (`capHint`, `requestTimeoutMs`, `Page.exhausted`); defaults reproduce `CAP_PAGES = 10`, `CAP_ITEMS = 900`, `REQUEST_TIMEOUT_MS = 20_000` and the empty-page-restart behaviour pinned by `tests/sync-engine.test.ts` (fake-connector pattern lines 1-50: `listing()` connector returning `{items,next,childCount,skipped}` and an injectable `clock()`).

### `src/sync/status.ts`, UI components

**Analog:** themselves. Reddit strings must stay identical (`tests/status.test.ts` pins them); add a copy table keyed by platform and a `paused` kind ("Paused after repeated errors", actions `syncNow` labelled "Try again" and `disconnect`). In `platforms-sheet.tsx` the Reddit hard-coding is: `useSyncStatus('reddit')` (line 28), `REDDIT_LOGIN_URL` (line 15), `browser.permissions.request({origins:[REDDIT_PERMISSION_ORIGIN]})` as the first async call in the click handler (lines 52-60, user-gesture rule, with `permissionOverride()` test hook). Move state into a per-row container using `useSyncStatus(info.id)`. LinkedIn "Turn on…" opens an AlertDialog modelled on `disconnect-dialog.tsx`; its confirm handler must call `permissions.request` before any `await`.

### `src/components/result-row.tsx`

Line ~124: `const media = isReddit && item.isDemo === 0 ? undefined : item.media;` becomes `item.isDemo === 0 ? undefined : item.media` so real YouTube thumbnails never load.

### `e2e/fake-{youtube,x,linkedin}-server.ts`

**Analog:** `e2e/fake-reddit-server.ts` lines 1-60: `node:http` server on 127.0.0.1 random port, `ALLOWED_PATHS` set, `WRITE_TRAPS` set (YouTube adds `/youtubei/v1/browse` as the one allowed POST and traps other writes), request log `{method,path,cookiePresent,origin,secFetchSite}` plus `assertReadOnly`, seeded `mulberry32` PRNG, fixed account constant. X/LinkedIn fake servers serve a page whose script issues GraphQL-style XHRs so the hook can capture them.

### Contract tests

**Analog:** `tests/reddit-connector.test.ts` (recorded fixtures through a fake `Transport`; assertions for `schema_changed`, `auth_required`, skip counts). Do not touch Reddit's tests (`reddit-connector`, `sanitize-fixture`, `transport-fallback`). Update only: `tests/sync-disconnect.test.ts` ("refuses a platform that has no connector" currently uses `'x'`; switch to a non-existent platform), `e2e/platforms.spec.ts:82-95`, `e2e/sink.spec.ts:164-166` ("Coming soon"). `tests/lint-rule.test.ts` must still fail for cross-connector alias imports; a `connectors/shared.ts` needs a one-line allow.

## Shared Patterns

### Error taxonomy and boundary
**Source:** `src/connectors/types.ts` lines 6-12, 56-85. Every connector throws `ConnectorError(kind, msg, {status, retryAfterSec})`; `toErrorKind` leaves bare `TypeError` as `unknown`. Transports convert connection failures to `network` at the source.

### Parse-skip-escalate (SYNC-05)
**Source:** `src/connectors/reddit/index.ts` lines 108-116. One odd entry is skipped and counted; more than 20% invalid or a non-empty page with zero usable items is `schema_changed`, never "0 items".

### Read-only transport guard
**Source:** `src/sync/transport-tab.ts` lines 47-51, plus the ESLint network-global restriction in `eslint.config.js`. New network call sites must be allow-listed by file there; connectors never import `fetch`.

### Optional host permission in the click gesture
**Source:** `src/components/platforms-sheet.tsx` lines 52-60; `scripts/assert-build.mjs` rejects install-time `host_permissions`, `content_scripts`, `web_accessible_resources`, `tabs`, `cookies`. Update the expected `optional_host_permissions` list; add `capture/*-hook.js` to required files.

### Per-platform isolation
**Source:** `src/sync/runtime.ts` (`runPlatform`, lease via `store.ts`, `hasLiveLease`): each platform has its own try/catch, lease and `syncState` row; resume with `Promise.allSettled`.

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| MAIN-world hook scripts (behaviour) | content script | event-driven | No existing page-hook; use RESEARCH Code Examples (only file-placement analog is `public/theme-init.js`) |
| Tab/window lifecycle, reaper, `registerContentScripts` in `capture-session.ts` | service | event-driven | No existing use of `windows`, `registerContentScripts` or `tabs.onRemoved` |

## Metadata

**Analog search scope:** `src/connectors`, `src/sync`, `src/components`, `src/entrypoints`, `tests`, `e2e`, `scripts`, `public`
**Files read:** reddit connector (4 files), `types.ts`, `registry.ts`, `transport-tab.ts`, `runtime.ts` (partial), `store.ts` (partial), `platforms-sheet.tsx` (partial), `sync-engine.test.ts` (partial), `fake-reddit-server.ts` (partial), `background.ts` (partial). Line numbers for `result-row.tsx`, `status.ts`, `engine.ts` and `eslint.config.js` come from RESEARCH.md and were not re-read.
**Pattern extraction date:** 2026-11-12

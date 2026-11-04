# Phase 3: Half-Memory Search - Pattern Map

**Mapped:** 2026-11-05
**Files analyzed:** 22 (new and modified)
**Analogs found:** 17 / 22

All analog paths below were listed by `git ls-files` (tracked source). Line numbers refer to the current files.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `src/search/engine.ts` (modify: add HybridEngine) | service | request-response | itself (`KeywordEngine`, lines 5-80) | exact |
| `src/search/vector-index.ts` (new) | utility (pure) | transform | `src/search/engine.ts` KeywordEngine (pure, no browser globals) | role-match |
| `src/search/fusion.ts` (new) | utility (pure) | transform | `src/search/engine.ts` `search()` sort (lines 56-63) | partial |
| `src/search/rerank.ts` (new) | utility | transform | `SearchEngine` interface (engine.ts 5-12) | partial |
| `src/search/search.worker.ts` (modify) | worker | event-driven | itself (lines 1-109) | exact |
| `src/embed/embed.worker.ts` (new) | worker | batch / event-driven | `src/search/search.worker.ts` | exact |
| `src/embed/embedder.ts`, `env.ts`, `config.ts`, `embed-text.ts`, `failure.ts` (new) | utility | transform | `src/search/tokenize.ts` (pure shared module) | role-match |
| `src/entrypoints/offscreen/main.ts` (modify) | bridge | request-response | itself (lines 1-120) | exact |
| `src/messaging/protocol.ts` (modify) | config (types) | request-response | itself (lines 18-36) | exact |
| `src/db/db.ts` (modify: version 3 `embeddings`) | model | CRUD | itself (lines 68-82) | exact |
| `src/hooks/use-search.ts` (modify: two-stage) | hook | request-response | itself (lines 27-119) | exact |
| `src/components/status-line.tsx` (modify) | component | presentational | itself | exact |
| `src/components/result-row.tsx` (modify: badge) | component | presentational | itself (lines 136-147 meta line) | exact |
| `src/lib/test-hooks.ts` (modify) | utility | event-driven | itself (lines 69-92) | exact |
| `scripts/fetch-models.mjs`, `scripts/copy-ort.mjs` (new) | script | file-I/O | `scripts/sanitize-reddit-fixture.mjs`, `scripts/render-icons.mjs` | role-match |
| `scripts/assert-build.mjs` (modify) | script | file-I/O | itself (lines 1-40) | exact |
| `wxt.config.ts` (modify: CSP) | config | n/a | itself (manifest function, line 9+) | exact |
| `tests/fusion.test.ts`, `tests/vector-index.test.ts`, `tests/embed-text.test.ts`, etc. (new) | test | transform | `tests/engine.test.ts` | exact |
| `eval/run.eval.ts`, `vitest.eval.config.ts` (new) | test/runner | batch | `vitest.config.ts` + `tests/engine.test.ts` | role-match |
| `eval/RESULTS.md`, `eval/queries.example.json` (new) | doc | n/a | none | none |
| `.gitignore` (modify: `eval/local/`, `eval/models/`, `public/models/`, `public/ort/`) | config | n/a | `.gitignore` line 10 (`spike/raw/`) | exact |
| `e2e/semantic.spec.ts` (new) | test | e2e | `e2e/search.spec.ts`, `e2e/results.spec.ts` | role-match |

## Pattern Assignments

### `src/search/engine.ts` (HybridEngine composing KeywordEngine + VectorIndex + fuse + Reranker)

**Analog:** the same file. Keep `SearchEngine` and `KeywordEngine` untouched in behavior.

**Pure-module rule** (line 17): `/** Keyword leg: MiniSearch behind the SearchEngine interface. Pure: no browser.*, Dexie or Worker globals. */`. HybridEngine, VectorIndex, fusion and rerank must stay free of `browser`, Dexie and Worker globals so Vitest and `pnpm eval` run them in plain Node.

**Interface to extend** (lines 5-12):
```typescript
export interface SearchEngine {
  add(items: Item[]): void;
  remove(ids: string[]): void;
  search(q: string): { ids: string[]; terms: string[] };
  browse(): string[];
  has(id: string): boolean;
  size(): number;
}
```
Keep the keyword leg's synchronous `search(q)` as the stage-1 result. Add the semantic leg as a separate method (for example `searchMeaning(queryVector, keywordIds)`) rather than changing this signature, because stage 1 must return within the keyword budget.

**Tie-break convention** (line 59): `results.sort((a, b) => b.score - a.score || (b.sortDate as number) - (a.sortDate as number));`. Fusion should break ties by `sortDate` desc then id, as `browse()` does (lines 66-71).

---

### `src/search/search.worker.ts` (add `vectors`, `semantic`, `embedStatus` messages)

**Analog:** itself.

**Scope typing** (lines 5-10): WXT has no WebWorker lib, so `self` goes through the local `WorkerScope` interface. Reuse it verbatim in `embed.worker.ts`.

**Serialized reconcile chain** (lines 19-50): use the same `chain = run.catch(() => undefined)` pattern for any vector reconcile so overlapping runs never double-add. A vector reconcile mirrors the keyword one: diff `db.embeddings` ids/embedderId against an in-memory `Map`, bulkGet in chunks of 2000.

**Failure/ready reporting** (lines 52-67):
```typescript
function reportFailure(error: unknown): void {
  failed = true;
  scope.postMessage({ kind: 'failed', error: String(error) });
}
```

**Request dispatch** (lines 78-101): extend the `Request['kind']` union and the `scope.onmessage` if/else with `rid`-tagged replies. Unsolicited worker-to-main messages use `kind` with no `rid` (`ready`, `failed`).

**Test seam** (lines 69-76): `held` / `queued` pattern. `holdSemantic` should follow this shape.

**Live subscription** (lines 105-109): `liveQuery(() => db.meta.get('seq'))`. Embeddings need their own signal (for example a `meta` key `embedSeq`) or a liveQuery on `db.embeddings.count()`; create it after the first reconcile like this block.

---

### `src/embed/embed.worker.ts` (module Worker: backfill loop + query embedding)

**Analog:** `src/search/search.worker.ts` (same scope typing, `rid` request/reply, `kind` unsolicited messages, serialized chain, Dexie access via `@/db/db`).

Copy: `WorkerScope` interface, `scope.onmessage` dispatch, `reportFailure`/`markReady`. Backfill reads items newest first (`db.items.orderBy('sortDate').reverse()`), skips ids that already have an embedding row for the current `embedderId` and `TEXT_VERSION`, and writes rows with `db.embeddings.bulkPut`. Query embedding messages must be handled between batches (research Pitfall 6): `await` a macrotask yield between batches so `onmessage` runs.

---

### `src/entrypoints/offscreen/main.ts` (second Worker bridge)

**Analog:** itself.

**Worker construction** (line 4): `new Worker(new URL('../../search/search.worker.ts', import.meta.url), { type: 'module' });`. Add the embed Worker the same way with `../../embed/embed.worker.ts`. Per research Pitfall 1, the ORT runtime must be local, so set env in `src/embed/env.ts` and not here.

**Request/reply bridge** (lines 6-82): `pending` map, `nextRid`, `CALL_TIMEOUT_MS`, `call()`, `armBoot`/`failBootAttempt`/`crash`. Do not copy-paste a second set; either generalize `call` to take a worker argument or factor a small `makeBridge(worker)` helper, so both Workers get identical timeout and crash handling. Embed init can be slow (model load), so give embed calls a longer timeout than the 10 s search one, but query embedding should keep a short one.

**Handler pattern** (lines 86-110):
```typescript
function assertOwn(sender: { id?: string }): void {
  if (sender.id !== browser.runtime.id) throw new Error('Rejected: sender is not this extension');
}
searchMsg.onMessage('search.query', async ({ data, sender }) => {
  assertOwn(sender);
  if (!data || !Number.isFinite(data.queryId) || typeof data.query !== 'string') {
    throw new Error('Rejected: malformed search.query');
  }
  await booted;
  ...
```
Every new handler: `assertOwn`, validate `data` shape, truncate input (`MAX_QUERY = 500`). Register synchronously at top level.

**Test-only handlers** (lines 112-120): wrap `failEmbed`/`holdSemantic`/`seedVectors` handlers in `if (import.meta.env.MODE !== 'production')`.

The main thread routes the query vector: offscreen receives `search.query`, asks the embed Worker for the query vector, and forwards it to the search Worker. The search Worker never talks to the embed Worker directly.

---

### `src/messaging/protocol.ts` (two-stage search + embed status)

**Analog:** itself (lines 18-36).

```typescript
export interface SearchResponse {
  queryId: number; seq: number; total: number; ids: string[]; terms: string[];
}
export interface SearchProtocol {
  'search.query'(data: { queryId: number; query: string }): SearchResponse;
  'search.status'(): { ready: boolean; indexed: number; seq: number; failed: boolean };
  'search.debug'(data: { hold: boolean }): { held: boolean };
}
export const searchMsg = defineExtensionMessaging<SearchProtocol>();
```
Add `'search.meaning'` (stage 2, keyed by `queryId`) and `'embed.status'` (state, done/total, backend, reason) to `SearchProtocol` (handled by the offscreen document only, so they stay disjoint from `BackgroundProtocol`). Extend `SearchResponse` with an optional per-id `meaningOnly` marker (for the badge). Keep `queryId` on every response so stale ones are dropped.

---

### `src/db/db.ts` (version 3: `embeddings`)

**Analog:** itself (lines 68-85).

```typescript
export const db = new Dexie('diggit') as Dexie & {
  items: EntityTable<Item, 'id'>;
  ...
};
db.version(2).stores({
  items: 'id, sortDate, platform, isDemo, [platform+isDemo]',
  meta: 'key',
  syncState: 'platform',
});
// Deliberately no versionchange handler ...
```
Add an `EmbeddingRow` interface (`id`, `embedderId`, `textVersion`, `vector: Float32Array`) and an `embeddings: EntityTable<EmbeddingRow, 'id'>` field. Add `db.version(3).stores({ items: ..., meta: 'key', syncState: 'platform', embeddings: 'id, embedderId' })` repeating all existing tables (Dexie requires it for unchanged tables you want to keep, matching how version 2 repeats `items` and `meta`). No upgrade function, no versionchange handler. Per-item rows are the researched layout (50k read back in 0.9 s). Also extend the delete paths in `src/db/items.ts` (disconnect/delete data) so embeddings of deleted items go too; read that file before planning.

---

### `src/hooks/use-search.ts` (two-stage results, meaning state)

**Analog:** itself.

**Stale-drop pattern** (lines 99-110): `const mine = ++latest.current; ... if (mine !== latest.current) return;`. Stage 2 must use the same guard so a late meaning response for an older query is dropped.

**Render-time reset** (lines 61-66): the reset-on-query-change block. Meaning state (`meaning`, `meaningPending`) must reset there too, never in an effect.

**Status union** (line 7): `'idle' | 'building' | 'ready' | 'error'`. Keep it for keyword state; add separate semantic fields (`semantic: { state: 'building' | 'ready' | 'unavailable'; done; total; backend; reason }`) rather than overloading it, so a model failure never turns the keyword search into `error`.

**Test seam** (line 28): `if (import.meta.env.MODE !== 'production' && searchShouldFail()) throw ...`. Same shape for `failEmbed`.

**Ensure/retry** (lines 16-39): `ensureOnce()` plus one retry after the offscreen document closes. Reuse for `embed.status` and Retry.

Apply-if-changed (CONTEXT: nothing re-renders if merged order is unchanged): compare ids arrays before `setResponse`.

---

### `src/components/status-line.tsx` (semantic progress / failure / Retry)

**Analog:** itself. It is a polite live region with a 500 ms announce throttle (lines 4-20). Keep the throttle so progress counts do not chatter. Retry is a shadcn `Button` outside the `role="status"` paragraph (or the `<p>` becomes a wrapper), so a button is not inside a live region. Info-icon tooltip uses `src/components/ui/tooltip.tsx` (usage pattern in `result-row.tsx` lines 142-146: `<TooltipTrigger render={<span .../>}>`; use `render`, not `asChild`).

---

### `src/components/result-row.tsx` ("Similar in meaning" badge)

**Analog:** itself, meta line (lines 136-147):
```tsx
<div className="flex items-center gap-2 text-xs text-muted-foreground">
  <Badge variant="outline" className="shrink-0 font-semibold">
    {PLATFORM_LABEL[item.platform]}
  </Badge>
  <span className="min-w-0 truncate">{highlight(author, terms)}</span>
```
Add a `meaningOnly?: boolean` prop (default false; the row stays presentational with no data fetching, per the doc comment at lines 96-99) and render `<Badge variant="secondary" className="shrink-0">Similar in meaning</Badge>` next to the platform badge. Only shadcn variants and tokens, no arbitrary values (lint-enforced). Row height is fixed at `h-32`; the badge must not wrap (`shrink-0`, meta line already `truncate`s siblings).

---

### `src/lib/test-hooks.ts` (exportLibrary, importLibrary, failEmbed, holdSemantic, seedVectors)

**Analog:** itself.

**Guard** (line 7): `const enabled = import.meta.env.MODE !== 'production';`.

**Registration** (lines 69-92): add functions inside `if (enabled) { (globalThis as Record<string, unknown>).diggitPageHooks = { ... } }`. Module-level flag + exported getter for hooks consumed by app code (`searchShouldFail` lines 41-44). Hooks that must act in the offscreen document (`holdSemantic`, `failEmbed`) go through the `search.debug`-style messages registered under `MODE !== 'production'` in offscreen/main.ts. `exportLibrary` reads `db.items` and returns JSON for Playwright to write to `eval/local/library.json`; never reachable in production (`scripts/assert-build.mjs` should assert the absence of the hook strings).

---

### `scripts/fetch-models.mjs`, `scripts/copy-ort.mjs`

**Analog:** `scripts/assert-build.mjs` header and helpers (lines 1-35): ESM, `node:` imports, `import process from 'node:process'; import console from 'node:console';` (explicit because ESLint globals), `fail()`/`pass()` helpers, exit 1 on first failure, paths resolved via `path.resolve`. Also see `scripts/sanitize-reddit-fixture.mjs` (with `.d.mts` types) for a file-I/O script that is imported by tests. Output dirs `public/ort/`, `public/models/<winner>`, `eval/models/` are gitignored (add to `.gitignore` beside line 10).

---

### `scripts/assert-build.mjs`

**Analog:** itself. Add numbered checks in the existing style (`// 1. ...`, then `pass(...)`): no `huggingface.co`/`cdn.jsdelivr` strings in the output, `ort/` asyncify files present, the manifest CSP contains `wasm-unsafe-eval`, only the winner's model dir is present, no `diggitPageHooks` / export-library strings in production.

---

### `wxt.config.ts`

**Analog:** itself, `manifest: ({ mode }) => ({...})` (line 9). Add `content_security_policy: { extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" }` inside the function. Read the rest of the file first for the existing e2e/production branching and `web_accessible_resources` (the Worker loading the model from `chrome-extension://` may need none, since it is same-origin; confirm in the plan).

---

### Tests: `tests/fusion.test.ts`, `tests/vector-index.test.ts`, `tests/embed-text.test.ts`, `tests/embed-*.test.ts`

**Analog:** `tests/engine.test.ts` (lines 1-30). Imports: `vitest`, `@/` alias, the `make(over)` item factory with a counter, small `engineWith(...)` helper, `describe`/`it` blocks. Reuse `make` by copying it (or extract to `tests/helpers.ts`). DB-touching tests follow `tests/db.test.ts` (fake-indexeddb). Gate is `pnpm check` = lint + typecheck + `pnpm test`; the `.eval.ts` runner is excluded from `pnpm test`.

### `eval/run.eval.ts`, `vitest.eval.config.ts`

**Analog:** `vitest.config.ts` (read it for the `@/` alias and `WxtVitest` setup; the eval config must reuse the same alias so it imports `@/search/*` and `@/embed/*` unchanged) plus `tests/engine.test.ts` for the pure-engine instantiation style. Add `"eval": "vitest run -c vitest.eval.config.ts"` beside the scripts in `package.json` (line 19 shows `check`; do not add it to `check`).

### `e2e/semantic.spec.ts`

**Analog:** `e2e/search.spec.ts` and `e2e/results.spec.ts` with `e2e/fixtures.ts`. Read them for the fixture (extension context, `diggitPageHooks`, `search.debug` usage) before writing; they are the only Playwright patterns for the offscreen search path.

---

## Shared Patterns

### Pure, host-agnostic modules
**Source:** `src/search/engine.ts` line 17, `src/search/tokenize.ts`
**Apply to:** `vector-index.ts`, `fusion.ts`, `rerank.ts`, `embed-text.ts`, `embedder.ts`, `config.ts`. No `browser.*`, Dexie or Worker globals so the same code runs in Vitest and `pnpm eval` (research Pitfall 9: Node eval and extension drift).

### Sender and input validation on every runtime message
**Source:** `src/entrypoints/offscreen/main.ts` lines 86-99
**Apply to:** every new `searchMsg.onMessage` handler.

### Test seams are non-production only
**Source:** `src/lib/test-hooks.ts` line 7; `offscreen/main.ts` line 113; `use-search.ts` line 28
**Apply to:** all debug hooks (`import.meta.env.MODE !== 'production'`).

### Worker request/reply protocol
**Source:** `search.worker.ts` lines 78-101, `offscreen/main.ts` lines 53-82
**Apply to:** `embed.worker.ts` and the offscreen bridge. `rid` for replies, `kind` for unsolicited, timeouts, `crash()` on `onerror`.

### Dexie schema change
**Source:** `src/db/db.ts` lines 74-85. New `db.version(n)` repeating every table, no upgrade function, no versionchange handler.

### Stale-response guard
**Source:** `use-search.ts` lines 99-110 (`latest` ref + `queryId`).

### UI constraints
shadcn tokens/variants only, no arbitrary values; use `render` not `asChild` for Base UI triggers; status text goes through `StatusLine` (polite, throttled).

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| `src/embed/embedder.ts` / `env.ts` | utility | ML inference | No ML code exists; use RESEARCH.md Patterns 1 and 10 and "Embedder core" example |
| `src/embed/embed.worker.ts` backfill loop (batching, yielding) | worker | batch | Structure copies `search.worker.ts`, but the batching/yield loop is new; use RESEARCH.md Pattern 2 |
| `src/search/fusion.ts` (RRF) | utility | transform | No fusion code yet; use RESEARCH.md Pattern 4 |
| `src/search/rerank.ts` | utility | transform | New slot; RESEARCH.md Pattern 9 |
| `eval/RESULTS.md`, `eval/queries.example.json` | doc | n/a | New artifacts; numbers only, no item text or queries |

## Metadata

**Analog search scope:** `src/search`, `src/messaging`, `src/db`, `src/entrypoints/offscreen`, `src/hooks`, `src/components`, `src/lib`, `scripts`, `tests`, `e2e` (file lists via `git ls-files`)
**Files read in full:** engine.ts, search.worker.ts, protocol.ts, db.ts, offscreen/main.ts, use-search.ts, status-line.tsx, test-hooks.ts; partial: result-row.tsx, engine.test.ts, assert-build.mjs, wxt.config.ts
**Not read (planner should read before editing):** `src/db/items.ts`, `vitest.config.ts`, `e2e/fixtures.ts`, `e2e/search.spec.ts`, rest of `wxt.config.ts`
**Pattern extraction date:** 2026-11-05

# Phase 2: Reddit Sync End to End - Pattern Map

**Mapped:** 2026-11-01
**Files analyzed:** 31 new/modified
**Analogs found:** 21 / 31 (the rest have no in-repo analog; use 02-RESEARCH.md Patterns 1-9)

All analog paths below were confirmed git-tracked (`git ls-files`). Phase 1 is the only code in the repo: no connectors, sync, zod or alarms exist yet (`zod` is NOT in package.json; it must be added).

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `src/db/db.ts` (modify: v2 `syncState`, item fields) | model | CRUD | itself (`db.version(1)` line 32) | exact |
| `src/db/items.ts` or `src/sync/store.ts` (commitPage, lease, merge, disconnect) | service | CRUD/batch, transactional | `src/db/items.ts` `seedDemo`/`removeDemo` | role+flow |
| `src/connectors/types.ts` | model (types) | transform | `src/db/db.ts` (Item/Platform types) | partial |
| `src/connectors/reddit/schema.ts` | utility | transform (zod) | none (no zod yet) | none |
| `src/connectors/reddit/normalize.ts` | utility | transform | `src/demo/generator.ts` (builds `Item`) | partial |
| `src/connectors/reddit/classify.ts` | utility | transform (table-driven) | none; RESEARCH "Error classification" | none |
| `src/connectors/reddit/index.ts` | service | request-response | none | none |
| `src/sync/engine.ts` | service | batch, resumable | `seedDemo` (chunk loop + seq) | partial |
| `src/sync/backoff.ts` | utility | transform (pure) | `src/lib/dates.ts` (pure fn + tests) | role |
| `src/sync/status.ts` (row -> UI status) | utility | transform | `src/lib/dates.ts`, `src/lib/format.ts` | role |
| `src/sync/transport-fetch.ts` | service | request-response | none | none |
| `src/sync/transport-tab.ts` (conditional) | service | request-response | none | none |
| `src/sync/registry.ts` | config | n/a | none | none |
| `src/entrypoints/background.ts` (modify: alarms, sync msgs, hooks) | controller | event-driven | itself | exact |
| `src/messaging/protocol.ts` (modify: `sync.*` on `bgMsg`) | config | request-response | itself | exact |
| `wxt.config.ts` (modify: `alarms`, `optional_host_permissions`, manifest-as-function for e2e) | config | n/a | itself | exact |
| `eslint.config.js` (modify: import boundaries, sheet/alert-dialog override) | config | n/a | itself (per-file override blocks, lines 74-100) | exact |
| `src/components/platforms-sheet.tsx` (+ per-platform row) | component | event-driven + live query | `src/components/demo-switch.tsx` | role+flow |
| `src/components/disconnect-dialog.tsx` | component | request-response | `demo-switch.tsx` (action + `notify` + failure cb) | role |
| `src/components/header.tsx` (modify: Platforms button, sync indicator) | component | n/a | itself | exact |
| `src/entrypoints/app/App.tsx` (modify: mount Platforms in `<Header>` children) | component | n/a | itself lines 221-231 | exact |
| `src/components/ui/{sheet,alert-dialog,checkbox}.tsx` | component | n/a | `pnpm dlx shadcn add` (generated; base-ui) | generated |
| `src/hooks/use-sync-status.ts` | hook | live query | `src/hooks/use-browse-ids.ts`, `useLiveQuery` in `demo-switch.tsx` | role+flow |
| `src/lib/dates.ts` (modify: `syncedAgo`) | utility | transform | `rel()` same file | exact |
| `src/lib/test-hooks.ts` (modify: `denyPermission`) | utility | test seam | itself | exact |
| `tests/*.test.ts` (parser, normaliser, backoff, store merge, engine, transport GET-only, source-scan) | test | n/a | `tests/db.test.ts`, `tests/lint-rule.test.ts` | exact |
| `tests/fixtures/reddit/*.json`, `scripts/sanitize-reddit-fixture.mjs` | fixture/script | batch | `scripts/assert-build.mjs` | partial |
| `e2e/fake-reddit-server.ts` | test util | request-response | none (Node `http`) | none |
| `e2e/sync.spec.ts` | test | event-driven | `e2e/results.spec.ts`, `e2e/fixtures.ts` | exact |
| `e2e/fixtures.ts` (modify: SW kill via CDP port arg) | test util | n/a | itself | exact |

## Pattern Assignments

### `src/db/db.ts` (model, CRUD) - add Dexie v2

**Analog:** itself, lines 1-35. Keep `version(1)` untouched; add `version(2)` with `syncState` and widen `Item` with optional fields (`lastSeenAt`, `stillListed`, `nsfw`, `savedOrder`). Do NOT add a `versionchange` handler (comment at lines 34-35 is load-bearing).
```ts
export const db = new Dexie('diggit') as Dexie & {
  items: EntityTable<Item, 'id'>;
  meta: EntityTable<MetaRow, 'key'>;
};
db.version(1).stores({ items: 'id, sortDate, platform, isDemo', meta: 'key' });
// 0 | 1, never boolean: booleans are not valid IndexedDB keys (line 18). Apply to any indexed flag (stillListed).
```
Add `syncState: EntityTable<SyncStateRow, 'platform'>` to the intersection type. `id` convention: `reddit:t3_xxx` (doc comment line 7).

### `src/sync/store.ts` (service, transactional CRUD)

**Analog:** `src/db/items.ts` lines 5-35. Every write that changes items bumps `meta.seq` in the same transaction; only Dexie calls awaited inside; test seam `afterChunk` for abort tests.
```ts
async function bumpSeq(): Promise<void> {
  const current = (await db.meta.get('seq'))?.value ?? 0;
  await db.meta.put({ key: 'seq', value: current + 1 });
}
await db.transaction('rw', db.items, db.meta, async () => {
  await db.items.where('isDemo').equals(1).delete();
  for (let i = 0; i < items.length; i += CHUNK) {
    await db.items.bulkPut(items.slice(i, i + CHUNK));
    afterChunk?.();
  }
  await bumpSeq();
});
```
Export `bumpSeq` (currently module-private) rather than duplicating it. commitPage must also include `db.syncState` in the transaction so cursor + items commit atomically. Disconnect-delete must filter `platform === 'reddit' && isDemo === 0` (demo rows and real rows are independent; `removeDemo` uses `where('isDemo').equals(1)`).

### `src/entrypoints/background.ts` (controller, event-driven)

**Analog:** itself. Rules to copy: listeners registered synchronously at top level of `defineBackground`; sender-id check on every message; single-flight guard; test hooks only under `MODE !== 'production'`.
```ts
browser.action.onClicked.addListener(() => void openApp());
bgMsg.onMessage('offscreen.ensure', async ({ sender }) => {
  if (sender.id !== browser.runtime.id) throw new Error('Rejected: sender is not this extension');
  return { created: await ensureOffscreen() };
});
if (import.meta.env.MODE !== 'production') {
  (globalThis as Record<string, unknown>).diggitTestHooks = { openApp, ensureOffscreen, holdIndex };
}
```
Add `browser.alarms.onAlarm.addListener` synchronously (no await before registering), an SW-start "verify/recreate alarm" call, `sync.*` handlers with the same sender check, and extend `diggitTestHooks` with sync triggers. Keep logic thin: call into `src/sync/*` (pure modules stay free of `browser.*`).

### `src/messaging/protocol.ts` (config, request-response)

**Analog:** itself. Add to `BackgroundProtocol` only (disjoint from `SearchProtocol`):
```ts
export interface BackgroundProtocol {
  'offscreen.ensure'(): { created: boolean };
  // add e.g. 'sync.now'(data: { platform: Platform | 'all' }): ..., 'sync.connected'(...), 'sync.disconnect'(data: { deleteItems: boolean }): ...
}
```
Permission request MUST happen in the UI click handler (user gesture; RESEARCH Pitfall 7), not via the SW message.

### `wxt.config.ts` (config)

**Analog:** itself lines 8-23. Current manifest has `permissions: ['unlimitedStorage','offscreen','storage']` and a comment "No host permissions". Add `'alarms'`, `optional_host_permissions: ['https://www.reddit.com/*']`; make `manifest` a function of `mode` so e2e adds `host_permissions: ['http://localhost/*']` (RESEARCH "Manifest as a function of mode"). Mode gating precedent: hook at lines 17-22 uses `wxt.config.mode !== 'production'`. Update `scripts/assert-build.mjs` if it asserts no host permissions.

### `eslint.config.js` (config)

**Analog:** itself. Pattern: scoped override blocks with `files`/`ignores`. Copy the `files: ['src/components/ui/**/*.tsx']` block (lines 74-79) shape for:
1. Import-boundary rule on `src/connectors/**` (`no-restricted-imports` patterns: no `@/db/*`, no other connectors; allow `@/connectors/types`), with `ignores`/exemption for transport files for the fetch rule (RESEARCH Pattern 8).
2. Two-file override for `src/components/ui/sheet.tsx` and `alert-dialog.tsx` exempting the `bg-black/10` rule (colorRules pattern line 17); mirror line 75-78 but with only the non-black/white color rule.
Prove with a test in the style of `tests/lint-rule.test.ts` (lint strings via `new ESLint({cwd}).lintText(source, { filePath })`, lines 1-13).

### `src/components/platforms-sheet.tsx` (component, live query)

**Analog:** `src/components/demo-switch.tsx`
```tsx
const demoCount = useLiveQuery(() => db.items.where('isDemo').equals(1).count());
async function turnOff() {
  try { await removeDemo(); } catch { onFailure(); return; }
  onRemoved();
  notify('Sample library removed');
}
// shadcn-only: <Switch>, <Label className="text-sm">, gap-* flex, token classes
```
Use `useLiveQuery(() => db.syncState...)` for status; guard `undefined` while loading (`demoCount === undefined` disables). Use `notify()` (`src/lib/notify.ts`) for toasts. Only shadcn components; no `style` prop, no arbitrary values, no `space-x/y`, no hex colours (eslint rules at lines 27-36, 89-100). Base UI: use `render`, not `asChild`. Status line styling: copy `StatusLine` classes `text-xs text-muted-foreground` and `role="status" aria-live="polite"`. Errors: use existing `ui/alert.tsx`.

### `src/components/header.tsx` (modify)

Header takes `children` in the right-hand cluster (line 16-19) and a `busy` prop that animates the pickaxe. Put Platforms button as a child from `App.tsx` (alongside `<DemoSwitch>` at lines 222-230) and OR sync-in-progress into `busy={seeding || building}` (line 221). Extend container with `items-center gap-4` unchanged.

### `src/lib/dates.ts` (modify) - add `syncedAgo`

**Analog:** `rel(sortDate, now)` lines 12-23: pure, `now` injected, Intl formatters at module top. Boundaries to test: 59 s, 60 s, 59 min, 60 min, 23 h, 24 h (matches tests/dates.test.ts style).

### `src/lib/test-hooks.ts` (modify)

**Analog:** itself. Add `denyPermission` to the `enabled`-gated `diggitPageHooks` object (lines 57-77) with a module flag + getter like `searchShouldFail()` (lines 40-43). Production builds stay inert.

### Tests: `tests/*.test.ts`

**Analog:** `tests/db.test.ts` - real Dexie on fake-indexeddb, reset in `beforeEach`; add `syncState` to the clears:
```ts
beforeEach(async () => {
  await db.open();
  await db.items.clear();
  await db.meta.clear();
});
```
Assert `getSeq()` increments by exactly 1 per commit, aborted commit leaves state/seq unchanged (see "aborted after the first chunk" test, lines 49+), and `isDemo: 0` rows survive demo operations. Source-scan test (every `fetch(` in `src/` is in the two transport files): follow `tests/lint-rule.test.ts` style. Pure modules use `@/` alias imports and must not touch `browser.*`.

### `e2e/sync.spec.ts` and `e2e/fixtures.ts`

**Analog:** `e2e/fixtures.ts` (`test` with `context`/`sw`/`extensionId`; `openApp(sw, context)` calls `diggitTestHooks.openApp()` via `sw.evaluate`). Add a sibling helper calling new `diggitTestHooks.*` sync triggers the same way:
```ts
await sw.evaluate(() =>
  (globalThis as unknown as { diggitTestHooks: { openApp(): Promise<void> } }).diggitTestHooks.openApp());
```
For SW-kill tests append `--remote-debugging-port=0` to the `args` array in `launchPersistentContext` (fixtures.ts lines 12-16); extension path is `.output/chrome-mv3-e2e`. Fake server in `e2e/fake-reddit-server.ts` uses Node `http` (no analog).

## Shared Patterns

### seq bump in same transaction
**Source:** `src/db/items.ts` lines 5-8, 19-26. **Apply to:** every items write in `src/sync/store.ts` (commitPage, disconnect-delete). This alone makes the search Worker re-index.

### Sender-checked, disjoint messaging
**Source:** `src/messaging/protocol.ts` + `background.ts` lines 45-48. **Apply to:** all new `sync.*` handlers.

### Non-production test seams
**Source:** `background.ts` lines 50-58, `src/lib/test-hooks.ts` line 7 (`import.meta.env.MODE !== 'production'`). **Apply to:** sync triggers, `denyPermission`, engine failpoints.

### Pure modules, Node-testable
`src/db`, `src/search`, `src/lib` have no `browser.*`; apply to `src/connectors/**`, `src/sync/{engine,backoff,status,store}.ts`. Only `background.ts` and UI touch `browser.*`/`chrome.permissions`.

### UI lint constraints
**Source:** `eslint.config.js` lines 8-36, 80-100. No raw palette/black/white, weights 400/600 only, no arbitrary values or `space-*` in app code, no inline `style`, no colour literals. Use `notify()` for toasts.

### Safe URLs
**Source:** `src/lib/safe-href.ts` (https only; else `/app.html`). Normaliser builds URLs from hard-coded `https://www.reddit.com` so the fake-server origin never gets stored.

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| `src/connectors/reddit/schema.ts` | utility | zod parse | zod not installed; add dependency; see RESEARCH Pattern 2 |
| `src/connectors/reddit/classify.ts`, `index.ts`, `types.ts` | connector | request-response | no connector exists; RESEARCH Pattern 2 and "Error classification" |
| `src/sync/transport-fetch.ts`, `transport-tab.ts` | service | request-response | no network code; RESEARCH Pattern 1 (GET-only, allowlisted) |
| `src/sync/registry.ts`, `engine.ts` lease/slice logic | service | resumable batch | RESEARCH Pattern 3 (lease CAS, checkpointed slices) |
| `chrome.alarms` usage | background | event-driven | none in repo; STACK section 5 |
| `chrome.permissions.request/remove` flow | component+bg | request-response | none; RESEARCH Pattern 4 |
| `e2e/fake-reddit-server.ts` | test util | request-response | none; RESEARCH Pattern 9 |
| `src/components/ui/{sheet,alert-dialog,checkbox}.tsx` | component | n/a | generated by `shadcn add` (Base UI); do not hand-write |

## Metadata

**Analog search scope:** `src/`, `tests/`, `e2e/`, config files (whole tracked tree is small: Phase 1 only)
**Files scanned:** ~12 read in full, remainder by listing
**Pattern extraction date:** 2026-11-01

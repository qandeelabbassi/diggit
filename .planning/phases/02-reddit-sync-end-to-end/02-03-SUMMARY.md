---
phase: 02-reddit-sync-end-to-end
plan: 03
subsystem: sync
tags: [reddit, transport, manifest, mv3, playwright, read-only]

requires:
  - phase: 02-reddit-sync-end-to-end
    plan: 01
    provides: commitPage, getSyncState, upsertSyncState, Dexie v2
  - phase: 02-reddit-sync-end-to-end
    plan: 02
    provides: createRedditConnector, Connector and Transport contract
provides:
  - Manifest as a function of mode (alarms, optional reddit.com host, e2e-only localhost hosts)
  - createFetchTransport({ origin, paths }), the only network call in src, GET-only and allowlisted
  - runSlice (backfill walk, one commitPage per page), registry, resolveRedditOrigin, connectPlatform
  - sync.connect message and non-production diggitTestHooks setRedditOrigin, connect, itemCount, itemIds
  - e2e/fake-reddit-server.ts (request log, write traps, assertReadOnly) and e2e/sync.spec.ts
  - Production manifest assertions in scripts/assert-build.mjs
affects: [02-04, 02-05, 02-06, 02-07, 02-08, 02-09]

actuals:
  tokens: 14000
  tasks: 2
  commits: 2

tech-stack:
  added: []
  patterns:
    - "All network I/O lives in src/sync/transport-fetch.ts; connectors only see the Transport interface"
    - "Engine takes a deps object (connector, platform, now, signal); later plans grow it without changing the call shape"
    - "Non-production origin override through browser.storage.local key e2e.redditOrigin, never read in production builds"
    - "Test-only fake server logs every request and fails the spec on any non-GET, off-allowlist path or changed list"

key-files:
  created:
    - src/sync/transport-fetch.ts
    - src/sync/engine.ts
    - src/sync/registry.ts
    - src/sync/runtime.ts
    - e2e/fake-reddit-server.ts
    - e2e/sync.spec.ts
    - tests/transport.test.ts
  modified:
    - wxt.config.ts
    - src/messaging/protocol.ts
    - src/entrypoints/background.ts
    - scripts/assert-build.mjs

key-decisions:
  - "Fake server origin is http://127.0.0.1:<random port>; the e2e manifest lists http://localhost/* and http://127.0.0.1/*, and a port-less match pattern matches every port, so the random port needs no manifest entry (resolves the 02-03 port vs host pattern warning)"
  - "Session cookie for the fake server is added with domain 127.0.0.1 (cookies ignore ports); it arrived on every extension-originated request"
  - "Errors in the background slice are recorded on the syncState row (error { kind, at }) so a failed import never becomes an unhandled rejection"
  - "assert-build also rejects localhost and 127.0.0.1 anywhere in the production manifest"

requirements-completed: [CONN-03, CONN-01, SYNC-07]

coverage:
  - id: D1
    description: "A saved post or comment on the fake Reddit server is imported by sync.connect as reddit:t3_/t1_ items (isDemo 0) and is found by a unique comment word in the full page with the Reddit badge and an https://www.reddit.com/ link"
    requirement: "CONN-03"
    verification:
      - kind: e2e
        ref: "e2e/sync.spec.ts#connect imports saves and they are searchable"
        status: pass
    human_judgment: false
  - id: D2
    description: "Every request reaching the fake server is an allowed GET carrying the session cookie, the write traps are never hit and the saved list is unchanged (SYNC-07)"
    requirement: "SYNC-07"
    verification:
      - kind: e2e
        ref: "e2e/sync.spec.ts (snapshot fixture teardown: assertReadOnly + cookie assertion)"
        status: pass
      - kind: unit
        ref: "tests/transport.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "Production manifest holds no host_permissions, reddit.com only as optional_host_permissions, alarms present, no scripting, cookies or <all_urls>"
    requirement: "CONN-01"
    verification:
      - kind: build-assert
        ref: "pnpm verify:build (scripts/assert-build.mjs); negative check with host_permissions added exits 1"
        status: pass
    human_judgment: false

plan_head_before: a3644ce988a7683f2adadf3f002ab86790c2c521
plan_head_after: 574c26d925245da7f436f295abda6cbd9c330196
duration: 15min
completed: 2026-11-01
status: complete
---

# Phase 2 Plan 03: Reddit End to End Summary

**Reddit saves served by a local fake server become searchable Diggit items through a GET-only, allowlisted transport, with the production manifest locked to optional reddit.com access and a failing build assertion for any broader grant.**

## Performance

- **Duration:** about 15 min
- **Tasks:** 2 of 2
- **Files:** 7 created, 4 modified

## Accomplishments

- `sync.connect` re-checks `permissions.contains`, reads `/api/me.json`, stores the row with a backfill job and starts `runSlice` without awaiting it. The slice walks 3 pages of the fake list (250 items, `after` cursors, 100 per page) with one atomic `commitPage` each, then records `firstImportDone`, `lastSyncedAt` and `lastFullImport { outcome: 'reachedEnd' }`.
- E2E: 250 unique `reddit:t3_*` / `reddit:t1_*` ids with `isDemo 0`; a word unique to one saved comment finds it in the full page, row shows the Reddit badge and an href starting `https://www.reddit.com/` (stored item urls use the fixed web origin, not the fake server).
- Fake server write traps (`POST /api/unsave|save|vote`) were never hit; `assertReadOnly` plus a per-request cookie assertion run in a fixture teardown for the spec.
- `grep -rln 'fetch(' src` prints only `src/sync/transport-fetch.ts`.
- `pnpm check` (151 tests), `pnpm verify:build`, and the full Playwright suite (28 tests) pass.

## Task Commits

1. Task 1 (tracer): end-to-end fake Reddit import - `258afc9`
2. Task 2: transport unit tests and production manifest assertions - `574c26d`

Tracer gate: Task 1's `<verify>` (`pnpm check && pnpm build:e2e && playwright test e2e/sync.spec.ts`) passed end to end before Task 2 began. Not a `blocking-human` gate.

## Fake server origin vs manifest host pattern (plan-checker warning)

The fake server listens on `127.0.0.1` with a random port and the service worker is pointed at `http://127.0.0.1:<port>`. The e2e-only manifest adds `host_permissions: ['http://localhost/*', 'http://127.0.0.1/*']`. Chrome match patterns without a port match any port, so the random port is covered and `permissions.contains({ origins: ['http://127.0.0.1:<port>/*'] })` returned true in the run. The session cookie is added for host `127.0.0.1` (cookies are port-independent). The transport allowlist origin is the full `http://127.0.0.1:<port>` taken from the stored `e2e.redditOrigin`. The production manifest contains none of these hosts (asserted).

## Deviations from Plan

### Auto-fixed Issues

None. One note on process:

- Task 2 was marked `tdd="true"` but no RED phase was observed: Task 1's transport already carried the origin and path guard and a hard-coded GET, so all 13 new transport tests passed on first run. No transport change was needed in Task 2; `wxt.config.ts` also needed no change because the production manifest already satisfied the new assertions. The assert-build negative case (production manifest with `host_permissions` added) was run by hand and exits 1.

### Additions beyond the literal plan text

- `connectPlatform` and the slice record `error { kind, at }` on the syncState row when `account()` or the slice fails, so the failure is visible in Dexie and not an unhandled rejection (back-off and retry arrive in 02-08).
- `E2E_ORIGIN_KEY` is exported from `src/sync/runtime.ts` for the background test hook.
- assert-build also fails on `localhost` / `127.0.0.1` anywhere in the production manifest.

## Known Stubs

None. `REDDIT_TRANSPORT = 'sw-fetch'` is a constant selector that 02-05 may flip after the live-account spike; it is not placeholder data.

## Threat Flags

None beyond the plan's threat model. T-02-05 (manifest assertions), T-02-06 (GET-only, allowlist, unit tests, request-log assertion), T-02-07 (sender-id check, `permissions.contains` re-check), T-02-08 (credentials include only; no cookies permission; request log stores presence only) are mitigated.

## Open items

- UNRESOLVED edge (SYNC-07, unclassified) stays as noted in the plan: read-only is enforced by the GET-only type, allowlist, unit test and request-log assertion here, plus lint in 02-09.
- Whether the real Reddit accepts a credentialed service-worker fetch is not proven by the fake server; that is the 02-05/02-06 live-account spike.
- The slice runs unawaited in the service worker with no lease, pacing or keep-alive yet (02-07..02-09).

## Self-Check: PASSED

- FOUND: src/sync/{transport-fetch,engine,registry,runtime}.ts, e2e/fake-reddit-server.ts, e2e/sync.spec.ts, tests/transport.test.ts
- FOUND commits: 258afc9, 574c26d

---
phase: 02-reddit-sync-end-to-end
plan: 02
subsystem: connectors
tags: [reddit, zod, connector, vitest, normalisation]

requires:
  - phase: 02-reddit-sync-end-to-end
    plan: 01
    provides: Connector contract types (ErrorKind, RawResponse, Transport, NormalizedItem, Page, ConnectorError, Connector); zod 4.4.3 approval
provides:
  - createRedditConnector({ origin, transport }) implementing Connector (account + getPage)
  - zod schemas Me, T3, T1, Listing
  - normalizeChild, lightenMarkdown, REDDIT_WEB_ORIGIN, MAX_TEXT_CHARS
  - classify(RawResponse) table-driven error classifier
  - zod 4.4.3 exact-pinned dependency
  - synthetic fixtures tests/fixtures/reddit/{saved-page,me}.json
affects: [02-03, 02-05, 02-06, 02-08]

actuals:
  tokens: 7400
  tasks: 2
  commits: 3

tech-stack:
  added: ["zod@4.4.3 (exact)"]
  patterns:
    - "Two-level parse: envelope with Listing (failure = schema_changed), then each child separately; known-kind failures over 20% of the page = schema_changed, otherwise skipped and counted"
    - "Connector modules take a Transport and import nothing from @/db, dexie, @/sync or other connectors"
    - "Stored item urls use the fixed https://www.reddit.com origin, never the injected API origin"

key-files:
  created:
    - src/connectors/reddit/schema.ts
    - src/connectors/reddit/normalize.ts
    - src/connectors/reddit/classify.ts
    - src/connectors/reddit/index.ts
    - tests/fixtures/reddit/saved-page.json
    - tests/fixtures/reddit/me.json
    - tests/reddit-connector.test.ts
  modified:
    - package.json
    - pnpm-lock.yaml

key-decisions:
  - "zod pinned at exactly 4.4.3 per the user's decision recorded in 02-01-SUMMARY.md (supersedes the 4.6.7 in CLAUDE.md and the research)"
  - "classify() keeps Retry-After 0 as 0; the engine (02-08) treats 0 as absent"
  - "retryAfterSec is read for 429 and 5xx only, never for 401/403 (Reddit sent retry-after: 0 on a 403)"
  - "The connector caches the account name per instance; a fresh instance re-asks me.json"

requirements-completed: [CONN-03, SYNC-05]

coverage:
  - id: D1
    description: "A recorded-shape saved page becomes reddit:t3_/t1_ NormalizedItems with kind, title, text, author, context, nsfw, dateKind 'posted', integer-ms sortDate and a fixed-origin url"
    requirement: "CONN-03"
    verification:
      - kind: unit
        ref: "tests/reddit-connector.test.ts#createRedditConnector getPage"
        status: pass
    human_judgment: false
  - id: D2
    description: "An unrecognised response is an error, never 0 items: envelope failure, unparseable body and mostly-unparseable pages throw schema_changed; unknown kinds are counted in Page.skipped"
    requirement: "SYNC-05"
    verification:
      - kind: unit
        ref: "tests/reddit-connector.test.ts#schema_changed (SYNC-05)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Every Reddit response maps to a defined outcome (login redirect and non-JSON 200 and 401/403 -> auth_required, 429 -> rate_limited with retryAfterSec, 5xx -> network, other 4xx -> unknown) and the account name is validated and encoded before it reaches a URL"
    requirement: "SYNC-05"
    verification:
      - kind: unit
        ref: "tests/reddit-connector.test.ts#error classification, #account name safety"
        status: pass
    human_judgment: false

plan_head_before: 6c09c3a304325bdc4e304ea0d6912c4f9f3edd0e
plan_head_after: c9803a1de73c2e9602d55393c5129616d7dc71a8
duration: 15min
completed: 2026-11-01
status: complete
---

# Phase 2 Plan 02: Reddit Connector Summary

**Pure Reddit connector (URL builder, two-level zod parse, normaliser, table-driven error classifier) that turns recorded saved pages into Diggit items through a stub Transport, with zod exact-pinned at 4.4.3.**

## Performance

- **Duration:** about 15 min
- **Tasks:** 2 of 2
- **Files:** 7 created, 2 modified

## Accomplishments

- `createRedditConnector({ origin, transport })` implements `Connector`: `account()` reads `/api/me.json`, `getPage()` reads `/user/{name}/saved.json?limit=100&raw_json=1[&after=...]`. Posts become `reddit:t3_*`, comments `reddit:t1_*`.
- Comment title is the parent `link_title` (omitted when empty); `[removed]`/`[deleted]` bodies become `''`; a `[deleted]` author is kept as text; `created_utc` becomes integer ms via `Math.round`; urls are always `https://www.reddit.com` plus the permalink; text is markdown-lightened and capped at 10,000 chars. No thumbnail, preview or media field exists.
- SYNC-05: envelope failure, a non-JSON body, or a page where known-kind children mostly fail to parse (over 20%) throws `ConnectorError('schema_changed')`; one odd child or an unknown kind is skipped and counted in `Page.skipped`.
- `classify()` maps login redirect, non-JSON 200, 401, 403 to `auth_required`, 429 to `rate_limited` (with `retryAfterSec`), 5xx to `network`, other non-200 to `unknown`. Both `account()` and `getPage()` throw `ConnectorError(kind, status, retryAfterSec)`.
- 45 tests in `tests/reddit-connector.test.ts`; `pnpm check` passes (lint, typecheck, 138 tests).

## Task Commits

1. Task 1 (tracer): connector, schemas, normaliser, fixtures, zod pin - `e88587c`
2. Task 2 RED: failing classification and account-name tests - `97b986c`
3. Task 2 GREEN: `classify.ts` wired into the connector - `c9803a1`

Tracer gate: the Task 1 verification (`vitest` plus `pnpm check`) was green end to end before Task 2 started.

## zod install

Precondition satisfied: 02-01-SUMMARY.md records the user's approval of zod 4.4.3 and rejection of 4.6.7. `pnpm add zod@4.4.3 --save-exact` gives `"zod": "4.4.3"` in package.json (no caret).

Side effect for the orchestrator: zod 4.6.7 was already in the lockfile as a transitive dependency of the shadcn CLI toolchain (`@modelcontextprotocol/sdk`, `zod-to-json-schema`, `zod-validation-error`, and one more consumer). pnpm deduplicated all of them onto 4.4.3, so 4.6.7 no longer appears anywhere in `pnpm-lock.yaml`. Lint, typecheck and tests pass; only the dev-time shadcn CLI is affected, and `pnpm dlx`/`shadcn add` has not been re-run to confirm it still works with 4.4.3.

## Deviations from Plan

### Auto-added (Rule 2 - missing critical functionality)

**1. [Rule 2] Page-level failure threshold for malformed children**
- **Found during:** Task 1
- **Issue:** The plan only said envelope failure is `schema_changed` and unknown kinds are skipped. Without a threshold, a response where every `t3`/`t1` child changed shape would parse as "0 items", which is the exact failure SYNC-05 forbids.
- **Fix:** Applied RESEARCH Pattern 2's rule: known-kind children that fail parsing, above 20% of the page's children, throw `schema_changed`; otherwise they are skipped and counted. Unknown kinds do not count towards the threshold.
- **Files modified:** src/connectors/reddit/index.ts
- **Commit:** e88587c

**2. [Rule 2] Invalid JSON body and logged-out `{}` me.json**
- **Found during:** Task 1 / Task 2
- **Issue:** A 200 JSON content-type with an unparseable body would throw a raw `SyntaxError`; the historical logged-out `me.json` (`{}` with HTTP 200) would be reported as `schema_changed` instead of "log in".
- **Fix:** Invalid JSON throws `ConnectorError('schema_changed')`; an empty-object `me.json` throws `auth_required`. Both are tested.
- **Files modified:** src/connectors/reddit/index.ts
- **Commits:** e88587c, c9803a1

### Other notes

- `retryAfterSec` is also read for 5xx responses (not only 429), since a 503 commonly carries `Retry-After`; it is deliberately not read for 401/403.
- Task 2's RED phase was observed (13 failing behaviours) before `classify.ts` was written.
- The worktree had no `node_modules`; `pnpm install --frozen-lockfile` was run first.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model. T-02-03 (zod envelope plus per-child schemas, username regex, `encodeURIComponent` on name and cursor, 10,000-char text cap), T-02-04 (url from the fixed web origin plus a `/`-prefixed permalink) and T-02-SC (exact pin after the gate approval) are mitigated and covered by tests.

## Open item

UNRESOLVED edge noted in the plan (CONN-03/unclassified): not covered by recorded real responses; the fixtures are synthetic. Real-response shape and the live transport remain for the 02-05/02-06 spike.

## Self-Check: PASSED

- FOUND: src/connectors/reddit/{schema,normalize,classify,index}.ts, tests/reddit-connector.test.ts, tests/fixtures/reddit/{saved-page,me}.json
- FOUND commits: e88587c, 97b986c, c9803a1
- `grep -c '"zod": "4.4.3"' package.json` prints 1

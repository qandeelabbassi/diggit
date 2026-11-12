---
phase: 04-youtube-x-and-linkedin
plan: 08
subsystem: connectors
tags: [linkedin, connector, capture, dom-extract, mv3, zod, vitest]
requires:
  - phase: 04-youtube-x-and-linkedin
    provides: CaptureSession contract and the shared capture mechanism (04-04), the X capture connector pattern (04-05)
provides:
  - createLinkedInConnector({session, clock?}) over CaptureSession, implementing account() and getPage(), items keyed linkedin:<urn>
  - LINKEDIN_SOURCE ('json' | 'dom', default 'dom'), the one-constant switch for spike S3
  - domExtract(), a self-contained read-only ISOLATED-world saved-post card reader returning {source:'dom', cards, endMarker, emptyState}
  - linkedinAccountExtract(), a self-contained member-name reader for the capture session's accountExtractor
  - public/capture/linkedin-hook.js, the observe-only MAIN-world hook (script id diggit-capture-linkedin, registered by 04-09)
affects: [04-09, 04-10, 04-11]
tech-stack:
  added: []
  patterns:
    - "One connector accepts a discriminated union of data sources (json | dom) so the live contract is a constant, not a rewrite"
    - "Unknown saved-entry kinds count as invalid, not skipped, so a changed URN scheme surfaces as schema_changed instead of silent 0 items"
key-files:
  created:
    - src/connectors/linkedin/index.ts
    - src/connectors/linkedin/schema.ts
    - src/connectors/linkedin/normalize.ts
    - src/connectors/linkedin/classify.ts
    - src/connectors/linkedin/dom-extract.ts
    - public/capture/linkedin-hook.js
    - tests/linkedin-connector.test.ts
    - tests/fixtures/linkedin/saved-cards.json
    - tests/fixtures/linkedin/saved-json.json
  modified:
    - tests/capture-hook.test.ts
key-decisions:
  - "The capture response text for the LinkedIn connector is JSON of a LinkedInPage: {source:'dom', cards, endMarker?, emptyState?} or {source:'json', elements, paging?, endMarker?}. 04-09 must wrap what its readers return in that shape (domExtract already returns it; the hook buffer text must be wrapped as {source:'json', elements, paging})"
  - "A dom snapshot with zero cards and neither endMarker nor emptyState is schema_changed (never success); emptyState counts as the end only when there are no cards"
  - "A json response with zero elements is the end of the list (successful empty sync), like X's empty timeline"
  - "Status 999 (LinkedIn's own denied-request status) and any /checkpoint, /challenge or captcha path are platform_blocked; /login, /uas/login, /authwall, /signup and /checkpoint/lg/login are auth_required; the URL is read before the status because a login redirect answers 200"
  - "Cursor is '<epoch>:<seq>' with no cursor hash (LinkedIn pages carry no bottom cursor); a cursor from another epoch restarts from seq 0"
  - "Card selectors in dom-extract.ts and the account selector in linkedinAccountExtract are best guesses (no verified markup); spike S3 confirms or replaces them, and an unmatched selector reads as no card / the fixed 'LinkedIn account' label"
requirements-completed: [CONN-05, SYNC-08]
duration: 20min
completed: 2026-11-13
status: complete
commits: 4
plan_head_before: ded6f5ad0efecfd4b7efbfe155d186236d755df3
plan_head_after: 1f76802119914f876ebc7ef1534c170b0f291b4a
actuals:
  tokens: 12000
  tasks: 2
  commits: 4
---

# Phase 4 Plan 08: LinkedIn connector and page readers Summary

A LinkedIn saved-post connector that turns either the rendered saved-post cards or the page's own JSON into `linkedin:<urn>` items (date decoded from the activity id), with a read-only card extractor and an observe-only response hook, so spike S3's outcome is a one-constant switch.

## What was built

- **Task 1 (tracer) - cards to items.** `domExtract()` reads every element carrying `data-urn` or `data-chameleon-result-urn` (author, visible text, kind from the URN type, each URN once) plus the end-of-results and empty-state markers, and returns plain JSON. It has no imports and no closure variables and never writes to the page. `createLinkedInConnector` follows the X connector structure over `CaptureSession`: one `open` for `account()` and `getPage()` together, cursor `<epoch>:<seq>`, `{drained}` to `Page.drained`, `{stalled, captured: 0}` to `schema_changed capture-no-response`, `{stalled, captured > 0}` to `network capture-stalled`. `normalize.ts` validates `urn:li:activity:\d{10,25}`, rebuilds the URL as `https://www.linkedin.com/feed/update/<urn>/`, caps text at 10,000 characters and strips control characters. Tracer verified end to end (stubbed document, fake session) before expansion.
- **Task 2 - json source, hook, errors.** `schema.ts` gains `JsonPage`/`JsonElement` (urn or entityUrn, `type`/`kind`, author as string or `{name}`, text, optional paging and endMarker); both sources reduce to the same candidate and produce identical items. Date: `ms = BigInt(id) >> 22n`, `dateKind 'posted'`; an id decoding before 2003-01-01 or later than now + 1 day falls back to the injected first-seen time with `dateKind 'saved'`. Article, newsletter, job and event entries are skipped and counted; a missing or malformed urn is invalid; more than 20% invalid, or a non-empty page with nothing usable, is `schema_changed`. `classify.ts` maps URL and status (login, checkpoint/challenge/captcha, 401/403, 999, 429, 5xx). `public/capture/linkedin-hook.js` is the x-hook structure with `/voyager\/api\//` as its only URL predicate and no rate-limit header.

## Verification

- `pnpm exec vitest run tests/linkedin-connector.test.ts tests/capture-hook.test.ts`: 40 passed (23 connector cases, 17 hook cases of which 8 are the new linkedin ones; the 9 x cases are unchanged).
- `pnpm lint` and `pnpm typecheck` clean (connector import-boundary and restricted-globals rules did not fire).
- `pnpm check` full run: 809 passed, 1 failed (`tests/lint-rule.test.ts`, 5 s timeout under load; the first run also failed `tests/search-bench.test.ts` on latency). Both pass on their own (`vitest run tests/lint-rule.test.ts`: 23 passed; `tests/search-bench.test.ts`: 1 passed). They are the same load-sensitive pair 04-01 and 04-04 recorded, unrelated to this plan.
- Acceptance greps: `export function createLinkedInConnector` 1; `LINKEDIN_SOURCE` >= 1; DOM-mutating calls in `dom-extract.ts` 0; `@/db` or `@/sync` imports under `src/connectors/linkedin` 0; `>> 22n` in normalize.ts 1; `it(` in the connector test 23 (>= 9); `.send(` or `new XMLHttpRequest` in the hook 0; `Symbol.for('diggit.capture')` in the hook 1. `pnpm verify:build` was not run (needs the model and ORT assets); the hook passes the same three source checks `assert-build.mjs` applies to `capture/*-hook.js`, asserted by the new hook test.

## TDD Gate Compliance

Both tasks are `tdd="true"`. Task 1: RED `18ef8a5` (`test(04-08)`, module absent so the suite fails to import), GREEN `519206e` (`feat(04-08)`, 6 passed). Task 2: RED `804cbc8` (3 json-source cases failed on assertions, the hook suite failed because `linkedin-hook.js` did not exist; the 20 other connector cases already passed against Task 1), GREEN `1f76802` (40 passed). Workflow `tdd_mode` is off, so the `check tdd-red-evidence` classifier was not run. No refactor commits.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] schema.ts and classify.ts created in Task 1, not Task 2**
- **Found during:** Task 1
- **Issue:** the Task 1 tracer already needs loose card parsing and status/URL classification (its test covers a 401 and the activity URN), which the plan lists under Task 2.
- **Fix:** both files were created in the Task 1 commit with the dom source; Task 2 extended `schema.ts` with the json source and `index.ts` with the json reducer.
- **Files modified:** src/connectors/linkedin/schema.ts, src/connectors/linkedin/classify.ts
- **Commit:** 519206e, 1f76802

**2. [Rule 2 - Missing critical] Unknown saved-entry kinds count as invalid**
- **Found during:** Task 1 (normalize)
- **Issue:** only article, job and event are skipped per the plan; an entry whose kind is something else (including `unknown` from an unrecognised URN type) silently skipped would turn a changed URN scheme into a quiet "0 new items".
- **Fix:** a kind outside post, article, newsletter, job and event is invalid, so it feeds the 20% / nothing-usable `schema_changed` checks.
- **Files modified:** src/connectors/linkedin/normalize.ts
- **Commit:** 519206e

**Total deviations:** 2 auto-fixed (1 blocking, 1 missing critical). **Impact:** none on scope; every plan behaviour is delivered.

## Auth Gates

None.

## Known Stubs

None. Open item (not a stub): the card, author, text, end-marker, empty-state and account selectors in `dom-extract.ts` and `linkedinAccountExtract` are unverified guesses for LinkedIn's current markup. Spike S3 (04-10) confirms or replaces them; until then an unmatched selector reads as "no card" (surfacing as `schema_changed`, never as success) or the fixed "LinkedIn account" label. 04-11 records it as an open issue if S3 cannot confirm.

## Threat Flags

None beyond the plan's threat model. T-04-19 (zod per entry, URN regex, URL rebuilt from the URN, text only, length cap) and T-04-23 (extractor and hook only read; grep gates and hook tests for no DOM mutation, no request, no postMessage, non-enumerable `Symbol.for` key) are implemented and covered. No packages were installed (`node_modules` in the worktree is a symlink to the main checkout's, `.wxt` a copy, both gitignored).

## Next Phase Readiness

- **04-09 (LinkedIn wiring):** register `public/capture/linkedin-hook.js` as script id `diggit-capture-linkedin` (world MAIN, document_start, persistAcrossSessions false) only for the json source. For the dom source, run `domExtract` via `scripting.executeScript` (world ISOLATED) and pass `JSON.stringify` of its result as `CapturedResponse.text` with the tab URL as `url` and status 200 (it already includes `source: 'dom'`). For json, wrap the drained hook entries as `{source: 'json', elements, paging?}` before they reach the connector (the connector reads `elements[].urn|entityUrn`, `type|kind`, `author` string or `{name}`, `text`). Use `linkedinAccountExtract` as the session's `accountExtractor`. Empty-list detection for dom relies on the reader reporting `endMarker` or `emptyState`; a snapshot with neither and no cards is a `schema_changed` (capture-no-response is the session's own zero-snapshot case).
- **04-10 / 04-11 (spike S3):** set `LINKEDIN_SOURCE` to the verified value, replace the selector constants in `dom-extract.ts` (and the endpoint predicate in `linkedin-hook.js` if the json source wins), and replace the synthetic fixtures with a sanitised sample.

## Self-Check: PASSED

- Files present: src/connectors/linkedin/{index,schema,normalize,classify,dom-extract}.ts, public/capture/linkedin-hook.js, tests/linkedin-connector.test.ts, tests/capture-hook.test.ts, tests/fixtures/linkedin/{saved-cards,saved-json}.json.
- Commits 18ef8a5, 519206e, 804cbc8, 1f76802 are ancestors of HEAD.

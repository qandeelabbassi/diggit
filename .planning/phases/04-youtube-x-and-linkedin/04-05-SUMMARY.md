---
phase: 04-youtube-x-and-linkedin
plan: 05
subsystem: connectors
tags: [x, bookmarks, capture-session, zod, vitest, connector]
requires:
  - phase: 04-youtube-x-and-linkedin
    provides: CaptureSession contract, Page.exhausted / Page.drained, shared error taxonomy (04-01)
provides:
  - createXConnector({session, clock?}) over CaptureSession, cursor <epoch>:<seq>:<cursorHash>
  - xAccountExtract self-contained account extractor for the capture session (04-07 wires it)
  - X_WEB_ORIGIN and the pure classifyCaptured status table
  - synthetic Bookmarks fixtures (page, variants, end) and 32 contract tests
affects: [04-07, 04-10, 04-11]
tech-stack:
  added: []
  patterns:
    - "Capture connector: session injected, connector never requests; end of list proven by content only"
    - "Envelope strict, entries parsed one by one; an entry with no readable kind counts as invalid, never as 'nothing here'"
key-files:
  created:
    - src/connectors/x/index.ts
    - src/connectors/x/schema.ts
    - src/connectors/x/normalize.ts
    - src/connectors/x/classify.ts
    - tests/x-connector.test.ts
    - tests/fixtures/x/bookmarks-page.json
    - tests/fixtures/x/bookmarks-variants.json
    - tests/fixtures/x/bookmarks-end.json
  modified: []
key-decisions:
  - "A retweet is read through the original: id x:<originalId>, original author, full text and address, so a bookmarked retweet and its original dedupe"
  - "The 429 reset time is read from an optional rateReset field on the captured response (the 04-04 hook records it); CapturedResponse in types.ts was not edited"
  - "A page whose only entries are deleted or unavailable tweets is skipped and counted, not a format change; only parse failures (invalid) trigger schema_changed"
  - "An entry with no readable kind, or an item with no tweet slot and no non-tweet itemType, counts as invalid so a renamed field can never look like an empty list (false end)"
requirements-completed: [CONN-02, SYNC-08]
duration: 22min
completed: 2026-11-13
status: complete
commits: 4
plan_head_before: 0cd5fecb9d55cb15f9448373c058b98c7ca4e14a
plan_head_after: 5f1e4e3cbde32cf137af34d1515e4f44c73b1881
---

# Phase 4 Plan 05: X Bookmarks connector Summary

A pure X connector that turns Bookmarks responses captured from the x.com page into `x:<tweetId>` items (full long-tweet text, `Name (@handle)` author, quoted text appended), maps every failure to the shared taxonomy, and treats only a content-proven end as the end of the list.

## What was built

- **Task 1 (tracer).** `schema.ts` (strict envelope, per-entry loose parse), `normalize.ts` (id and handle validated, URL rebuilt on `X_WEB_ORIGIN`, 10000 char cap), `index.ts` (`createXConnector`, one `session.open` shared by `account()` and `getPage()`, cursor `<epoch>:<seq>:<cursorHash>` with an FNV-1a hash of the bottom cursor, an epoch mismatch restarts at seq 0). `xAccountExtract` reads the side-nav account switcher and returns the first `@handle` or null; `account()` returns `@handle` for a plain handle and the fixed `X account` otherwise, never alternating.
- **Task 2.** `TweetWithVisibilityResults` unwrapped, `TweetTombstone` / `TweetUnavailable` skipped and counted, unknown typename invalid; `note_tweet` text over `legacy.full_text`, quoted text after a blank line, retweet through the original, handle from `core.user_results.result.core.screen_name` or the user `legacy`, HTML entities decoded, same tweet twice on a page counted once. `classify.ts` is a pure table (429 with reset, 401/403 auth, 5xx network, other unknown). `getPage` maps `{drained}` to `Page.drained` (never `exhausted`), `{stalled, captured: 0}` to `schema_changed` "capture-no-response", `{stalled, captured > 0}` to `network` "capture-stalled", a 200 body of auth error codes to `auth_required`, an empty timeline to a successful empty sync with `exhausted`, and a bottom cursor equal to the previous page's to `exhausted`.

## TDD Gate Compliance

| Task | RED | GREEN |
|------|-----|-------|
| 1 | 7195b6b | 0776da4 |
| 2 | 7bf2285 | 5f1e4e3 |

RED evidence and semantic assessment (workflow `tdd_mode` is off, so `check tdd-red-evidence` was not run): Task 1 RED was produced against throwaway stub exports so the six target tests failed on behavior assertions (`expected [] to deeply equal [ +0 ]`, `expected { name: '' } to deeply equal { name: '@someone' }`, `expected 'stub' to be '@alice_1'`), not on an import crash; the stubs were never committed. Task 2 RED: 17 of 32 tests failed on assertions for the planned behavior (item ids, `exhausted`, `drained`, error kinds, `retryAfterSec`); the 15 that passed were the Task 1 cases. Valid RED for both.

## Verification

- `pnpm exec vitest run tests/x-connector.test.ts`: 32 passed. `pnpm lint` and `pnpm typecheck` clean.
- Full `pnpm check`: the only failures are the two timing-sensitive tests already noted in the 04-01 SUMMARY (`tests/search-bench.test.ts`, `tests/lint-rule.test.ts`; a third and fourth timing case, `tests/generator.test.ts` and a `tests/reddit-connector.test.ts` ReDoS timing guard, flaked once in another full run). Each passes when run alone. Unrelated to this plan.
- Acceptance greps hold: `createXConnector` 1, `capture-no-response` 1, `note_tweet` 3, `TweetWithVisibilityResults` 3 across normalize and schema, `drained` in index 1, 32 `it(` cases, no `@/db` or `@/sync` import, no `x-client-transaction-id` or `/graphql/<id>/Bookmarks` literal under `src/connectors/x/`.
- Tracer gate: the tracer `<verify>` carries only an automated command and `human_verify_mode` is the default, so it was re-run after the tracer commit, passed, and expansion continued.

## Deviations from Plan

### Interpretation choices (not rule deviations)

1. **Rate-limit reset source.** The plan says "retryAfterSec from rateReset" but `CapturedResponse` (04-01) has no such field and `types.ts` is outside this plan's file list. The connector reads an optional `rateReset` (epoch seconds, number or digit string) off the captured response through a local `XCapturedResponse` extension; the 04-04 hook already records it. A missing, past or junk value leaves `retryAfterSec` undefined so the engine uses its own back-off.
2. **All-tombstone page.** The behavior list says a non-empty page with 0 usable items is `schema_changed`. A page of only deleted or unavailable tweets is a correctly understood page, so it is skipped and counted, and `schema_changed` needs at least one `invalid` entry. Parse failures still trip it.
3. **Retweet identity.** The id, author, text and URL all come from the original tweet. If the original is a tombstone the entry is skipped; if it is unreadable the outer tweet is used.
4. **Entry-kind safety.** Not in the plan: an entry whose content has no `entryType` or `__typename`, or an item with neither `tweet_results` nor a non-tweet `itemType`, counts as invalid. Without this, a renamed field would produce a zero-tweet page and a false authoritative end.
5. **Auth error body.** A 200 body with no `data` and an `errors` entry with code 32, 89 or 215 maps to `auth_required`. This is an addition for the logged-out case.

No Rule 1-3 fixes were needed. No Rule 4 triggers.

## Open items for later plans

- `xAccountExtract` uses the `SideNav_AccountSwitcher_Button` test id. Spike S2 (04-10/04-11) must confirm it; if it cannot, the `X account` fallback stays and 04-11 records it as an open issue.
- 04-07 must pass `xAccountExtract` as the capture session's `accountExtractor` and import `createXConnector` in the x factory.

## Known Stubs

None.

## Threat Flags

None. No new endpoints, auth paths or schema changes; T-04-14 mitigations (zod per entry, id and handle regex, URL rebuilt from validated parts, text only, length cap) are implemented and tested. No packages were installed (`pnpm install --offline --frozen-lockfile` only restored the worktree's `node_modules` from the lockfile).

## Self-Check: PASSED

- Files present: src/connectors/x/{index,schema,normalize,classify}.ts, tests/x-connector.test.ts, tests/fixtures/x/{bookmarks-page,bookmarks-variants,bookmarks-end}.json.
- Commits 7195b6b, 0776da4, 7bf2285, 5f1e4e3 are ancestors of HEAD.

---
phase: 04-youtube-x-and-linkedin
plan: 03
subsystem: connectors
tags: [youtube, connector, zod, watch-later, liked, continuation, vitest]
requires:
  - phase: 04-youtube-x-and-linkedin
    provides: Page.partial, lists union and media carry on items, per-platform sync seams (04-01)
provides:
  - createYouTubeConnector({origin, transport, now?, pauseMs?}) and the YouTubeTransport interface (firstPage, browse)
  - YOUTUBE_WEB_ORIGIN, parseRelativeAge, isContinuationRefused, list tags watch_later / liked, cursor list state 'blocked'
  - synthetic YouTube fixtures (wl-first, ll-first, wl-lockup, continuation)
affects: [04-06, 04-10, 04-11, 04-12]
actuals:
  tokens: 21700
  tasks: 3
  commits: 6
tech-stack:
  added: []
  patterns:
    - "Recursive key search for renderer arrays (never a fixed depth), each entry parsed on its own with zod safeParse"
    - "Two-list cursor JSON {wl, ll, ctx}: per list null, token, 'done' or 'blocked'"
    - "A refused continuation is a partial page (Page.partial), never an error"
key-files:
  created:
    - src/connectors/youtube/index.ts
    - src/connectors/youtube/schema.ts
    - src/connectors/youtube/normalize.ts
    - src/connectors/youtube/classify.ts
    - src/connectors/youtube/dates.ts
    - tests/youtube-connector.test.ts
    - tests/youtube-dates.test.ts
    - tests/fixtures/youtube/wl-first.json
    - tests/fixtures/youtube/ll-first.json
    - tests/fixtures/youtube/wl-lockup.json
    - tests/fixtures/youtube/continuation.json
  modified: []
key-decisions:
  - "A page made only of [Private video] / [Deleted video] entries is a legitimate placeholder page, not schema_changed; a non-empty page with zero usable entries is schema_changed unless every entry was a placeholder"
  - "account() reads the Watch Later first page once and hands it to the next getPage, so the first slice costs no extra request; the name is the header owner text or the fixed label 'YouTube account'"
  - "The continuation context in the cursor is a whitelist (client name/version, gl, visitorData, hl forced to en, SESSION_INDEX, DELEGATED_SESSION_ID); no user agent or experiment flags are ever stored"
  - "A video dated in one list and not the other keeps the posted date after the merge"
requirements-completed: [CONN-04, SYNC-08]
coverage:
  - id: D1
    description: "A Watch Later or Liked page in either renderer shape (playlistVideoRenderer or lockupViewModel) becomes list-tagged NormalizedItems with id youtube:<videoId>, title, snippet, channel, duration, thumbnail URL"
    requirement: CONN-04
    verification:
      - kind: unit
        ref: "tests/youtube-connector.test.ts#tracer: one Watch Later first page; #lockupViewModel shape"
        status: pass
    human_judgment: false
  - id: D2
    description: "Every sync reads the top of both lists; a video in both is one item tagged with each list"
    requirement: CONN-04
    verification:
      - kind: unit
        ref: "tests/youtube-connector.test.ts#both lists"
        status: pass
    human_judgment: false
  - id: D3
    description: "Placeholders and id-less entries are skipped; a changed page format (broken envelope, >20% invalid, zero usable) is schema_changed, never a silent 0-item import"
    requirement: CONN-04
    verification:
      - kind: unit
        ref: "tests/youtube-connector.test.ts#placeholders and unusable entries; #first-page errors"
        status: pass
    human_judgment: false
  - id: D4
    description: "A refused continuation keeps what was read and returns a partial page naming the refused lists; it never throws auth_required"
    requirement: CONN-04
    verification:
      - kind: unit
        ref: "tests/youtube-connector.test.ts#continuation refused"
        status: pass
    human_judgment: false
  - id: D5
    description: "'N units ago' becomes an approximate posted date; unparseable text falls back to first-seen with dateKind saved"
    requirement: CONN-04
    verification:
      - kind: unit
        ref: "tests/youtube-dates.test.ts; tests/youtube-connector.test.ts#approximate posted dates"
        status: pass
    human_judgment: false
  - id: D6
    description: "The connector is self-contained under src/connectors/youtube/ and imports only @/connectors/types (SYNC-08); Reddit is untouched"
    requirement: SYNC-08
    verification:
      - kind: other
        ref: "pnpm lint (connector import boundary) and DIGGIT_PHASE_BASE=2d16c62 pnpm exec vitest run tests/reddit-untouched.test.ts"
        status: pass
    human_judgment: false
duration: 25min
completed: 2026-11-13
status: complete
commits: 6
plan_head_before: 0cd5fecb9d55cb15f9448373c058b98c7ca4e14a
plan_head_after: 437d25884a6a0311b376f09c40d768bd78361821
---

# Phase 4 Plan 03: YouTube connector Summary

**A pure YouTube connector that walks Watch Later and Liked together, parses both the legacy playlistVideoRenderer and the newer lockupViewModel shapes by recursive key search, merges shared videos under one id with a lists tag, and reports a refused continuation as a partial import instead of an error.**

## What was built

- **Task 1 (tracer) - one Watch Later page end to end.** A synthetic `wl-first.json` (`{initialData, ytcfg}`) goes through `schema.ts` (loose zod entry schema, `findKeys` recursive search, trailing-element continuation token), `normalize.ts` (video id regex before any URL, fixed `https://www.youtube.com` origin, 10k text cap) and the connector to three `youtube:<videoId>` items with `lists`, `media {video, thumbnail, duration}` and an unset `context`. `account()` returns the header owner text or the fixed `YouTube account` label and hands its first page to the next `getPage`.
- **Task 2 - both lists, lockups, continuation, errors.** The cursor is `{wl, ll, ctx}` where each list is `null`, a token, `'done'` or `'blocked'`. Each `getPage` advances every list that is not done or blocked (first pages through `transport.firstPage`, later pages through `transport.browse` with the carried context), merges items by id with a list union, and returns `next: null` only when no list holds a token. `classify.ts` is a pure table: redirect or status 0 or `LOGGED_IN` false is `auth_required` (a `consent.youtube.com` URL adds the message `youtube-consent`), 429 is `rate_limited` with `retryAfterSec`, 5xx is `network`, anything else unexpected is `unknown`. `isContinuationRefused` is true for a transport `blocked`, a redirect, status 0, 400, 401 and 403; those mark the list `'blocked'` and the final page carries `partial: {lists}`. Envelope checks (`initialData` needs `contents` or `header`; a browse answer needs `onResponseReceivedActions` or `continuationContents`) and the 20% invalid and zero-usable thresholds mirror Reddit's.
- **Task 3 - approximate posted dates.** `parseRelativeAge` accepts English `N second|minute|hour|day|week|month|year(s) ago` with an optional `Streamed ` prefix (month 30 days, year 365 days) and returns null for anything else. `normalize` tries each candidate text of the row (the `videoInfo` line split on the bullet, or the lockup metadata parts) and dates the item `posted`; otherwise it uses the injected clock with `dateKind: 'saved'`.

## TDD Gate Compliance

All three tasks have a `test(04-03)` commit before the `feat(04-03)` commit (RED skeletons throw or return the null answer, so the cases fail on behavior and not on a missing import):

| Task | RED | GREEN |
|------|-----|-------|
| 1 | 6b24105 | 9fdbe97 |
| 2 | b5e5278 | 35664b5 |
| 3 | 0e0365e | 437d258 |

RED evidence (workflow `tdd_mode` is off, so the `check tdd-red-evidence` classifier was not run): Task 1, 7 of 7 cases failed with `ConnectorError: YouTube connector is not built yet` from the skeleton. Task 2, 43 of 52 cases failed on assertions (for example the combined page returned only Watch Later items, `isContinuationRefused` returned false). Task 3, 14 of 74 cases failed on assertions (`parseRelativeAge` returned null, items dated `saved`).

## Verification

- `pnpm exec vitest run tests/youtube-connector.test.ts tests/youtube-dates.test.ts`: 74 tests pass.
- `pnpm lint`, `pnpm typecheck` clean (the connector import-boundary rule does not fire; `grep -rE "from '@/(db|sync)" src/connectors/youtube | wc -l` is 0).
- `DIGGIT_PHASE_BASE=2d16c62 pnpm exec vitest run tests/reddit-untouched.test.ts` passes.
- `pnpm check`: all new and existing tests pass except load-sensitive timing tests that fail only when the whole suite runs in parallel and pass when run alone: `tests/lint-rule.test.ts` (5 s timeout while ESLint cold-starts), `tests/search-bench.test.ts` (10k-item latency budget), and once each `tests/generator.test.ts` and the `lightenMarkdown` hostile-input case in `tests/reddit-connector.test.ts`. These are the same flakes 04-01 recorded and none touch this plan's files.
- Acceptance greps hold: `export function createYouTubeConnector` 1, `export function isContinuationRefused` 1, `export function parseRelativeAge` 1, `'watch_later'` and `'liked'` present in normalize/index, 37 `it(` in the connector test file.

## Deviations from Plan

None - plan executed exactly as written.

Environment setup (not a deviation, nothing tracked): this worktree had no `node_modules`, so I symlinked the main checkout's `node_modules` (gitignored) and ran `wxt prepare` to generate the gitignored `.wxt/tsconfig.json`. No package was installed or added.

### Interpretation choices (not rule deviations)

- **Placeholder-only pages.** The plan says a non-empty page with zero usable items is a format change. A last page made only of `[Private video]` / `[Deleted video]` entries is normal for a long list, so the zero-usable rule does not fire when every entry on the page was a placeholder. Entries with no id, an unknown renderer or a failed schema still count toward it.
- **Transport shape (the contract 04-06 builds against).** `YouTubeFirstPageResult` gained optional `url` (final or redirect target, used to recognise the consent page) and optional `retryAfterSec`; `YouTubeBrowseResult` gained optional `retryAfterSec`. `browse(continuation, ctx, signal)` receives `ctx` as a ytcfg-keyed whitelist: `INNERTUBE_CONTEXT` (trimmed to `client` with `hl: 'en'`, plus `user.lockedSafetyMode`), `INNERTUBE_CONTEXT_CLIENT_NAME`, `INNERTUBE_CONTEXT_CLIENT_VERSION`, `SESSION_INDEX`, `DELEGATED_SESSION_ID`, so the in-page function can build `X-Goog-AuthUser` and `X-Youtube-Client-*` without ytcfg. Exported as `YouTubeBrowseContext`.
- **Lockup channel.** The channel is the metadata part that links to a channel page; with no link, the first part of the first row unless it reads like a views count or an age. A lockup whose `contentType` is not `LOCKUP_CONTENT_TYPE_VIDEO` is skipped as unknown, not invalid. A missing thumbnail is derived from the validated video id (`https://i.ytimg.com/vi/<id>/hqdefault.jpg`) so `media` is always complete.
- **Short pause between lists.** `pauseMs` (default 400, tests pass 0) separates the two lists' requests inside one page, as RESEARCH Pattern 3 suggests.
- **Account lookup cost.** The engine calls `account()` once per slice; on a slice that resumes from a cursor that costs one extra Watch Later first-page read. On a fresh start the page is reused by `getPage`, so it costs nothing.
- **Requirements.** CONN-04 and SYNC-08 are also declared by later plans (04-06, 04-10, 04-11 and others) that have no SUMMARY yet, so under the shared-ID gate neither is ready to mark complete; the orchestrator owns REQUIREMENTS.md in this wave and nothing was written there.

## Known Stubs

None. `dates.ts` and `classify.ts` skeletons committed in the RED steps were replaced by the full implementations in the following GREEN commits.

## Threat Flags

None. No new network endpoint, auth path or schema change at a trust boundary: the connector makes no request itself. T-04-06 (zod per entry, video id regex before any URL, fixed web origin, text cap) and T-04-07 (stable fallback account label) are implemented and covered by tests. No packages were installed (T-04-SC-03).

## Notes for later plans

- 04-06 implements `YouTubeTransport` against the shape above. `browse` must return `{status: 0, json: null, blocked: 'no-session-cookie' | 'disabled'}` when it makes no request; the connector treats that as a refused continuation (partial), which is exactly what 04-06's failure mode requires.
- 04-02 derives the `Watch Later · Liked · 12:34` line from `lists` and `media.duration`; the connector leaves `context` unset on purpose.
- `savedOrder` on a combined page interleaves two lists (RESEARCH Pattern 3 note); it is only a tie-break.

## Self-Check: PASSED

- Files present: src/connectors/youtube/{index,schema,normalize,classify,dates}.ts, tests/youtube-connector.test.ts, tests/youtube-dates.test.ts, tests/fixtures/youtube/{wl-first,ll-first,wl-lockup,continuation}.json.
- Commits 6b24105, 9fdbe97, b5e5278, 35664b5, 0e0365e, 437d258 are ancestors of HEAD.

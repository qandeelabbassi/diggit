---
phase: 04-youtube-x-and-linkedin
plan: 06
subsystem: sync
tags: [youtube, transport, in-page, scripting, sapisidhash, continuation, playwright, vitest]
requires:
  - phase: 04-youtube-x-and-linkedin
    provides: per-platform seams, PLATFORM_COPY, partialImport and Page.partial (04-01); platform-generic rows (04-02); YouTube connector and YouTubeTransport (04-03); session reaper and tabs.onRemoved (04-04)
provides:
  - createYouTubeTabTransport({origin, continuation?, abortSlice?}) implementing YouTubeTransport through an inactive Diggit tab, plus dispose()
  - YOUTUBE_CONTINUATION ('post'), sapisidAuthorization, assertAllowedRequest, browseInPage (exported for tests), YOUTUBE_PATHS (defined in registry.ts, re-exported)
  - connectorFactories.youtube, PLATFORMS youtube available true, youtube.com as an optional host permission
  - openSessionTab / releaseSessionTab / closeSessionTab in capture-session.ts (the reaper covers the YouTube tab)
  - Lists line on a platform row, e2e/fake-youtube-server.ts, tests/no-write-requests.test.ts
affects: [04-07, 04-10, 04-11, 04-12]
actuals:
  tokens: 18200
  tasks: 3
  commits: 4
tech-stack:
  added: []
  patterns:
    - "In-page transport: self-contained functions passed to scripting.executeScript, returning parsed data only; the session cookie never leaves the page"
    - "Refused continuation is data, not an error: blocked reason or 400/401/403/redirect becomes a partial import in the connector"
    - "Source-scan test (tests/no-write-requests.test.ts) as the mechanical SYNC-07 proof"
key-files:
  created:
    - src/sync/transport-youtube.ts
    - e2e/fake-youtube-server.ts
    - e2e/youtube.spec.ts
    - tests/transport-youtube.test.ts
    - tests/no-write-requests.test.ts
  modified:
    - src/sync/capture-session.ts
    - src/sync/runtime.ts
    - src/sync/registry.ts
    - src/components/platform-row.tsx
    - src/entrypoints/background.ts
    - src/entrypoints/kitchen-sink/KitchenSink.tsx
    - wxt.config.ts
    - scripts/assert-build.mjs
    - eslint.config.js
    - e2e/platforms.spec.ts
    - e2e/sink.spec.ts
    - e2e/sink.spec.ts-snapshots/sink-{light,dark,narrow-light,narrow-dark}-chromium-darwin.png
key-decisions:
  - "The Diggit tab sits on <origin>/robots.txt, not on a list page: a static text file costs YouTube no app load and still gives the injected functions the page origin, its cookies and document.cookie"
  - "YOUTUBE_PATHS lives in registry.ts and transport-youtube.ts re-exports it, so UI code importing the registry never pulls the transport (and extension APIs) into a page bundle"
  - "A partial import is retried by the alarm path: resumePlatform now starts a run when partialImport is set, lastFullImport is absent and the last sync is stale"
  - "connectPlatform releases the connector handle (closes the YouTube tab) once the account lookup ends, on every exit path"
patterns-established:
  - "Allow-list guard (assertAllowedRequest) runs before any tab work; origin and path both checked"
  - "Fake platform server mirrors the real handshake: it recomputes SAPISIDHASH from the cookie and X-Origin, so a wrong hash is a 403"
requirements-completed: [CONN-04, SYNC-08]
coverage:
  - id: D1
    description: "Connect YouTube asks Chrome for youtube.com at that moment (optional host permission), then Watch Later and Liked import and are searchable on the full page"
    requirement: CONN-04
    verification:
      - kind: e2e
        ref: "e2e/youtube.spec.ts#connect YouTube from the sheet: a Watch Later video is found in search"
        status: pass
      - kind: e2e
        ref: "pnpm verify:build (assert-build: youtube.com only in optional_host_permissions, no host_permissions)"
        status: pass
    human_judgment: false
  - id: D2
    description: "A video saved in both lists is one search row; the YouTube row shows the account name and 'Lists: Watch Later, Liked' before any state note"
    requirement: CONN-04
    verification:
      - kind: e2e
        ref: "e2e/youtube.spec.ts#both lists import through the one continuation POST, and a shared video is one row"
        status: pass
    human_judgment: false
  - id: D3
    description: "The only non-GET request is the allow-listed browse POST (body keys context and continuation); any other write path anywhere in src or public fails the suite"
    requirement: SYNC-08
    verification:
      - kind: unit
        ref: "tests/no-write-requests.test.ts; tests/transport-youtube.test.ts#assertAllowedRequest, #browseInPage"
        status: pass
      - kind: e2e
        ref: "e2e/youtube.spec.ts (fake server assertReadOnly in fixture teardown of every case)"
        status: pass
    human_judgment: false
  - id: D4
    description: "A refused continuation (401, or a session cookie the page cannot read) keeps the first part imported and searchable, row stays Synced with the partial note, never auth_required, no pause strike over three automatic runs, and recovers when YouTube accepts again"
    requirement: CONN-04
    verification:
      - kind: e2e
        ref: "e2e/youtube.spec.ts#a refused continuation imports the first part, stays Synced, never pauses and recovers; #a session cookie the page cannot read makes no POST at all"
        status: pass
      - kind: unit
        ref: "tests/transport-youtube.test.ts#with neither session cookie readable it makes no request; #with continuation off"
        status: pass
    human_judgment: false
  - id: D5
    description: "Logged out of YouTube shows 'Log in to YouTube' on the YouTube row only, with the logged-out-or-terms sentence"
    requirement: CONN-04
    verification:
      - kind: e2e
        ref: "e2e/youtube.spec.ts#logged out of YouTube: only the YouTube row asks to log in"
        status: pass
    human_judgment: false
  - id: D6
    description: "YouTube auto-syncs on the 30-minute alarm like Reddit, and a due alarm retries a partial import"
    requirement: SYNC-08
    verification:
      - kind: e2e
        ref: "e2e/youtube.spec.ts#YouTube syncs on the alarm path like Reddit; the refused-continuation case (three alarm-driven runs)"
        status: pass
    human_judgment: false
  - id: D7
    description: "The transport works against the real youtube.com (SAPISID readable in the page, continuation accepted from the page origin, robots.txt tab, consent redirect behaviour)"
    requirement: CONN-04
    verification: []
    human_judgment: true
    rationale: "RESEARCH A2 and A3 are unconfirmed until live spike S1 (04-10); only the fake server was exercised here"
duration: 25min
completed: 2026-11-12
status: complete
commits: 4
plan_head_before: ded6f5ad0efecfd4b7efbfe155d186236d755df3
plan_head_after: 0dcfc9433178abc6b6354c2828aeb5b3a94e54e3
---

# Phase 4 Plan 06: YouTube transport and live row Summary

**YouTube is connectable end to end: an inactive Diggit tab on the origin runs the page-origin list GET and the one allow-listed SAPISIDHASH continuation POST, a refused continuation degrades to an honest partial import with no pause strike, and a source-scan test proves no other write request exists anywhere in src or public.**

## What was built

- **Task 1 (tracer) - Connect to a found video.** `src/sync/transport-youtube.ts` implements the 04-03 `YouTubeTransport`. `firstPage(list)` opens (or re-attaches to) an inactive tab through `openSessionTab`, runs a self-contained function with `scripting.executeScript` (ISOLATED world) that GETs `/playlist?list=WL|LL&hl=en` with `credentials: 'include'` and `redirect: 'manual'` (an opaque redirect becomes status 0, so a bounce to sign-in or consent is `auth_required` in the connector's classifier), extracts `ytInitialData` (`script#yt-initial-data`, else the assignment, by a string-aware balanced-brace parse) and merges every `ytcfg.set({...})`, and returns only those two parsed objects. `registry.ts` flips YouTube to `available: true` with `YOUTUBE_PATHS`; `runtime.ts` gets `connectorFactories.youtube` (dispose closes the tab); `eslint.config.js` adds exactly the new file to the network-global ignore list. `e2e/fake-youtube-server.ts` serves the 04-03 fixtures as list pages (one list via the JSON script tag, the other via the assignment), requires cookie `diggit_fake_yt` (missing: 302 to `/signin`), has write traps and a request log with `assertReadOnly`. Tracer verified end to end before expansion.
- **Task 2 (TDD) - the continuation.** `browseInPage` reads `SAPISID` (else `__Secure-3PAPISID`) from `document.cookie` inside the page; with neither it makes no request and returns `{status: 0, json: null, blocked: 'no-session-cookie'}`. Otherwise one POST to `<origin>/youtubei/v1/browse?prettyPrint=false` with body `JSON.stringify({ context, continuation })` and the site client headers (`Authorization: SAPISIDHASH ts_sha1` via `crypto.subtle.digest`, `X-Origin`, `X-Goog-AuthUser` from `SESSION_INDEX`, `X-Youtube-Client-Name/Version`, `X-Goog-PageId` when delegated). It returns status, parsed JSON, a redirect flag and `retryAfterSec` only; the cookie and headers never leave the page. `YOUTUBE_CONTINUATION = 'post'` and the factory option `continuation: 'post' | 'off'`; `'off'` returns `blocked: 'disabled'` with no tab work, no `executeScript` and no fetch. `tests/no-write-requests.test.ts` scans every file under `src/` and `public/` (vendored `ort`/`models` excluded) for non-GET `method:` values, non-literal methods, `.method =`, `.send(` and `sendBeacon`, and requires exactly one finding: the POST in `transport-youtube.ts`. The fake server recomputes the SAPISIDHASH from the cookie and `X-Origin` and answers 403 on a mismatch; it has the three continuation modes (accept, reject 401, httponly cookie).
- **Task 3 - manifest, gates, live row.** `https://www.youtube.com/*` joins `optional_host_permissions` (spike build also holds it up front); `connect-src` is unchanged and `assert-build.mjs` pins the new list. `platform-row.tsx` shows `Lists: Watch Later, Liked` (labels from `LIST_LABELS`, read from `row.lists`, only lists seen) as the first Meta line, before the state note. The e2e covers the connect toast, the logged-out sentence, Reddit unaffected, and a due alarm running a second sync. `platforms.spec.ts` and `sink.spec.ts` replace the YouTube `Coming soon` assertions; the four full-page sink baselines are refreshed.

## TDD Gate Compliance

Task 2 (`tdd="true"`): RED `4990794` (`test(04-06)`), GREEN `ac9305a` (`feat(04-06)`). Workflow `tdd_mode` is off, so the `check tdd-red-evidence` classifier was not run. RED run: 20 of 26 cases failed on assertions against skeleton exports that returned the wrong answer (empty authorization string, an allow-list that blocked nothing, a browse function that made no request, and the source scan finding no POST). The remaining 6 passed against the skeleton (the scanner self-tests, the default-constant case, the `off` case, which the skeleton already satisfied). Tasks 1 and 3 are not TDD tasks.

## Verification

- `pnpm lint`, `pnpm typecheck` clean. `pnpm exec vitest run tests/transport-youtube.test.ts tests/no-write-requests.test.ts`: 26 pass. Full `pnpm check`: 803 pass; the only failures are the two load-sensitive timing tests 04-01 and 04-04 already recorded (`tests/lint-rule.test.ts` 5 s timeout, `tests/search-bench.test.ts` latency budget); both pass alone (24 tests).
- `pnpm verify:build` passes (youtube.com only as an optional host, no `host_permissions`, no test hook strings, CSP string unchanged).
- Playwright (headless, `pnpm build:e2e`): `youtube.spec.ts` 6/6 and `platforms.spec.ts` 8/8 pass. Reddit and Phase 4 regression set (`sync`, `sync-errors`, `disconnect`, `sync-resume`, `capture-session`, `real-rows`): 25 passed, 1 skipped (pre-existing skip). `DIGGIT_PHASE_BASE=2d16c62 pnpm exec vitest run tests/reddit-untouched.test.ts` passes.
- Acceptance greps: `grep -rn "method: 'POST'" src | wc -l` is 1 (in `transport-youtube.ts`); `crypto.subtle.digest` 2; `export const YOUTUBE_CONTINUATION` 1; `no-session-cookie` 3; `redirect: 'manual'` 1; `transport-youtube` in `eslint.config.js` and `youtube:` in `runtime.ts` present; `https://www.youtube.com/*` in `wxt.config.ts`; `youtube.com` in `assert-build.mjs`; the spec contains every required string.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A partial YouTube import was never retried by the alarm**
- **Found during:** Task 2 (designing the three-automatic-runs case)
- **Issue:** `resumePlatform` started an idle platform only for a stale full import or a stale capture first read. A YouTube partial import records no `lastFullImport` and YouTube is not a capture platform, so neither condition held and "the next automatic run retries the continuation" could never happen.
- **Fix:** an idle connected platform with `partialImport` set, no `lastFullImport` and a stale last sync now starts a run (a backfill again, which re-reads the first pages and tries each refused continuation once). Reddit has no `partialImport`, so its path is unchanged.
- **Files modified:** src/sync/runtime.ts
- **Verification:** `e2e/youtube.spec.ts` refused-continuation case: three alarm-driven runs make exactly one POST each and never pause.
- **Commit:** 3e4ca17

**2. [Rule 2 - Missing critical] Connect leaked the YouTube tab**
- **Found during:** Task 1
- **Issue:** `connectPlatform` builds a connector handle to read the account but never called its `dispose`, so the inactive tab the YouTube transport opens for `account()` would stay open until the reaper.
- **Fix:** the handle is released (tab closed) on every exit path once the account lookup ends. No effect on Reddit (no `dispose`).
- **Files modified:** src/sync/runtime.ts
- **Commit:** 3e4ca17

**3. [Rule 3 - Blocking] Test hooks and a kitchen-sink line the plan did not list**
- **Found during:** Tasks 1 and 3
- **Issue:** the e2e needed to point YouTube at the fake server, age the last sync and fire the real `onAlarm` listener (no such hooks existed), and with YouTube `available` the kitchen sink (which listed only unavailable platforms as `Coming soon`) lost its YouTube row, so the plan's "live-row assertion" in `sink.spec.ts` had nothing to assert.
- **Fix:** `setPlatformOrigin`, `ageSync` and `fireAlarm` in the non-production `diggitTestHooks` block of `background.ts` (stripped from production, `assert-build` passes); `KitchenSink.tsx` renders every platform after Reddit (`OTHER_PLATFORMS`), so YouTube shows its live Connect row and X and LinkedIn still show `Coming soon`. Per-state rows stay in 04-12.
- **Files modified:** src/entrypoints/background.ts, src/entrypoints/kitchen-sink/KitchenSink.tsx
- **Commit:** 3e4ca17, 0dcfc94

**Total deviations:** 3 auto-fixed (1 bug, 1 missing critical, 1 blocking). **Impact:** none on scope; all needed for the plan's own behaviours (retry, no leaked tab, testable alarm path and sink assertion).

### Interpretation choices (not rule deviations)

- **Tab page.** The plan says "an inactive Diggit tab on youtube.com". The tab loads `<origin>/robots.txt` (a static text file), not a list page. The tab navigation is not a request the allow-list governs (the allow-list covers the requests Diggit makes from the page); `scripting.executeScript` and `document.cookie` work on it. Live spike S1 should confirm this on the real site (in particular that `SAPISID` is readable there and that a consent redirect does not hijack the tab; a tab sent to another origin is reported as `auth_required`, message `youtube-consent` for `consent.*`).
- **Where `YOUTUBE_PATHS` lives.** Defined in `registry.ts` (re-exported from `transport-youtube.ts`) so page bundles that import the registry never import the transport.
- **Session record.** The YouTube tab is recorded in `syncState.session` with mode `first-response` so the 04-04 reaper and `tabs.onRemoved` cover it. The row may not exist yet at Connect; then the tab is unrecorded and `connectPlatform` closes it itself.
- **Tab lost mid-slice.** If the user closes the YouTube tab during a run, the transport calls `abortSlice` (wired to `abortRunning('youtube')`) and throws an AbortError, so the slice ends quietly with no error row.
- **Request URL.** The POST goes to `/youtubei/v1/browse?prettyPrint=false` (the pathname is the allow-listed one; the real client sends the same query flag). The site's `key` parameter is not sent; whether the real endpoint needs it is part of spike S1.
- **Sink baselines.** Only `sink-{light,dark,narrow-light,narrow-dark}` were refreshed (the first differing pixel row is the YouTube row at y 9706 of the 520px image; everything above is identical; I viewed the cropped region). See Deferred Issues for the other sink baselines.

## Deferred Issues

Out-of-scope failures observed and not fixed (not caused by this plan's files):

- `e2e/sink.spec.ts` "meaning search" cases (light and dark, 4 tests) fail on screenshot baselines that do not contain a platform row: `meaning-rows-{light,dark}` (13k to 16k pixels) and `status-520-building-webgpu-{light,dark}` (about 550 pixels; the diff is the status text `1,200 saved items, newest first · Semantic index 840 / 1,200`). They predate this plan's changes to the sink (no platform row is involved) and most likely come from 04-02's `ResultRow` and `App.tsx` changes. 04-12 Task 3 owns the sink baselines and should regenerate and review them.

## Authentication Gates

None. The e2e fixes cookies through Playwright; no real YouTube account was touched.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model. T-04-11 (path allow-list before tab work, fixed body keys, source scan, fake-server write traps), T-04-12 (cookie read and hashed in-page; the returned object holds status and JSON only; a unit test asserts the cookie value is absent from the result), T-04-13 (youtube.com only in `optional_host_permissions`; `assert-build` forbids `host_permissions`) and T-04-25 (refused continuation becomes `Page.partial`; reject, httponly and recovery cases; `YOUTUBE_CONTINUATION = 'off'` for observe-only) are implemented and covered. No packages were installed (T-04-SC-06); `node_modules`, `public/models` and `public/ort` in this worktree are gitignored copies of the main checkout's.

## Notes for later plans

- **04-10 / 04-11 (spike S1 verdict).** If RESEARCH A2 or A3 is refuted live, set `YOUTUBE_CONTINUATION = 'off'` in `src/sync/transport-youtube.ts` and flip `EXPECT_FULL_CONTINUATION` to `false` in `e2e/youtube.spec.ts`; the browse call then returns `blocked: 'disabled'` with no tab work and the partial note is the steady state (the full-import case already branches on the constant). Things only the live site can answer: SAPISID readability on a `robots.txt` document, whether the browse call needs the `key` query parameter or more headers, the real consent behaviour, and the real list pages' markup (the parser is fixture-tested only).
- **04-07 (runtime wiring).** `connectorFactories.youtube` and `abortRunning('youtube')` are in place. Adding X to `connectorFactories` and `PLATFORMS` follows the same pattern; `KitchenSink.tsx` already renders every non-Reddit platform, so no further sink change is needed for a platform flipping `available`.
- **04-12.** The sink baselines for the meaning rows and the 520px building status need review (see Deferred Issues); per-state YouTube rows (Lists line, partial note) are still to add.

## Self-Check: PASSED

- Files present: src/sync/transport-youtube.ts, e2e/fake-youtube-server.ts, e2e/youtube.spec.ts, tests/transport-youtube.test.ts, tests/no-write-requests.test.ts.
- Commits 3e4ca17, 4990794, ac9305a, 0dcfc94 are ancestors of HEAD.

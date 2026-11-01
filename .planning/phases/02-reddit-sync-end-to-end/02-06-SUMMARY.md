---
phase: 02-reddit-sync-end-to-end
plan: 06
subsystem: sync
tags: [reddit, fixtures, transport, fallback, scripting, spike]
status: complete

requires:
  - phase: 02-reddit-sync-end-to-end
    provides: "02-05 tab transport, sanitiser and live spike outcome"
provides:
  - "Sanitised live-shape Reddit fixtures and fixture-driven connector tests"
  - "02-SPIKE.md: outcome table, assumptions A1-A8, Decision (sw-fetch primary)"
  - "createFallbackTransport: one read-only retry through an already-open reddit.com tab"
affects: [02-08]

actuals:
  tokens: 40000
  tasks: 2
  commits: 3
plan_head_before: 97f1afc1c09bdf9d2f2e5cff9ad74aeb1d90fb3e
plan_head_after: cbe2f817fb5a2977508c7cbdbfc62fda1e29ed66

tech-stack:
  added: []
  patterns:
    - "Transport composition: primary + one-shot fallback behind the same Transport type"

key-files:
  created:
    - src/sync/transport-fallback.ts
    - tests/transport-fallback.test.ts
    - tests/fixtures/reddit/saved-page-more.json
    - tests/fixtures/reddit/past-end.json
    - tests/fixtures/reddit/logged-out.html
    - tests/fixtures/reddit-synthetic/
    - .planning/phases/02-reddit-sync-end-to-end/02-SPIKE.md
  modified:
    - src/sync/runtime.ts
    - src/sync/registry.ts
    - src/connectors/reddit/schema.ts
    - wxt.config.ts
    - scripts/assert-build.mjs
    - tests/reddit-connector.test.ts
    - tests/sanitize-fixture.test.ts
    - tests/fixtures/reddit/me.json
    - tests/fixtures/reddit/saved-page.json

key-decisions:
  - "REDDIT_TRANSPORT stays 'sw-fetch'; a one-shot tab-fetch fallback is added on top (user-requested)"
  - "Schema and classifier needed no logic change: the recordings matched the existing field set and 403 mapping"

requirements-completed: [CONN-03, SYNC-05]

completed: 2026-11-01
---

# Phase 2 Plan 06: Apply the live spike Summary

Real-shaped sanitised fixtures replace the guessed ones, the spike outcome is recorded with the transport decision (sw-fetch primary), and sw-fetch gained a one-shot read-only tab-fetch fallback.

## What was done

- **Fixtures (Task 1).** Ran the 02-05 sanitiser against the five recordings, then built the committed set from the sanitised output: a 13-child saved page (text, link, crosspost, gallery, video, 299-char title, `[deleted]` author post, normal and `[deleted]`-author comments, plus synthetic NSFW, `[removed]` post, `[removed]` comment and a `t5` unknown-kind child, because the live account had none), a page with a non-null `after`, the end-of-list page, `me.json`, and the 403 logged-out page with CSS and base64 images stripped (190 KB down to 72 KB). `link_flair_richtext[].t` is overwritten with `lorem` because the sanitiser's enum-word rule let flair words through.
- **Tests.** `tests/reddit-connector.test.ts` is now fixture-driven (expected values come from the fixture) and adds: every fixture parses, end-of-list is empty, and the logged-out 403 HTML classifies as `auth_required` for both endpoints. The old synthetic fixtures moved to `tests/fixtures/reddit-synthetic/` as input for the sanitiser test (it needs unsanitised input).
- **Schema and classify.** No logic change. All required fields were present on all 271 children, and 403 already maps to `auth_required`. Only a comment in `schema.ts` records this. The logged-out 403 carries a `Retry-After` header; the classifier ignores it on 403 and a test pins that.
- **Decision (Task 2).** `02-SPIKE.md` holds the outcome table, A1-A8 verdicts and `## Decision`: `REDDIT_TRANSPORT = 'sw-fetch'`. The "neither works" branch did not occur, so STATE.md is untouched (orchestrator-owned anyway).
- **Leak check.** Before committing, the fixtures were scanned for the raw `me.json` name and every raw author, title, subreddit, id and permalink of 5+ chars (1,369 values): zero real hits (one substring match was the word "collapsed" inside Reddit key names). `git ls-files spike` prints nothing.

## Deviations from Plan

### User-requested scope addition: tab-fetch fallback

Relayed by the orchestrator mid-plan. Implemented as `src/sync/transport-fallback.ts` (no `fetch(` of its own) and wired in `runtime.ts` as transport kind `sw-fetch+tab` for production (`REDDIT_TAB_FALLBACK = true` in `registry.ts`; e2e builds select it with the `e2e.transport` storage key, default unchanged).

- Falls back only on: 403 with a non-JSON body, a non-JSON 200, or a thrown network error. Never on 429, 5xx, abort, or a JSON success.
- Uses the existing tab transport, so only an already-open reddit.com tab, with the same GET-only origin and path allowlist. If the tab call fails for any reason (including `no-reddit-tab`) the ORIGINAL sw-fetch response or error is surfaced unchanged. When the tab answers, its response is classified.
- **Manifest permission change:** production `permissions` gains `scripting` (now `alarms, offscreen, scripting, storage, unlimitedStorage`). `scripts/assert-build.mjs` expects exactly that list and still fails on `host_permissions`, `<all_urls>`, `cookies`, `tabs`, `webRequest`, localhost; reddit.com stays under `optional_host_permissions` only. `wxt.config.ts` adds `scripting` to every mode. No assert-build unit tests exist to update. `grep -rln 'fetch(' src` lists only `transport-fetch.ts` and `transport-tab.ts`.
- Tests (`tests/transport-fallback.test.ts`, 10): 403 HTML then tab JSON succeeds; non-JSON 200 and network error retry; no tab returns the original response/error; 429, 5xx, abort and JSON success make no tab call; both 403 classify as `auth_required`.
- **Not done:** an e2e for the fallback. The fake server would need to distinguish the SW request from the tab request (Sec-Fetch-Site) and 02-05's probe spec already covers the tab path; skipped to stay in budget. Worth adding in 02-08 if wanted.

### Auto-fixed

**1. [Rule 1 - Bug] Sanitiser test read the replaced fixtures.** `tests/sanitize-fixture.test.ts` used the committed fixtures as unsanitised input; once those became sanitised it failed. Fixed by restoring the old synthetic pair as `tests/fixtures/reddit-synthetic/` and pointing the test there.

### Other

- The plan listed `.planning/STATE.md` as modified; skipped by instruction (orchestrator owns it) and no open issue was needed.
- The commit ledger file was not written (sandbox restriction, as in 02-05); `plan_head_before` is the verified base 97f1afc. `commits: 3` excludes this SUMMARY commit.

## Known Stubs

None.

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: permission | wxt.config.ts | Production now holds `scripting`. It only reaches tabs where the optional reddit.com host grant applies, runs a fixed GET function, and the manifest is pinned by assert-build (T-02-15 accepted by the user's request). |

## Verification

`pnpm check` (lint, typecheck, 230 tests), `pnpm verify:build` (manifest matches), `grep -rln 'fetch(' src`, `git ls-files spike` empty, fixture leak scan clean.

## Self-Check: PASSED

Commits c99598b, 350f098, cbe2f81 exist on the branch; created files verified present.

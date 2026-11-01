---
phase: 02-reddit-sync-end-to-end
plan: 05
subsystem: sync
tags: [reddit, transport, spike, chrome-mv3, scripting, sanitiser]
status: complete

requires:
  - phase: 02-reddit-sync-end-to-end
    provides: "02-03 sw-fetch transport, fake Reddit server, e2e harness"
provides:
  - "createTabTransport (scripting.executeScript in an open reddit tab) behind the same Transport type"
  - "diggitTestHooks.probeReddit (structure-only report) and WXT build mode `spike`"
  - "runtime transport selection: REDDIT_TRANSPORT (production) / e2e.transport (other modes)"
  - "Deterministic fixture sanitiser + CLI; spike/raw gitignored"
  - "Measured live outcome: both transports return 200 JSON when logged in"
affects: [02-06, 02-08]

actuals:
  tokens: 40000
  tasks: 3
  commits: 4
plan_head_before: 0a8b17b21a8eb19dd1c181fcbe8046c8d584752a
plan_head_after: 002b78d83966c018d13a6fe02af63c9d8db663ab

tech-stack:
  added: []
  patterns:
    - "Manifest as a function of build mode (spike adds reddit host + scripting)"
    - "Probe reports structure only; raw values only behind includeRaw"

key-files:
  created:
    - src/sync/transport-tab.ts
    - src/sync/spike-probe.ts
    - e2e/spike-probe.spec.ts
    - tests/transport-tab.test.ts
    - scripts/sanitize-reddit-fixture.mjs
    - scripts/sanitize-reddit-fixture.d.mts
    - tests/sanitize-fixture.test.ts
  modified:
    - src/sync/runtime.ts
    - src/entrypoints/background.ts
    - wxt.config.ts
    - e2e/fake-reddit-server.ts
    - .gitignore
    - .planning/phases/02-reddit-sync-end-to-end/02-05-PLAN.md

key-decisions:
  - "Recommend REDDIT_TRANSPORT = 'sw-fetch' for 02-06: both transports work live, sw-fetch needs no open tab and no scripting permission"
  - "A missing Reddit tab is ConnectorError('network', 'no-reddit-tab'), never auth_required"

requirements-completed: [CONN-03]

duration: ~1h (incl. user spike)
completed: 2026-11-01
---

# Phase 2 Plan 05: Live-account spike Summary

Both Reddit transports (service-worker fetch and in-tab fetch) were built behind one `Transport` type, proven against the fake server, and measured live in the user's logged-in Chrome: both return 200 JSON, so 02-06 can set `REDDIT_TRANSPORT = 'sw-fetch'` and ship no new permissions.

## Live spike outcome

Attribution: orchestrator-measured from user-run recordings (structure-only reads of the user's saved probe reports; the user ran every step and saved each file). The user did not type a one-word verdict. Recordings live in the main checkout at `/Users/qandeelabbassi/Programming/Projects/Claude/diggit/spike/raw/` (gitignored; `git ls-files spike` prints nothing).

**Outcome: BOTH (sw-fetch and tab-fetch return 200 JSON when logged in).**

- **sw-fetch, logged in:** me.json 200 `application/json`, 63 data keys including `name`. saved.json 200 JSON, 100 children, first child `t3`, `after` is a fullname. Walk: 3 requests, 271 children total, ended with a null `after`, `hitPageLimit` false. The request past the end is 200 JSON with 0 children. No redirects. No rate-limit headers on any response (`retry-after` and `x-ratelimit-*` all absent).
- **tab-fetch, logged in:** identical (200 JSON, 3 requests, 271 children, ends at null `after`).
- **stale.json (sw-fetch, `staleAfter` = fullname of an item just unsaved):** the stale request returns 200 JSON with 100 children and a fullname `after`. Reddit did not error and did not return 0 children; it appears to return a full page (restarting from the top or ignoring the cursor). 02-06 must treat a stale cursor as "may silently restart" and rely on dedup by id.
- **sw-logged-out.json / tab-logged-out.json:** me.json is 403 `text/html` and saved.json is 403 `text/html` (about 190 KB of HTML), no redirect, for both transports. Logged out is HTTP 403 with an HTML body on both endpoints, not `{}` with 200. (The first logged-out attempt matched the logged-in result because the session was still active; the user logged out again and re-recorded.)

### Implications and recommendation for 02-06

- Recommend `REDDIT_TRANSPORT = 'sw-fetch'`. `transport-tab.ts` and the `scripting` permission stay out of production; nothing else changes.
- The existing classifier already maps 403 to `auth_required`; the recordings give no discriminator between "logged out" and "blocked", so the 3x-403 escalation heuristic stays as designed.
- Without rate-limit headers the engine must pace by its own schedule (headers were absent in this account's run).
- Walk reached 271 items, well under the assumed ~1000 cap, so the cap heuristic could not be confirmed here.
- Sanitise the recordings with `node scripts/sanitize-reddit-fixture.mjs /Users/qandeelabbassi/Programming/Projects/Claude/diggit/spike/raw <outDir>` to produce committable fixtures (logged-out HTML is scrubbed, not kept verbatim).

## Accomplishments

- Task 1 (tracer): `createTabTransport`, `probeReddit` hook, `spike` build mode, runtime transport selection, probe e2e spec. Against the fake server the SW request carried the cookie with no `Origin` header and `Sec-Fetch-Site: none`; the tab request carried the cookie with `Sec-Fetch-Site: same-origin`.
- Task 2 (TDD): deterministic sanitiser (RED 7f7d4d0, GREEN c11a2d2).
- Task 3: live outcome recorded above.

## Deviations from Plan

**1. [Rule 3 - Blocking] e2e manifest also gets `scripting`.** The plan said e2e is unchanged, but the tab-fetch e2e cannot run without it. Production manifest unchanged (`pnpm verify:build` passes); e2e is never shipped.

**2. [Plan-checker (b)] Missing/closed Reddit tab is not `auth_required`.** `createTabTransport` throws `ConnectorError('network', 'no-reddit-tab')`; failed tab query/injection are also `network`. A new ErrorKind would ripple into status.ts, so the existing `network` kind is used. Covered by `tests/transport-tab.test.ts` and an e2e test asserting `errorKind: 'network'`. Not needed in production if `sw-fetch` is chosen.

**3. [Plan-checker (a)] Task 3 verification made non-vacuous.** Edited 02-05-PLAN.md: both `sw-logged-in.json` and `tab-logged-in.json` must exist unless the user explicitly states neither works. Run result: both exist, `git ls-files spike` empty: PASS.

**4. [Rule 2 - Missing critical] Probe hardening.** `userName` option (logged-out saved.json probe), username redacted from `finalPath`, `errorKind` reported, non-JSON bodies report only `htmlTitle`, walk capped at 15 pages, `staleAfter` validated against `t[13]_...`.

**5. Extra files.** `tests/transport-tab.test.ts`, `scripts/sanitize-reddit-fixture.d.mts` (types for the `.mjs`), fake server serves `/` and tolerates `/favicon.ico`.

**6. Commit ledger.** The sandbox blocked writing the per-plan HEAD ledger file; `plan_head_before` is the known base 0a8b17b (verified at start). `commits: 4` counts the task and plan-doc commits before this SUMMARY commit.

## Known Stubs

None.

## Threat Flags

None new. T-02-11: raw recordings stay in gitignored `spike/raw/`, untracked. T-02-12: tab transport is ISOLATED world, fixed GET, same allowlist, scripting only in spike/e2e builds. T-02-13: probe uses the GET-only Transport; fake-server write traps untouched.

## Verification

`pnpm check` (215 tests), `pnpm verify:build`, `pnpm build:e2e` + `playwright test e2e/spike-probe.spec.ts e2e/sync.spec.ts` (5 passed), `wxt build --mode spike` manifest check, `grep -rln 'fetch(' src` lists exactly `transport-fetch.ts` and `transport-tab.ts`, `git check-ignore spike/raw/x.json` exits 0.

## Self-Check: PASSED

Files verified present; commits 2b2340b, 7f7d4d0, c11a2d2, 002b78d exist on the branch.

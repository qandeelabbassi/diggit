# Phase 2 Live Reddit Spike: Outcome

Recorded 2026-11-01 from a logged-in and a logged-out Chrome on the user's own account, with the
02-05 probe (`diggitTestHooks.probeReddit`). Raw recordings stay in the gitignored `spike/raw/` of
the main checkout; nothing in this repo contains a real username, id, title, body or permalink.
Committed fixtures come from `scripts/sanitize-reddit-fixture.mjs`.

## Outcome table

| Transport | Case | Status | Content-Type | Redirect | Rate-limit headers |
|-----------|------|--------|--------------|----------|--------------------|
| sw-fetch | logged in, `/api/me.json` | 200 | `application/json` | none | none |
| sw-fetch | logged in, `saved.json` walk (3 pages: 100, 100, 71; ends with null `after`) | 200 | `application/json` | none | none (`retry-after` and `x-ratelimit-*` absent) |
| sw-fetch | end of list (request past the last page) | 200 | `application/json` | none | none; 0 children, `after` null |
| sw-fetch | stale cursor (fullname of an item just unsaved) | 200 | `application/json` | none | none; a full 100-item page comes back |
| sw-fetch | logged out, `me.json` and `saved.json` | 403 | `text/html` (about 190 KB SPA shell) | none | `retry-after` present; no `x-ratelimit-*` |
| tab-fetch | logged in (me, walk, end of list) | 200 | `application/json` | none | none |
| tab-fetch | logged out, `me.json` and `saved.json` | 403 | `text/html` | none | `retry-after` present |

Walk size was 271 saved items (269 posts, 2 comments), 3 requests.

## Assumptions

| # | Result | Evidence |
|---|--------|----------|
| A1 | Confirmed | Both transports return 200 JSON for me.json and saved.json when logged in. |
| A2 | Confirmed | The service-worker `fetch` with `credentials: 'include'` is authenticated (logged in 200, logged out 403). |
| A3 | Refuted, as expected | Logged out is HTTP 403 `text/html` on both endpoints, not `{}` with 200. The classifier already maps 403 to `auth_required`; no reliable block-page discriminator is visible, so the 3x-403 escalation to `platform_blocked` stays as designed. The 403 carries a `Retry-After` header; the classifier ignores it on 403 (tested). |
| A4 | Confirmed | Every field the schema requires (`name`, `title`, `selftext`, `subreddit`, `author`, `created_utc`, `permalink`, `over_18`; comments add `body`, `link_title`) was present on all 271 children. The `.default()`s stay as cheap insurance. Crossposts, galleries and videos (10, 11, 96 posts) parse as title-only posts. `[deleted]` authors occur (19 posts, 1 comment). No `[removed]` body and no NSFW item existed in the account, so those fixture children are synthetic. |
| A5 | Untested | The walk ended at 271 items, well under the assumed 1000, so the cap heuristic could not be checked. |
| A6 | Refuted | No `x-ratelimit-*` headers on any response. The code already treats them as optional; the engine paces by its own schedule. |
| A7 | Confirmed | The live account name satisfied `^[A-Za-z0-9_-]{3,20}$` (the allowlisted saved.json path accepted it). |
| A8 | Refuted | A stale cursor returns 200 with a full 100-item page rather than an empty page. Reddit may silently restart or ignore the cursor, so the engine must rely on id dedup. |

## Decision

`REDDIT_TRANSPORT = 'sw-fetch'` is the primary transport. Both transports work live, and sw-fetch
needs no open tab.

User-requested scope addition (relayed by the orchestrator): a one-shot tab-fetch fallback.
When an sw-fetch request fails with a 403 whose body is not JSON, a non-JSON 200, or a network
error, the same GET is retried once through an already-open `www.reddit.com` tab (`REDDIT_TAB_FALLBACK = true`
in `src/sync/registry.ts`). It never falls back on 429, 5xx, an abort or a JSON success, and never
creates, focuses or navigates a tab. If no Reddit tab is open, the original sw-fetch result is
surfaced unchanged. Logged out is 403 HTML on both transports, so it still classifies as
`auth_required`.

Production manifest change: `scripting` is added to `permissions` (it only works on a tab the
optional reddit.com host grant already covers). Still forbidden and asserted by
`scripts/assert-build.mjs`: `host_permissions`, `<all_urls>`, `cookies`, localhost. The reddit
host stays under `optional_host_permissions` only.

No UI copy was added or invented. No "Live Reddit transport unresolved" issue exists, because the
transport is resolved.

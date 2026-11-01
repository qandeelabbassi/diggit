# Phase 2 — Reddit Surface Coverage Matrix

Reddit's internal web JSON (cookie session), not a public API. Read-only product principle (SYNC-07): every write capability is OPT-OUT.

| Capability | Decision | Reason |
|---|---|---|
| Identity (current username): `GET /api/me.json` | INTEGRATE | Needed to build the saved-listing URL and show the account name (`u/{accountName}` in the Platforms sheet; account switch accumulates) (plans 02-02, 02-03, 02-09, 02-10) |
| Saved posts: `GET /user/{name}/saved.json` (t3 children) | INTEGRATE | CONN-03 (plans 02-02, 02-03, 02-12) |
| Saved comments: `GET /user/{name}/saved.json` (t1 children) | INTEGRATE | CONN-03 (plans 02-02, 02-03, 02-12) |
| Listing pagination: `after` cursor, `limit=100`, `raw_json=1` | INTEGRATE | CONN-06 resumable import; incremental stop-on-overlap (plans 02-01, 02-02, 02-03, 02-07, 02-09) |
| Rate-limit signals: `Retry-After`, `x-ratelimit-*` headers (optional) | INTEGRATE | SYNC-01 polite pace (plans 02-02, 02-08) |
| Unsave / save: `POST /api/unsave`, `/api/save` | OPT-OUT | read-only product principle (SYNC-07) |
| Vote: `POST /api/vote` | OPT-OUT | read-only product principle (SYNC-07) |
| Comment / reply / edit / delete | OPT-OUT | read-only product principle (SYNC-07); `POST /api/comment`, `/api/editusertext`, `/api/del` |
| Subscribe / follow / block / report / hide | OPT-OUT | read-only product principle (SYNC-07); `POST /api/subscribe`, `/api/block`, `/api/report`, `/api/hide` |
| Messages / chat / notifications: `/message/*`, chat | OPT-OUT | Not saved content; privacy scope |
| Upvoted / hidden / history listings: `/user/{name}/upvoted.json` etc. | OPT-OUT | Not part of "saved" (CONN-03 scope) |
| Comment threads, linked articles, media: `/comments/*`, `i.redd.it`, previews | OPT-OUT | Deep content indexing deferred (LATER-02); no remote thumbnails (CONTEXT) |
| Reddit data-export import: export file | OPT-OUT | Deferred idea (CONTEXT) |
| OAuth API (`oauth.reddit.com`): app registration | OPT-OUT | Needs a shipped secret; new API access reportedly closed (RESEARCH) |

Enforcement: GET-only `Transport` type, origin + path allowlist `REDDIT_PATHS`, transport unit test and fake-server write traps with request-log + saved-list assertion (02-03, reused by every sync spec), ESLint fetch ban outside the two transports and connector import boundary (02-09), live UAT saved-list check (02-13).

# Phase 2 — Reddit Surface Coverage Matrix

Reddit's internal web JSON (cookie session), not a public API. Read-only product principle (SYNC-07): every write capability is OPT-OUT.

| Capability | Endpoint / surface | Decision | Plan | Reason |
|---|---|---|---|---|
| Identity (current username) | `GET /api/me.json` | INTEGRATE | 02-02, 02-03, 02-09, 02-10 | Needed to build the saved-listing URL and show the account name (`u/{accountName}` in the Platforms sheet; account switch accumulates) |
| Saved posts | `GET /user/{name}/saved.json` (t3 children) | INTEGRATE | 02-02, 02-03, 02-12 | CONN-03 |
| Saved comments | `GET /user/{name}/saved.json` (t1 children) | INTEGRATE | 02-02, 02-03, 02-12 | CONN-03 |
| Listing pagination | `after` cursor, `limit=100`, `raw_json=1` | INTEGRATE | 02-01, 02-02, 02-03, 02-07, 02-09 | CONN-06 resumable import; incremental stop-on-overlap |
| Rate-limit signals | `Retry-After`, `x-ratelimit-*` headers (optional) | INTEGRATE | 02-02, 02-08 | SYNC-01 polite pace |
| Unsave / save | `POST /api/unsave`, `/api/save` | OPT-OUT | — | read-only product principle (SYNC-07) |
| Vote | `POST /api/vote` | OPT-OUT | — | read-only product principle (SYNC-07) |
| Comment / reply / edit / delete | `POST /api/comment`, `/api/editusertext`, `/api/del` | OPT-OUT | — | read-only product principle (SYNC-07) |
| Subscribe / follow / block / report / hide | `POST /api/subscribe`, `/api/block`, `/api/report`, `/api/hide` | OPT-OUT | — | read-only product principle (SYNC-07) |
| Messages / chat / notifications | `/message/*`, chat | OPT-OUT | — | Not saved content; privacy scope |
| Upvoted / hidden / history listings | `/user/{name}/upvoted.json` etc. | OPT-OUT | — | Not part of "saved" (CONN-03 scope) |
| Comment threads, linked articles, media | `/comments/*`, `i.redd.it`, previews | OPT-OUT | — | Deep content indexing deferred (LATER-02); no remote thumbnails (CONTEXT) |
| Reddit data-export import | export file | OPT-OUT | — | Deferred idea (CONTEXT) |
| OAuth API (`oauth.reddit.com`) | app registration | OPT-OUT | — | Needs a shipped secret; new API access reportedly closed (RESEARCH) |

Enforcement: GET-only `Transport` type, origin + path allowlist `REDDIT_PATHS`, transport unit test and fake-server write traps with request-log + saved-list assertion (02-03, reused by every sync spec), ESLint fetch ban outside the two transports and connector import boundary (02-09), live UAT saved-list check (02-13).

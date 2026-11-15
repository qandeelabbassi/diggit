# API Coverage — YouTube, X, LinkedIn (undocumented logged-in web surfaces)

> Full coverage by default. Opt-outs are explicit, reasoned decisions. Diggit is read-only against every platform (product principle), so every write capability is opted out.

| capability | decision | reason |
|---|---|---|
| youtube.watch_later.read | INTEGRATE | |
| youtube.liked.read | INTEGRATE | |
| youtube.browse_continuation (POST /youtubei/v1/browse, read-only) | INTEGRATE | |
| youtube.account_identity.read | INTEGRATE | |
| youtube.other_playlists.read | OPT-OUT | explicitly out of scope — CONN-04 covers Watch Later and Liked only |
| youtube.history_subscriptions.read | OPT-OUT | explicitly out of scope — not saved items |
| youtube.transcripts.read | OPT-OUT | explicitly out of scope — deep content deferred (CONTEXT domain) |
| youtube.thumbnails.load | OPT-OUT | not needed yet — URL stored, loading deferred to Phase 5 img-src decision |
| youtube.playlist.write (add/remove/like/unlike) | OPT-OUT | read-only product principle |
| x.bookmarks.read (passive capture of page responses) | INTEGRATE | |
| x.bookmarks.pagination (scroll the last loaded post into view so X's own page requests the next page; observe-only, includes the /i/history Bookmarks tab) | INTEGRATE | |
| x.twitter_com_host (optional host for twitter.com) | OPT-OUT | user decision 2026-11-12 — x.com only; logged out on x.com is the normal "Log in to X" state; build check rejects any twitter.com host |
| x.account_identity.read | INTEGRATE | |
| x.bookmark_folders.read | OPT-OUT | not needed yet — CONN-02 is the bookmarks list; folders not in requirements |
| x.likes_timeline.read | OPT-OUT | explicitly out of scope — not in requirements |
| x.media.load | OPT-OUT | not needed yet — text indexing only; remote media deferred to Phase 5 |
| x.bookmarks.write (add/remove) | OPT-OUT | read-only product principle |
| x.direct_graphql_requests | OPT-OUT | locked decision — never forge client signals or hard-code query ids; observe the page's own requests only |
| linkedin.saved_posts.read (passive capture or DOM cards) | INTEGRATE | |
| linkedin.saved_posts.show_more_click (clicks only the "Show more results" button, bounded and paced) | INTEGRATE | |
| linkedin.voyager_messaging.read | OPT-OUT | not saved content — the hook ignores voyagerMessaging responses (04-11c) |
| linkedin.account_identity.read | INTEGRATE | |
| linkedin.saved_articles_jobs_events.read | OPT-OUT | explicitly out of scope — CONN-05 is saved posts; other kinds skipped and counted |
| linkedin.background_sync | OPT-OUT | locked decision — manual only (Connect, Sync now); deferred idea |
| linkedin.saved_posts.write (unsave) | OPT-OUT | read-only product principle |

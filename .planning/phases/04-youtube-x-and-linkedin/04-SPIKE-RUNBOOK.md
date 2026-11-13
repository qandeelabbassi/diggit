# Phase 4 live spikes: runbook (S1 YouTube, S2 X, S3 LinkedIn)

You run these three spikes in your own Chrome, on your real accounts. Each is optional and none can block the phase: a spike you skip or that fails becomes an open issue that 04-11 records. This is the same shape as the Phase 2 Reddit spike (`02-SPIKE.md`): a spike build with a probe, structure-only reports, raw recordings kept in the gitignored `spike/raw/` directory.

Everything here is read-only. Diggit never writes to YouTube, X or LinkedIn: the YouTube probe makes the same page-origin list GETs and the one allow-listed continuation POST the connector makes (a read; it fetches the next page of a list), and the X and LinkedIn probes only observe the requests the page makes for itself and scroll the page the way you would.

## Before you start

1. Build the spike build from the main checkout (not a worktree), so it lands at a stable path:

   ```
   cd /Users/qandeelabbassi/Programming/Projects/Claude/diggit
   pnpm exec wxt build --mode spike
   ```

   The unpacked extension is `/Users/qandeelabbassi/Programming/Projects/Claude/diggit/.output/chrome-mv3-spike`. It holds `youtube.com`, `x.com` and `linkedin.com` access up front (a spike-only manifest; the shipped build asks at connect time), so nothing prompts.

2. In your own Chrome open `chrome://extensions`, switch on Developer mode, click **Load unpacked** and pick that folder. If a Diggit from an earlier spike is loaded, remove it first so only one is running.

3. On the Diggit card click the blue **service worker** link. A DevTools window opens on the service worker. Everything below is typed into **that Console**. Keep it open while a probe runs (it also keeps the worker alive).

4. Be logged in to the platform you are about to test, in that same Chrome profile.

5. Write down, for each list you will touch, how many items it shows right now: YouTube Watch Later and Liked (the video counts under each title), your X bookmarks (scroll to the end and count, or just note the newest and oldest item), your LinkedIn saved posts (the count in the page header). You will compare after.

6. Confirm the raw directory is ignored (the executor already did, `git check-ignore spike/raw/x.json` prints `.gitignore:9:spike/raw/`). Recordings are saved there and nowhere else. Never commit anything under `spike/raw/`.

## Saving a recording

Every probe stores its raw responses in a bundle in extension storage. To save one, in the same Console run, for example for YouTube:

```
copy(JSON.stringify(await diggitTestHooks.spikeBundle('youtube')))
```

then in a terminal in the repo:

```
mkdir -p spike/raw
pbpaste > spike/raw/youtube.json
```

(`'x'` and `'linkedin'` the same way: `spike/raw/x.json`, `spike/raw/linkedin.json`.) These files hold your real data. 04-11 turns them into committed fixtures with `node scripts/sanitize-fixture.mjs --platform youtube spike/raw/youtube.json tests/fixtures/youtube`, which replaces every name, handle, id, token and post text and refuses to write if anything survives.

Do not paste raw recordings into chat. The **reports** the probes return (booleans, counts, status codes and key names) are safe to paste.

## S1: YouTube

Needs: logged in to YouTube, ideally with at least a few videos in Watch Later and in Liked (the more the better: the continuation needs a list longer than the first page, about 100 videos, to be exercised; with a shorter list the probe will say "no continuation token on the first page" and A3 stays unconfirmed).

1. In the service worker Console run:

   ```
   await diggitTestHooks.probeYouTube()
   ```

   It opens one inactive Diggit tab on youtube.com for a few seconds, reads Watch Later and Liked (`/playlist?list=WL` and `LL`), and for each list makes one continuation request. It pauses 3 seconds between requests.

2. Read the returned report and write down:

   - **A2** (`a2`): `sapisidReadable` and `secure3papisidReadable` (true or false: could the page read the session cookie). Also `tabStayedOnOrigin` and `consentRedirect` (did a cookie-consent page take the tab over?).
   - **A3** (`a3`): per list, `accepted`, or the status code, or `blocked: ...`. This is what decides whether the YouTube POST stays in the product (04-11).
   - `lists.wl.first` and `lists.ll.first`: `status`, `entryCount`, `entryKinds` (which of `playlistVideoRenderer` / `lockupViewModel` YouTube served today), `hasContinuation`, `loggedIn`.
   - Anything with an `error` key.

3. Logged-out signal: only if you are happy to: sign out of YouTube in a second window, run `await diggitTestHooks.probeYouTube()` again and note `lists.wl.first.status`, `redirected` and `finalHost` (it should be an `auth_required`-looking redirect to accounts.google.com, or `loggedIn: false`). Sign back in. Skip this if you prefer.

4. Save the recording: `copy(JSON.stringify(await diggitTestHooks.spikeBundle('youtube')))` then `pbpaste > spike/raw/youtube.json` (run the signed-in probe last, or save before the logged-out run, since a probe replaces the stored bundle).

5. Check Watch Later and Liked: the same videos as before, nothing added or removed.

## S2: X

Needs: logged in to x.com with some bookmarks (the more the better: 20 or more shows pagination).

The probe tests four capture modes in turn (each opens its own tab or window, waits, and closes it) and fills the table 04-11 needs. It takes about 3 to 5 minutes.

1. In the Console run:

   ```
   await diggitTestHooks.probeX()
   ```

   A background tab, then a small unfocused window, will open on x.com/i/bookmarks and close again. Do not click in them and do not start an X sync from the Diggit page meanwhile.

2. Fill this table from `table[]` in the returned report (one row per `mode`):

   | Mode | pageState (`visibility`, `hasFocus`) | First response seen (`firstResponseSeen`, `firstResponseMs`) | Paginates (`paginates`; look at `steps[].grew`) |
   |------|-----|-----|-----|
   | `hidden-first` (inactive tab, no scrolling) | | | not applicable (null) |
   | `hidden-scroll` (inactive tab, plain scroll) | | | |
   | `hidden-scroll-synthetic` (inactive tab, scroll plus a scroll event) | | | |
   | `visible-scroll` (unfocused window, plain scroll) | | | |

   A page in an inactive tab reports `visibility: "hidden"`; that is expected and is the point of the first three rows.

3. Also write down, from the same report:

   - End-of-list signal: in the mode that paginated, what the last `steps[]` entries and the last `responses[]` entries look like when you reach the end (`tweetResults` falling to 0, a `cursorTypes` list without `Bottom`, a repeated cursor). If your list is longer than 5 steps, run `await diggitTestHooks.probeX({ modes: ['visible-scroll'], scrollSteps: 40 })` once to reach the end.
   - Account handle: `account.readable` (true means the side-nav account switcher showed your @handle to `xAccountExtract`, the `SideNav_AccountSwitcher_Button` selector). If false, say so.
   - Empty bookmarks: only if you have an account with no bookmarks, the shape of the `responses[]` entry (`tweetResults: 0`). Skip otherwise.
   - Any `error`, `loggedOut: true`, or a `403`/`429` `status` in a response.

4. Save the recording: `copy(JSON.stringify(await diggitTestHooks.spikeBundle('x')))` then `pbpaste > spike/raw/x.json`.

5. Check your bookmarks: same list as before.

## S3: LinkedIn (only if you accept the account-risk notice)

LinkedIn restricts accounts that run automation. This probe opens one window and scrolls a few steps, once, the way a person would, and it is not a background sync. Only run it if you accept that, on an account you are comfortable testing with. Otherwise type "skip S3": nothing else depends on it.

Needs: logged in to linkedin.com with some saved posts.

1. In the Console run:

   ```
   await diggitTestHooks.probeLinkedIn()
   ```

   A small unfocused window opens on `linkedin.com/my-items/saved-posts/`, reads for about a minute, and closes. Do not click in it.

2. Write down from the report:

   - `row.firstResponseSeen`, `row.paginates`, `row.steps[]` (look at `grew`, `cards`, `endMarker`, `emptyState`): did scrolling load more cards? If `paginates` is false and the page clearly has more posts, re-run with a scroll event: `await diggitTestHooks.probeLinkedIn({ scroll: 'synthetic' })` and say which one worked (the scroll trigger).
   - `row.responses[]`: did the voyager JSON requests arrive (`path`, `elementCount`, `types`)? This decides JSON versus cards as the source.
   - `row.steps[].cards` against the posts you can see: did the card reader (`domExtract`) find your cards? If `cards` is 0 for every step, run `await diggitTestHooks.probeLinkedInDiagnostics()` and report its `counts` and `firstCard` (selector counts and attribute names, no text); that tells 04-11 which selectors to use.
   - `row.account.readable`: whether the global nav "Me" menu showed your name to `linkedinAccountExtract`.
   - `firstCardUrnDate`: the date the first card's URN decodes to. Compare it with the date LinkedIn shows for that same post (the first one in the list) and write both: the URN date should match the post's real date. If it does not, say by how much.
   - End-of-list and empty-state: whether `endMarker` or `emptyState` ever became true (`steps[]`).
   - `row.loggedOut`, or a challenge or checkpoint page in the window: say so, and stop.

3. Save the recording: `copy(JSON.stringify(await diggitTestHooks.spikeBundle('linkedin')))` then `pbpaste > spike/raw/linkedin.json`.

4. Check your saved posts: same list as before (nothing unsaved or added).

## What to report back

One line per platform, then the details above if you can:

```
S1 YouTube: works | works with changes | could not run (reason). A2: sapisid readable yes/no. A3: accepted | status N | blocked X.
S2 X: works | works with changes | could not run (reason). Mode table filled in above. Handle read yes/no.
S3 LinkedIn: works | works with changes | could not run (reason) | skipped. Source: json | cards. URN date matches yes/no.
Saved lists unchanged before and after: yes/no per platform.
```

"works with changes" means it ran but something needs adjusting in 04-11 (a selector, a header, a different scroll trigger); say what. "skip S3" or "skip all" is a valid answer.

## Afterwards

Close the DevTools window. You can remove the spike build from `chrome://extensions` (Remove). The `spike/raw/` files are yours; 04-11 sanitises copies into `tests/fixtures/` and never reads them again, so delete them whenever you like.

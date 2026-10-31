# States and First Run

What the full page shows with no data, while loading, when nothing matches, and once loaded, plus the motion used in those states.

## Design Decisions

- **First run: centred message** (sketch 003, variant A). Below a **disabled** search box (opacity .6, placeholder "Load a library to search"), centred, with 64px vertical padding:
  - The pickaxe mark in the accent colour, which strikes once on appearance (see `brand-mark.md`).
  - Heading (600, 16px): **"Nothing saved here yet"**
  - One sentence (14px / 1.5, `muted-foreground`, max 52ch): "Try Diggit with a sample library of posts, threads and videos from X, Reddit, YouTube and LinkedIn, then search it like your own saves."
  - Primary button: **"Load sample library"**
  - Fine print (12px): "40 made-up posts. Stored only on this device. Turn off Demo library to remove them."
  - Picked over a ghost preview (faded skeleton rows behind a card: busier, and it implies data that isn't there) and an inline list of sample contents per platform (more informative, but heavier than a first screen needs).
- **Loading**: the search placeholder changes to "Loading sample library…" and the status line to "Adding 40 sample items". The list shows **5 skeleton rows with exactly the 128px row anatomy** (meta bars, a title bar, two snippet bars, a thumbnail block on some rows), so nothing shifts when results arrive. The pulse animation is opacity 1 → .5 at 1.2s. The pickaxe swing loop is used where a standalone loading panel is needed.
- **Loaded**: results replace the skeletons in place, the search box is enabled and focused, a toast says "Sample library loaded", and the Demo library switch in the header turns on.
- **No match**: centred, with a heading of `Nothing matches "<query>"`, the hint "Try fewer words, or a word you remember from the post itself rather than its title.", and a ghost **"Clear search"** button that clears and refocuses. The pickaxe strikes once with a spark in `muted-foreground`, not the accent.
- **Demo library switch**: turning it off removes the sample (toast "Sample library removed") and returns to first run.
- **Motion budget**: only the empty, loading and no-match states animate. Results, typing and row selection never animate beyond a .15s background transition. `prefers-reduced-motion` turns all transitions and animations off.

## CSS Patterns

```css
.msg { text-align: center; padding: 64px 24px; }
.msg h2 { font-size: 16px; font-weight: 600; margin: 0 0 8px; }
.msg p { font-size: 14px; line-height: 1.5; color: var(--muted-foreground); margin: 0 auto 16px; max-width: 52ch; }
.msg .fine { font-size: 12px; margin: 12px 0 0; }

.search input:disabled { opacity: .6; cursor: not-allowed; }
.status { min-height: 36px; } /* reserve the line so the list doesn't move between states */

.skel { background: var(--muted); border-radius: 4px; height: 12px; animation: pulse 1.2s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .5; } }

@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
```

In the build, use shadcn `Skeleton` inside the same row component as real results (one component, `loading` prop), `Button` (default and `outline`/`ghost`), `Switch`, and `Sonner` for the toast. Use `Empty` if the shadcn version in use ships it.

## HTML Structures

```html
<!-- First run -->
<div class="msg">
  <!-- pickaxe mark, accent, strike once -->
  <h2>Nothing saved here yet</h2>
  <p>Try Diggit with a sample library of posts, threads and videos from X, Reddit, YouTube and LinkedIn, then search it like your own saves.</p>
  <button class="btn-primary">Load sample library</button>
  <p class="fine">40 made-up posts. Stored only on this device. Turn off Demo library to remove them.</p>
</div>

<!-- Skeleton row: same box as a real row -->
<div class="row skeleton" aria-hidden="true">
  <div class="meta"><div class="skel" style="width:64px"></div><div class="skel" style="width:120px"></div><div class="skel" style="width:96px;margin-left:auto"></div></div>
  <div class="body has-thumb">
    <div><div class="skel" style="width:70%;height:14px"></div><div class="skel" style="width:95%;margin-top:10px"></div><div class="skel" style="width:80%;margin-top:8px"></div></div>
    <div class="skel" style="width:112px;height:63px;border-radius:6px"></div>
  </div>
</div>
```

## What to Avoid

- Ghost or faded fake rows behind the empty message: they read as broken data.
- Listing the sample contents on the first screen: too much to read before the one action.
- Skeletons whose shape differs from real rows: the layout jumps on load.
- Spinners, or animating result rows as they appear.
- Hiding the search box on first run. It stays visible but disabled so the page's purpose is obvious.

## Origin
Synthesized from sketch 003 (winner A) and the state motion in sketch 004.
Source files: `sources/003-empty-and-first-run/`, `sources/004-pickaxe-mark-and-motion/`

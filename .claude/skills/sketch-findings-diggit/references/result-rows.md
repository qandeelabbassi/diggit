# Result Rows

Anatomy, density and media slot of one search result. The list is virtualised for 10k+ items, so every row has the same fixed height.

## Design Decisions

- **Standard density: 128px fixed row** (sketch 002, variant B). Picked over Compact 72px (one line, so highlighted words were often cut off and title-less X/LinkedIn posts were hard to tell apart) and Roomy 168px (too few results on screen for a keyboard tool).
- **Anatomy, in this order**:
  1. **Meta line, full row width**: a platform badge (text pill: `X`, `Reddit`, `YouTube`, `LinkedIn`; no logos or brand colours), the author, the context (subreddit, channel and so on, hidden when it equals the author), then the date right-aligned (`Saved 3 days ago` / `Posted Mar 2025`). 12px `muted-foreground`; each part ellipsises, the badge and date never shrink.
  2. **Body**, 8px below: the title (600, 14px, 4px bottom margin) when the item has one, then the **snippet clamped to 2 lines** (14px / 1.5, `muted-foreground`). Items with no title (X, LinkedIn) just show the snippet. Both title and snippet carry `<mark>` highlights.
  3. **Media slot (optional)**: a fixed **112×63 (16:9)** thumbnail on the right of the body only (not the meta line), with radius 6px and a 1px border. Videos get a centred 26px translucent play disc and a duration chip at the bottom right. Image posts get just the image.
- **Alignment rule (the reason A+ beat A)**: because the meta line spans the full width, dates stay right-aligned on every row, whether or not it has a thumbnail. Left edges and row height are identical with or without media.
- **Row states**: radius 8px, padding 16px. Hover and keyboard selection both use a `muted` background; there is no left accent bar. The selected row is scrolled into view with `block: 'nearest'`. Clicking or pressing Enter opens the original URL in a new tab.
- **Narrow (<560px container)**: the thumbnail shrinks to 72×54 and the padding to 16px.

## CSS Patterns

```css
.row { display: block; height: 128px; padding: 16px; border-radius: 8px; overflow: hidden;
       cursor: pointer; transition: background .15s; }
.row:hover, .row.sel { background: var(--muted); }

.meta { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--muted-foreground);
        white-space: nowrap; min-width: 0; }
.meta > span { overflow: hidden; text-overflow: ellipsis; }
.badge { border: 1px solid var(--border); border-radius: 999px; padding: 1px 8px; font-weight: 600;
         color: var(--foreground); flex: none; }
.meta .date { margin-left: auto; flex: none; }

.body { display: grid; grid-template-columns: 1fr; gap: 16px; align-items: start; margin-top: 8px; }
.body.has-thumb { grid-template-columns: 1fr 112px; }
.body > div { min-width: 0; }
.title { font-weight: 600; font-size: 14px; margin-bottom: 4px; }
.snip { font-size: 14px; line-height: 1.5; color: var(--muted-foreground);
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }

.thumb { width: 112px; height: 63px; border-radius: 6px; position: relative; overflow: hidden;
         border: 1px solid var(--border); }
.thumb .play { position: absolute; inset: 0; margin: auto; width: 26px; height: 26px; border-radius: 50%;
               background: rgba(0,0,0,.55); display: grid; place-items: center; }
.thumb .dur { position: absolute; right: 4px; bottom: 4px; font-size: 10px; font-weight: 600; color: #fff;
              background: rgba(0,0,0,.7); padding: 0 4px; border-radius: 3px; line-height: 15px; }

@container (max-width: 560px) { .body.has-thumb { grid-template-columns: 1fr 72px; } .thumb { width: 72px; height: 54px; } }
```

In the build: `Badge variant="outline"` for the platform pill and `line-clamp-2` for the snippet. 128px = `h-32`, 112px = `w-28`, 63px is not on the 4px scale, so use `aspect-video w-28` for the thumbnail. Put the media overlay's `rgba(0,0,0,…)` values in tokens (e.g. `--media-scrim`) rather than inline. Remote thumbnails must not break the COEP rule (none is set) and should lazy-load.

## HTML Structures

```html
<div class="row" role="option" aria-selected="true">
  <div class="meta">
    <span class="badge">YouTube</span>
    <span>Ali Abdaal</span>
    <span>Productivity channel</span>
    <span class="date">Saved 2 weeks ago</span>
  </div>
  <div class="body has-thumb">
    <div>
      <div class="title">How I'd set <mark>pricing</mark> for an <mark>agency</mark></div>
      <div class="snip">…two-line snippet with <mark>matches</mark>…</div>
    </div>
    <div class="thumb" role="img" aria-label="Video thumbnail"><span class="play"></span><span class="dur">12:04</span></div>
  </div>
</div>
```

## What to Avoid

- Variable row heights (thumbnails or long titles growing the row): this breaks virtualisation and makes the list jump.
- Putting the thumbnail beside the whole row, meta line included: dates then stop lining up between rows with and without media.
- One-line rows: highlighted matches fall off the end, and title-less posts become indistinguishable.
- Brand logos or brand colours on platform badges.
- A coloured left border for selection: rejected in favour of the quieter `muted` fill.

## Origin
Synthesized from sketches 001 (A+ media slot) and 002 (winner B, Standard 128px).
Source files: `sources/001-full-page-direction/`, `sources/002-result-row-density/` (`data.js` holds the sample items and the `hl`/`snippet`/`thumb` helpers).

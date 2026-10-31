# Visual Foundation

Page layout, palette, typography, search field, match highlighting and theme switching. Every screen (full page, popup, palette, settings) inherits these.

## Design Decisions

- **Direction: shadcn baseline (sketch 001, variant A/A+).** Neutral shadcn greys, one indigo accent, Inter. Picked over "Ledger" (IBM Plex, stone greys, deep green, highlighter-yellow marks, wide left-aligned log) and "Split pane" (Geist, slate, teal, Raycast-style list + preview pane + hint bar). The baseline is the least work to build on shadcn and reads cleanly; Diggit's identity comes from the pickaxe mark and the highlighted matches rather than an unusual palette.
- **Layout: a single centred column, max-width 768px**, 24px side padding (16px below a 560px container width). There is no sidebar and no preview pane.
- **Header: 64px tall**, with a bottom border. "Diggit" wordmark (600, 16px) on the left. Controls on the right: the Demo library switch and a Light / Dark / System segmented control. The segmented control hides below 560px.
- **Search field: 48px tall**, radius 8px, 1px border, 16px text, a search icon at the left (inset 16px) and a `/` kbd hint at the right. On focus, the border turns `primary` with a 3px `highlight` ring. Placeholder: "Search your saved posts, threads and videos". The field is always focused when there are results.
- **Status line** under the search: 12px `muted-foreground`, e.g. `6 results for "pricing agencies"`, `40 saved items, newest first`.
- **Match highlight**: `<mark>` uses a soft accent tint (`--highlight`, indigo at 14% light / 28% dark), keeps `foreground` text colour, radius 3px, 0 1px padding. The tint was picked over yellow highlighter (too loud next to the indigo) and over tint plus underline.
- **Keyboard**: `/` focuses search, ↑/↓ move the selection, Enter opens the original in a new tab, Esc clears the query (or blurs if empty). Search updates on every keystroke and tolerates typos ("pricng").
- **Focus**: `:focus-visible` gets a 2px `primary` outline, offset 2px.
- **Theme**: light, dark and system, driven by a `data-theme` attribute (in the build: shadcn's `.dark` class).

## Tokens (map 1:1 to shadcn; see `sources/themes/default.css`)

| Token | Light | Dark | Note |
|---|---|---|---|
| background | #ffffff | #0a0a0a | |
| card | #ffffff | #171717 | |
| foreground | #0a0a0a | #fafafa | |
| muted | #f4f4f5 | #232323 | also row hover / selected |
| muted-foreground | **#525252** | #a3a3a3 | darkened from shadcn's #737373 for contrast on `muted` |
| border | #e5e5e5 | #262626 | |
| primary | #4f46e5 | #818cf8 | indigo |
| primary-foreground | #ffffff | #0a0a0a | |
| **highlight** (new) | rgba(79,70,229,.14) | rgba(129,140,248,.28) | `<mark>` background and the focus ring |

Type scale: 12 / 14 / 16 / 18 / 24px. Weights 400 and 600 only. Radius: 4 / 6 / 8px (8px for inputs, buttons and rows). Spacing is on a 4px grid. In the build, Inter comes from `@fontsource-variable/inter` (the sketches use Google Fonts only for convenience).

## CSS Patterns

```css
.wrap { max-width: 768px; margin: 0 auto; padding: 0 24px 64px; }
header { height: 64px; display: flex; align-items: center; justify-content: space-between; gap: 16px;
         border-bottom: 1px solid var(--border); padding: 0 24px; }

.search { position: relative; margin: 24px 0 8px; }
.search svg { position: absolute; left: 16px; top: 15px; color: var(--muted-foreground); }
.search input { width: 100%; height: 48px; border: 1px solid var(--border); border-radius: 8px;
                padding: 0 56px 0 44px; font-size: 16px; background: var(--card); outline: none;
                transition: border-color .15s, box-shadow .15s; }
.search input:focus { border-color: var(--primary); box-shadow: 0 0 0 3px var(--highlight); }
.search kbd { position: absolute; right: 14px; top: 15px; }

kbd { font-size: 11px; border: 1px solid var(--border); border-bottom-width: 2px; border-radius: 4px;
      padding: 0 5px; color: var(--muted-foreground); background: var(--card); }
mark { background: var(--highlight); color: var(--foreground); border-radius: 3px; padding: 0 1px; }
.status { font-size: 12px; color: var(--muted-foreground); padding: 8px 0 12px; }

/* Segmented theme control */
.seg { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; padding: 2px; gap: 2px; }
.seg button { font-size: 13px; padding: 4px 8px; border-radius: 6px; color: var(--muted-foreground); }
.seg button[aria-pressed="true"] { background: var(--muted); color: var(--foreground); }
```

For the build, use shadcn `Input` (wrapped with icon and kbd), `ToggleGroup` for the theme control, `Switch` for Demo library, and `Kbd` if available. The `highlight` token is added in `style.css` as `--highlight` and exposed via `@theme inline { --color-highlight: var(--highlight); }`, so it can be used as `bg-highlight` and `ring-highlight`. The 768px column is `max-w-3xl`. No arbitrary values (the lint gate rejects `w-[317px]`-style classes).

## HTML Structures

```html
<header>
  <div class="brand"><!-- pickaxe mark --> Diggit</div>
  <div class="controls">
    <button role="switch" aria-checked="false">Demo library</button>
    <div role="group" aria-label="Theme"><button aria-pressed="true">Light</button>…</div>
  </div>
</header>
<main class="wrap">
  <div class="search">
    <svg …/>
    <label class="sr-only" for="q">Search saved items</label>
    <input id="q" autocomplete="off" placeholder="Search your saved posts, threads and videos">
    <kbd>/</kbd>
  </div>
  <div class="status" aria-live="polite">6 results for "pricing agencies"</div>
  <div role="listbox" aria-label="Results">…rows…</div>
</main>
```

The highlight helper splits text on word boundaries and wraps each token that matched the query (including fuzzy and stemmed matches) in `<mark>`. Snippets start about 40 characters before the first match when that match would otherwise be clipped, with a leading `…`. See `hl()` and `snippet()` in `sources/002-result-row-density/data.js`.

## What to Avoid

- Off-system palettes or fonts (Plex/stone/green, Geist/slate/teal). They were tried and rejected, and they break the shadcn-only rule.
- Yellow highlighter `<mark>`: too loud next to the indigo accent.
- A wide left-aligned "ledger" layout with a separate date column: it wastes width and pushes the snippet away from the eye.
- A split pane with a preview: it halves the list width so snippets clip, and it doesn't survive the popup or phone widths.
- Shadcn's default `muted-foreground` (#737373) on `muted` hover backgrounds: contrast is too low. Use #525252.

## Origin
Synthesized from sketch 001 (winner A+).
Source files: `sources/001-full-page-direction/`, `sources/themes/default.css`

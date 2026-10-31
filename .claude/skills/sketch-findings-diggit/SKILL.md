---
name: sketch-findings-diggit
description: Validated design decisions, CSS patterns, and visual direction from Diggit's sketch experiments (full-page layout, palette and tokens, result rows, empty/loading/no-match states, pickaxe logo and motion). Auto-loaded during UI implementation on diggit.
---

<context>
## Project: diggit

Diggit is a fast power tool, not a feed. The full page is built around one search field: you type a half-remembered phrase and recognise the right saved item in the first few results. Dense, keyboard-first, many results on screen, minimal decoration, one accent colour. The interaction model borrows from Raycast (always-focused search, results update per keystroke, visible keyboard hints). The result rows borrow from GitHub code search (source context plus a snippet with matched words highlighted).

Reference points: Raycast (search and keyboard hints), GitHub code search (rows with context and highlighted matches), Linear (restraint: mostly greys, one accent). Not Superhuman: one line per item is too little for a highlighted snippet.

Hard constraints: shadcn/ui (Base UI) + Tailwind 4 tokens only, with no arbitrary values. Fonts are bundled locally via `@fontsource-variable/*`. Platform badges are text only, with no brand logos or brand colours.

Sketch sessions wrapped: 2026-10-31
</context>

<design_direction>
## Overall Direction

- **Palette**: the neutral shadcn greys plus one indigo `primary` (#4f46e5 light / #818cf8 dark). `muted-foreground` is darkened to #525252 for contrast. One new token, `highlight` (indigo at 14% / 28%), is used for `<mark>` and the focus ring.
- **Type**: Inter, weights 400 and 600, sizes 12 / 14 / 16 / 18 / 24px.
- **Layout**: a 768px centred column under a 64px header. A 48px search field with a `/` hint, then a 12px status line, then the result list.
- **Rows**: fixed 128px, for virtualisation. A full-width meta line (platform badge, author, context, right-aligned date), then the title and a 2-line highlighted snippet, with an optional fixed 112×63 thumbnail on the right.
- **States**: a centred first-run message with "Load sample library" under a disabled search box, skeleton rows that match the real row shape, and a no-match message with "Clear search".
- **Brand**: a thin solid-blade pickaxe with a strike spark. It swings while loading and strikes once on first run and on no match. Nothing else animates, and reduce-motion turns all of it off.
- **Keyboard**: `/` focuses search, ↑/↓ move, Enter opens the original in a new tab, Esc clears.
</design_direction>

<findings_index>
## Design Areas

| Area | Reference | Key Decision |
|------|-----------|--------------|
| Visual foundation | references/visual-foundation.md | shadcn baseline: centred 768px column, neutral greys, Inter, indigo accent, soft-tint `<mark>` |
| Result rows | references/result-rows.md | Fixed 128px rows: full-width meta line, title + 2-line snippet, fixed 112×63 media slot |
| States and first run | references/states-and-first-run.md | Centred "Nothing saved here yet" + Load sample library; skeletons shaped like real rows |
| Brand mark | references/brand-mark.md | Thin solid-blade pickaxe + spark; motion only in empty, loading and no-match |

## Theme

The winning theme file is at `sources/themes/default.css`. Its colour names map 1:1 to shadcn tokens, so copy them into `style.css` (`:root` and `.dark`) and add `--highlight`.

## Source Files

The original sketch HTML (all variants, with the winner marked ★) is preserved in `sources/NNN-name/index.html`. Open it in a browser to see it. `data.js` holds the 40 sample items and the highlight/snippet/thumbnail helpers.
</findings_index>

<metadata>
## Processed Sketches

- 001-full-page-direction
- 002-result-row-density
- 003-empty-and-first-run
- 004-pickaxe-mark-and-motion
</metadata>

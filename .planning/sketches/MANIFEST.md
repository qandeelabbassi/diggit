# Sketch Manifest

## Design Direction
Diggit is a fast power tool, not a feed. The full page is built around one search field: you type a half-remembered phrase and recognise the right saved item in the first few results. Dense, keyboard-first, many results on screen, minimal decoration, one accent colour. The interaction model borrows from Raycast (always-focused search, results update per keystroke, visible keyboard hints) and the result rows borrow from GitHub code search (source context plus a snippet with matched words highlighted). Identity has to come from Diggit's own type and colour choices, not from copying the dark single-accent look of those tools.

## Reference Points
- Raycast: search experience, keyboard hints
- GitHub code search: result rows with context and highlighted matches
- Linear: restraint (mostly greys, one accent)
- Not Superhuman: one line per item is too little for a highlighted snippet

## Constraints carried into every sketch
- Must be buildable with shadcn/ui (Base UI) + Tailwind 4 tokens only: every colour below maps to a shadcn token (`background`, `card`, `foreground`, `muted-foreground`, `border`, `primary`, plus one `highlight` token for `<mark>`)
- Fonts must be bundleable locally (`@fontsource-variable/*`); the sketch loads them from Google Fonts only for convenience
- Platform badges are text, no brand logos or brand colours

## Sketches

| # | Name | Design Question | Winner | Tags |
|---|------|----------------|--------|------|
| 001 | full-page-direction | What overall look should Diggit's full page have? | A+ (shadcn baseline with thumbnails) | layout, palette, typography, search |
| 002 | result-row-density | How dense should a result row be? | B (Standard, 128px: title + 2-line snippet, 112x63 thumbnail) | rows, density |
| 003 | empty-and-first-run | What do you see before there's any data? | A (Centred message: heading, one sentence, Load sample library button, fine print) | states, onboarding |
| 004 | pickaxe-mark-and-motion | Which pickaxe mark is the logo, and how does it move in states? | C (thin solid blade pickaxe with strike spark; swing loop on loading, single strike on first run and no match) | brand, logo, motion |

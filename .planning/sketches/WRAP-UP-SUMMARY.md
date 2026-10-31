# Sketch Wrap-Up Summary

**Date:** 2026-10-31
**Sketches processed:** 4
**Design areas:** Visual foundation, Result rows, States and first run, Brand mark
**Skill output:** `./.claude/skills/sketch-findings-diggit/`

## Included Sketches
| # | Name | Winner | Design Area |
|---|------|--------|-------------|
| 001 | full-page-direction | A+ (shadcn baseline with thumbnails) | Visual foundation, Result rows (media slot) |
| 002 | result-row-density | B (Standard, 128px) | Result rows |
| 003 | empty-and-first-run | A (Centred message) | States and first run |
| 004 | pickaxe-mark-and-motion | C (Pickaxe and spark) | Brand mark, States and first run (motion) |

## Excluded Sketches
| # | Name | Reason |
|---|------|--------|
| — | — | None excluded |

## Design Direction
Diggit is a dense, keyboard-first search tool built on a plain shadcn baseline: neutral greys, Inter and a single indigo accent in a centred 768px column. Its identity comes from the pickaxe mark and the soft-indigo highlighted matches, not from an unusual palette. Everything maps to shadcn tokens plus one new `highlight` token.

## Key Decisions
- **Layout**: a 64px header (wordmark, Demo library switch, Light/Dark/System), then a 48px search field with a `/` hint, then a 12px status line, then a virtualised list of fixed 128px rows.
- **Palette**: shadcn neutrals, `primary` #4f46e5 / #818cf8, `muted-foreground` darkened to #525252, and a new `highlight` token rgba(79,70,229,.14) / rgba(129,140,248,.28).
- **Typography**: Inter (bundled), weights 400/600, sizes 12/14/16/18/24px.
- **Rows**: a full-width meta line (text platform badge, author, context, right-aligned date), the title and a 2-line clamped snippet with `<mark>`, and an optional fixed 112×63 thumbnail (72×54 when narrow). Hover and selection use a `muted` fill.
- **States**: a centred first-run message under a disabled search box; 5 skeleton rows with the real row anatomy; a no-match message with "Clear search"; a toast on load and remove.
- **Brand**: a thin solid-blade pickaxe with a 3-chip spark. Swing loop while loading, one strike on first run, one strike with spark on no match. No motion on results or typing, and reduced-motion is respected.
- **Interaction**: `/` focuses search, ↑/↓ move, Enter opens the original in a new tab, Esc clears. Results update per keystroke with typo tolerance.

---
sketch: 001
name: full-page-direction
question: "What overall look should Diggit's full page have?"
winner: "A+"
tags: [layout, palette, typography, search]
---

# Sketch 001: Full Page Direction

## Design Question
Which visual direction should Diggit's full page take? The direction covers layout, type, colour and how matched words are highlighted. Every later screen (popup, palette, settings) inherits it.

## How to View
open .planning/sketches/001-full-page-direction/index.html

## Variants
- **A: shadcn baseline**: a centred 768px column with neutral shadcn greys, an Inter font and an indigo accent. Matches are a soft tint. This is what the current UI-SPEC draft describes, and the least work to build.
- **A+: Baseline with thumbnails**: the same as A, plus a fixed 112x63 thumbnail on the right for videos and image posts. The meta line runs the full row width, so the dates stay right-aligned on every row. Left edges and row height stay the same whether or not a row has a thumbnail.
- **B: Ledger**: a wide, left-aligned list with the platform and date in their own left column, like a log you scan down. Typing goes into a large borderless field with an underline. It uses IBM Plex Sans on cool stone greys with a deep green accent. Matches are marked in highlighter yellow, which gives Diggit an identity tied to what it does (finding the passage you remember).
- **C: Split pane**: a full-width tool layout closest to Raycast. A compact two-line list sits on the left and a preview pane on the right shows the full post, with a keyboard hint bar at the bottom. It uses the Geist font on slate greys with a teal accent. Matches are a tint plus an underline.

## What to Look For
- Type "pricing agencies", then try a typo like "pricng". How fast can you spot the right item in each variant?
- Use the arrow keys and Enter. Which one feels most like a keyboard tool?
- Switch Light and Dark in each variant.
- Use the toolbar (bottom right) to check the Empty, No match and Loading states, and the Phone width.
- Ask yourself which one you'd recognise as Diggit and not as just another app.

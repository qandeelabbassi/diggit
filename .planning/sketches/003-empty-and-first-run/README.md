---
sketch: 003
name: empty-and-first-run
question: "What do you see before there's any data?"
winner: "A"
tags: [states, onboarding]
---

# Sketch 003: Empty and First Run

## Design Question
What should a new user see on Diggit's full page before any items exist? In phase 1 the only way in is the sample library, behind a "Load sample library" button and the Demo library switch. The sketch also covers the loading, no-match and loaded states, so the whole first-run path can be felt end to end.

## How to View
open .planning/sketches/003-empty-and-first-run/index.html

## Variants
- **A: Centred message**: a heading, one sentence and the button, centred under a disabled search box. It's the simplest of the three, with a fine-print line about where the data lives.
- **B: Ghost preview**: faded outlines of result rows fill the list area, with the message in a small card on top. It shows the shape of a full library before there is one.
- **C: Inline with contents**: the message is left-aligned with where results will appear and lists what the sample contains per platform (X, Reddit, YouTube, LinkedIn, with counts). It's the most informative of the three, and it reads like the start of the list rather than a placeholder.

All three use the same flow: Load sample library leads to skeleton rows (same 128px shape as real rows), then results with the search box focused and a "Sample library loaded" message. Turning Demo library off returns to first run.

## What to Look For
- Click Load sample library in each variant. Does the jump from empty to loading to results feel smooth, or does the layout move around?
- Does the first screen make it obvious what Diggit is and what to do next?
- Use the toolbar to check No match, and try Dark and the Phone width.

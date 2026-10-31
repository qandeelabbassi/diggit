---
sketch: 002
name: result-row-density
question: "How dense should a result row be?"
winner: "B"
tags: [rows, density]
---

# Sketch 002: Result Row Density

## Design Question
Within the A+ look from sketch 001, how much should each result row show? Taller rows show more of the post, so recognising an item is easier. Shorter rows put more results on screen, so scanning is faster. Every row has a fixed height, because the 10k-item list is virtualised.

## How to View
open .planning/sketches/002-result-row-density/index.html

## Variants
- **A: Compact (72px)**: a meta line plus one line of text, which is the title or the snippet when there's no title. Thumbnails are 48x27 with no duration.
- **B: Standard (128px)**: the A+ winner from sketch 001. It shows the title plus 2 lines of snippet, with a 112x63 thumbnail.
- **C: Roomy (168px)**: a larger title plus 3 lines of snippet, with a 160x90 thumbnail.

The top bar shows how many rows fit on your screen in each density.

## What to Look For
- Type `pricing agencies`. Can you tell the 6 results apart without opening them? Highlighted words need room to show, and in Compact they're often cut off.
- X and LinkedIn posts have no title. Check how they read at each density.
- Press 1, 2 or 3 (outside the search box) to flip between densities quickly.
- Try Dark, and the Phone width in the toolbar.

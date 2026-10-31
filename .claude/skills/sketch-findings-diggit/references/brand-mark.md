# Brand Mark

The pickaxe logo, its sizes and its animation.

## Design Decisions

- **Mark: pickaxe and spark** (sketch 004, variant C). It's a thin, solid, tapered blade, pointed at both ends and at right angles to a straight line handle, with a small round collar where they meet. Three small chips fly from the strike point when it hits. The spark is part of the mark's motion, not of the static logo.
- **Why this drawing**: the first-round heads (heavier, symmetric) read as an anchor. A thin crescent blade on a straight handle reads as a pickaxe even at 16px.
- **Colour**: `primary` (indigo) for the logo, the header and first run. Use `muted-foreground` for the no-match state, so the accent isn't used on a dead end.
- **Sizes**: 16px (browser tab), 32px (toolbar), 22px next to the "Diggit" wordmark in the header (8px gap, `gap-2`; the sketch used 10px, snapped to the 4px grid by user decision 2026-10-31), 48px, and 128px (store listing). The handle stroke thickens as the mark shrinks: 2.4 at ≤20px, 2 at ≤32px, 1.6 above that (24-unit viewBox).
- **Tile option**: white on an indigo rounded square (radius 22%, mark at 64% of the tile) was variant B. It was not chosen as the main mark, but it stays available for places that need a filled icon (Chrome toolbar and store icon PNGs) if the line mark is too faint there.
- **Motion** (pivot at the handle end, `4.2px 19.8px`):
  - **Loading**: a continuous `swing` (1s, `cubic-bezier(.55,0,.7,.2)`): it rises to -40°, strikes past to +4°, settles at 0°, and repeats. The chips burst at impact (around 50%). A faint ground line sits under the strike point.
  - **First run**: one `strike` (.8s, runs once, `both` fill), with no chips.
  - **No match**: one strike with the chip burst (`chip-once`), then still.
  - **Reduced motion**: no animation, chips hidden, and the mark is shown at rest.

## SVG (24×24 viewBox)

```js
const BLADE  = 'M8.6 2.6Q19.4 4.6 21.4 15.4Q17.3 6.7 8.6 2.6Z';
const HANDLE = 'M4.2 19.8 15.6 8.4';
// w = handle stroke width (2.4 / 2 / 1.6 by size)
const PICK = w => `
  <path d="${BLADE}" fill="currentColor"/>
  <path d="${HANDLE}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round"/>
  <circle cx="15.9" cy="8.1" r="${w * .75}" fill="currentColor"/>`;
// Strike point for chips: (21.2, 15.6). Chip radius 1.1 (≤40px) or 0.9.
```

```html
<svg viewBox="0 0 24 24" width="56" height="56" aria-hidden="true" overflow="visible">
  <line class="ground" x1="14.2" y1="17" x2="23.7" y2="17" stroke-width="1"/>
  <g class="axe" style="transform-origin:4.2px 19.8px"><!-- PICK(1.6) --></g>
  <circle class="chip" cx="21.2" cy="15.6" r=".9" fill="currentColor"/> ×3
</svg>
```

## CSS Patterns

```css
.axe { transform-box: view-box; }
.loop .axe { animation: swing 1s cubic-bezier(.55,0,.7,.2) infinite; }
.once .axe { animation: strike .8s cubic-bezier(.55,0,.7,.2) 1 both; }
@keyframes swing  { 0% { transform: rotate(-40deg); } 50% { transform: rotate(4deg); } 58% { transform: rotate(0); } 100% { transform: rotate(-40deg); } }
@keyframes strike { 0% { transform: rotate(0); } 45% { transform: rotate(-40deg); } 80% { transform: rotate(4deg); } 100% { transform: rotate(0); } }

.chip { opacity: 0; transform-box: fill-box; transform-origin: center; }
.chip:nth-of-type(1) { --dx: 0;   --dy: -5px; }
.chip:nth-of-type(2) { --dx: 3px; --dy: -4px; }
.chip:nth-of-type(3) { --dx: 5px; --dy: 0; }
.loop .chip { animation: chip 1s ease-out infinite; }
.once.spark .chip { animation: chip-once .8s ease-out 1 both; }
@keyframes chip      { 0%,49% { opacity: 0; transform: translate(0,0) scale(.6); } 52% { opacity: 1; } 80%,100% { opacity: 0; transform: translate(var(--dx),var(--dy)) scale(1); } }
@keyframes chip-once { 0%,78% { opacity: 0; transform: translate(0,0) scale(.6); } 82% { opacity: 1; } 100% { opacity: 0; transform: translate(var(--dx),var(--dy)) scale(1); } }
.ground { stroke: currentColor; opacity: .35; }

@media (prefers-reduced-motion: reduce) { .axe, .chip { animation: none !important; } .chip { opacity: 0; } }
```

In the build, make this a single `<PickaxeMark size variant="static|loop|strike|strike-spark" />` component. Keep the keyframes in `style.css` (or as Tailwind `@theme` `--animate-*` entries) and colour it through `text-primary` / `text-muted-foreground` with `currentColor`. Export PNG icons (16/32/48/128) from the same paths for the manifest.

## What to Avoid

- Heavy or symmetric double heads: they read as an anchor.
- Animating the mark during search or on results. Motion is only for the empty, loading and no-match states.
- Brand colours other than the `primary` token, or gradients.

## Origin
Synthesized from sketch 004 (winner C).
Source files: `sources/004-pickaxe-mark-and-motion/`

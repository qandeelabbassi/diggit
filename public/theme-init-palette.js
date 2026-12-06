// Runs before first paint in the palette frame (classic script, no imports): applies the saved theme so a dark choice
// never flashes light. Keep the key and the logic in step with src/hooks/use-theme.ts and public/theme-init.js.
// Unlike theme-init.js it sets a FIXED root color scheme of `light dark`, never the resolved theme's scheme (G-6-7):
// the iframe element injected by public/palette-host.js carries the same `light dark`, and an iframe whose root used
// scheme differs from its embedding element's gets an opaque canvas, which would turn the scrim into a solid slab.
// With both at `light dark` the used schemes always match and the canvas stays transparent, and the frame's
// prefers-color-scheme (which follows that element) shows the real browser preference to System. Only `.dark` follows
// the theme; the palette panel carries its own scheme (scheme-light dark:scheme-dark).
(function () {
  var theme = 'system';
  try {
    var saved = localStorage.getItem('diggit-theme');
    if (saved === 'light' || saved === 'dark' || saved === 'system') theme = saved;
  } catch {
    // Storage unavailable: fall back to following the system.
  }
  var dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.style.colorScheme = 'light dark';
  document.documentElement.classList.toggle('dark', dark);
})();

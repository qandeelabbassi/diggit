// Runs before first paint in the palette frame (classic script, no imports): applies the saved theme so a dark choice
// never flashes light. Keep the key and the logic in step with src/hooks/use-theme.ts and public/theme-init.js.
// Unlike theme-init.js it never sets the root color scheme: an iframe whose root scheme differs from the one on its
// embedding element gets an opaque canvas, which would turn the scrim into a solid slab on a dark host page. The
// palette panel carries the scheme instead (scheme-light dark:scheme-dark).
(function () {
  var theme = 'system';
  try {
    var saved = localStorage.getItem('diggit-theme');
    if (saved === 'light' || saved === 'dark' || saved === 'system') theme = saved;
  } catch {
    // Storage unavailable: fall back to following the system.
  }
  var dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
})();

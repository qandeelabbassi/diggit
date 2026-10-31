// Runs before first paint (classic script, no imports): applies the saved theme so a dark choice
// never flashes light. Keep the key and the logic in step with src/hooks/use-theme.ts.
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
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
})();

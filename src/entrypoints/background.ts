export default defineBackground(() => {
  // Open the full page, or focus it if a tab already shows it.
  async function openApp(): Promise<void> {
    const url = browser.runtime.getURL('/app.html');
    const contexts = await browser.runtime.getContexts({ contextTypes: ['TAB'] });
    const hit = contexts.find((c) => c.documentUrl?.startsWith(url));
    if (hit) {
      await browser.tabs.update(hit.tabId, { active: true });
      await browser.windows.update(hit.windowId, { focused: true });
    } else {
      await browser.tabs.create({ url });
    }
  }

  // Listeners are registered synchronously so a restarted service worker still hears them.
  browser.action.onClicked.addListener(() => void openApp());

  // Test hook for Playwright (a toolbar click cannot be simulated). Never in production.
  if (import.meta.env.MODE !== 'production') {
    (globalThis as Record<string, unknown>).diggitTestHooks = { openApp };
  }
});

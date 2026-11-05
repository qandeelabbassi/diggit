import { db, type Platform } from '@/db/db';
import { bgMsg, searchMsg } from '@/messaging/protocol';
import { getSyncState } from '@/sync/store';
import {
  E2E_FAILPOINT_KEY,
  E2E_ORIGIN_KEY,
  E2E_PACING_KEY,
  E2E_TRANSPORT_KEY,
  RESUME_ALARM,
  SYNC_ALARM,
  connectPlatform,
  disconnect,
  ensureAlarms,
  handleAccessRemoved,
  requestRun,
  resumeIfNeeded,
  runPlatform,
} from '@/sync/runtime';
import { probeReddit } from '@/sync/spike-probe';

/** Test builds only: when true the offscreen document starts without the on-device model. */
const E2E_EMBED_OFF_KEY = 'e2e.embeddingOff';

export default defineBackground(() => {
  // Wake-ups that continue an interrupted import. Registered first and synchronously, before any
  // await, so a restarted service worker still hears the event that woke it.
  const wake = () => void ensureAlarms().then(resumeIfNeeded).catch(() => undefined);
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === SYNC_ALARM || alarm.name === RESUME_ALARM) wake();
  });
  // Site access revoked in chrome://extensions (or given back by our own disconnect): mark the
  // platform disconnected and keep its items. Idempotent.
  browser.permissions.onRemoved.addListener((removed) => void handleAccessRemoved(removed).catch(() => undefined));
  browser.runtime.onStartup.addListener(wake);
  browser.runtime.onInstalled.addListener(wake);
  wake();

  // Single-flight: concurrent ensure calls share one createDocument.
  let creating: Promise<void> | null = null;

  // Only the service worker creates the offscreen document (it hosts the search and embed Workers).
  async function ensureOffscreen(): Promise<boolean> {
    const existing = await browser.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    if (existing.length > 0) return false;
    // Test builds only: a flag set by the e2e fixtures opens the document without the on-device model.
    const embeddingOff =
      import.meta.env.MODE !== 'production' && (await browser.storage.local.get(E2E_EMBED_OFF_KEY))[E2E_EMBED_OFF_KEY] === true;
    creating ??= browser.offscreen
      .createDocument({
        url: embeddingOff ? 'offscreen.html?embed=off' : 'offscreen.html',
        reasons: ['WORKERS'],
        justification: 'Run the local search index and on-device embedding model in Workers',
      })
      .finally(() => {
        creating = null;
      });
    try {
      await creating;
    } catch (error) {
      // Lost a race with a previous service worker instance: the document already exists.
      if (!/single offscreen document/i.test(String(error))) throw error;
      return false;
    }
    return true;
  }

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
  bgMsg.onMessage('offscreen.ensure', async ({ sender }) => {
    if (sender.id !== browser.runtime.id) throw new Error('Rejected: sender is not this extension');
    return { created: await ensureOffscreen() };
  });
  bgMsg.onMessage('sync.connect', async ({ data, sender }) => {
    if (sender.id !== browser.runtime.id) throw new Error('Rejected: sender is not this extension');
    return connectPlatform(data.platform);
  });
  bgMsg.onMessage('sync.run', async ({ data, sender }) => {
    if (sender.id !== browser.runtime.id) throw new Error('Rejected: sender is not this extension');
    return { started: await requestRun(data.platform) };
  });
  bgMsg.onMessage('sync.disconnect', async ({ data, sender }) => {
    if (sender.id !== browser.runtime.id) throw new Error('Rejected: sender is not this extension');
    return disconnect(data.platform, data.deleteData);
  });

  // Test hook for Playwright (a toolbar click cannot be simulated). Never in production.
  if (import.meta.env.MODE !== 'production') {
    // Holds or releases index reconciliation in the offscreen Worker (creating the document first).
    const holdIndex = async (hold: boolean) => {
      await ensureOffscreen();
      return searchMsg.sendMessage('search.debug', { hold });
    };
    // Embeds text in the offscreen embed Worker (spike S1/S4 and the embedding e2e specs).
    const embedDebug = async (data: Parameters<typeof searchMsg.sendMessage<'embed.debug'>>[1]) => {
      await ensureOffscreen();
      return searchMsg.sendMessage('embed.debug', data);
    };
    // Index status (including how many vectors the search Worker holds) and the keyword leg alone, for the
    // meaning-search e2e specs (SRCH-02/03/07).
    const searchStatus = async () => {
      await ensureOffscreen();
      return searchMsg.sendMessage('search.status');
    };
    // Meaning stage alone (03-09 parity and latency specs), with a leg choice, the model state, and the debug seam.
    let semanticId = 0;
    const searchSemantic = async (query: string, mode: 'hybrid' | 'keyword' | 'meaning' = 'hybrid') => {
      await ensureOffscreen();
      return searchMsg.sendMessage('search.semantic', { queryId: ++semanticId, query, mode });
    };
    const embedStatus = async () => {
      await ensureOffscreen();
      return searchMsg.sendMessage('embed.status');
    };
    const searchDebug = async (data: Parameters<typeof searchMsg.sendMessage<'search.debug'>>[1]) => {
      await ensureOffscreen();
      return searchMsg.sendMessage('search.debug', data);
    };
    const searchKeyword = async (query: string) => {
      await ensureOffscreen();
      return searchMsg.sendMessage('search.query', { queryId: 1, query });
    };
    // Opens later offscreen documents without the model (true) or with it (false); see `?embed=off`.
    const setEmbeddingOff = (off: boolean) => browser.storage.local.set({ [E2E_EMBED_OFF_KEY]: off });
    const setRedditOrigin = (url: string) => browser.storage.local.set({ [E2E_ORIGIN_KEY]: url });
    const setTransport = (kind: 'sw-fetch' | 'tab-fetch') => browser.storage.local.set({ [E2E_TRANSPORT_KEY]: kind });
    const setPacing = (ms: number | null) =>
      ms === null ? browser.storage.local.remove(E2E_PACING_KEY) : browser.storage.local.set({ [E2E_PACING_KEY]: ms });
    const failAt = (name: string | null) =>
      name === null
        ? browser.storage.local.remove(E2E_FAILPOINT_KEY)
        : browser.storage.local.set({ [E2E_FAILPOINT_KEY]: name });
    const realItems = (platform: Platform) => db.items.where('[platform+isDemo]').equals([platform, 0]);
    (globalThis as Record<string, unknown>).diggitTestHooks = {
      openApp,
      ensureOffscreen,
      holdIndex,
      embedDebug,
      searchStatus,
      searchSemantic,
      embedStatus,
      searchDebug,
      searchKeyword,
      setEmbeddingOff,
      setRedditOrigin,
      setTransport,
      probeReddit,
      setPacing,
      failAt,
      alarm: (name: string) => browser.alarms.get(name),
      syncState: (platform: Platform) => getSyncState(platform),
      runSync: (platform: Platform, opts?: { budgetMs?: number; forceBackfill?: boolean }) =>
        runPlatform(platform, opts).then((result) => result.status),
      connect: (platform: Platform) => connectPlatform(platform),
      itemCount: (platform: Platform) => realItems(platform).count(),
      itemIds: (platform: Platform) => realItems(platform).primaryKeys(),
      demoCount: () => db.items.where('isDemo').equals(1).count(),
    };
  }
});

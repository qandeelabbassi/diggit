import { db, type Platform } from '@/db/db';
import { appQueryHash } from '@/lib/app-url';
import { bgMsg, searchMsg } from '@/messaging/protocol';
import type { CaptureMode } from '@/connectors/types';
import { PALETTE_COMMAND, browserPaletteDeps, handlePaletteCommand } from '@/palette/command';
import { browserPaletteMessageDeps, registerPaletteMessages } from '@/palette/messages';
import { xScrollLastIntoView } from '@/connectors/x';
import {
  closeCaptureSession,
  createCaptureSession,
  handleCaptureTabRemoved,
  reapCaptureSessions,
  type CaptureSessionHandle,
} from '@/sync/capture-session';
import { getSyncState, upsertSyncState } from '@/sync/store';
import {
  E2E_FAILPOINT_KEY,
  E2E_ORIGIN_KEY,
  E2E_PACING_KEY,
  E2E_TRANSPORT_KEY,
  RESUME_ALARM,
  SYNC_ALARM,
  connectPlatform,
  disconnect,
  e2eOriginKey,
  ensureAlarms,
  handleAccessRemoved,
  requestRun,
  resumeIfNeeded,
  runPlatform,
} from '@/sync/runtime';
import { probeLinkedIn, probeLinkedInDiagnostics, probeReddit, probeX, probeYouTube, spikeBundle } from '@/sync/spike-probe';

/** Test builds only: when true the offscreen document starts without the on-device model. */
const E2E_EMBED_OFF_KEY = 'e2e.embeddingOff';

export default defineBackground(() => {
  // Wake-ups that continue an interrupted import. Registered first and synchronously, before any
  // await, so a restarted service worker still hears the event that woke it.
  // The reaper (orphaned capture hooks, tabs and windows of a killed worker) runs once per service worker
  // start, before sync resumes.
  let reaped: Promise<void> | null = null;
  const reapOnce = () => (reaped ??= reapCaptureSessions().catch(() => undefined));
  const wake = () => void ensureAlarms().then(reapOnce).then(resumeIfNeeded).catch(() => undefined);
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === SYNC_ALARM || alarm.name === RESUME_ALARM) wake();
  });
  // Site access revoked in chrome://extensions (or given back by our own disconnect): mark the
  // platform disconnected and keep its items. Idempotent.
  browser.permissions.onRemoved.addListener((removed) => void handleAccessRemoved(removed).catch(() => undefined));
  // A Diggit capture tab or window closed by the user (or the browser) ends only that platform's walk,
  // quietly. Registered synchronously so a restarted service worker still hears the event that woke it.
  browser.tabs.onRemoved.addListener((tabId) => void handleCaptureTabRemoved(tabId).catch(() => undefined));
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

  // Open the full page, or focus it if a tab already shows it. With a query (the palette's Open all) the page opens
  // searching for it: a hash-only update of an open tab fires hashchange without a reload, so the page keeps its state.
  async function openApp(query = ''): Promise<void> {
    const base = browser.runtime.getURL('/app.html');
    const url = base + appQueryHash(query);
    const contexts = await browser.runtime.getContexts({ contextTypes: ['TAB'] });
    const hit = contexts.find((c) => c.documentUrl?.startsWith(base));
    if (hit) {
      await browser.tabs.update(hit.tabId, query === '' ? { active: true } : { active: true, url });
      await browser.windows.update(hit.windowId, { focused: true });
    } else {
      await browser.tabs.create({ url });
    }
  }

  // Listeners are registered synchronously so a restarted service worker still hears them.
  browser.action.onClicked.addListener(() => void openApp());
  // The open-palette shortcut. Nothing is awaited before the handler runs: the command's gesture grants activeTab for
  // this press, and a restarted service worker must still hear the event that woke it.
  const paletteDeps = browserPaletteDeps({ openApp, ensureOffscreen });
  browser.commands.onCommand.addListener((command, tab) => {
    if (command === PALETTE_COMMAND) void handlePaletteCommand(tab, paletteDeps).catch(() => undefined);
  });
  registerPaletteMessages(browserPaletteMessageDeps({ openApp }));
  bgMsg.onMessage('offscreen.ensure', async ({ sender }) => {
    if (sender.id !== browser.runtime.id) throw new Error('Rejected: sender is not this extension');
    return { created: await ensureOffscreen() };
  });
  bgMsg.onMessage('sync.connect', async ({ data, sender }) => {
    if (sender.id !== browser.runtime.id) throw new Error('Rejected: sender is not this extension');
    return connectPlatform(data.platform, data.consentAt);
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
    // Points a platform's connector at its local fake server (the Reddit hook above predates this one).
    const setPlatformOrigin = (platform: Platform, url: string) =>
      browser.storage.local.set({ [e2eOriginKey(platform)]: url });
    // Makes the last sync look older, so the next alarm treats the platform as due (INCREMENTAL_MIN_AGE_MS).
    const ageSync = (platform: Platform, ms: number) =>
      getSyncState(platform).then((row) => upsertSyncState(platform, { lastSyncedAt: (row?.lastSyncedAt ?? Date.now()) - ms }));
    // Fires one of the sync alarms through the real onAlarm listener (no delay floor in an unpacked build).
    const fireAlarm = (name: string) => browser.alarms.create(name, { when: Date.now() + 50 });
    const setTransport = (kind: 'sw-fetch' | 'tab-fetch') => browser.storage.local.set({ [E2E_TRANSPORT_KEY]: kind });
    const setPacing = (ms: number | null) =>
      ms === null ? browser.storage.local.remove(E2E_PACING_KEY) : browser.storage.local.set({ [E2E_PACING_KEY]: ms });
    const failAt = (name: string | null) =>
      name === null
        ? browser.storage.local.remove(E2E_FAILPOINT_KEY)
        : browser.storage.local.set({ [E2E_FAILPOINT_KEY]: name });
    // Capture probe (04-04): drives one capture session against the fake X origin, the way a connector will.
    // It lives here, not in src/lib/test-hooks.ts, because that file is page-side and imports React.
    let captureProbe: CaptureSessionHandle | null = null;
    let captureAbort = new AbortController();
    let captureLost = false;
    const captureOpen = async (opts: { origin: string; mode: CaptureMode; stallMs?: number; pollMs?: number; seedJob?: boolean }) => {
      captureAbort = new AbortController();
      captureLost = false;
      const host = new URL(opts.origin);
      if (opts.seedJob) {
        await upsertSyncState('x', {
          connected: true,
          job: { id: 'probe', mode: 'backfill', cursor: null, pageIndex: 0, itemsSeen: 0, startedAt: Date.now() },
          // X is a live platform now: a back-off keeps the service worker's own resume pass off this seeded row.
          backoff: { attempts: 0, until: Date.now() + 3_600_000 },
        });
      }
      captureProbe = createCaptureSession({
        platform: 'x',
        origin: opts.origin,
        listUrl: `${opts.origin}/i/bookmarks`,
        hookFile: 'capture/x-hook.js',
        scriptId: 'diggit-capture-x',
        matches: [`${host.protocol}//${host.hostname}/i/bookmarks*`],
        mode: opts.mode,
        loginPatterns: [/\/i\/flow\/login/, /\/login/],
        blockedPatterns: [/\/account\/access/],
        stallMs: opts.stallMs ?? 4000,
        pollMs: opts.pollMs ?? 100,
        // The same advance step the X factory passes: the one-viewport step is gone from the response path.
        advance: xScrollLastIntoView,
        abortSlice: () => {
          captureLost = true;
          captureAbort.abort();
        },
      });
      return captureProbe.open(captureAbort.signal);
    };
    const captureNext = async (afterSeq: number) => {
      try {
        return await captureProbe!.next(afterSeq, captureAbort.signal);
      } catch (error) {
        return { error: { name: (error as Error).name, kind: (error as { kind?: string }).kind ?? null, message: (error as Error).message } };
      }
    };
    const captureDispose = async (status: 'done' | 'more' | 'error' | 'aborted') => {
      await captureProbe?.dispose(status);
    };
    // What a spec asserts on: the row's walk markers, whether the session was lost, and the registered hooks.
    const captureState = async () => {
      const row = await getSyncState('x');
      const scripts = await browser.scripting.getRegisteredContentScripts().catch(() => []);
      return {
        lost: captureLost,
        session: row?.session ?? null,
        job: row?.job ?? null,
        error: row?.error ?? null,
        lastSyncedAt: row?.lastSyncedAt ?? null,
        consecutiveFailures: row?.consecutiveFailures ?? 0,
        scriptIds: scripts.map((script) => script.id),
      };
    };
    // What a killed service worker leaves behind: a registered hook, an open tab and a stored session, with no
    // in-memory session (Playwright cannot kill the worker, so the leftovers are made directly).
    const captureOrphan = async (origin: string) => {
      const host = new URL(origin);
      const tab = await browser.tabs.create({ url: `${origin}/i/bookmarks`, active: false });
      await upsertSyncState('x', {
        connected: true,
        job: { id: 'orphan', mode: 'backfill', cursor: null, pageIndex: 0, itemsSeen: 0, startedAt: Date.now() },
        session: { tabId: tab.id!, epoch: 1, startedAt: Date.now(), mode: 'first-response' },
        // Keeps the service worker's own resume pass off this seeded row (X is a live platform now).
        backoff: { attempts: 0, until: Date.now() + 3_600_000 },
      });
      await browser.scripting.unregisterContentScripts({ ids: ['diggit-capture-x'] }).catch(() => undefined);
      await browser.scripting.registerContentScripts([
        {
          id: 'diggit-capture-x',
          js: ['capture/x-hook.js'],
          matches: [`${host.protocol}//${host.hostname}/i/bookmarks*`],
          world: 'MAIN',
          runAt: 'document_start',
          persistAcrossSessions: false,
        },
      ]);
      return tab.id;
    };
    const captureReap = () => reapCaptureSessions();
    const captureClose = () => closeCaptureSession('x');
    const captureTab = async () => {
      const session = (await getSyncState('x'))?.session;
      if (!session) return null;
      const tab = await browser.tabs.get(session.tabId);
      return { tabId: tab.id, active: tab.active, url: tab.url, session };
    };
    const realItems = (platform: Platform) => db.items.where('[platform+isDemo]').equals([platform, 0]);
    // The same function the shortcut calls (keyboard commands cannot be simulated). Returns what the press came to.
    const paletteCommand = (tabId?: number) => handlePaletteCommand(tabId === undefined ? undefined : { id: tabId }, paletteDeps);
    (globalThis as Record<string, unknown>).diggitTestHooks = {
      openApp,
      paletteCommand,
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
      setPlatformOrigin,
      ageSync,
      fireAlarm,
      setTransport,
      probeReddit,
      probeYouTube,
      probeX,
      probeLinkedIn,
      probeLinkedInDiagnostics,
      spikeBundle,
      setPacing,
      failAt,
      alarm: (name: string) => browser.alarms.get(name),
      syncState: (platform: Platform) => getSyncState(platform),
      runSync: (platform: Platform, opts?: { budgetMs?: number; forceBackfill?: boolean }) =>
        runPlatform(platform, opts).then((result) => result.status),
      connect: (platform: Platform) => connectPlatform(platform),
      itemCount: (platform: Platform) => realItems(platform).count(),
      itemIds: (platform: Platform) => realItems(platform).primaryKeys(),
      captureOpen,
      captureNext,
      captureTab,
      captureDispose,
      captureState,
      captureOrphan,
      captureReap,
      captureClose,
      demoCount: () => db.items.where('isDemo').equals(1).count(),
    };
  }
});

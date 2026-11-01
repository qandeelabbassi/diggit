import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { db } from '@/db/db';
import { RESUME_ALARM, runPlatform } from '@/sync/runtime';
import { getSyncState, upsertSyncState } from '@/sync/store';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/reddit/${name}`, import.meta.url), 'utf8');
const ME = fixture('me.json');
const SAVED = fixture('saved-page.json');
const JSON_HEADERS = { 'content-type': 'application/json' };

let create: ReturnType<typeof vi.fn>;
let clear: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  await db.open();
  await db.items.clear();
  await db.meta.clear();
  await db.syncState.clear();
  create = vi.fn(async () => undefined);
  clear = vi.fn(async () => true);
  vi.spyOn(browser.alarms, 'create').mockImplementation(create as never);
  vi.spyOn(browser.alarms, 'clear').mockImplementation(clear as never);
  vi.spyOn(browser.runtime, 'getManifest').mockImplementation((() => ({ version: '1.0.0' })) as never);
  await upsertSyncState('reddit', {
    connected: true,
    job: { id: 'job-1', mode: 'backfill', cursor: null, pageIndex: 0, itemsSeen: 0, startedAt: 1 },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const resumeCalls = () => create.mock.calls.filter(([name]) => name === RESUME_ALARM);

describe('the resume alarm around a slice (WR-03)', () => {
  it('is armed before the first request, so a service worker killed mid-slice is woken', async () => {
    let armedAtFirstFetch = false;
    const fetchStub = vi.fn(async (target: URL) => {
      if (fetchStub.mock.calls.length === 1) armedAtFirstFetch = resumeCalls().length > 0;
      return new Response(target.pathname.includes('me.json') ? ME : SAVED, { status: 200, headers: JSON_HEADERS });
    });
    vi.stubGlobal('fetch', fetchStub);

    await runPlatform('reddit');
    expect(fetchStub).toHaveBeenCalled();
    expect(armedAtFirstFetch).toBe(true);
  });

  it('is cleared when the slice ends cleanly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (target: URL) => new Response(target.pathname.includes('me.json') ? ME : SAVED, { status: 200, headers: JSON_HEADERS })),
    );
    expect((await runPlatform('reddit')).status).toBe('done');
    expect(clear).toHaveBeenCalledWith(RESUME_ALARM);
    expect((await getSyncState('reddit'))?.job).toBeUndefined();
  });

  it('stays armed when the budget ends the slice with work left', async () => {
    vi.stubGlobal('fetch', vi.fn());
    expect((await runPlatform('reddit', { budgetMs: 0 })).status).toBe('more');
    expect(clear).not.toHaveBeenCalled();
    expect(resumeCalls().at(-1)?.[1]).toEqual({ delayInMinutes: 0.5 });
  });
});

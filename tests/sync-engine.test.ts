import { beforeEach, describe, expect, it } from 'vitest';
import type { Connector, NormalizedItem, Page } from '@/connectors/types';
import { db } from '@/db/db';
import { runSlice, type SliceDeps } from '@/sync/engine';
import { getSyncState, upsertSyncState } from '@/sync/store';

const TOTAL = 250;
const PAGE = 100;

function item(n: number): NormalizedItem {
  return {
    id: `reddit:t3_${n}`,
    platform: 'reddit',
    kind: 'post',
    title: `Title ${n}`,
    text: `text ${n}`,
    url: `https://example.invalid/${n}`,
    dateKind: 'saved',
    sortDate: 1_700_000_000_000 + n,
    nsfw: false,
  };
}

/** A listing of TOTAL items, 100 per page; the cursor is the index of the next page's first item. */
function listing(requests: Array<string | null> = [], onFetch?: () => void): Connector {
  return {
    platform: 'reddit',
    account: async () => ({ name: 'tester' }),
    getPage: async (cursor): Promise<Page> => {
      requests.push(cursor);
      onFetch?.();
      const start = cursor === null ? 0 : Number(cursor);
      const end = Math.min(start + PAGE, TOTAL);
      const items = Array.from({ length: end - start }, (_, i) => item(start + i));
      return { items, next: end < TOTAL ? String(end) : null, childCount: items.length, skipped: 0 };
    },
  };
}

function clock(start = 1_000_000) {
  let t = start;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
    advance: (ms: number) => {
      t += ms;
    },
  };
}

let holderCount = 0;
function deps(connector: Connector, over: Partial<SliceDeps> = {}): SliceDeps {
  const c = clock();
  holderCount += 1;
  return {
    connector,
    platform: 'reddit',
    now: c.now,
    sleep: c.sleep,
    random: () => 0,
    holder: `holder-${holderCount}`,
    swId: 'sw-1',
    signal: new AbortController().signal,
    ...over,
  };
}

/** A failpoint that throws the Nth time `name` is reached. */
function throwAt(name: string, nth: number): NonNullable<SliceDeps['failpoint']> {
  let seen = 0;
  return (reached) => {
    if (reached !== name) return;
    seen += 1;
    if (seen === nth) throw new Error(`failpoint:${name}`);
  };
}

async function startJob(): Promise<void> {
  await upsertSyncState('reddit', {
    connected: true,
    job: { id: 'job-1', mode: 'backfill', cursor: null, pageIndex: 0, itemsSeen: 0, startedAt: 1 },
  });
}

async function realIds(): Promise<string[]> {
  return (await db.items.where('[platform+isDemo]').equals(['reddit', 0]).primaryKeys()) as string[];
}

beforeEach(async () => {
  await db.open();
  await db.items.clear();
  await db.meta.clear();
  await db.syncState.clear();
  await startJob();
});

describe('runSlice interruption points', () => {
  it('afterFetch resume: a throw after the fetch re-fetches the same page with no duplicate', async () => {
    const requests: Array<string | null> = [];
    const first = await runSlice(deps(listing(requests), { failpoint: throwAt('afterFetch', 2) }));
    expect(first.status).toBe('error');
    expect((await getSyncState('reddit'))?.job?.cursor).toBe('100');
    expect(await realIds()).toHaveLength(PAGE);

    const second = await runSlice(deps(listing(requests)));
    expect(second.status).toBe('done');
    expect(requests).toEqual([null, '100', '100', '200']);
    const ids = await realIds();
    expect(ids).toHaveLength(TOTAL);
    expect(new Set(ids).size).toBe(TOTAL);
  });

  it('afterCommit resume: a throw after the commit continues at the next cursor', async () => {
    const requests: Array<string | null> = [];
    expect((await runSlice(deps(listing(requests), { failpoint: throwAt('afterCommit', 2) }))).status).toBe('error');
    expect((await getSyncState('reddit'))?.job?.cursor).toBe('200');

    expect((await runSlice(deps(listing(requests)))).status).toBe('done');
    expect(requests).toEqual([null, '100', '200']);
    expect(new Set(await realIds()).size).toBe(TOTAL);
    const row = await getSyncState('reddit');
    expect(row?.job).toBeUndefined();
    expect(row?.firstImportDone).toBe(true);
  });

  it('resumes after a service worker restart: a live lease from a dead swId is taken over at once', async () => {
    const requests: Array<string | null> = [];
    // The first instance imported one page, then died still holding a live lease.
    await runSlice(deps(listing(requests), { swId: 'sw-dead', failpoint: throwAt('afterCommit', 1) }));
    await upsertSyncState('reddit', { lease: { holder: 'dead-holder', swId: 'sw-dead', expiresAt: 9_999_999_999_999 } });
    expect(await realIds()).toHaveLength(PAGE);

    const result = await runSlice(deps(listing(requests), { swId: 'sw-new' }));
    expect(result.status).toBe('done');
    expect(requests).toEqual([null, '100', '200']);
    expect(new Set(await realIds()).size).toBe(TOTAL);
  });
});

describe('runSlice lease', () => {
  it('concurrent slices with one swId: one runs, the other returns leased without a request', async () => {
    const requests: Array<string | null> = [];
    const [a, b] = await Promise.all([runSlice(deps(listing(requests))), runSlice(deps(listing(requests)))]);
    expect([a.status, b.status].sort()).toEqual(['done', 'leased']);
    expect(requests).toEqual([null, '100', '200']);
    expect((await getSyncState('reddit'))?.lease).toBeUndefined();
  });

  it('takes over an expired lease and refuses a live one from the same service worker', async () => {
    const d = deps(listing());
    await upsertSyncState('reddit', { lease: { holder: 'other', swId: 'sw-1', expiresAt: d.now() + 10_000 } });
    expect((await runSlice(d)).status).toBe('leased');
    await upsertSyncState('reddit', { lease: { holder: 'other', swId: 'sw-1', expiresAt: d.now() - 1 } });
    expect((await runSlice(d)).status).toBe('done');
  });
});

describe('runSlice pacing, budget and abort', () => {
  it('keeps consecutive requests at least 2000 ms apart, even across a fresh runSlice', async () => {
    const c = clock();
    const at: number[] = [];
    const connector = listing([], () => at.push(c.now()));
    const shared = { now: c.now, sleep: c.sleep, random: () => 0 };
    await runSlice(deps(connector, { ...shared, failpoint: throwAt('afterFetch', 1) }));
    expect((await runSlice(deps(connector, shared))).status).toBe('done');
    expect(at).toHaveLength(4);
    for (let i = 1; i < at.length; i += 1) expect(at[i]! - at[i - 1]!).toBeGreaterThanOrEqual(2000);
    expect((await getSyncState('reddit'))?.lastRequestAt).toBe(at.at(-1));
  });

  it('stops with more once the budget is spent and keeps the job for the next slice', async () => {
    const c = clock();
    const connector = listing([], () => c.advance(30_000));
    const result = await runSlice(deps(connector, { now: c.now, sleep: c.sleep }));
    expect(result.status).toBe('more');
    const row = await getSyncState('reddit');
    expect(row?.job?.cursor).toBe('100');
    expect(row?.lease).toBeUndefined();
  });

  it('abort is a normal end: aborted, no error row, lease released', async () => {
    const controller = new AbortController();
    const connector: Connector = {
      platform: 'reddit',
      account: async () => ({ name: 'tester' }),
      getPage: async () => {
        controller.abort();
        throw new DOMException('aborted', 'AbortError');
      },
    };
    const result = await runSlice(deps(connector, { signal: controller.signal }));
    expect(result.status).toBe('aborted');
    const row = await getSyncState('reddit');
    expect(row?.error).toBeUndefined();
    expect(row?.lease).toBeUndefined();
    expect(row?.job?.cursor).toBeNull();
  });
});

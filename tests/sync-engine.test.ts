import { beforeEach, describe, expect, it } from 'vitest';
import { ConnectorError, type Connector, type NormalizedItem, type Page } from '@/connectors/types';
import { db, type Item } from '@/db/db';
import { runSlice, type SliceDeps } from '@/sync/engine';
import { disconnectPlatform, getSyncState, isAutoRetryStopped, upsertSyncState } from '@/sync/store';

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

describe('lease renewal while waiting (WR-05)', () => {
  it('renews the lease before each request, so a long pacing wait never leaves it expired', async () => {
    const d = deps(listing(), { pacing: { minMs: 30_000, maxMs: 30_000 }, budgetMs: 1_000_000, leaseMs: 45_000 });
    const remaining: number[] = [];
    const connector: Connector = {
      ...listing(),
      getPage: async (cursor, signal) => {
        const row = await getSyncState('reddit');
        remaining.push(row!.lease!.expiresAt - d.now());
        return listing().getPage(cursor, signal);
      },
    };
    await runSlice({ ...d, connector });
    // Three pages, each preceded by a 30 s wait: every request starts on a freshly extended lease.
    expect(remaining).toHaveLength(3);
    for (const left of remaining) expect(left).toBe(45_000);
  });

  it('ends leased without a request when another holder took the lease over', async () => {
    const requests: Array<string | null> = [];
    const connector = listing(requests, () => undefined);
    const d = deps(connector);
    const stealing: Connector = {
      ...connector,
      account: async () => {
        await upsertSyncState('reddit', { lease: { holder: 'thief', swId: 'sw-1', expiresAt: d.now() + 60_000 } });
        return { name: 'tester' };
      },
    };
    const result = await runSlice({ ...d, connector: stealing });
    expect(result.status).toBe('leased');
    expect(requests).toHaveLength(0);
    expect((await getSyncState('reddit'))?.lease?.holder).toBe('thief');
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

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const T0 = 10_000_000;

function failing(error: Error): Connector {
  return {
    platform: 'reddit',
    account: async () => ({ name: 'tester' }),
    getPage: async () => {
      throw error;
    },
  };
}

function fixedDeps(connector: Connector, over: Partial<SliceDeps> = {}): SliceDeps {
  return deps(connector, { now: () => T0, sleep: async () => undefined, ...over });
}

describe('error persistence (SYNC-05)', () => {
  it('schema_changed twice leaves identical state: no writes, same cursor, failedVersion kept', async () => {
    await upsertSyncState('reddit', {
      job: { id: 'job-2', mode: 'backfill', cursor: '100', pageIndex: 1, itemsSeen: 100, startedAt: 1 },
    });
    const broken = failing(new ConnectorError('schema_changed', 'format'));
    const snapshot = async () => ({
      row: await getSyncState('reddit'),
      itemCount: await db.items.count(),
      seq: (await db.meta.get('seq'))?.value,
    });
    expect((await runSlice(fixedDeps(broken, { version: '1.2.3' }))).status).toBe('error');
    const first = await snapshot();
    expect((await runSlice(fixedDeps(broken, { version: '1.2.3' }))).status).toBe('error');
    const second = await snapshot();
    expect(second).toEqual(first);
    expect(first.row?.failedVersion).toBe('1.2.3');
    expect(first.row?.job?.cursor).toBe('100');
    expect(first.row?.error?.kind).toBe('schema_changed');
  });

  it('a 429 persists back-off, error retryAt and keeps the job; Retry-After 0 is treated as absent', async () => {
    const limited = (retryAfterSec: number) =>
      failing(new ConnectorError('rate_limited', 'slow', { status: 429, retryAfterSec }));
    await runSlice(fixedDeps(limited(0)));
    const row = (await getSyncState('reddit'))!;
    expect(row.backoff?.attempts).toBe(1);
    expect(row.backoff!.until - T0).toBe(60_000);
    expect(row.error).toEqual({ kind: 'rate_limited', at: T0, retryAt: row.backoff!.until });
    expect(row.job?.cursor).toBeNull();

    await runSlice(fixedDeps(limited(300)));
    const second = (await getSyncState('reddit'))!;
    expect(second.backoff?.attempts).toBe(2);
    expect(second.backoff!.until - T0).toBe(300_000);
  });

  it('a transport network failure (ConnectorError network) is recorded as network with a back-off', async () => {
    const result = await runSlice(fixedDeps(failing(new ConnectorError('network', 'Network request failed'))));
    expect(result.status).toBe('error');
    const row = (await getSyncState('reddit'))!;
    expect(row.error?.kind).toBe('network');
    expect(row.backoff?.attempts).toBe(1);
    expect(row.consecutiveUnknown).toBeUndefined();
    expect(row.job?.cursor).toBeNull();
  });

  it('an ordinary TypeError from a connector (a bug, not the network) is recorded as unknown', async () => {
    const result = await runSlice(fixedDeps(failing(new TypeError("Cannot read properties of undefined (reading 'x')"))));
    expect(result.status).toBe('error');
    const row = (await getSyncState('reddit'))!;
    expect(row.error?.kind).toBe('unknown');
    expect(row.consecutiveUnknown).toBe(1);
  });

  it('a request timeout (TimeoutError) is recorded as network', async () => {
    await runSlice(fixedDeps(failing(new DOMException('timed out', 'TimeoutError'))));
    expect((await getSyncState('reddit'))!.error?.kind).toBe('network');
  });

  it('persists only kind, at and retryAt in the error row', async () => {
    await runSlice(
      fixedDeps(failing(new ConnectorError('network', 'GET https://user:secret@x.invalid failed', { status: 503 }))),
    );
    const row = (await getSyncState('reddit'))!;
    expect(Object.keys(row.error!).sort()).toEqual(['at', 'kind', 'retryAt']);
    expect(JSON.stringify(row)).not.toContain('secret');
  });

  it('a successful page clears error, backoff, consecutive403 and failedVersion', async () => {
    await upsertSyncState('reddit', {
      error: { kind: 'rate_limited', at: 1, retryAt: 2 },
      backoff: { attempts: 3, until: 2 },
      consecutive403: 2,
      consecutive403UserRuns: 1,
      failedVersion: '0.9',
    });
    expect((await runSlice(deps(listing()))).status).toBe('done');
    const row = (await getSyncState('reddit'))!;
    expect(row.error).toBeUndefined();
    expect(row.backoff).toBeUndefined();
    expect(row.consecutive403).toBeUndefined();
    expect(row.failedVersion).toBeUndefined();
  });

  it('never touches stored items on an error', async () => {
    await runSlice(deps(listing(), { failpoint: throwAt('afterCommit', 1) }));
    const ids = await realIds();
    await runSlice(fixedDeps(failing(new ConnectorError('schema_changed', 'format'))));
    expect(await realIds()).toEqual(ids);
  });
});

describe('403 escalation, unknown stop and rate hints (SYNC-05)', () => {
  const forbidden = () => failing(new ConnectorError('auth_required', 'forbidden', { status: 403 }));

  async function kindAfter(userInitiated: boolean[]): Promise<string | undefined> {
    for (const user of userInitiated) await runSlice(fixedDeps(forbidden(), { userInitiated: user }));
    return (await getSyncState('reddit'))?.error?.kind;
  }

  it('three consecutive 403s across two user-initiated runs become platform_blocked with a 1 h back-off', async () => {
    expect(await kindAfter([true, false])).toBe('auth_required');
    expect(await kindAfter([true])).toBe('platform_blocked');
    const row = (await getSyncState('reddit'))!;
    expect(row.backoff!.until).toBeGreaterThanOrEqual(T0 + HOUR);
    expect(row.backoff!.attempts).toBe(1);
    expect(row.error?.retryAt).toBe(row.backoff!.until);
  });

  it('a further 403 after platform_blocked doubles the back-off, capped at 6 h', async () => {
    await kindAfter([true, true, true]);
    await runSlice(fixedDeps(forbidden(), { userInitiated: false }));
    expect((await getSyncState('reddit'))!.backoff!.until - T0).toBe(2 * HOUR);
    for (let i = 0; i < 6; i += 1) await runSlice(fixedDeps(forbidden()));
    expect((await getSyncState('reddit'))!.backoff!.until - T0).toBe(6 * HOUR);
  });

  it('403s all from alarms stay auth_required with no back-off', async () => {
    expect(await kindAfter([false, false, false, false])).toBe('auth_required');
    expect((await getSyncState('reddit'))!.backoff).toBeUndefined();
  });

  it('any other failure in between restarts the 403 count', async () => {
    await kindAfter([true, true]);
    await runSlice(fixedDeps(failing(new ConnectorError('network', 'down', { status: 503 }))));
    expect(await kindAfter([true])).toBe('auth_required');
  });

  it('unknown stops automatic retries after 3 consecutive failures; a user-initiated run clears the stop', async () => {
    const odd = () => failing(new Error('boom'));
    for (let i = 0; i < 2; i += 1) await runSlice(fixedDeps(odd()));
    expect(isAutoRetryStopped((await getSyncState('reddit'))!, '1.0.0')).toBe(false);
    await runSlice(fixedDeps(odd()));
    const stopped = (await getSyncState('reddit'))!;
    expect(stopped.error?.kind).toBe('unknown');
    expect(isAutoRetryStopped(stopped, '1.0.0')).toBe(true);

    await runSlice(fixedDeps(odd(), { userInitiated: true }));
    expect(isAutoRetryStopped((await getSyncState('reddit'))!, '1.0.0')).toBe(false);
    expect((await runSlice(fixedDeps(listing(), { userInitiated: true }))).status).toBe('done');
    expect(isAutoRetryStopped((await getSyncState('reddit'))!, '1.0.0')).toBe(false);
  });

  it('schema_changed stops automatic retries until the version changes', async () => {
    await runSlice(fixedDeps(failing(new ConnectorError('schema_changed', 'format')), { version: '1.0.0' }));
    const row = (await getSyncState('reddit'))!;
    expect(isAutoRetryStopped(row, '1.0.0')).toBe(true);
    expect(isAutoRetryStopped(row, '1.0.1')).toBe(false);
  });

  const hinted = (hint: { remaining: number; resetSec: number }, requests: Array<string | null> = []): Connector => {
    const inner = listing(requests);
    return {
      ...inner,
      getPage: async (cursor, signal) => ({ ...(await inner.getPage(cursor, signal)), rateHint: hint }),
    };
  };

  it('x-ratelimit-remaining below 2 ends the slice and pauses until reset without counting a failure', async () => {
    const requests: Array<string | null> = [];
    const result = await runSlice(fixedDeps(hinted({ remaining: 1, resetSec: 30 }, requests)));
    expect(result.status).toBe('more');
    expect(requests).toEqual([null]);
    const row = (await getSyncState('reddit'))!;
    expect(row.backoff).toEqual({ attempts: 0, until: T0 + 30_000 });
    expect(row.error).toBeUndefined();
    expect(row.job?.cursor).toBe('100');
  });

  it('caps the rate-limit pause at 10 minutes', async () => {
    await runSlice(fixedDeps(hinted({ remaining: 0, resetSec: 3600 })));
    expect((await getSyncState('reddit'))!.backoff!.until).toBe(T0 + 10 * MINUTE);
  });

  it('keeps going when plenty of requests remain', async () => {
    const requests: Array<string | null> = [];
    const result = await runSlice(deps(hinted({ remaining: 50, resetSec: 30 }, requests)));
    expect(result.status).toBe('done');
    expect(requests).toEqual([null, '100', '200']);
  });
});

/** A listing of the given item numbers, `size` per page; the cursor is the index of the next page. */
function listOf(
  numbers: number[],
  requests: Array<string | null> = [],
  { size = PAGE, make = item }: { size?: number; make?: (n: number) => NormalizedItem } = {},
): Connector {
  return {
    platform: 'reddit',
    account: async () => ({ name: 'tester' }),
    getPage: async (cursor): Promise<Page> => {
      requests.push(cursor);
      const start = cursor === null ? 0 : Number(cursor);
      const end = Math.min(start + size, numbers.length);
      const items = numbers.slice(start, end).map(make);
      return { items, next: end < numbers.length ? String(end) : null, childCount: items.length, skipped: 0 };
    },
  };
}

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
const big = { budgetMs: 10 * HOUR };

/** Finishes the first import of numbers 0..count-1, then leaves the platform idle. */
async function importAll(count = TOTAL): Promise<void> {
  expect((await runSlice(deps(listOf(range(0, count)), big))).status).toBe('done');
}

async function seedRealItem(n: number, over: Partial<Item> = {}): Promise<void> {
  await db.items.put({
    id: `reddit:t3_${n}`,
    platform: 'reddit',
    author: 'a',
    text: `old ${n}`,
    url: `https://example.invalid/${n}`,
    dateKind: 'saved',
    sortDate: 1,
    isDemo: 0,
    lastSeenAt: 0,
    stillListed: true,
    savedOrder: -5000 - n,
    ...over,
  });
}

describe('incremental mode (SYNC-01)', () => {
  it('stops after the first page whose items are all already known', async () => {
    await importAll();
    const requests: Array<string | null> = [];
    const connector = listOf([...range(1000, 1005), ...range(0, 250)], requests);
    const result = await runSlice(deps(connector, { ...big, startIfIdle: {} }));
    expect(result.status).toBe('done');
    expect(requests).toEqual([null, '100']);
    expect(await realIds()).toHaveLength(255);
    const row = (await getSyncState('reddit'))!;
    expect(row.job).toBeUndefined();
    expect(row.lastFullImport?.outcome).toBe('reachedEnd');
  });

  it('with nothing new it reads one page and changes nothing', async () => {
    await importAll();
    const requests: Array<string | null> = [];
    await runSlice(deps(listOf(range(0, TOTAL), requests), { ...big, startIfIdle: {} }));
    expect(requests).toEqual([null]);
    expect(await realIds()).toHaveLength(TOTAL);
  });

  it('forceBackfill re-walks the whole listing even after a full import', async () => {
    await importAll();
    const requests: Array<string | null> = [];
    await runSlice(deps(listOf(range(0, TOTAL), requests), { ...big, startIfIdle: { forceBackfill: true } }));
    expect(requests).toEqual([null, '100', '200']);
  });

  it('an idle platform without startIfIdle ends done without a request', async () => {
    await importAll();
    const requests: Array<string | null> = [];
    expect((await runSlice(deps(listOf(range(0, TOTAL), requests)))).status).toBe('done');
    expect(requests).toEqual([]);
  });

  it('a platform that is not connected never starts a job', async () => {
    await upsertSyncState('reddit', { connected: false, job: undefined });
    const requests: Array<string | null> = [];
    await runSlice(deps(listOf(range(0, 10), requests), { startIfIdle: {} }));
    expect(requests).toEqual([]);
  });
});

describe('lastFullImport outcome (SYNC-06 boundary)', () => {
  const outcomeOf = async (count: number, size: number) => {
    await runSlice(deps(listOf(range(0, count), [], { size }), big));
    return (await getSyncState('reddit'))?.lastFullImport?.outcome;
  };

  it('10 pages reaching the end is hitCap', async () => {
    expect(await outcomeOf(1000, 100)).toBe('hitCap');
  });

  it('900 items reaching the end is hitCap', async () => {
    expect(await outcomeOf(900, 300)).toBe('hitCap');
  });

  it('899 items in 9 pages is reachedEnd', async () => {
    expect(await outcomeOf(899, 100)).toBe('reachedEnd');
  });

  it('an incremental walk never rewrites lastFullImport', async () => {
    await importAll();
    const before = (await getSyncState('reddit'))!.lastFullImport;
    await runSlice(deps(listOf(range(0, TOTAL)), { ...big, startIfIdle: {} }));
    expect((await getSyncState('reddit'))!.lastFullImport).toEqual(before);
  });
});

describe('accumulate, never mirror (SYNC-06)', () => {
  it('a complete walk marks absent real items stillListed false, leaves demo items alone, deletes nothing', async () => {
    await seedRealItem(9001);
    await seedRealItem(9002);
    await db.items.put({
      id: 'reddit:demo-1',
      platform: 'reddit',
      author: 'd',
      text: 'demo',
      url: 'https://example.invalid/d',
      dateKind: 'saved',
      sortDate: 1,
      isDemo: 1,
    });
    await db.items.put({
      id: 'x:t1',
      platform: 'x',
      author: 'x',
      text: 'other platform',
      url: 'https://example.invalid/x',
      dateKind: 'saved',
      sortDate: 1,
      isDemo: 0,
      lastSeenAt: 0,
      stillListed: true,
    });
    await runSlice(deps(listOf(range(0, TOTAL)), big));
    expect((await db.items.get('reddit:t3_9001'))?.stillListed).toBe(false);
    expect((await db.items.get('reddit:t3_9002'))?.stillListed).toBe(false);
    expect((await db.items.get('reddit:t3_0'))?.stillListed).toBe(true);
    expect((await db.items.get('reddit:demo-1'))?.stillListed).toBeUndefined();
    expect((await db.items.get('x:t1'))?.stillListed).toBe(true);
    expect(await db.items.count()).toBe(TOTAL + 4);
  });

  it('a budget-ended or failed walk marks none', async () => {
    await seedRealItem(9001);
    const c = clock();
    const first = await runSlice(deps(listOf(range(0, TOTAL)), { now: c.now, sleep: c.sleep, budgetMs: 1 }));
    expect(first.status).toBe('more');
    await runSlice(deps(listOf(range(0, TOTAL)), { failpoint: throwAt('afterFetch', 1) }));
    expect((await db.items.get('reddit:t3_9001'))?.stillListed).toBe(true);
  });

  it('an incremental walk marks none', async () => {
    await importAll();
    await seedRealItem(9001);
    await runSlice(deps(listOf(range(0, TOTAL)), { ...big, startIfIdle: {} }));
    expect((await db.items.get('reddit:t3_9001'))?.stillListed).toBe(true);
  });

  it('an item that reappears gets stillListed true again', async () => {
    await seedRealItem(5, { stillListed: false, lastSeenAt: 0 });
    await runSlice(deps(listOf(range(0, 10)), big));
    expect((await db.items.get('reddit:t3_5'))?.stillListed).toBe(true);
  });

  it('an incoming empty text never overwrites stored text', async () => {
    await seedRealItem(3, { text: 'kept body' });
    await runSlice(deps(listOf(range(0, 10), [], { make: (n) => ({ ...item(n), text: '' }) }), big));
    expect((await db.items.get('reddit:t3_3'))?.text).toBe('kept body');
  });

  it('an item on two adjacent pages is stored once', async () => {
    const overlapping: Connector = {
      platform: 'reddit',
      account: async () => ({ name: 'tester' }),
      getPage: async (cursor): Promise<Page> => {
        const first = cursor === null;
        const items = (first ? range(0, 5) : range(4, 9)).map(item);
        return { items, next: first ? 'two' : null, childCount: items.length, skipped: 0 };
      },
    };
    await runSlice(deps(overlapping, big));
    expect(await realIds()).toHaveLength(9);
  });

  it('backfill savedOrder is never recomputed for known items', async () => {
    await runSlice(deps(listOf(range(0, TOTAL)), big));
    const before = new Map((await db.items.toArray()).map((row) => [row.id, row.savedOrder]));
    const again = listOf([...range(500, 510), ...range(0, TOTAL)]);
    await runSlice(deps(again, { ...big, startIfIdle: { forceBackfill: true } }));
    for (const [id, order] of before) expect((await db.items.get(id))?.savedOrder, id).toBe(order);
  });

  it('incremental new items get a savedOrder above the current max, newest highest', async () => {
    await importAll();
    const max = Math.max(...(await db.items.toArray()).map((row) => row.savedOrder ?? 0));
    const connector = listOf([...range(1000, 1005), ...range(0, TOTAL)]);
    await runSlice(deps(connector, { ...big, startIfIdle: {} }));
    const fresh = await Promise.all(range(1000, 1005).map((n) => db.items.get(`reddit:t3_${n}`)));
    const orders = fresh.map((row) => row!.savedOrder!);
    for (const order of orders) expect(order).toBeGreaterThan(max);
    expect([...orders].sort((a, b) => b - a)).toEqual(orders);
    expect(new Set(orders).size).toBe(orders.length);
  });
});

describe('stale cursor and empty listings (CONN-06)', () => {
  it('an empty page at pageIndex > 0 restarts the walk from the top once', async () => {
    const requests: Array<string | null> = [];
    let stale = true;
    const base = listOf(range(0, TOTAL), requests);
    const connector: Connector = {
      ...base,
      getPage: async (cursor, signal) => {
        if (cursor === '100' && stale) {
          stale = false;
          requests.push(cursor);
          return { items: [], next: null, childCount: 0, skipped: 0 };
        }
        return base.getPage(cursor, signal);
      },
    };
    await runSlice(deps(connector, big));
    expect(requests).toEqual([null, '100', null, '100', '200']);
    expect(await realIds()).toHaveLength(TOTAL);
    expect((await getSyncState('reddit'))?.job).toBeUndefined();
  });

  it('a second empty page after the restart ends the walk and marks nothing unlisted', async () => {
    await seedRealItem(9001);
    const requests: Array<string | null> = [];
    const base = listOf(range(0, TOTAL), requests);
    const connector: Connector = {
      ...base,
      getPage: async (cursor, signal) => {
        if (cursor === '100') {
          requests.push(cursor);
          return { items: [], next: null, childCount: 0, skipped: 0 };
        }
        return base.getPage(cursor, signal);
      },
    };
    expect((await runSlice(deps(connector, big))).status).toBe('done');
    expect(requests).toEqual([null, '100', null, '100']);
    expect((await db.items.get('reddit:t3_9001'))?.stillListed).toBe(true);
    expect((await getSyncState('reddit'))?.job).toBeUndefined();
  });

  it('an empty first page while items are stored finishes without touching stillListed', async () => {
    await seedRealItem(9001);
    const requests: Array<string | null> = [];
    expect((await runSlice(deps(listOf([], requests), big))).status).toBe('done');
    expect(requests).toEqual([null]);
    expect((await db.items.get('reddit:t3_9001'))?.stillListed).toBe(true);
    expect(await realIds()).toHaveLength(1);
  });

  it('an account with zero saves completes reachedEnd with no items', async () => {
    expect((await runSlice(deps(listOf([]), big))).status).toBe('done');
    const row = (await getSyncState('reddit'))!;
    expect(row.lastFullImport?.outcome).toBe('reachedEnd');
    expect(row.job).toBeUndefined();
    expect(await realIds()).toHaveLength(0);
  });
});

describe('account switch (CONTEXT: accumulate)', () => {
  it('a changed account name updates accountName and keeps every earlier item', async () => {
    await upsertSyncState('reddit', { accountName: 'old_account' });
    await runSlice(deps(listOf(range(0, TOTAL)), big));
    expect((await getSyncState('reddit'))?.accountName).toBe('tester');

    const other: Connector = { ...listOf(range(1000, 1010)), account: async () => ({ name: 'second_account' }) };
    await runSlice(deps(other, { ...big, startIfIdle: { forceBackfill: true } }));
    expect((await getSyncState('reddit'))?.accountName).toBe('second_account');
    expect(await realIds()).toHaveLength(TOTAL + 10);
  });
});

describe('a disconnect that lands mid-request (WR-04)', () => {
  it('the stale-cursor restart does not write a job back onto the disconnected row', async () => {
    await upsertSyncState('reddit', {
      job: { id: 'job-1', mode: 'backfill', cursor: 'stale', pageIndex: 2, itemsSeen: 200, startedAt: 1 },
    });
    const connector: Connector = {
      platform: 'reddit',
      account: async () => ({ name: 'tester' }),
      getPage: async () => {
        await disconnectPlatform('reddit', { deleteData: false });
        return { items: [], next: null, childCount: 0, skipped: 0 };
      },
    };
    const result = await runSlice(deps(connector));
    expect(result.status).toBe('aborted');
    const row = (await getSyncState('reddit'))!;
    expect(row.connected).toBe(false);
    expect(row.job).toBeUndefined();
    expect(row.lease).toBeUndefined();
  });

  it('the account write does not undo a disconnect that lands during the account lookup', async () => {
    const connector: Connector = {
      ...listing(),
      account: async () => {
        await disconnectPlatform('reddit', { deleteData: false });
        return { name: 'tester' };
      },
    };
    const result = await runSlice(deps(connector));
    expect(result.status).toBe('aborted');
    const row = (await getSyncState('reddit'))!;
    expect(row.connected).toBe(false);
    expect(row.accountName).toBeUndefined();
    expect(row.job).toBeUndefined();
  });
});

/** A connector that answers each cursor with a prepared page (`null` cursor is the key 'top'). */
function byCursor(pages: Record<string, Page>, requests: Array<string | null> = []): Connector {
  return {
    platform: 'reddit',
    account: async () => ({ name: 'tester' }),
    getPage: async (cursor): Promise<Page> => {
      requests.push(cursor);
      const found = pages[cursor ?? 'top'];
      if (!found) throw new Error(`no prepared page for ${cursor}`);
      return found;
    },
  };
}

const pageOf = (numbers: number[], over: Partial<Page> = {}): Page => ({
  items: numbers.map(item),
  next: null,
  childCount: numbers.length,
  skipped: 0,
  ...over,
});

describe('engine options for capture and two-list platforms (SYNC-08)', () => {
  it('capHint null: a 15-page walk ending with next null is reachedEnd, not hitCap', async () => {
    await runSlice(deps(listOf(range(0, 1500), [], { size: 100 }), { ...big, capHint: null }));
    expect((await getSyncState('reddit'))?.lastFullImport?.outcome).toBe('reachedEnd');
  });

  it('capHint undefined keeps the 10 pages / 900 items default', async () => {
    await runSlice(deps(listOf(range(0, 1000), [], { size: 100 }), big));
    expect((await getSyncState('reddit'))?.lastFullImport?.outcome).toBe('hitCap');
  });

  it('an empty page with exhausted true past the start ends the job done, with no restart from the top', async () => {
    const requests: Array<string | null> = [];
    const connector = byCursor(
      {
        top: pageOf(range(0, 3), { next: '100' }),
        '100': pageOf([], { next: '200', exhausted: true }),
      },
      requests,
    );
    expect((await runSlice(deps(connector, big))).status).toBe('done');
    expect(requests).toEqual([null, '100']);
    const row = (await getSyncState('reddit'))!;
    expect(row.job).toBeUndefined();
    expect(row.firstImportDone).toBe(true);
    expect(row.lastFullImport?.outcome).toBe('reachedEnd');
  });

  it('requestTimeoutMs overrides the 20 s default for the slice', async () => {
    const hang: Connector = {
      platform: 'reddit',
      account: async () => ({ name: 'tester' }),
      getPage: (_cursor, signal) =>
        new Promise<Page>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
    };
    const result = await runSlice(deps(hang, { ...big, requestTimeoutMs: 20 }));
    expect(result.status).toBe('error');
    expect((await getSyncState('reddit'))?.error?.kind).toBe('network');
  });
});

describe('a drained first-response read (04-UI-SPEC open item 4)', () => {
  it('in an incremental job: the job is cleared, nothing is unlisted, the history is unchanged, the next run starts at the top', async () => {
    await importAll();
    await seedRealItem(9001);
    const before = (await getSyncState('reddit'))!;
    const requests: Array<string | null> = [];
    const drained = byCursor({ top: pageOf([1000, 1001], { next: '100', drained: true }) }, requests);

    expect((await runSlice(deps(drained, { ...big, startIfIdle: {} }))).status).toBe('done');
    expect(requests).toEqual([null]);
    const row = (await getSyncState('reddit'))!;
    expect(row.job).toBeUndefined();
    expect(row.lastFullImport).toEqual(before.lastFullImport);
    expect(row.firstImportDone).toBe(true);
    expect((await db.items.get('reddit:t3_9001'))?.stillListed).toBe(true);

    const again: Array<string | null> = [];
    await runSlice(deps(listOf(range(0, 5), again), { ...big, startIfIdle: {} }));
    expect(again[0]).toBeNull();
  });

  it('in a backfill job: the items commit and the run returns done, never more; the import stays unfinished', async () => {
    await seedRealItem(9001);
    const requests: Array<string | null> = [];
    const drained = byCursor({ top: pageOf(range(0, 5), { next: '100', drained: true }) }, requests);

    const result = await runSlice(deps(drained, big));
    expect(result.status).toBe('done');
    expect(requests).toEqual([null]);
    expect(await realIds()).toHaveLength(6);
    const row = (await getSyncState('reddit'))!;
    expect(row.job).toBeUndefined();
    expect(row.firstImportDone).toBe(false);
    expect(row.lastFullImport).toBeUndefined();
    expect(row.lastSyncedAt).toBeDefined();
    expect((await db.items.get('reddit:t3_9001'))?.stillListed).toBe(true);
  });
});

describe('a partial page ends the walk honestly (Page.partial)', () => {
  it('backfill at pageIndex 1: items commit, partialImport is recorded, nothing is finished, unlisted or counted as a failure', async () => {
    await seedRealItem(9001);
    await upsertSyncState('reddit', { consecutiveFailures: 2 });
    const requests: Array<string | null> = [];
    const connector = byCursor(
      {
        top: pageOf(range(0, 3), { next: '100' }),
        '100': pageOf(range(3, 5), { next: '200', partial: { lists: ['watch_later'] } }),
      },
      requests,
    );

    expect((await runSlice(deps(connector, big))).status).toBe('done');
    expect(requests).toEqual([null, '100']);
    expect(await realIds()).toHaveLength(6);
    const row = (await getSyncState('reddit'))!;
    expect(row.job).toBeUndefined();
    expect(row.lastSyncedAt).toBeDefined();
    expect(row.partialImport?.lists).toEqual(['watch_later']);
    expect(row.partialImport?.at).toBeDefined();
    expect(row.firstImportDone).toBe(false);
    expect(row.lastFullImport).toBeUndefined();
    expect(row.error).toBeUndefined();
    expect(row.consecutiveFailures).toBeUndefined();
    expect((await db.items.get('reddit:t3_9001'))?.stillListed).toBe(true);
  });

  it('a partial page with no items does not run the empty-page restart', async () => {
    const requests: Array<string | null> = [];
    const connector = byCursor(
      {
        top: pageOf(range(0, 3), { next: '100' }),
        '100': pageOf([], { next: null, partial: { lists: ['watch_later'] } }),
      },
      requests,
    );
    expect((await runSlice(deps(connector, big))).status).toBe('done');
    expect(requests).toEqual([null, '100']);
    expect((await getSyncState('reddit'))?.partialImport?.lists).toEqual(['watch_later']);
  });

  it('the next slice starts a new backfill from the top, and reaching the end clears partialImport', async () => {
    await upsertSyncState('reddit', { job: undefined, partialImport: { at: 5, lists: ['watch_later'] } });
    const requests: Array<string | null> = [];
    await runSlice(deps(listOf(range(0, 150), requests), { ...big, startIfIdle: {} }));
    expect(requests).toEqual([null, '100']);
    const row = (await getSyncState('reddit'))!;
    expect(row.partialImport).toBeUndefined();
    expect(row.firstImportDone).toBe(true);
    expect(row.lastFullImport).toBeDefined();
  });

  it('in an incremental job: the same commit, and lastFullImport stays as it was', async () => {
    await importAll();
    const before = (await getSyncState('reddit'))!.lastFullImport;
    const connector = byCursor({ top: pageOf([1000], { next: '100', partial: { lists: ['liked'] } }) });
    expect((await runSlice(deps(connector, { ...big, startIfIdle: {} }))).status).toBe('done');
    const row = (await getSyncState('reddit'))!;
    expect(row.job).toBeUndefined();
    expect(row.partialImport?.lists).toEqual(['liked']);
    expect(row.lastFullImport).toEqual(before);
  });
});

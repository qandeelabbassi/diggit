import { beforeEach, describe, expect, it } from 'vitest';
import { ConnectorError, type Connector, type NormalizedItem, type Page } from '@/connectors/types';
import { db } from '@/db/db';
import { runSlice, type SliceDeps } from '@/sync/engine';
import { getSyncState, isAutoRetryStopped, upsertSyncState } from '@/sync/store';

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

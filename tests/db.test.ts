import Dexie from 'dexie';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db, type Item } from '@/db/db';
import { getSeq, removeDemo, seedDemo } from '@/db/items';
import { buildStandardLibrary } from '@/demo/standard-library';

const NOW = Date.UTC(2026, 10, 1, 12);

const realItem: Item = {
  id: 'x:1234567890',
  platform: 'x',
  author: 'A Real Person',
  text: 'A real saved item that Phase 2 would write.',
  url: 'https://example.invalid/not-a-real-url',
  dateKind: 'saved',
  sortDate: NOW,
  isDemo: 0,
};

beforeEach(async () => {
  await db.open();
  await db.items.clear();
  await db.meta.clear();
  await db.syncState.clear();
  await db.embeddings.clear();
});

describe('seedDemo', () => {
  it('leaves exactly 40 demo rows when called twice', async () => {
    await seedDemo(buildStandardLibrary(NOW));
    await seedDemo(buildStandardLibrary(NOW));
    expect(await db.items.count()).toBe(40);
    expect(await db.items.where('isDemo').equals(1).count()).toBe(40);
  });

  it('keeps a non-demo row intact', async () => {
    await db.items.put(realItem);
    await seedDemo(buildStandardLibrary(NOW));
    expect(await db.items.get(realItem.id)).toEqual(realItem);
    expect(await db.items.count()).toBe(41);
  });

  it('increments meta.seq by exactly 1 per seed', async () => {
    expect(await getSeq()).toBe(0);
    await seedDemo(buildStandardLibrary(NOW));
    expect(await getSeq()).toBe(1);
    await seedDemo(buildStandardLibrary(NOW));
    expect(await getSeq()).toBe(2);
  });

  it('leaves zero demo rows and an unchanged seq when aborted after the first chunk', async () => {
    const outcome = await seedDemo(buildStandardLibrary(NOW), () => {
      throw new Error('simulated crash after first chunk');
    }).then(
      () => 'resolved',
      (error: Error) => error.message,
    );
    expect(outcome).toBe('simulated crash after first chunk');
    expect(await db.items.where('isDemo').equals(1).count()).toBe(0);
    expect(await getSeq()).toBe(0);
  });
});

describe('removeDemo', () => {
  it('removes demo rows and keeps a non-demo row intact', async () => {
    await db.items.put(realItem);
    await seedDemo(buildStandardLibrary(NOW));
    await removeDemo();
    expect(await db.items.where('isDemo').equals(1).count()).toBe(0);
    expect(await db.items.get(realItem.id)).toEqual(realItem);
  });

  it('increments meta.seq by exactly 1', async () => {
    await seedDemo(buildStandardLibrary(NOW));
    const before = await getSeq();
    await removeDemo();
    expect(await getSeq()).toBe(before + 1);
  });
});

describe('Dexie v1 to v2 upgrade', () => {
  it('keeps every Phase 1 demo item and adds an empty syncState table', async () => {
    db.close();
    await Dexie.delete('diggit');

    const v1 = new Dexie('diggit');
    v1.version(1).stores({ items: 'id, sortDate, platform, isDemo', meta: 'key' });
    const demo = buildStandardLibrary(NOW);
    await v1.table('items').bulkPut(demo);
    await v1.table('meta').put({ key: 'seq', value: 1 });
    v1.close();

    await db.open();
    expect(await db.items.count()).toBe(demo.length);
    expect(await db.items.where('isDemo').equals(1).count()).toBe(demo.length);
    expect(await getSeq()).toBe(1);
    expect(await db.syncState.count()).toBe(0);
  });
});

describe('Dexie v2 to v3 upgrade', () => {
  it('keeps items and syncState and adds an empty embeddings table', async () => {
    db.close();
    await Dexie.delete('diggit');

    const v2 = new Dexie('diggit');
    v2.version(2).stores({
      items: 'id, sortDate, platform, isDemo, [platform+isDemo]',
      meta: 'key',
      syncState: 'platform',
    });
    const demo = buildStandardLibrary(NOW);
    await v2.table('items').bulkPut(demo);
    await v2.table('meta').put({ key: 'seq', value: 4 });
    await v2.table('syncState').put({ platform: 'reddit', connected: true, firstImportDone: true, skipped: 0 });
    v2.close();

    await db.open();
    expect(await db.items.count()).toBe(demo.length);
    expect(await getSeq()).toBe(4);
    expect((await db.syncState.get('reddit'))?.connected).toBe(true);
    expect(await db.embeddings.count()).toBe(0);

    // The new table stores typed arrays natively and is indexed by embedder space.
    await db.embeddings.put({ id: demo[0]!.id, embedderId: 'leaf-ir:q8:t1', vec: new Float32Array([0.5, 0.25]), srcDate: NOW });
    const row = await db.embeddings.where('embedderId').equals('leaf-ir:q8:t1').first();
    expect(row?.id).toBe(demo[0]!.id);
    expect(Array.from(row!.vec)).toEqual([0.5, 0.25]);
  });
});

describe('real and demo rows', () => {
  const realReddit: Item = { ...realItem, id: 'reddit:t3_abc', platform: 'reddit' };

  it('removeDemo deletes only isDemo 1 rows and spares real Reddit rows', async () => {
    await db.items.put(realReddit);
    await seedDemo(buildStandardLibrary(NOW));
    await removeDemo();
    expect(await db.items.where('isDemo').equals(1).count()).toBe(0);
    expect(await db.items.get(realReddit.id)).toEqual(realReddit);
  });

  it('[platform+isDemo] counts only real Reddit rows', async () => {
    await db.items.put(realReddit);
    await seedDemo(buildStandardLibrary(NOW));
    const demoReddit = await db.items.where('[platform+isDemo]').equals(['reddit', 1]).count();
    expect(demoReddit).toBeGreaterThan(0);
    expect(await db.items.where('[platform+isDemo]').equals(['reddit', 0]).count()).toBe(1);
  });
});

describe('schema upgrades', () => {
  afterAll(async () => {
    db.close();
    await Dexie.delete('diggit');
  });

  it('lets a second connection open a higher IndexedDB version without blocking', async () => {
    await db.open();
    let blocked = false;
    const upgraded = await new Promise<boolean>((resolve, reject) => {
      // Dexie multiplies its declared version by 10, so schema version 3 is IndexedDB version 30.
      const req = indexedDB.open('diggit', 100);
      req.onblocked = () => {
        blocked = true;
      };
      req.onupgradeneeded = () => undefined;
      req.onsuccess = () => {
        req.result.close();
        resolve(true);
      };
      req.onerror = () => reject(req.error);
    });
    expect(upgraded).toBe(true);
    expect(blocked).toBe(false);
  });
});

// Spike S1/S4 and the EMB-01 runtime proof: the bundled model embeds text inside the offscreen embed Worker,
// WebGPU first, WASM q8 fallback, no network. The `embed.debug` seam exists in non-production builds only.
// Run headed with E2E_HEADED=1 to measure WebGPU where the headless shell has no adapter.
import { chromium, test as base, type BrowserContext, type Worker } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MODELS, SHIPPED_MODEL } from '../src/embed/config';

const EXT = path.resolve(import.meta.dirname, '..', '.output', 'chrome-mv3-e2e');
const HEADED = process.env.E2E_HEADED === '1';
const DIM = MODELS[SHIPPED_MODEL].dim;

const test = base.extend<{ context: BrowserContext; sw: Worker }>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diggit-pw-'));
    const ctx = await chromium.launchPersistentContext(dir, {
      channel: 'chromium',
      headless: !HEADED,
      args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
    });
    await use(ctx);
    await ctx.close();
    fs.rmSync(dir, { recursive: true, force: true });
  },
  sw: async ({ context }, use) => {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    await use(sw);
  },
});
const { expect } = base;

interface DebugData {
  texts: string[];
  device?: 'webgpu' | 'wasm';
  loseDevice?: boolean;
  model?: string;
  keep?: boolean;
}
interface DebugResult {
  backend: 'webgpu' | 'wasm' | null;
  embedderId: string;
  dims: number;
  vectors: number[][];
  ms: number;
  failure?: string;
  spaceChanges: string[];
  deviceDestroyed?: boolean;
}

function embed(sw: Worker, data: DebugData): Promise<DebugResult> {
  return sw.evaluate(
    (payload) =>
      (
        globalThis as unknown as { diggitTestHooks: { embedDebug(d: unknown): Promise<unknown> } }
      ).diggitTestHooks.embedDebug(payload) as Promise<DebugResult>,
    data,
  );
}

const SENTENCES = [
  'How do agencies decide what to charge clients on a monthly retainer?',
  'A long thread about pricing models for marketing agencies, retainers versus project fees.',
  'Slow-cooked lamb shoulder with rosemary, garlic and anchovies, roasted for six hours.',
];

const dot = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + v * b[i]!, 0);

/** Requests to anything that is not the extension itself (offline-proof: nothing should leave the browser). */
function trackRemote(context: BrowserContext): string[] {
  const remote: string[] = [];
  context.on('request', (request) => {
    const url = request.url();
    if (!url.startsWith('chrome-extension://') && !url.startsWith('data:') && !url.startsWith('blob:') && !url.startsWith('about:')) {
      remote.push(url);
    }
  });
  return remote;
}

test.describe('embed spike', () => {
  test.setTimeout(150_000);

  test('wasm q8: embeds three sentences from the bundled files, unit-norm, relevant ranks above irrelevant', async ({ sw, context }) => {
    const remote = trackRemote(context);
    const result = await embed(sw, { texts: SENTENCES, device: 'wasm' });
    console.log(`backend: ${result.backend} embedderId=${result.embedderId} dims=${result.dims} ms=${result.ms.toFixed(0)}`);
    expect(result.failure).toBeUndefined();
    expect(result.backend).toBe('wasm');
    expect(result.dims).toBe(DIM);
    expect(result.embedderId).toBe(`${SHIPPED_MODEL}:t1`);
    for (const vector of result.vectors) expect(dot(vector, vector)).toBeCloseTo(1, 3);
    expect(dot(result.vectors[0]!, result.vectors[1]!)).toBeGreaterThan(dot(result.vectors[0]!, result.vectors[2]!));
    expect(remote).toEqual([]);
  });

  test('throughput: warm docs/s and one-sentence latency on each available backend', async ({ sw }) => {
    const batch = Array.from({ length: 32 }, (_v, i) => `${SENTENCES[i % SENTENCES.length]} (${i})`);
    for (const device of ['wasm', 'webgpu'] as const) {
      const cold = await embed(sw, { texts: batch, device });
      if (device === 'webgpu' && cold.backend !== 'webgpu') {
        console.log(`throughput: webgpu unavailable here (fell back to ${cold.backend}), not measured`);
        continue;
      }
      // Same session, same shapes: the second batch is the steady state a backfill runs in.
      const warm = await embed(sw, { texts: batch, device, keep: true });
      const single = await embed(sw, { texts: [SENTENCES[1]!], device, keep: true });
      const single2 = await embed(sw, { texts: [SENTENCES[2]!], device, keep: true });
      console.log(
        `throughput: ${device} backend=${warm.backend} cold32=${cold.ms.toFixed(0)}ms (${(batch.length / (cold.ms / 1000)).toFixed(0)} docs/s) ` +
          `warm32=${warm.ms.toFixed(0)}ms (${(batch.length / (warm.ms / 1000)).toFixed(0)} docs/s) ` +
          `single=${single.ms.toFixed(0)}/${single2.ms.toFixed(0)}ms embedderId=${warm.embedderId}`,
      );
      expect(warm.failure).toBeUndefined();
    }
  });

  test('webgpu fp16 when an adapter with shader-f16 exists, otherwise a logged fallback to wasm q8', async ({ sw, context }) => {
    // navigator.gpu exists only in a secure context: probe from an extension page, not about:blank.
    const probe = await context.newPage();
    await probe.goto(`chrome-extension://${sw.url().split('/')[2]}/offscreen.html`);
    const gpu = await probe.evaluate(async () => {
      const gpuApi = (navigator as unknown as { gpu?: { requestAdapter(): Promise<{ features: { has(n: string): boolean } } | null> } }).gpu;
      if (!gpuApi) return 'navigator.gpu missing';
      const adapter = await gpuApi.requestAdapter();
      if (!adapter) return 'no adapter';
      return adapter.features.has('shader-f16') ? 'adapter with shader-f16' : 'adapter without shader-f16';
    });
    await probe.close();
    console.log(`webgpu page probe (${HEADED ? 'headed' : 'headless'}): ${gpu}`);

    const result = await embed(sw, { texts: SENTENCES, device: 'webgpu' });
    console.log(`backend: ${result.backend} embedderId=${result.embedderId} ms=${result.ms.toFixed(0)} (page probe: ${gpu})`);
    expect(result.failure).toBeUndefined();
    if (gpu !== 'adapter with shader-f16') {
      // Init order is webgpu first and then wasm: with no usable adapter the fallback must succeed.
      expect(result.backend).toBe('wasm');
      expect(result.embedderId).toBe(`${SHIPPED_MODEL}:t1`);
      test.skip(true, `WebGPU fp16 not measurable here: ${gpu}. Rerun with E2E_HEADED=1.`);
    }
    // S1: an adapter exists on the page. If the Worker could not use it, that is a placement decision, not a fallback.
    expect(result.backend).toBe('webgpu');
    expect(result.embedderId).toBe(`${SHIPPED_MODEL}:t1`);
    expect(result.dims).toBe(DIM);
    expect(dot(result.vectors[0]!, result.vectors[1]!)).toBeGreaterThan(dot(result.vectors[0]!, result.vectors[2]!));
  });

  test('a lost WebGPU device falls back to wasm q8 and stays in the one shared embedder space', async ({ sw }) => {
    const result = await embed(sw, { texts: SENTENCES, device: 'webgpu', loseDevice: true });
    console.log(
      `loseDevice: failure=${result.failure} backend=${result.backend} embedderId=${result.embedderId} destroyed=${result.deviceDestroyed} spaces=${result.spaceChanges.join(',')}`,
    );
    if (!result.deviceDestroyed) test.skip(true, 'No live WebGPU device to destroy here. Rerun with E2E_HEADED=1.');
    expect(result.failure).toBeUndefined();
    expect(result.backend).toBe('wasm');
    expect(result.embedderId).toBe(`${SHIPPED_MODEL}:t1`);
    expect(result.spaceChanges.every((id) => id === `${SHIPPED_MODEL}:t1`)).toBe(true);
    expect(result.dims).toBe(DIM);
  });

  test('offline: the wasm probe still succeeds with the network off and no request leaves the extension', async ({ sw, context }) => {
    const remote = trackRemote(context);
    await context.setOffline(true);
    const result = await embed(sw, { texts: SENTENCES, device: 'wasm' });
    console.log(`offline backend: ${result.backend} ms=${result.ms.toFixed(0)}`);
    expect(result.failure).toBeUndefined();
    expect(result.backend).toBe('wasm');
    expect(remote).toEqual([]);
  });

  test('a model that is not bundled fails with the closed kind "load" inside the watchdog, with no request out', async ({ sw, context }) => {
    const remote = trackRemote(context);
    const start = Date.now();
    // leaf-ir is a candidate that is no longer packaged (the package ships SHIPPED_MODEL only).
    const result = await embed(sw, { texts: SENTENCES, model: 'leaf-ir' });
    console.log(`missing model: failure=${result.failure} after ${Date.now() - start} ms`);
    expect(result.failure).toBe('load');
    expect(result.backend).toBeNull();
    expect(Date.now() - start).toBeLessThan(60_000);
    expect(remote).toEqual([]);
  });
});

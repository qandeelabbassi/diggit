import fs from 'node:fs';
import path from 'node:path';
import type { Worker } from '@playwright/test';
import { expect, openApp, test } from './fixtures';

// Parity (D-03, D-08): the same library and queries through the real browser pipeline on WebGPU fp16 and on
// WASM q8. Each backend's hybrid top-10 id lists are written to the gitignored eval/local/browser-<backend>.json
// and compared with the Node q8 lists by `EVAL_PARITY=1 pnpm eval`. Nothing here prints a query, an id or a text.
// Run it headed when headless has no WebGPU adapter: `pnpm exec playwright test e2e/eval-parity.spec.ts --headed`.
const LOCAL = path.resolve(import.meta.dirname, '..', 'eval', 'local');
const LIBRARY = path.join(LOCAL, 'library.json');
const QUERIES = path.join(LOCAL, 'queries.json');

interface Hooks {
  diggitTestHooks: {
    embedDebug(d: unknown): Promise<{ backend: 'webgpu' | 'wasm' | null; embedderId: string; failure?: string }>;
    embedStatus(): Promise<{ state: string; n: number; m: number; k: number; backend: 'webgpu' | 'wasm' | null }>;
    searchStatus(): Promise<{ vectors: number }>;
    searchSemantic(query: string, mode: 'hybrid' | 'keyword' | 'meaning'): Promise<{ ids: string[] }>;
  };
}

const embedStatus = (sw: Worker) => sw.evaluate(() => (globalThis as unknown as Hooks).diggitTestHooks.embedStatus());

test.skip(!fs.existsSync(QUERIES) || !fs.existsSync(LIBRARY), 'eval/local/queries.json or library.json is absent (see eval/queries.example.json)');
test.describe.configure({ mode: 'serial' });
test.setTimeout(300_000);

test('parity: browser WebGPU fp16 and WASM q8 top-10 lists for the local library', async ({ sw, context, extensionId }) => {
  const queries = (JSON.parse(fs.readFileSync(QUERIES, 'utf8')) as { query: string }[]).map((q) => q.query);
  const library = JSON.parse(fs.readFileSync(LIBRARY, 'utf8')) as { items: { id: string }[] };
  const total = library.items.length;

  // The model must be on (`meaning: true`); the library comes in through the dev eval helper's import hook.
  await openApp(sw, context, { meaning: true });
  const helper = await context.newPage();
  await helper.goto(`chrome-extension://${extensionId}/eval-helper.html`);
  await helper.waitForFunction(() => 'diggitEvalHooks' in globalThis);
  const imported = await helper.evaluate(
    (lib) => (globalThis as unknown as { diggitEvalHooks: { importLibrary(l: unknown): Promise<number> } }).diggitEvalHooks.importLibrary(lib),
    library,
  );
  expect(imported).toBe(total);

  const adapter = await helper.evaluate(async () => {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<{ features: { has(n: string): boolean } } | null> } }).gpu;
    if (!gpu) return 'no navigator.gpu';
    const a = await gpu.requestAdapter();
    return a ? (a.features.has('shader-f16') ? 'adapter with shader-f16' : 'adapter without shader-f16') : 'no adapter';
  });
  console.log(`parity: webgpu availability in this browser: ${adapter}`);

  // The offscreen document is created on demand; its message handlers exist a moment after creation.
  await expect
    .poll(
      () =>
        sw
          .evaluate(() => (globalThis as unknown as Hooks).diggitTestHooks.searchStatus())
          .then(() => true)
          .catch(() => false),
      { timeout: 30_000 },
    )
    .toBe(true);

  for (const device of ['webgpu', 'wasm'] as const) {
    const init = await sw.evaluate(
      (d) => (globalThis as unknown as Hooks).diggitTestHooks.embedDebug({ texts: ['warm up'], device: d }),
      device,
    );
    console.log(`parity ${device}: requested, ran on ${String(init.backend)}`);
    // A WebGPU request that silently ran on WASM would write WASM lists under the WebGPU name.
    expect(init.backend, `${device} parity needs a real ${device} backend (${adapter})`).toBe(device);

    // Wait until the backfill of this backend's embedder space is complete and the search Worker holds every vector.
    await expect
      .poll(
        async () => {
          const s = await embedStatus(sw);
          const v = (await sw.evaluate(() => (globalThis as unknown as Hooks).diggitTestHooks.searchStatus())).vectors;
          return s.state === 'ready' && s.backend === device && s.m > 0 && s.m + s.k === total && s.n === s.m && v === s.m;
        },
        { timeout: 240_000, intervals: [500, 1000, 2000] },
      )
      .toBe(true);

    const lists: string[][] = [];
    for (const query of queries) {
      const reply = await sw.evaluate(
        (q) => (globalThis as unknown as Hooks).diggitTestHooks.searchSemantic(q, 'hybrid'),
        query,
      );
      lists.push(reply.ids.slice(0, 10));
    }
    fs.writeFileSync(path.join(LOCAL, `browser-${device}.json`), JSON.stringify(lists));
    console.log(`parity ${device}: wrote ${lists.length} top-10 lists to eval/local/browser-${device}.json`);
    expect(lists.length).toBe(queries.length);
  }
});

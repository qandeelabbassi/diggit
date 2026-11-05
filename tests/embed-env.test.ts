import { describe, expect, it, vi } from 'vitest';
import { configureTransformersEnv, type TransformersEnvLike } from '@/embed/env';

const BASE = 'chrome-extension://abcdefghijklmnop/assets/embed.worker-abc123.js';

interface FakeWasm {
  wasmPaths: unknown;
  numThreads: number;
  proxy: boolean;
}

function fakeEnv() {
  const wasm: FakeWasm = { wasmPaths: 'https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/', numThreads: 4, proxy: true };
  const fetchSpy = vi.fn(async () => ({ ok: true }));
  const env = {
    allowLocalModels: false,
    allowRemoteModels: true,
    localModelPath: '/models/',
    useBrowserCache: true,
    useWasmCache: true,
    backends: { onnx: { wasm } },
    fetch: fetchSpy,
  };
  configureTransformersEnv(env as unknown as TransformersEnvLike, BASE);
  return { env: env as unknown as TransformersEnvLike & { fetch: (url: string | URL, init?: unknown) => Promise<unknown> }, wasm, fetchSpy };
}

describe('configureTransformersEnv', () => {
  it('turns off every remote and cache switch and enables local models', () => {
    const { env } = fakeEnv();
    expect(env.allowLocalModels).toBe(true);
    expect(env.allowRemoteModels).toBe(false);
    expect(env.useBrowserCache).toBe(false);
    expect(env.useWasmCache).toBe(false);
  });

  it('points models and the ORT runtime at chrome-extension:// URLs only', () => {
    const { env, wasm } = fakeEnv();
    expect(env.localModelPath).toBe('chrome-extension://abcdefghijklmnop/models/');
    expect(wasm.wasmPaths).toEqual({
      mjs: 'chrome-extension://abcdefghijklmnop/ort/ort-wasm-simd-threaded.asyncify.mjs',
      wasm: 'chrome-extension://abcdefghijklmnop/ort/ort-wasm-simd-threaded.asyncify.wasm',
    });
  });

  it('runs ORT single-threaded and without a proxy worker', () => {
    const { wasm } = fakeEnv();
    expect(wasm.numThreads).toBe(1);
    expect(wasm.proxy).toBe(false);
  });

  it.each([
    'https://huggingface.co/onnx-community/mdbr-leaf-ir-ONNX/resolve/main/config.json',
    'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0/dist/ort-wasm-simd-threaded.asyncify.wasm',
    'chrome-extension://other-id/models/config.json',
    'http://localhost/models/config.json',
    'data:text/plain,hello',
  ])('blocks a fetch outside the extension origin: %s', (url) => {
    const { env, fetchSpy } = fakeEnv();
    expect(() => env.fetch(url)).toThrow('Blocked non-local fetch');
    expect(() => env.fetch(new URL(url))).toThrow('Blocked non-local fetch');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('allows the extension own origin and passes the request through', async () => {
    const { env, fetchSpy } = fakeEnv();
    const url = 'chrome-extension://abcdefghijklmnop/models/onnx-community/mdbr-leaf-ir-ONNX/config.json';
    await env.fetch(url, { method: 'GET' });
    expect(fetchSpy).toHaveBeenCalledWith(url, { method: 'GET' });
  });

  it('resolves a relative URL against the extension origin', async () => {
    const { env, fetchSpy } = fakeEnv();
    await env.fetch('/models/config.json');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

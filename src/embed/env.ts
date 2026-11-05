// The only file that writes transformers.js / ONNX Runtime `env` (EMB-01, T-03-04, T-03-06). Every switch
// that could reach a remote origin is set here and unit-tested, and an origin guard wraps `env.fetch` so a
// URL outside the extension throws instead of leaving the browser. Defaults are dangerous: ORT fetches its
// runtime from cdn.jsdelivr.net and transformers.js downloads models from huggingface.co.
import type { env as TransformersEnv } from '@huggingface/transformers';

export type TransformersEnvLike = typeof TransformersEnv;

/** `scheme://host`. `URL.origin` is the string "null" for chrome-extension:// URLs outside a browser, so build it by hand. */
function originOf(url: URL): string {
  return `${url.protocol}//${url.host}`;
}

/** Message of the error thrown for any fetch outside the extension origin. assert-build looks for this string in the worker chunk. */
export const BLOCKED_FETCH_MESSAGE = 'Blocked non-local fetch';

/**
 * @param env transformers.js `env` (or a structural stand-in in tests)
 * @param baseUrl any URL on the extension origin, e.g. `self.location.href` inside the embed Worker
 */
export function configureTransformersEnv(env: TransformersEnvLike, baseUrl: string): void {
  const base = new URL('/', baseUrl);
  const origin = originOf(base);

  env.allowLocalModels = true; // false by default in a Worker; with remote off that would disable loading entirely
  env.allowRemoteModels = false; // a missing local file is an error, never a download
  env.localModelPath = new URL('models/', base).href;
  env.useBrowserCache = false; // do not copy ~70 MB of bundled model into Cache Storage
  env.useWasmCache = false; // avoids the blob: factory path, which the extension CSP would block

  const wasm = (env.backends.onnx as unknown as { wasm: { wasmPaths: unknown; numThreads: number; proxy: boolean } }).wasm;
  wasm.wasmPaths = {
    mjs: new URL('ort/ort-wasm-simd-threaded.asyncify.mjs', base).href,
    wasm: new URL('ort/ort-wasm-simd-threaded.asyncify.wasm', base).href,
  };
  wasm.numThreads = 1; // threaded WASM needs COEP/COOP, which would block cross-origin images on extension pages
  wasm.proxy = false;

  const local = env.fetch;
  env.fetch = ((input: string | URL, init?: unknown) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as { url: string }).url;
    let target: URL;
    try {
      target = new URL(raw, base);
    } catch {
      throw new Error(BLOCKED_FETCH_MESSAGE);
    }
    if (originOf(target) !== origin) throw new Error(BLOCKED_FETCH_MESSAGE);
    return local(input, init);
  }) as typeof env.fetch;
}

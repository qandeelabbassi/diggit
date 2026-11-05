// Node eval host for the shared Embedder (spike S3). Local files only: allowRemoteModels is false and the
// custom fetch refuses http(s), so a missing model is an error, never a download. Same HF id strings and
// directory layout as the browser.
//
// Why the browser build of transformers.js and onnxruntime-web WASM, not transformers.node.mjs:
// onnxruntime-node 1.30.0 ships no darwin/x64 native binding, and its postinstall only fetches Linux CUDA
// files, so on an Intel Mac the Node build cannot load at all (found in 03-02; enabling the postinstall
// does not help). The browser build runs the identical ONNX graphs on ORT-web WASM q8, which is also the
// production fallback path, so the Node numbers are the WASM numbers. transformers.web.js decides
// "am I in Node" once at import time (process.release.name), so it is imported with that value shimmed
// to a non-Node name and restored immediately; afterwards files are served through env.fetch.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import type * as TransformersModule from '@huggingface/transformers';
import { Embedder, type TransformersLike } from '@/embed/embedder';
import type { ModelKey } from '@/embed/config';

export const MODELS_DIR = path.resolve(process.cwd(), 'eval', 'models');
const ORT_DIR = path.resolve(process.cwd(), 'public', 'ort');

type Transformers = typeof TransformersModule;

async function importBrowserBuild(): Promise<Transformers> {
  const entry = path.join(fs.realpathSync(path.resolve(process.cwd(), 'node_modules', '@huggingface', 'transformers')), 'dist', 'transformers.web.js');
  const original = Object.getOwnPropertyDescriptor(process, 'release');
  Object.defineProperty(process, 'release', { value: { name: 'diggit-eval-host' }, configurable: true });
  try {
    return (await import(/* @vite-ignore */ pathToFileURL(entry).href)) as Transformers;
  } finally {
    if (original) Object.defineProperty(process, 'release', original);
  }
}

/** The only place the Node host touches transformers.js `env`. */
async function configure(): Promise<Transformers> {
  if (!fs.existsSync(path.join(ORT_DIR, 'ort-wasm-simd-threaded.asyncify.wasm'))) {
    throw new Error('public/ort is missing: run pnpm ort:copy');
  }
  const tjs = await importBrowserBuild();
  const env = tjs.env;
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.localModelPath = MODELS_DIR;
  env.useBrowserCache = false;
  env.useWasmCache = false;
  env.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (/^https?:/i.test(url)) throw new Error('Blocked non-local fetch');
    try {
      return new Response(fs.readFileSync(url.startsWith('file:') ? new URL(url) : url));
    } catch {
      return new Response(null, { status: 404 });
    }
  }) as typeof env.fetch;
  const wasm = (env.backends.onnx as unknown as { wasm: { numThreads: number; wasmPaths: unknown } }).wasm;
  wasm.numThreads = 1;
  wasm.wasmPaths = {
    mjs: pathToFileURL(path.join(ORT_DIR, 'ort-wasm-simd-threaded.asyncify.mjs')).href,
    wasm: pathToFileURL(path.join(ORT_DIR, 'ort-wasm-simd-threaded.asyncify.wasm')).href,
  };
  return tjs;
}

const transformers = await configure();

export function nodeTransformers(): Transformers {
  return transformers;
}

/** The same Embedder class as the extension, on ORT-web WASM with q8. */
export function makeNodeEmbedder(modelKey: ModelKey): Embedder {
  return new Embedder({
    transformers: transformers as unknown as TransformersLike,
    modelKey,
    preferDevice: 'wasm',
  });
}

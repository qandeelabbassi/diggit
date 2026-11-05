// Module Worker hosting the on-device Embedder inside the offscreen document (EMB-01, D-07, D-08). Inference
// runs here, never on the offscreen main thread, so a WASM batch cannot block chrome.runtime handling.
// Replies are rid-tagged; `ready`, `failed` and `space` are unsolicited. Raw errors never leave this file:
// they are classified into the closed FailureKind set first (T-03-08).
import * as transformers from '@huggingface/transformers';
import { MODELS, SHIPPED_MODEL, embedderIdFor, type Backend, type ModelKey } from './config';
import { TEXT_VERSION } from './embed-text';
import { Embedder, type TransformersLike } from './embedder';
import { configureTransformersEnv } from './env';
import { classifyFailure, type FailureKind } from './failure';

// WXT's tsconfig has no WebWorker lib, so type `self` through a minimal local interface.
interface WorkerScope {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent) => void) | null;
  location: { href: string };
}
const scope = self as unknown as WorkerScope;

/** The only caller of the env writer: runs before any from_pretrained. */
configureTransformersEnv(transformers.env, scope.location.href);

export type EmbedRequest =
  | { kind: 'init'; rid: number; device?: 'webgpu' | 'wasm'; model?: ModelKey }
  | { kind: 'embedQuery'; rid: number; text: string }
  | { kind: 'embedDocs'; rid: number; texts: string[] }
  | { kind: 'debug.loseDevice'; rid: number };

let embedder: Embedder | undefined;
let modelKey: ModelKey = SHIPPED_MODEL;
let initializing: Promise<void> | undefined;

function currentId(): string {
  return embedderIdFor(modelKey, embedder!.dtypeFamily, TEXT_VERSION);
}

function toBackend(backend: Backend): 'webgpu' | 'wasm' {
  return backend === 'webgpu' ? 'webgpu' : 'wasm';
}

async function init(device: 'webgpu' | 'wasm' | undefined, model: ModelKey | undefined): Promise<void> {
  if (embedder) await embedder.dispose();
  embedder = undefined;
  modelKey = model ?? SHIPPED_MODEL;
  const next = new Embedder({
    transformers: transformers as unknown as TransformersLike,
    modelKey,
    preferDevice: device,
    // A mid-run switch to WASM q8 is a different embedder space: tell the host so it never mixes them.
    onBackendChange: () => {
      scope.postMessage({ kind: 'space', embedderId: embedderIdFor(modelKey, next.dtypeFamily, TEXT_VERSION) });
    },
  });
  try {
    await next.init();
  } catch (error) {
    scope.postMessage({ kind: 'failed', failure: classifyFailure(error) });
    throw error;
  }
  embedder = next;
  scope.postMessage({ kind: 'ready', backend: toBackend(next.backend), embedderId: currentId() });
}

function validModel(value: unknown): ModelKey | undefined {
  return typeof value === 'string' && value in MODELS ? (value as ModelKey) : undefined;
}

/**
 * `restart` tells the host to replace this Worker. After a destroyed WebGPU device the ORT runtime in this
 * Worker is unusable even for WASM sessions (measured in spike S4), so a run that started on WebGPU and then
 * failed can only be recovered by a fresh Worker on WASM q8.
 */
function fail(rid: number, error: unknown, restart = false): void {
  const failure: FailureKind = classifyFailure(error);
  scope.postMessage(restart ? { rid, failure, restart: true } : { rid, failure });
}

scope.onmessage = (event) => {
  const msg = event.data as EmbedRequest;
  if (msg.kind === 'init') {
    const device = msg.device === 'webgpu' || msg.device === 'wasm' ? msg.device : undefined;
    initializing = init(device, validModel(msg.model));
    initializing.then(
      () => scope.postMessage({ rid: msg.rid, backend: toBackend(embedder!.backend), embedderId: currentId() }),
      (error) => fail(msg.rid, error),
    );
  } else if (msg.kind === 'embedQuery') {
    let restart = false;
    (async () => {
      await initializing;
      if (!embedder) throw new Error('not initialised');
      restart = embedder.backend === 'webgpu';
      const vector = await embedder.embedQuery(msg.text);
      scope.postMessage(
        { rid: msg.rid, backend: toBackend(embedder.backend), embedderId: currentId(), vector },
        [vector.buffer],
      );
    })().catch((error) => fail(msg.rid, error, restart));
  } else if (msg.kind === 'embedDocs') {
    let restart = false;
    (async () => {
      await initializing;
      if (!embedder) throw new Error('not initialised');
      restart = embedder.backend === 'webgpu';
      const vectors = await embedder.embedDocs(msg.texts);
      scope.postMessage(
        { rid: msg.rid, backend: toBackend(embedder.backend), embedderId: currentId(), vectors },
        vectors.map((v) => v.buffer),
      );
    })().catch((error) => fail(msg.rid, error, restart));
  } else if (import.meta.env.MODE !== 'production' && msg.kind === 'debug.loseDevice') {
    // Spike S4: destroy the WebGPU device under the live session so the next run throws and the Embedder
    // has to fall back. Absent device (WASM, or no adapter) reports destroyed: false.
    const webgpu = (transformers.env.backends.onnx as unknown as { webgpu?: { device?: { destroy?: () => void } } }).webgpu;
    const device = webgpu?.device;
    if (device?.destroy) device.destroy();
    scope.postMessage({ rid: msg.rid, destroyed: Boolean(device?.destroy) });
  }
};

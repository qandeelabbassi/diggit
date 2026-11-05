// Host-agnostic embedder (EMB-01, D-07, D-08). No browser.*, no Dexie, no `env` configuration: the host
// (extension worker or the Node eval) sets `env` before constructing this and passes the transformers.js
// module in. Documents are never prefixed; queries get the model's prefix (research Pitfall 5).
import {
  MAX_CHARS,
  MAX_TOKENS,
  MODELS,
  dtypeFamilyOf,
  type Backend,
  type DtypeFamily,
  type ModelConfig,
  type ModelKey,
} from './config';
import { EmbedderLoadError, EmbedderLostError } from './failure';

/** The slice of transformers.js this class uses, structural so tests can pass a fake. */
export interface TransformersLike {
  AutoTokenizer: {
    from_pretrained(id: string, options?: Record<string, unknown>): Promise<Tokenizer>;
  };
  AutoModel: {
    from_pretrained(id: string, options?: Record<string, unknown>): Promise<EmbedModel>;
  };
}

export type Tokenizer = (texts: string[], options?: Record<string, unknown>) => unknown;

export interface TensorLike {
  dims: number[];
  data: ArrayLike<number>;
  getData?: () => Promise<ArrayLike<number>>;
  dispose?: () => void;
}

export interface EmbedModel {
  (inputs: unknown): Promise<Record<string, TensorLike>>;
  dispose?: () => Promise<void> | void;
}

export interface EmbedderOptions {
  transformers: TransformersLike;
  modelKey: ModelKey;
  /** Force a backend. Default: WebGPU fp16 when an adapter with shader-f16 exists, else WASM q8. 'cpu' is for a host on the native Node build; the Node eval host here uses 'wasm' (onnxruntime-node has no darwin/x64 binding). */
  preferDevice?: Backend;
  /** Called after a mid-run switch to the WASM fallback. Callers must switch embedder space (never mix). */
  onBackendChange?: (backend: Backend, dtypeFamily: DtypeFamily) => void;
  /** Model load watchdog in ms. */
  loadTimeoutMs?: number;
}

const LOAD_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function webGpuFp16Available(): Promise<boolean> {
  const gpu = (globalThis as { navigator?: { gpu?: { requestAdapter(): Promise<{ features: { has(name: string): boolean } } | null> } } })
    .navigator?.gpu;
  if (!gpu) return false;
  try {
    const adapter = await gpu.requestAdapter();
    return adapter !== null && adapter.features.has('shader-f16');
  } catch {
    return false;
  }
}

async function readTensor(tensor: TensorLike): Promise<ArrayLike<number>> {
  return tensor.getData ? tensor.getData() : tensor.data;
}

export class Embedder {
  private readonly transformers: TransformersLike;
  private readonly config: ModelConfig;
  private readonly modelKey: ModelKey;
  private readonly preferDevice: Backend | undefined;
  private readonly onBackendChange: EmbedderOptions['onBackendChange'];
  private readonly loadTimeoutMs: number;
  private tokenizer: Tokenizer | undefined;
  private model: EmbedModel | undefined;
  private current: Backend | undefined;

  constructor(options: EmbedderOptions) {
    this.transformers = options.transformers;
    this.modelKey = options.modelKey;
    this.config = MODELS[options.modelKey];
    this.preferDevice = options.preferDevice;
    this.onBackendChange = options.onBackendChange;
    this.loadTimeoutMs = options.loadTimeoutMs ?? LOAD_TIMEOUT_MS;
  }

  get key(): ModelKey {
    return this.modelKey;
  }

  get backend(): Backend {
    if (this.current === undefined) throw new Error('Embedder is not initialised');
    return this.current;
  }

  get dtypeFamily(): DtypeFamily {
    return dtypeFamilyOf(this.backend);
  }

  get ready(): boolean {
    return this.model !== undefined;
  }

  async init(): Promise<void> {
    const wantsGpu = this.preferDevice === 'webgpu' || (this.preferDevice === undefined && (await webGpuFp16Available()));
    if (wantsGpu) {
      try {
        await this.load('webgpu');
        return;
      } catch {
        await this.dispose();
      }
    }
    try {
      await this.load(this.preferDevice === 'cpu' ? 'cpu' : 'wasm');
    } catch {
      await this.dispose();
      throw new EmbedderLoadError();
    }
  }

  private async load(backend: Backend): Promise<void> {
    const dtype = dtypeFamilyOf(backend);
    const options = { device: backend, dtype };
    const tokenizer = await withTimeout(this.transformers.AutoTokenizer.from_pretrained(this.config.id), this.loadTimeoutMs);
    const model = await withTimeout(this.transformers.AutoModel.from_pretrained(this.config.id, options), this.loadTimeoutMs);
    this.tokenizer = tokenizer;
    this.model = model;
    this.current = backend;
  }

  async dispose(): Promise<void> {
    const model = this.model;
    this.model = undefined;
    this.tokenizer = undefined;
    this.current = undefined;
    try {
      await model?.dispose?.();
    } catch {
      // Disposing a lost device can throw; there is nothing left to release.
    }
  }

  /** Documents: never prefixed. L2-normalised Float32Array rows, one per text. */
  async embedDocs(texts: string[]): Promise<Float32Array[]> {
    return this.run(texts.map((text) => text.slice(0, MAX_CHARS)));
  }

  /** Queries: the model's prefix is added here and nowhere else. */
  async embedQuery(text: string): Promise<Float32Array> {
    const rows = await this.run([`${this.config.queryPrefix}${text.slice(0, MAX_CHARS)}`]);
    return rows[0]!;
  }

  private async run(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    if (!this.model) throw new Error('Embedder is not initialised');
    try {
      return await this.runOnce(texts);
    } catch (error) {
      if (this.current !== 'webgpu') throw error;
      // GPU error: drop it, move to WASM q8, re-run this batch once. The caller switches embedder space.
      await this.dispose();
      try {
        await this.load('wasm');
      } catch {
        await this.dispose();
        throw new EmbedderLostError();
      }
      this.onBackendChange?.(this.backend, this.dtypeFamily);
      return this.runOnce(texts);
    }
  }

  private async runOnce(texts: string[]): Promise<Float32Array[]> {
    const tokenizer = this.tokenizer!;
    const model = this.model!;
    const inputs = tokenizer(texts, { padding: true, truncation: true, max_length: MAX_TOKENS });
    const outputs = await model(inputs);
    const output = this.config.pooling === 'cls' ? outputs.last_hidden_state : outputs.sentence_embedding;
    if (!output) throw new Error('model output missing');
    const data = await readTensor(output);
    const rows = this.config.pooling === 'cls' ? this.clsRows(output.dims, data, texts.length) : this.flatRows(data, texts.length);
    for (const tensor of Object.values(outputs)) tensor.dispose?.();
    return rows;
  }

  private flatRows(data: ArrayLike<number>, count: number): Float32Array[] {
    const dim = this.config.dim;
    const rows: Float32Array[] = [];
    for (let i = 0; i < count; i++) rows.push(normalise(Float32Array.from({ length: dim }, (_v, j) => data[i * dim + j]!)));
    return rows;
  }

  /** CLS pooling: token 0 of each sequence in a [batch, tokens, dim] tensor. */
  private clsRows(dims: number[], data: ArrayLike<number>, count: number): Float32Array[] {
    const dim = this.config.dim;
    const tokens = dims[1]!;
    const rows: Float32Array[] = [];
    for (let i = 0; i < count; i++) {
      const start = i * tokens * dim;
      rows.push(normalise(Float32Array.from({ length: dim }, (_v, j) => data[start + j]!)));
    }
    return rows;
  }
}

function normalise(vector: Float32Array): Float32Array {
  let sum = 0;
  for (const value of vector) sum += value * value;
  const norm = Math.sqrt(sum);
  if (norm > 0) for (let i = 0; i < vector.length; i++) vector[i] = vector[i]! / norm;
  return vector;
}

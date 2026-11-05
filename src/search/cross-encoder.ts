// Cross-encoder re-ranker (D-12 trial). Implements the Reranker slot with an injected transformers.js
// module, so the host (the Node eval now, an extension worker later) decides how files are loaded.
// Pure: no extension APIs, no Dexie, no Worker globals, no `env` configuration.
import { RERANKER } from '@/embed/config';
import type { Reranker } from './rerank';

interface TensorLike {
  dims: number[];
  data: ArrayLike<number>;
  getData?: () => Promise<ArrayLike<number>>;
  dispose?: () => void;
}

type PairTokenizer = (texts: string[], options: Record<string, unknown>) => unknown;
type SequenceModel = (inputs: unknown) => Promise<{ logits: TensorLike }>;

/** The slice of transformers.js this class uses, structural so tests can pass a fake. */
export interface CrossEncoderTransformers {
  AutoTokenizer: { from_pretrained(id: string, options?: Record<string, unknown>): Promise<PairTokenizer> };
  AutoModelForSequenceClassification: {
    from_pretrained(id: string, options?: Record<string, unknown>): Promise<SequenceModel>;
  };
}

export interface CrossEncoderOptions {
  transformers: CrossEncoderTransformers;
  /** Token cap for each (query, text) pair. */
  maxLength?: number;
  device?: 'wasm' | 'webgpu' | 'cpu';
  dtype?: 'q8' | 'fp16';
  /** Pairs scored per model call; bounds peak memory for a long candidate list. */
  batchSize?: number;
}

export class CrossEncoderReranker implements Reranker {
  /** Mutable so a trial can compare pair caps on one loaded model. */
  maxLength: number;
  private readonly transformers: CrossEncoderTransformers;
  private readonly device: string;
  private readonly dtype: string;
  private readonly batchSize: number;
  private loaded: Promise<{ tokenizer: PairTokenizer; model: SequenceModel }> | undefined;

  constructor(o: CrossEncoderOptions) {
    this.transformers = o.transformers;
    this.maxLength = o.maxLength ?? 256;
    this.device = o.device ?? 'wasm';
    this.dtype = o.dtype ?? 'q8';
    this.batchSize = o.batchSize ?? 10;
  }

  private load(): Promise<{ tokenizer: PairTokenizer; model: SequenceModel }> {
    this.loaded ??= (async () => {
      const tokenizer = await this.transformers.AutoTokenizer.from_pretrained(RERANKER.id);
      const model = await this.transformers.AutoModelForSequenceClassification.from_pretrained(RERANKER.id, {
        device: this.device,
        dtype: this.dtype,
      });
      return { tokenizer, model };
    })();
    // A failed load must not be cached forever.
    this.loaded.catch(() => {
      this.loaded = undefined;
    });
    return this.loaded;
  }

  /** Candidate ids sorted by relevance logit, highest first; equal logits keep their input order. */
  async rerank(query: string, candidates: { id: string; text: string }[]): Promise<string[]> {
    if (candidates.length === 0) return [];
    const { tokenizer, model } = await this.load();
    const logits: number[] = [];
    for (let start = 0; start < candidates.length; start += this.batchSize) {
      const batch = candidates.slice(start, start + this.batchSize);
      const inputs = tokenizer(
        batch.map(() => query),
        { text_pair: batch.map((c) => c.text), padding: true, truncation: true, max_length: this.maxLength },
      );
      const output = await model(inputs);
      const tensor = output.logits;
      const data = tensor.getData ? await tensor.getData() : tensor.data;
      // One logit per pair for this model; take the first column if a head ever returns more.
      const columns = tensor.dims.length > 1 ? (tensor.dims[tensor.dims.length - 1] as number) : 1;
      for (let i = 0; i < batch.length; i++) logits.push(data[i * columns] as number);
      tensor.dispose?.();
    }
    return candidates
      .map((c, index) => ({ id: c.id, index, logit: logits[index] as number }))
      .sort((a, b) => b.logit - a.logit || a.index - b.index)
      .map((c) => c.id);
  }
}

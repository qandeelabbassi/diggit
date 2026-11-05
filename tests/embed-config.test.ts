import { describe, expect, it } from 'vitest';
import { MAX_CHARS, MAX_TOKENS, MODELS, RERANKER, SHIPPED_MODEL, dtypeFamilyOf, embedderIdFor, type ModelKey } from '@/embed/config';
import { Embedder, type EmbedModel, type TensorLike, type TransformersLike } from '@/embed/embedder';
import { EmbedderLoadError, FAILURE_REASON, classifyFailure, failureReason } from '@/embed/failure';
import { MANIFEST } from '../scripts/fetch-models.mjs';

const KEYS = Object.keys(MODELS) as ModelKey[];

describe('model config', () => {
  it('uses the pooling each base model was trained with', () => {
    expect(MODELS['leaf-ir'].pooling).toBe('sentence_embedding');
    expect(MODELS.granite.pooling).toBe('sentence_embedding');
    // The Xenova card says mean; the base model is CLS (research Pitfall 4).
    expect(MODELS['bge-small'].pooling).toBe('cls');
  });

  it('puts the query prefix on leaf-ir and bge-small only', () => {
    expect(MODELS['leaf-ir'].queryPrefix).toBe('Represent this sentence for searching relevant passages: ');
    expect(MODELS['bge-small'].queryPrefix).toBe('Represent this sentence for searching relevant passages: ');
    expect(MODELS.granite.queryPrefix).toBe('');
  });

  it('pins every revision to a full commit sha and every file to a hash', () => {
    for (const config of [...Object.values(MODELS), RERANKER]) {
      expect(config.revision).toMatch(/^[0-9a-f]{40}$/);
      for (const file of config.files) {
        expect(Boolean(file.sha256) !== Boolean(file.gitBlob)).toBe(true);
        if (file.sha256) expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
        if (file.gitBlob) expect(file.gitBlob).toMatch(/^[0-9a-f]{40}$/);
      }
    }
  });

  it('matches the fetch-models manifest exactly', () => {
    const pairs: [string, { id: string; revision: string; files: readonly { path: string; size: number; sha256?: string; gitBlob?: string }[] }][] = [
      ...KEYS.map((key): [string, (typeof pairs)[number][1]] => [key, MODELS[key]]),
      ['reranker', RERANKER],
    ];
    for (const [key, config] of pairs) {
      const manifest = MANIFEST[key]!;
      expect(manifest.id).toBe(config.id);
      expect(manifest.revision).toBe(config.revision);
      expect(manifest.files).toEqual(config.files.map((f) => ({ path: f.path, size: f.size, ...(f.sha256 ? { sha256: f.sha256 } : { gitBlob: f.gitBlob }) })));
    }
  });

  it('sizes the shipped total from the files plus the 26.9 MB ORT pair', () => {
    for (const key of KEYS) {
      const bytes = MODELS[key].files.reduce((sum, f) => sum + f.size, 0);
      expect(MODELS[key].shippedMb).toBeCloseTo(bytes / 1e6 + 26.9, 0);
    }
    expect(MODELS.granite.q8Mb).toBeLessThan(55);
    expect(MODELS.granite.shippedMb).toBeGreaterThan(150);
  });

  it('ships the user-approved bge-small and the bounded text limits', () => {
    expect(SHIPPED_MODEL).toBe('bge-small');
    // The package stays under the 150 MB budget with the approved model.
    expect(MODELS[SHIPPED_MODEL].shippedMb).toBeLessThan(150);
    expect(MAX_TOKENS).toBe(256);
    expect(MAX_CHARS).toBe(1500);
  });
});

describe('embedder spaces', () => {
  it('maps backend to dtype family', () => {
    expect(dtypeFamilyOf('webgpu')).toBe('fp16');
    expect(dtypeFamilyOf('wasm')).toBe('q8');
    expect(dtypeFamilyOf('cpu')).toBe('q8');
  });

  it('puts WebGPU fp16 and WASM q8 in ONE shared space (user-approved after the parity PASS)', () => {
    // The id carries no dtype family: the same string is produced whichever backend embedded the text.
    expect(embedderIdFor('bge-small', 1)).toBe('bge-small:t1');
    expect(embedderIdFor('bge-small', 1)).not.toContain('fp16');
    expect(embedderIdFor('bge-small', 1)).not.toContain('q8');
    expect(embedderIdFor(SHIPPED_MODEL, 3)).toBe(`${SHIPPED_MODEL}:t3`);
  });

  it('still starts a new space for another model or text version', () => {
    expect(embedderIdFor('bge-small', 1)).not.toBe(embedderIdFor('bge-small', 2));
    expect(embedderIdFor('bge-small', 1)).not.toBe(embedderIdFor('leaf-ir', 1));
  });
});

describe('failure classification', () => {
  it('maps to the closed reason set and never returns raw text', () => {
    expect(classifyFailure(new EmbedderLoadError())).toBe('load');
    expect(classifyFailure(new RangeError('Array buffer allocation failed'))).toBe('oom');
    expect(classifyFailure(new Error('Aborted(OOM). Build with -sASSERTIONS'))).toBe('oom');
    expect(classifyFailure(new Error('GPUDevice was lost'))).toBe('lost');
    expect(classifyFailure(new Error('my secret saved item text'))).toBe('other');
    expect(classifyFailure('weird')).toBe('other');
    const secret = 'secret item text 12345';
    for (const error of [new Error(secret), new RangeError(secret), secret, undefined]) {
      const reason = failureReason(error);
      expect(Object.values(FAILURE_REASON)).toContain(reason);
      expect(reason).not.toContain('secret');
    }
  });
});

// A fake transformers.js: records what the Embedder sends so prefix and pooling can be asserted.
function fakeTransformers(options: { failWebGpu?: boolean; failAll?: boolean } = {}) {
  const calls = { texts: [] as string[][], devices: [] as string[] };
  const tensor = (dims: number[], fill: (i: number) => number): TensorLike => {
    const data = new Float32Array(dims.reduce((a, b) => a * b, 1));
    for (let i = 0; i < data.length; i++) data[i] = fill(i);
    return { dims, data };
  };
  const transformers: TransformersLike = {
    AutoTokenizer: {
      from_pretrained: async () => (texts: string[]) => {
        calls.texts.push(texts);
        return { count: texts.length };
      },
    },
    AutoModel: {
      from_pretrained: async (id, opts) => {
        const dim = Object.values(MODELS).find((m) => m.id === id)!.dim;
        const device = String((opts as { device: string }).device);
        calls.devices.push(device);
        if (options.failAll || (options.failWebGpu && device === 'webgpu')) throw new Error('load failed with secret text');
        const model: EmbedModel = async (inputs) => {
          const { count } = inputs as { count: number };
          return {
            // CLS source: token 0 holds [3, 4, 0, ...] and later tokens hold 100s that must be ignored.
            last_hidden_state: tensor([count, 2, dim], (i) => {
              const within = i % (2 * dim);
              return within === 0 ? 3 : within === 1 ? 4 : within >= dim ? 100 : 0;
            }),
            sentence_embedding: tensor([count, dim], (i) => (i % dim === 0 ? 2 : 0)),
          };
        };
        return model;
      },
    },
  };
  return { transformers, calls };
}

describe('Embedder', () => {
  it('prefixes queries but never documents', async () => {
    const { transformers, calls } = fakeTransformers();
    const embedder = new Embedder({ transformers, modelKey: 'leaf-ir', preferDevice: 'cpu' });
    await embedder.init();
    await embedder.embedQuery('pricing');
    await embedder.embedDocs(['pricing']);
    expect(calls.texts[0]![0]).toBe('Represent this sentence for searching relevant passages: pricing');
    expect(calls.texts[1]![0]).toBe('pricing');
  });

  it('does not prefix granite queries', async () => {
    const { transformers, calls } = fakeTransformers();
    const embedder = new Embedder({ transformers, modelKey: 'granite', preferDevice: 'cpu' });
    await embedder.init();
    await embedder.embedQuery('pricing');
    expect(calls.texts[0]![0]).toBe('pricing');
  });

  it('takes token 0 for CLS models and normalises every model', async () => {
    const { transformers } = fakeTransformers();
    const bge = new Embedder({ transformers, modelKey: 'bge-small', preferDevice: 'cpu' });
    await bge.init();
    const [row] = await bge.embedDocs(['a']);
    expect(row![0]).toBeCloseTo(0.6, 5);
    expect(row![1]).toBeCloseTo(0.8, 5);
    expect(row).toHaveLength(384);

    const leaf = new Embedder({ transformers, modelKey: 'leaf-ir', preferDevice: 'cpu' });
    await leaf.init();
    const [leafRow] = await leaf.embedDocs(['a']);
    expect(Math.hypot(...leafRow!)).toBeCloseTo(1, 5);
  });

  it('falls back from WebGPU to WASM q8 and reports the backend', async () => {
    const { transformers, calls } = fakeTransformers({ failWebGpu: true });
    const embedder = new Embedder({ transformers, modelKey: 'leaf-ir', preferDevice: 'webgpu' });
    await embedder.init();
    expect(calls.devices).toEqual(['webgpu', 'wasm']);
    expect(embedder.backend).toBe('wasm');
    expect(embedder.dtypeFamily).toBe('q8');
  });

  it('throws a load error without raw text when no backend loads', async () => {
    const { transformers } = fakeTransformers({ failAll: true });
    const embedder = new Embedder({ transformers, modelKey: 'leaf-ir', preferDevice: 'cpu' });
    const error = await embedder.init().then(() => undefined, (e: unknown) => e);
    expect(classifyFailure(error)).toBe('load');
    expect((error as Error).message).not.toContain('secret');
  });
});

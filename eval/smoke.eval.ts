// Spike S3: every candidate model and the cross-encoder load from eval/models in Node and behave sanely.
// Not a quality measure. Three fixed sentences only; no user data.
import { describe, expect, it } from 'vitest';
import { MODELS, RERANKER, type ModelKey } from '@/embed/config';
import { makeNodeEmbedder, nodeTransformers } from './lib/node-env';

const QUERY = 'how do I price my services as an agency';
const RELEVANT = 'A thread on setting retainer pricing for a small marketing agency and how to quote new clients.';
const IRRELEVANT = 'A recipe for sourdough bread with a long overnight cold ferment and a hot Dutch oven.';

const cosine = (a: Float32Array, b: Float32Array): number => a.reduce((sum, value, i) => sum + value * b[i]!, 0);

describe('embedding candidates load in Node and order relevant above irrelevant', () => {
  for (const key of Object.keys(MODELS) as ModelKey[]) {
    it(key, async () => {
      const embedder = makeNodeEmbedder(key);
      const loadStart = performance.now();
      await embedder.init();
      const loadMs = performance.now() - loadStart;
      expect(embedder.backend).toBe('wasm');
      expect(embedder.dtypeFamily).toBe('q8');

      const queryStart = performance.now();
      const query = await embedder.embedQuery(QUERY);
      const queryMs = performance.now() - queryStart;
      const [relevant, irrelevant] = await embedder.embedDocs([RELEVANT, IRRELEVANT]);

      expect(query).toHaveLength(MODELS[key].dim);
      expect(relevant).toHaveLength(MODELS[key].dim);
      const good = cosine(query, relevant!);
      const bad = cosine(query, irrelevant!);
      console.log(
        `${key}: dim=${query.length} relevant=${good.toFixed(3)} irrelevant=${bad.toFixed(3)} load=${loadMs.toFixed(0)}ms query=${queryMs.toFixed(0)}ms`,
      );
      expect(good).toBeGreaterThan(bad);
      await embedder.dispose();
    });
  }

  it('reranker', async () => {
    const tjs = nodeTransformers();
    const loadStart = performance.now();
    const tokenizer = await tjs.AutoTokenizer.from_pretrained(RERANKER.id);
    const model = await tjs.AutoModelForSequenceClassification.from_pretrained(RERANKER.id, { device: 'wasm', dtype: 'q8' });
    const loadMs = performance.now() - loadStart;

    const scoreStart = performance.now();
    const inputs = tokenizer([QUERY, QUERY], { text_pair: [RELEVANT, IRRELEVANT], padding: true, truncation: true, max_length: 256 });
    const { logits } = await model(inputs);
    const scoreMs = performance.now() - scoreStart;
    const scores = Array.from(logits.data as ArrayLike<number>);
    console.log(`reranker: relevant=${scores[0]!.toFixed(3)} irrelevant=${scores[1]!.toFixed(3)} load=${loadMs.toFixed(0)}ms score2=${scoreMs.toFixed(0)}ms`);
    expect(scores[0]!).toBeGreaterThan(scores[1]!);
  });
});

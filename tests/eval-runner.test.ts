// The eval runner with a fake embedder: no model files, no real queries. Query strings are synthetic token ids.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Item } from '@/db/db';
import { MODELS, type DtypeFamily } from '@/embed/config';
import { CrossEncoderReranker } from '@/search/cross-encoder';
import type { Reranker } from '@/search/rerank';
import { SPLIT } from '@/search/tokenize';
import {
  checkQueryCounts,
  loadQueries,
  parseLibrary,
  parseQueries,
  QUERIES_MISSING_MESSAGE,
  type EvalQuery,
} from '../eval/lib/files';
import { formatResultsRow, RESULTS_TABLE_HEADER, writeResultsRow, type ResultsRow } from '../eval/lib/results';
import {
  parityOverlap,
  prepareModel,
  runEval,
  scoreRerank,
  tuneModel,
  type EmbedderLike,
} from '../eval/lib/runner';

/** Bag-of-words vectors: each distinct token gets its own slot, so cosines are exact and hand-computable. */
class FakeEmbedder implements EmbedderLike {
  readonly dtypeFamily: DtypeFamily = 'q8';
  private readonly slots = new Map<string, number>();
  constructor(private readonly dim: number) {}

  init(): Promise<void> {
    return Promise.resolve();
  }
  dispose(): Promise<void> {
    return Promise.resolve();
  }
  private vector(text: string): Float32Array {
    const v = new Float32Array(this.dim);
    for (const token of text.toLowerCase().split(SPLIT).filter(Boolean)) {
      if (!this.slots.has(token)) this.slots.set(token, this.slots.size);
      v[this.slots.get(token) as number]! += 1;
    }
    let sum = 0;
    for (const x of v) sum += x * x;
    const norm = Math.sqrt(sum) || 1;
    return v.map((x) => x / norm);
  }
  embedDocs(texts: string[]): Promise<Float32Array[]> {
    return Promise.resolve(texts.map((t) => this.vector(t)));
  }
  embedQuery(text: string): Promise<Float32Array> {
    return Promise.resolve(this.vector(text));
  }
}

const item = (n: number, text: string): Item => ({
  id: `x:${String(n).padStart(2, '0')}`,
  platform: 'x',
  author: 'author',
  text,
  url: '/u',
  dateKind: 'saved',
  sortDate: 1_000_000 - n,
  isDemo: 0,
});

// Items 1-5 carry a token-id string; 6-12 are distractors with unique tokens.
const ITEMS: Item[] = [
  item(1, 'q-alpha-1 note'),
  item(2, 'q-bravo-2 note'),
  item(3, 'q-charlie-3 note'),
  item(4, 'q-delta-4 note'),
  item(5, 'q-echo-5 note'),
  item(6, 'zeta-6 note'),
  item(7, 'eta-7 note'),
  item(8, 'theta-8 note'),
  item(9, 'iota-9 note'),
  item(10, 'kappa-0 note'),
  item(11, 'lambda-x note'),
  item(12, 'omicron-y note'),
];

// Hand-computed at floor 0.30 (cosines: own item 0.866, items sharing two tokens 0.577, sharing only "q" 0.289).
const QUERIES: EvalQuery[] = [
  { query: 'q-alpha-1', expected: ['x:01'] }, // keyword rank 1, meaning rank 1
  { query: 'q-alpha-2', expected: ['x:02'] }, // keyword empty (AND), meaning ranks it 2nd (tie with x:01, id order)
  { query: 'q-zzz-9', expected: ['x:03'] }, // keyword empty, meaning below the floor: a miss
  { query: 'q-nothing-0', expected: [] }, // negative: nothing above the floor
  { query: 'q-echo-5', expected: ['x:05'] }, // rank 1 on every leg
];

const dim = MODELS['bge-small'].dim;
const factory = (): EmbedderLike => new FakeEmbedder(dim);

describe('runEval with a fake embedder', () => {
  it('returns per-leg top-3, top-10 and MRR matching hand-computed values', async () => {
    const [report] = await runEval({
      items: ITEMS,
      queries: QUERIES,
      embedderFactory: factory,
      models: ['bge-small'],
      params: { floor: 0.3 },
    });
    expect(report).toBeDefined();
    expect(report!.positives).toBe(4);
    expect(report!.negatives).toBe(1);
    const { keyword, meaning, hybrid } = report!.scores;
    expect(keyword).toMatchObject({ top3: 0.5, top10: 0.5, mrr: 0.5, falsePositiveRate: 0 });
    expect(meaning).toMatchObject({ top3: 0.75, top10: 0.75, mrr: 0.625, falsePositiveRate: 0 });
    expect(hybrid).toMatchObject({ top3: 0.75, top10: 0.75, mrr: 0.625, falsePositiveRate: 0 });
    expect(report!.dtype).toBe('q8');
    expect(report!.packageMb).toBe(MODELS['bge-small'].shippedMb);
  });

  it('a floor of zero lets the negative query fire, and the false-positive rate shows it', async () => {
    const [report] = await runEval({
      items: ITEMS,
      queries: QUERIES,
      embedderFactory: factory,
      models: ['bge-small'],
      params: { floor: 0 },
      legs: ['meaning'],
    });
    expect(report!.scores.meaning!.falsePositiveRate).toBe(1);
  });

  it('tune mode returns train and held-out scores, identical across runs for a fixed seed', async () => {
    const prepared = await prepareModel({ items: ITEMS, queries: QUERIES, embedder: factory(), modelKey: 'bge-small' });
    const a = tuneModel(prepared, { seed: 7 });
    const b = tuneModel(prepared, { seed: 7 });
    expect(a).not.toBeNull();
    expect(typeof a!.trainScore).toBe('number');
    expect(typeof a!.heldOutScore).toBe('number');
    expect(a!.plateau.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  it('rerank mode applies the re-ranker to the top 20 and reports its time', async () => {
    const reverse: Reranker = { rerank: (_q, candidates) => Promise.resolve(candidates.map((c) => c.id).reverse()) };
    const [report] = await runEval({
      items: ITEMS,
      queries: QUERIES,
      embedderFactory: factory,
      models: ['bge-small'],
      params: { floor: 0.3 },
      reranker: reverse,
    });
    // Only the second query changes: its [x:01, x:02] list is reversed, so the answer moves from rank 2 to rank 1.
    expect(report!.scores['hybrid+rerank']).toMatchObject({ top3: 0.75, mrr: 0.75 });
    expect(report!.rerankMsP50).toBeGreaterThanOrEqual(0);

    const prepared = await prepareModel({ items: ITEMS, queries: QUERIES, embedder: factory(), modelKey: 'bge-small' });
    const direct = await scoreRerank(prepared, reverse, { wKeyword: 1, wMeaning: 1, floor: 0.3 }, 20);
    expect(direct.top10[1]).toEqual(['x:02', 'x:01']);
  });
});

describe('parityOverlap', () => {
  it('is the mean per-query top-10 overlap and passes at >= 0.90', () => {
    const low = parityOverlap([['a', 'b'], ['c']], [['a', 'z'], ['c']]);
    expect(low.perQuery).toEqual([0.5, 1]);
    expect(low.mean).toBe(0.75);
    expect(low.pass).toBe(false);

    const ten = Array.from({ length: 10 }, (_v, i) => `i${i}`);
    const nine = [...ten.slice(0, 9), 'other'];
    expect(parityOverlap([ten, ten], [ten, nine]).mean).toBeCloseTo(0.95, 10);
    expect(parityOverlap([ten, ten], [ten, nine]).pass).toBe(true);
    expect(() => parityOverlap([['a']], [])).toThrow();
  });
});

describe('queries and library files', () => {
  const scratch = path.join(process.cwd(), 'test-results', 'eval-runner');
  fs.mkdirSync(scratch, { recursive: true });
  afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

  it('refuses a queries file that fails the shape and never echoes query text', () => {
    expect(() => parseQueries(JSON.stringify([{ query: 'q-secret-1', expected: 'x:01' }]))).toThrow(/expected shape/);
    try {
      parseQueries(JSON.stringify([{ query: 'q-secret-1', expected: 'x:01' }]));
    } catch (error) {
      expect(String(error)).not.toContain('q-secret-1');
    }
    expect(() => parseLibrary(JSON.stringify({ exportedAt: 1, items: [{ id: 'x' }] }))).toThrow(/expected shape/);
  });

  it('exits with the instruction when eval/local/queries.json is absent', () => {
    expect(() => loadQueries(path.join(scratch, 'does-not-exist.json'))).toThrow(QUERIES_MISSING_MESSAGE);
  });

  it('warns below 40 and above 100 positive queries, and counts negatives', () => {
    const make = (positives: number, negatives: number): EvalQuery[] => [
      ...Array.from({ length: positives }, (_v, i) => ({ query: `q-${i}`, expected: ['a'] })),
      ...Array.from({ length: negatives }, (_v, i) => ({ query: `n-${i}`, expected: [] })),
    ];
    expect(checkQueryCounts(make(39, 5))).toMatchObject({ positives: 39, negatives: 5 });
    expect(checkQueryCounts(make(39, 5)).warnings).toHaveLength(1);
    expect(checkQueryCounts(make(40, 0)).warnings).toHaveLength(0);
    expect(checkQueryCounts(make(100, 0)).warnings).toHaveLength(0);
    expect(checkQueryCounts(make(101, 0)).warnings).toHaveLength(1);
  });
});

describe('numbers-only RESULTS.md writer', () => {
  const scratch = path.join(process.cwd(), 'test-results', 'eval-results');
  fs.mkdirSync(scratch, { recursive: true });
  afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

  const row: ResultsRow = {
    date: '2026-11-05',
    modelKey: 'leaf-ir',
    dtype: 'q8',
    positives: 60,
    negatives: 8,
    top3: 0.7,
    top10: 0.85,
    mrr: 0.612,
    fpRate: 0.125,
    queryMsP50: 14,
    packageMb: 96.4,
    wKeyword: 1,
    wMeaning: 1,
    floor: 0.35,
    keywordMode: 'and',
    rerank: 'off',
  };

  it('serialises the whitelisted fields only and rejects a query field', () => {
    const file = path.join(scratch, 'RESULTS.md');
    const line = writeResultsRow(row, file);
    expect(line).toContain('70.0%');
    expect(line).toContain('0.612');
    expect(line).toContain('leaf-ir');

    const polluted = { ...row, query: 'q-alpha-1' };
    // @ts-expect-error `query` is not a ResultsRow field: the type rejects it at compile time too.
    const typed: ResultsRow = { ...row, query: 'q-alpha-1' };
    expect(typed).toBeDefined();
    expect(() => formatResultsRow(polluted as ResultsRow)).toThrow(/whitelisted/);
    expect(() => writeResultsRow(polluted as ResultsRow, file)).toThrow(/whitelisted/);
  });

  it('writes none of the test query strings and starts with the table header', () => {
    const file = path.join(scratch, 'RESULTS-2.md');
    writeResultsRow(row, file);
    writeResultsRow({ ...row, modelKey: 'bge-small', rerank: 'on' }, file);
    const text = fs.readFileSync(file, 'utf8');
    expect(text.startsWith(RESULTS_TABLE_HEADER)).toBe(true);
    expect(text.split('\n').filter((l) => l.startsWith('| 2026'))).toHaveLength(2);
    for (const q of QUERIES) expect(text).not.toContain(q.query);
    expect(RESULTS_TABLE_HEADER).toContain('top-3');
    expect(RESULTS_TABLE_HEADER).toContain('MRR');
  });

  it('refuses a non-finite number or an unknown label', () => {
    expect(() => formatResultsRow({ ...row, mrr: Number.NaN })).toThrow();
    expect(() => formatResultsRow({ ...row, modelKey: 'q-alpha-1' as ResultsRow['modelKey'] })).toThrow();
  });
});

describe('CrossEncoderReranker', () => {
  function fakeTransformers(scoreOf: (query: string, text: string) => number) {
    const loads: string[] = [];
    return {
      loads,
      transformers: {
        AutoTokenizer: {
          from_pretrained: () => {
            loads.push('tokenizer');
            return Promise.resolve((texts: string[], options: Record<string, unknown>) => ({ texts, pairs: options.text_pair as string[] }));
          },
        },
        AutoModelForSequenceClassification: {
          from_pretrained: () => {
            loads.push('model');
            return Promise.resolve((inputs: unknown) => {
              const { texts, pairs } = inputs as { texts: string[]; pairs: string[] };
              const data = Float32Array.from(texts.map((q, i) => scoreOf(q, pairs[i] as string)));
              return Promise.resolve({ logits: { dims: [texts.length, 1], data } });
            });
          },
        },
      },
    };
  }

  it('sorts candidates by logit descending, stable on ties, loading the model once', async () => {
    const fake = fakeTransformers((_q, text) => (text.includes('best') ? 2 : text.includes('good') ? 1 : 0));
    const reranker = new CrossEncoderReranker({ transformers: fake.transformers, batchSize: 2 });
    const candidates = [
      { id: 'a', text: 'plain' },
      { id: 'b', text: 'good one' },
      { id: 'c', text: 'plain too' },
      { id: 'd', text: 'best one' },
      { id: 'e', text: 'good two' },
    ];
    expect(await reranker.rerank('q-alpha-1', candidates)).toEqual(['d', 'b', 'e', 'a', 'c']);
    await reranker.rerank('q-alpha-1', candidates);
    expect(fake.loads).toEqual(['tokenizer', 'model']);
    expect(await reranker.rerank('q-alpha-1', [])).toEqual([]);
  });
});

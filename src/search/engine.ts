import MiniSearch from 'minisearch';
import type { Item } from '@/db/db';
import { SPLIT, indexTerms, queryTerm } from './tokenize';
import { VectorIndex } from './vector-index';
import { DEFAULT_FUSE, computeMeaningOnly, meaningCutoff, rrf, type FuseOptions } from './fusion';
import { RERANK_BUDGET_MS, RERANK_TOP_N, noopReranker, withTimeout, type Reranker } from './rerank';

export interface SearchEngine {
  add(items: Item[]): void;
  remove(ids: string[]): void;
  search(q: string): { ids: string[]; terms: string[]; fuzzyOnly: Set<string> };
  browse(): string[];
  has(id: string): boolean;
  size(): number;
}

// The same tokenizer for indexing and searching: MiniSearch's default one is never used.
const tokenize = (text: string): string[] => text.split(SPLIT).filter(Boolean);

/**
 * Typo tolerance by query-term length (the stemmed term MiniSearch searches for): none under 5 letters, at most 1
 * edit for 5 to 7 letters, at most 2 edits for 8 or more. `false` means exact matching only. Tightened after the
 * real-library check: a 4-letter term ("knot", the stem of "knots") allowed 1 edit and matched "not" and "know".
 */
export function fuzzyEdits(term: string): number | false {
  const n = [...term].length;
  return n < 5 ? false : n < 8 ? 1 : 2;
}

/** Prefix matching only for the term being typed (the last one) and only from 3 letters. */
export function prefixAllowed(term: string, index: number, terms: readonly string[]): boolean {
  return index === terms.length - 1 && [...term].length >= 3;
}

/** True when no matched document term equals a query term or starts with one (prefix), so every match was fuzzy. */
export function isFuzzyOnly(matched: readonly string[], queryTerms: readonly string[]): boolean {
  for (const t of matched) for (const q of queryTerms) if (t === q || t.startsWith(q)) return false;
  return true;
}

/** Keyword leg: MiniSearch behind the SearchEngine interface. Pure: no browser.*, Dexie or Worker globals. */
export class KeywordEngine implements SearchEngine {
  private readonly ms = new MiniSearch<Item>({
    fields: ['title', 'author', 'context', 'text'],
    storeFields: ['sortDate'],
    idField: 'id',
    tokenize: (text) => text.split(SPLIT).filter(Boolean),
    processTerm: (term) => indexTerms(term),
    searchOptions: {
      tokenize,
      processTerm: queryTerm,
      prefix: prefixAllowed,
      fuzzy: fuzzyEdits,
      combineWith: 'AND',
      boost: { title: 2, author: 1.5, context: 1.5, text: 1 },
    },
  });

  private readonly dates = new Map<string, number>();
  private sorted: string[] | null = null;

  add(items: Item[]): void {
    for (const item of items) {
      if (this.ms.has(item.id)) continue;
      this.ms.add(item);
      this.dates.set(item.id, item.sortDate);
    }
    this.sorted = null;
  }

  remove(ids: string[]): void {
    for (const id of ids) {
      if (!this.ms.has(id)) continue;
      this.ms.discard(id);
      this.dates.delete(id);
    }
    this.sorted = null;
  }

  /**
   * `fuzzyOnly`: ids whose every matched document term got there only through a fuzzy edit, i.e. no matched term
   * equals a query term or starts with one (a typo-style match such as "knot" -> "not").
   */
  search(q: string, combineWith?: 'AND' | 'OR'): { ids: string[]; terms: string[]; fuzzyOnly: Set<string> } {
    if (q.trim() === '') return { ids: [], terms: [], fuzzyOnly: new Set() };
    const results = combineWith ? this.ms.search(q, { combineWith }) : this.ms.search(q);
    results.sort((a, b) => b.score - a.score || (b.sortDate as number) - (a.sortDate as number));
    const terms = new Set<string>();
    const fuzzyOnly = new Set<string>();
    for (const r of results) {
      for (const t of r.terms) terms.add(t);
      if (isFuzzyOnly(r.terms, r.queryTerms)) fuzzyOnly.add(r.id as string);
    }
    return { ids: results.map((r) => r.id as string), terms: [...terms], fuzzyOnly };
  }

  /** Every id, newest first (sortDate desc, id desc), cached until the next add/remove. */
  browse(): string[] {
    this.sorted ??= [...this.dates.entries()]
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
      .map(([id]) => id);
    return this.sorted;
  }

  has(id: string): boolean {
    return this.ms.has(id);
  }

  sortDateOf(id: string): number {
    return this.dates.get(id) ?? 0;
  }

  size(): number {
    return this.ms.documentCount;
  }
}

export interface HybridOptions {
  fuse?: FuseOptions;
  /** Minimum cosine for a meaning hit; tuned per model in plan 03-06. */
  floor?: number;
  /** Relative meaning cut-off (see DEFAULT_MARGIN). Default Infinity: only the absolute floor applies. */
  margin?: number;
  reranker?: Reranker;
  /** Time the Reranker may take before the fused order stands. Default RERANK_BUDGET_MS. */
  rerankBudgetMs?: number;
  /** 'or-fallback' re-runs the keyword leg with OR only when AND finds nothing. Default stays 'and' until decided. */
  keywordMode?: 'and' | 'or-fallback';
}

export interface KeywordLeg {
  ids: string[];
  terms: string[];
  idSet: Set<string>;
  /** Keyword hits that matched only through fuzzy edits; demoted below everything else once a meaning leg runs. */
  fuzzyOnly: Set<string>;
  /** True for an empty or whitespace query: ids is the browse list and the meaning leg never runs. */
  browse: boolean;
}

/**
 * Keyword leg (MiniSearch) plus meaning leg (flat vector scan) fused by RRF, with a re-rank slot.
 * Stage 1 (searchKeyword) is synchronous; stage 2 (searchMeaning) needs the query vector.
 * Pure: no browser.*, Dexie or Worker globals.
 */
export class HybridEngine {
  readonly keyword = new KeywordEngine();
  readonly vectors: VectorIndex;
  fuse: FuseOptions;
  floor: number;
  margin: number;
  reranker: Reranker;
  rerankBudgetMs: number;
  keywordMode: 'and' | 'or-fallback';

  constructor(dim: number, o: HybridOptions = {}) {
    this.vectors = new VectorIndex(dim);
    this.fuse = o.fuse ?? DEFAULT_FUSE;
    this.floor = o.floor ?? 0;
    this.margin = o.margin ?? Infinity;
    this.reranker = o.reranker ?? noopReranker;
    this.rerankBudgetMs = o.rerankBudgetMs ?? RERANK_BUDGET_MS;
    this.keywordMode = o.keywordMode ?? 'and';
  }

  add(items: Item[]): void {
    this.keyword.add(items);
  }

  remove(ids: string[]): void {
    this.keyword.remove(ids);
    for (const id of ids) this.vectors.remove(id);
  }

  upsertVector(id: string, v: ArrayLike<number>): void {
    this.vectors.upsert(id, v);
  }

  browse(): string[] {
    return this.keyword.browse();
  }

  searchKeyword(q: string): KeywordLeg {
    if (q.trim() === '') return { ids: this.keyword.browse(), terms: [], idSet: new Set(), fuzzyOnly: new Set(), browse: true };
    let r = this.keyword.search(q);
    if (r.ids.length === 0 && this.keywordMode === 'or-fallback') r = this.keyword.search(q, 'OR');
    return { ids: r.ids, terms: r.terms, idSet: new Set(r.ids), fuzzyOnly: r.fuzzyOnly, browse: false };
  }

  searchMeaning(
    queryVector: ArrayLike<number> | null,
    keyword: { ids: string[]; idSet: ReadonlySet<string>; fuzzyOnly?: ReadonlySet<string>; browse?: boolean },
    opts: { mode?: 'hybrid' | 'keyword' | 'meaning' } = {},
  ): { ids: string[]; meaningOnly: string[] } {
    const mode = opts.mode ?? 'hybrid';
    if (keyword.browse || queryVector === null || mode === 'keyword') return { ids: keyword.ids, meaningOnly: [] };
    const scan = this.vectors.search(queryVector, this.fuse.meaningDepth, this.floor);
    // Relative cut: the scan is sorted by score desc, so scan[0] is the top meaning hit.
    const cutoff = scan.length === 0 ? this.floor : meaningCutoff((scan[0] as { score: number }).score, this.floor, this.margin);
    const meaning = scan.filter((m) => m.score >= cutoff);
    const meaningOnly = computeMeaningOnly(meaning, keyword.idSet);
    if (mode === 'meaning') return { ids: meaning.map((m) => m.id), meaningOnly };
    // Typo-only keyword hits that the meaning leg does not back go last (shown, never ranked above a real hit).
    const meaningIds = new Set(meaning.map((m) => m.id));
    const fuzzy = keyword.fuzzyOnly;
    const demoted = fuzzy && fuzzy.size > 0 ? keyword.ids.filter((id) => fuzzy.has(id) && !meaningIds.has(id)) : [];
    const kwIds = demoted.length === 0 ? keyword.ids : keyword.ids.filter((id) => !fuzzy!.has(id) || meaningIds.has(id));
    if (meaning.length === 0) return { ids: demoted.length === 0 ? keyword.ids : [...kwIds, ...demoted], meaningOnly: [] };
    const fused = rrf(kwIds, meaning, (id) => this.keyword.sortDateOf(id), this.fuse);
    // Keyword hits beyond the fusion depth keep their order after the fused head.
    const seen = new Set(fused);
    for (const id of kwIds.slice(this.fuse.keywordDepth)) if (!seen.has(id)) fused.push(id);
    for (const id of demoted) fused.push(id);
    return { ids: fused, meaningOnly };
  }

  /**
   * Stage 2 as the live pipeline runs it: the merged list from `searchMeaning`, then the re-rank slot on its top ids.
   * The slot runs once per semantic query and only when a meaning leg produced results.
   */
  async searchMeaningReranked(
    query: string,
    queryVector: ArrayLike<number> | null,
    keyword: { ids: string[]; idSet: ReadonlySet<string>; fuzzyOnly?: ReadonlySet<string>; browse?: boolean },
    opts: { mode?: 'hybrid' | 'keyword' | 'meaning'; textOf: (id: string) => string; topN?: number },
  ): Promise<{ ids: string[]; meaningOnly: string[] }> {
    const merged = this.searchMeaning(queryVector, keyword, { mode: opts.mode });
    if (keyword.browse || queryVector === null || opts.mode === 'keyword' || merged.ids.length === 0) return merged;
    const ids = await this.rerankTop(query, merged.ids, opts.textOf, opts.topN ?? RERANK_TOP_N);
    return { ids, meaningOnly: merged.meaningOnly };
  }

  /**
   * Re-ranks the first n ids with the configured reranker and splices the result back in front of the tail.
   * A throw or a reply later than `rerankBudgetMs` leaves the input order unchanged.
   */
  async rerankTop(query: string, ids: string[], textOf: (id: string) => string, n = RERANK_TOP_N): Promise<string[]> {
    const head = ids.slice(0, n);
    if (head.length === 0) return ids;
    const out = await withTimeout(this.reranker, this.rerankBudgetMs).rerank(
      query,
      head.map((id) => ({ id, text: textOf(id) })),
    );
    const inHead = new Set(head);
    const reordered = [...new Set(out.filter((id) => inHead.has(id)))];
    const got = new Set(reordered);
    for (const id of head) if (!got.has(id)) reordered.push(id);
    return [...reordered, ...ids.slice(n)];
  }
}

import MiniSearch from 'minisearch';
import type { Item } from '@/db/db';
import { SPLIT, indexTerms, queryTerm } from './tokenize';

export interface SearchEngine {
  add(items: Item[]): void;
  remove(ids: string[]): void;
  search(q: string): { ids: string[]; terms: string[] };
  browse(): string[];
  has(id: string): boolean;
  size(): number;
}

// The same tokenizer for indexing and searching: MiniSearch's default one is never used.
const tokenize = (text: string): string[] => text.split(SPLIT).filter(Boolean);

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
      prefix: true,
      fuzzy: (term) => (term.length >= 4 ? 0.2 : false),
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

  search(q: string): { ids: string[]; terms: string[] } {
    if (q.trim() === '') return { ids: [], terms: [] };
    const results = this.ms.search(q);
    results.sort((a, b) => b.score - a.score || (b.sortDate as number) - (a.sortDate as number));
    const terms = new Set<string>();
    for (const r of results) for (const t of r.terms) terms.add(t);
    return { ids: results.map((r) => r.id as string), terms: [...terms] };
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

  size(): number {
    return this.ms.documentCount;
  }
}

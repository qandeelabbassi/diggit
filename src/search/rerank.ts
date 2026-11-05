/** The re-rank slot (D-12): exists whether or not a model ships. Pure: no browser, Dexie or Worker globals. */
export interface Reranker {
  /** Returns candidate ids in the new order. */
  rerank(query: string, candidates: { id: string; text: string }[]): Promise<string[]>;
}

export const noopReranker: Reranker = {
  rerank: (_query, candidates) => Promise.resolve(candidates.map((c) => c.id)),
};

/** Wraps a reranker so a throw or a timeout resolves to the input order. */
export function withTimeout(reranker: Reranker, ms: number): Reranker {
  return {
    async rerank(query, candidates) {
      const fallback = candidates.map((c) => c.id);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<string[]>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      });
      try {
        return await Promise.race([
          Promise.resolve()
            .then(() => reranker.rerank(query, candidates))
            .catch(() => fallback),
          timeout,
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

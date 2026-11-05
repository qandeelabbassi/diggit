/** Flat exact vector index: one contiguous Float32Array of L2-normalised rows. Pure: no browser, Dexie or Worker globals. */
export class VectorIndex {
  private data: Float32Array;
  private capacity: number;
  private ids: string[] = [];
  private readonly pos = new Map<string, number>();

  constructor(
    readonly dim: number,
    capacity = 1024,
  ) {
    this.capacity = Math.max(1, capacity);
    this.data = new Float32Array(this.capacity * dim);
  }

  private normalised(v: ArrayLike<number>): Float32Array {
    if (v.length !== this.dim) throw new Error(`vector has ${v.length} dimensions, expected ${this.dim}`);
    const out = new Float32Array(this.dim);
    let sum = 0;
    for (let i = 0; i < this.dim; i++) {
      const x = v[i] as number;
      if (!Number.isFinite(x)) throw new Error('vector contains a non-finite value');
      out[i] = x;
      sum += x * x;
    }
    const norm = Math.sqrt(sum);
    if (norm > 0) for (let i = 0; i < this.dim; i++) out[i] = (out[i] as number) / norm;
    return out;
  }

  upsert(id: string, v: ArrayLike<number>): void {
    const row = this.normalised(v);
    let at = this.pos.get(id);
    if (at === undefined) {
      if (this.ids.length === this.capacity) this.grow();
      at = this.ids.length;
      this.ids.push(id);
      this.pos.set(id, at);
    }
    this.data.set(row, at * this.dim);
  }

  private grow(): void {
    this.capacity *= 2;
    const next = new Float32Array(this.capacity * this.dim);
    next.set(this.data.subarray(0, this.ids.length * this.dim));
    this.data = next;
  }

  remove(id: string): void {
    const at = this.pos.get(id);
    if (at === undefined) return;
    const lastAt = this.ids.length - 1;
    if (at !== lastAt) {
      const lastId = this.ids[lastAt] as string;
      this.data.copyWithin(at * this.dim, lastAt * this.dim, (lastAt + 1) * this.dim);
      this.ids[at] = lastId;
      this.pos.set(lastId, at);
    }
    this.ids.pop();
    this.pos.delete(id);
  }

  has(id: string): boolean {
    return this.pos.has(id);
  }

  size(): number {
    return this.ids.length;
  }

  clear(): void {
    this.ids = [];
    this.pos.clear();
  }

  /** Top-k rows by cosine similarity with score >= floor, sorted by score desc then id asc. */
  search(q: ArrayLike<number>, k: number, floor: number): { id: string; score: number }[] {
    const query = this.normalised(q);
    if (k <= 0 || this.ids.length === 0) return [];
    const { dim, data } = this;
    const n = this.ids.length;
    // Bounded min-heap of the best k: index 0 is the weakest kept entry.
    const heapScore: number[] = [];
    const heapRow: number[] = [];
    const worse = (i: number, j: number): boolean =>
      (heapScore[i] as number) < (heapScore[j] as number) ||
      ((heapScore[i] as number) === (heapScore[j] as number) &&
        (this.ids[heapRow[i] as number] as string) > (this.ids[heapRow[j] as number] as string));
    const swap = (i: number, j: number): void => {
      [heapScore[i], heapScore[j]] = [heapScore[j] as number, heapScore[i] as number];
      [heapRow[i], heapRow[j]] = [heapRow[j] as number, heapRow[i] as number];
    };
    const siftUp = (start: number): void => {
      let i = start;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (!worse(i, p)) break;
        swap(i, p);
        i = p;
      }
    };
    const siftDown = (start: number): void => {
      let i = start;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heapScore.length && worse(l, m)) m = l;
        if (r < heapScore.length && worse(r, m)) m = r;
        if (m === i) break;
        swap(i, m);
        i = m;
      }
    };

    const dim4 = dim - (dim % 4);
    for (let row = 0; row < n; row++) {
      const base = row * dim;
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      let s3 = 0;
      let d = 0;
      for (; d < dim4; d += 4) {
        s0 += (data[base + d] as number) * (query[d] as number);
        s1 += (data[base + d + 1] as number) * (query[d + 1] as number);
        s2 += (data[base + d + 2] as number) * (query[d + 2] as number);
        s3 += (data[base + d + 3] as number) * (query[d + 3] as number);
      }
      for (; d < dim; d++) s0 += (data[base + d] as number) * (query[d] as number);
      const score = s0 + s1 + s2 + s3;
      if (score < floor) continue;
      if (heapScore.length < k) {
        heapScore.push(score);
        heapRow.push(row);
        siftUp(heapScore.length - 1);
      } else if (score > (heapScore[0] as number)) {
        heapScore[0] = score;
        heapRow[0] = row;
        siftDown(0);
      }
    }

    return heapScore
      .map((score, i) => ({ id: this.ids[heapRow[i] as number] as string, score }))
      .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
}

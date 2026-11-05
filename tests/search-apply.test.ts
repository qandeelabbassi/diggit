import { describe, expect, it } from 'vitest';
import { decideApply, MEANING_CEILING_MS, noMatchVisible } from '@/hooks/use-search';
import type { SearchResponse } from '@/messaging/protocol';

const response = (queryId: number, ids: string[], meaningOnly?: string[], total = ids.length): SearchResponse => ({
  queryId,
  seq: 1,
  total,
  ids,
  terms: [],
  ...(meaningOnly ? { meaningOnly } : {}),
});

describe('decideApply (the merged reply swaps in once, or not at all)', () => {
  it('drops a reply for an older query id', () => {
    expect(decideApply(response(3, ['a']), response(2, ['a', 'b']), 3)).toBe('drop');
    expect(decideApply(null, response(1, ['a']), 2)).toBe('drop');
  });

  it('is a no-op for the same ids, Badge set and total', () => {
    expect(decideApply(response(3, ['a', 'b']), response(3, ['a', 'b'], []), 3)).toBe('noop');
    expect(decideApply(response(3, ['a', 'b'], ['b']), response(3, ['a', 'b'], ['b']), 3)).toBe('noop');
  });

  it('applies anything else: nothing on screen yet, a new order, a new Badge set, a new total', () => {
    expect(decideApply(null, response(3, ['a']), 3)).toBe('apply');
    expect(decideApply(response(3, ['a', 'b']), response(3, ['b', 'a']), 3)).toBe('apply');
    expect(decideApply(response(3, ['a', 'b']), response(3, ['a', 'b'], ['b']), 3)).toBe('apply');
    expect(decideApply(response(3, ['a', 'b']), response(3, ['a', 'b'], undefined, 5), 3)).toBe('apply');
  });

  it('drops before it compares: a stale reply never counts as a no-op of the newer result', () => {
    expect(decideApply(response(3, ['a']), response(2, ['a']), 3)).toBe('drop');
  });
});

describe('noMatchVisible (Nothing matches never flashes while the meaning leg is still on its way)', () => {
  const base = { longQuery: true, keywordTotal: 0, meaningPending: true };

  it('uses the 3 second ceiling', () => {
    expect(MEANING_CEILING_MS).toBe(3000);
  });

  it('is hidden while the meaning leg is pending and the ceiling has not passed', () => {
    expect(noMatchVisible({ ...base, elapsedMs: 0 })).toBe(false);
    expect(noMatchVisible({ ...base, elapsedMs: 2999 })).toBe(false);
  });

  it('shows at the ceiling', () => {
    expect(noMatchVisible({ ...base, elapsedMs: 3000 })).toBe(true);
    expect(noMatchVisible({ ...base, elapsedMs: 9000 })).toBe(true);
  });

  it('shows for a final empty merged result', () => {
    expect(noMatchVisible({ ...base, meaningPending: false, elapsedMs: 40 })).toBe(true);
  });

  it('shows at once when the meaning leg is off (1-2 characters, or no vectors)', () => {
    expect(noMatchVisible({ longQuery: false, keywordTotal: 0, meaningPending: false, elapsedMs: 0 })).toBe(true);
    expect(noMatchVisible({ longQuery: false, keywordTotal: 0, meaningPending: true, elapsedMs: 0 })).toBe(true);
  });

  it('is never visible when something matched', () => {
    expect(noMatchVisible({ ...base, keywordTotal: 4, meaningPending: false, elapsedMs: 5000 })).toBe(false);
  });
});

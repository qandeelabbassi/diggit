import { describe, expect, it } from 'vitest';
import { SHIPPED_MODEL } from '@/embed/config';
import { MANIFEST, selectModelKeys } from '../scripts/fetch-models.mjs';

const KEYS = Object.keys(MANIFEST);

describe('fetch-models --only selection', () => {
  it('selects every manifest model, in manifest order, when --only is absent', () => {
    expect(selectModelKeys([])).toEqual(['leaf-ir', 'bge-small', 'granite', 'reranker']);
    expect(selectModelKeys([])).toEqual(KEYS);
  });

  it('selects exactly one model for --only <key>', () => {
    expect(selectModelKeys(['--only', 'bge-small'])).toEqual(['bge-small']);
    expect(selectModelKeys(['--only', 'reranker'])).toEqual(['reranker']);
  });

  it('accepts the shipped model key that CI derives from SHIPPED_MODEL', () => {
    expect(selectModelKeys(['--only', SHIPPED_MODEL])).toEqual([SHIPPED_MODEL]);
  });

  it('throws listing the valid keys when the value is missing', () => {
    expect(() => selectModelKeys(['--only'])).toThrow(/missing/);
    for (const key of KEYS) expect(() => selectModelKeys(['--only'])).toThrow(key);
  });

  it('treats a value starting with -- as missing', () => {
    expect(() => selectModelKeys(['--only', '--with-reranker'])).toThrow(/missing/);
  });

  it('throws naming the bad key and every valid key for an unknown model', () => {
    expect(() => selectModelKeys(['--only', 'nope'])).toThrow('nope');
    for (const key of KEYS) expect(() => selectModelKeys(['--only', 'nope'])).toThrow(key);
  });

  it('is pure: it works on any manifest it is given', () => {
    const custom = {
      a: { id: 'org/a', revision: 'r', files: [] },
      b: { id: 'org/b', revision: 'r', files: [] },
    };
    expect(selectModelKeys(['--only', 'a'], custom)).toEqual(['a']);
    expect(selectModelKeys([], custom)).toEqual(['a', 'b']);
  });

  it('ignores unrelated arguments when --only is absent', () => {
    expect(selectModelKeys(['--with-reranker'])).toEqual(KEYS);
  });
});

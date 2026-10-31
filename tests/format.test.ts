import { describe, expect, it } from 'vitest';
import { countLabel, echoQuery } from '@/lib/format';

describe('countLabel', () => {
  it('uses the singular for exactly one saved item', () => {
    expect(countLabel(1, 'browse')).toBe('1 saved item, newest first');
  });

  it('formats large counts with a thousands separator', () => {
    expect(countLabel(10000, 'browse')).toBe('10,000 saved items, newest first');
  });

  it('uses the plural for zero', () => {
    expect(countLabel(0, 'browse')).toBe('0 saved items, newest first');
  });

  it('uses the singular for exactly one result', () => {
    expect(countLabel(1, 'search', 'tofu')).toBe('1 result for “tofu”');
  });

  it('uses the plural for several results', () => {
    expect(countLabel(12, 'search', 'tofu')).toBe('12 results for “tofu”');
  });

  it('echoes a long query cut to 60 characters', () => {
    const query = 'a'.repeat(80);
    expect(countLabel(2, 'search', query)).toBe(`2 results for “${'a'.repeat(60)}…”`);
  });
});

describe('echoQuery', () => {
  it('leaves a query of up to 60 characters whole', () => {
    expect(echoQuery('b'.repeat(60))).toBe('b'.repeat(60));
  });

  it('cuts at 60 characters and appends an ellipsis', () => {
    expect(echoQuery('c'.repeat(61))).toBe(`${'c'.repeat(60)}…`);
  });
});

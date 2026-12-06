import { describe, expect, it } from 'vitest';
import { appQueryHash } from '@/lib/app-url';
import { parseRoute } from '@/hooks/use-route';

describe('parseRoute', () => {
  it.each(['', '#', '#/', '#/other'])('gives the plain library for %j', (hash) => {
    expect(parseRoute(hash)).toEqual({ name: 'library' });
  });

  it('reads the palette query from #/?q=', () => {
    expect(parseRoute('#/?q=agency%20pricing')).toEqual({ name: 'library', q: 'agency pricing' });
  });

  it('gives the plain library, with no q, for an empty query', () => {
    expect(parseRoute('#/?q=')).toEqual({ name: 'library' });
  });

  it('gives the plain library for a malformed escape', () => {
    expect(parseRoute('#/?q=%E0%A4%A')).toEqual({ name: 'library' });
  });

  it('keeps the characters that would break a URL when they were encoded', () => {
    expect(parseRoute('#/?q=a%26b%3Dc%23d%2Fe')).toEqual({ name: 'library', q: 'a&b=c#d/e' });
  });

  it('reads a sample route, URI-decoded', () => {
    expect(parseRoute('#/sample/x%3Ademo-01')).toEqual({ name: 'sample', id: 'x:demo-01' });
  });

  it('keeps a sample id with a malformed escape as written', () => {
    expect(parseRoute('#/sample/%E0%A4%A')).toEqual({ name: 'sample', id: '%E0%A4%A' });
  });
});

describe('appQueryHash', () => {
  it('is empty for an empty query, so the URL stays the app', () => {
    expect(appQueryHash('')).toBe('');
  });

  it('round-trips through parseRoute', () => {
    for (const query of ['agency', 'agency pricing', 'a&b=c#d', 'café 日本語', '100%', '#/sample/x']) {
      expect(parseRoute(appQueryHash(query))).toEqual({ name: 'library', q: query });
    }
  });
});

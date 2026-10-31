import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Item } from '@/db/db';
import { highlight } from '@/lib/highlight';
import { KeywordEngine } from '@/search/engine';

/** The terms the real engine returns for a query over a one-item library. */
function termsFor(text: string, query: string): Set<string> {
  const item: Item = {
    id: 'x:1',
    platform: 'x',
    author: 'someone',
    text,
    url: '/app.html#/sample/x%3A1',
    dateKind: 'saved',
    sortDate: 1,
    isDemo: 1,
  };
  const engine = new KeywordEngine();
  engine.add([item]);
  return new Set(engine.search(query).terms);
}

function html(text: string, terms: Set<string>): string {
  return renderToStaticMarkup(createElement(Fragment, null, ...highlight(text, terms)));
}

const MARK = (word: string) => `<mark class="rounded-sm bg-highlight px-px text-foreground">${word}</mark>`;

describe('highlight', () => {
  it("marks don't whole when searching dont", () => {
    expect(html("don't stop", termsFor("don't stop", 'dont'))).toBe(`${MARK("don&#x27;t")} stop`);
  });

  it('does not mark the dot in node.js', () => {
    expect(html('node.js rocks', termsFor('node.js rocks', 'node'))).toBe(`${MARK('node')}.js rocks`);
  });

  it('marks C++ and $100 as whole tokens', () => {
    expect(html('C++ today', termsFor('C++ today', 'c++'))).toBe(`${MARK('C++')} today`);
    expect(html('costs $100 now', termsFor('costs $100 now', '$100'))).toBe(`costs ${MARK('$100')} now`);
  });

  it('marks accented words when the query has no accent', () => {
    expect(html('a café stop', termsFor('a café stop', 'cafe'))).toBe(`a ${MARK('café')} stop`);
    expect(html('Zoë says hi', termsFor('Zoë says hi', 'zoe'))).toBe(`${MARK('Zoë')} says hi`);
  });

  it('gives two adjacent matched words two separate marks with the space outside both', () => {
    const text = 'pricing agency notes';
    expect(html(text, termsFor(text, 'pricing agency'))).toBe(`${MARK('pricing')} ${MARK('agency')} notes`);
  });

  it('returns plain text when nothing matches', () => {
    expect(html('nothing here', new Set(['pricing']))).toBe('nothing here');
    expect(html('nothing here', new Set())).toBe('nothing here');
  });

  it('never turns item text into markup', () => {
    const out = html('<img src=x onerror=alert(1)> script', new Set(['script']));
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;img');
    expect(out).toContain(MARK('script'));
  });
});

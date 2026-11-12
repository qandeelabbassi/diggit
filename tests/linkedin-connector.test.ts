import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { LINKEDIN_SOURCE, createLinkedInConnector } from '@/connectors/linkedin';
import { domExtract } from '@/connectors/linkedin/dom-extract';
import { ConnectorError, type CapturedResponse, type CaptureSession } from '@/connectors/types';

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/linkedin/${name}`, import.meta.url), 'utf8');
}

const CARDS = fixture('saved-cards.json');
const SAVED_URL = 'https://www.linkedin.com/my-items/saved-posts/';
const SIGNAL = new AbortController().signal;

type NextResult = Awaited<ReturnType<CaptureSession['next']>>;

interface FakeSession extends CaptureSession {
  opens: number;
  nextCalls: number[];
}

/** A scripted capture session: `next` answers from a handler of the requested `afterSeq`. */
function fakeSession(
  handler: (afterSeq: number) => NextResult,
  options: { epoch?: number; account?: string | null } = {},
): FakeSession {
  const session: FakeSession = {
    opens: 0,
    nextCalls: [],
    open: async () => {
      session.opens += 1;
      return { epoch: options.epoch ?? 1, account: options.account ?? null };
    },
    next: async (afterSeq) => {
      session.nextCalls.push(afterSeq);
      return handler(afterSeq);
    },
  };
  return session;
}

function captured(text: string, seq = 1, status = 200, url = SAVED_URL): { response: CapturedResponse } {
  return { response: { seq, url, status, text } };
}

/** The date an activity id decodes to, the way the connector must compute it. */
function dateOf(urn: string): number {
  return Number(BigInt(urn.slice(urn.lastIndexOf(':') + 1)) >> 22n);
}

interface FakeNode {
  getAttribute(name: string): string | null;
  textContent: string | null;
  querySelector(selector: string): FakeNode | null;
}

/** A minimal element: attributes, its own text, and descendants found by a selector substring. */
function node(
  attrs: Record<string, string>,
  text: string,
  children: Record<string, string> = {},
): FakeNode {
  return {
    getAttribute: (name) => attrs[name] ?? null,
    textContent: text,
    querySelector: (selector) => {
      for (const [needle, childText] of Object.entries(children)) {
        if (selector.includes(needle)) return node({}, childText);
      }
      return null;
    },
  };
}

interface FakeDocument {
  querySelectorAll(selector: string): FakeNode[];
}

const realDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');

function stubDocument(doc: FakeDocument): void {
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
}

afterEach(() => {
  if (realDocument) Object.defineProperty(globalThis, 'document', realDocument);
  else Reflect.deleteProperty(globalThis, 'document');
});

describe('LINKEDIN_SOURCE', () => {
  it('defaults to reading the rendered saved-post cards', () => {
    expect(LINKEDIN_SOURCE).toBe('dom');
  });
});

describe('domExtract: reads saved-post cards without touching the page', () => {
  it('returns {source: dom, cards} for each element carrying data-urn or data-chameleon-result-urn', () => {
    const first = node(
      { 'data-urn': 'urn:li:activity:7100000000000000000' },
      'Ada Example Pricing for agencies',
      { 'title-text': 'Ada Example', 'content-summary': '  Pricing for   agencies\n' },
    );
    const second = node(
      { 'data-chameleon-result-urn': 'urn:li:article:600000001' },
      'Margaret Placeholder A long article',
      { 'title-text': 'Margaret Placeholder', 'content-summary': 'A long article' },
    );
    const selectors: string[] = [];
    stubDocument({
      querySelectorAll: (selector) => {
        selectors.push(selector);
        return selector.includes('data-urn') && selector.includes('data-chameleon-result-urn') ? [first, second] : [];
      },
    });

    const page = domExtract();

    expect(selectors[0]).toContain('data-urn');
    expect(selectors[0]).toContain('data-chameleon-result-urn');
    expect(page.source).toBe('dom');
    expect(page.cards).toEqual([
      { urn: 'urn:li:activity:7100000000000000000', author: 'Ada Example', text: 'Pricing for agencies', kind: 'post' },
      { urn: 'urn:li:article:600000001', author: 'Margaret Placeholder', text: 'A long article', kind: 'article' },
    ]);
    expect(page.endMarker).toBe(false);
    expect(page.emptyState).toBe(false);
  });

  it('reports the end-of-results and the empty-state markers when those elements are present', () => {
    const marker = node({}, '');
    stubDocument({
      querySelectorAll: (selector) => {
        if (selector.includes('data-urn')) return [];
        return selector.includes('empty') ? [marker] : [];
      },
    });
    const empty = domExtract();
    expect(empty.cards).toEqual([]);
    expect(empty.emptyState).toBe(true);
    expect(empty.endMarker).toBe(false);
  });
});

describe('createLinkedInConnector: one captured page of saved-post cards', () => {
  it('turns cards into linkedin:<urn> items with the feed URL and a cursor of epoch and seq', async () => {
    const session = fakeSession(() => captured(CARDS));
    const connector = createLinkedInConnector({ session });

    const page = await connector.getPage(null, SIGNAL);

    expect(session.nextCalls).toEqual([0]);
    expect(connector.platform).toBe('linkedin');
    expect(page.items.map((item) => item.id)).toEqual([
      'linkedin:urn:li:activity:7100000000000000000',
      'linkedin:urn:li:activity:7110000000000000001',
      'linkedin:urn:li:activity:7120000000000000002',
    ]);
    const first = page.items[0]!;
    expect(first.platform).toBe('linkedin');
    expect(first.kind).toBe('post');
    expect(first.url).toBe('https://www.linkedin.com/feed/update/urn:li:activity:7100000000000000000/');
    expect(first.author).toBe('Ada Example');
    expect(first.text).toContain('Pricing for agencies');
    expect(first.dateKind).toBe('posted');
    expect(first.sortDate).toBe(dateOf('urn:li:activity:7100000000000000000'));
    expect(page.childCount).toBe(6);
    expect(page.skipped).toBe(3);
    expect(page.next).toBe('1:1');
    expect(page.exhausted).not.toBe(true);
  });

  it('continues after the seq in the cursor and starts from the top when the epoch changed', async () => {
    const session = fakeSession(() => captured(CARDS, 2), { epoch: 2 });
    const connector = createLinkedInConnector({ session });

    await connector.getPage('2:1', SIGNAL);
    await connector.getPage('1:5', SIGNAL);

    expect(session.nextCalls).toEqual([1, 0]);
  });
});

describe('createLinkedInConnector: errors from the capture session are not swallowed', () => {
  it('rethrows a ConnectorError type for a non-200 status', async () => {
    const connector = createLinkedInConnector({ session: fakeSession(() => captured('{}', 1, 401)) });
    await expect(connector.getPage(null, SIGNAL)).rejects.toBeInstanceOf(ConnectorError);
  });
});

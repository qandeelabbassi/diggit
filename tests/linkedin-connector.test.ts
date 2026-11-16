import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { LINKEDIN_MAX_POSTS, LINKEDIN_SOURCE, createLinkedInConnector, linkedinAccountExtract } from '@/connectors/linkedin';
import { domExtract } from '@/connectors/linkedin/dom-extract';
import { ConnectorError, type CapturedResponse, type CaptureSession } from '@/connectors/types';
import { getPlatform } from '@/sync/registry';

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
    expect(page.next).toBe('1:1:3');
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

const JSON_PAGE = fixture('saved-json.json');
const NOW = Date.UTC(2026, 10, 13);

function domPage(cards: unknown[], extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ source: 'dom', cards, endMarker: false, emptyState: false, ...extra });
}

function jsonPage(elements: unknown[], extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ source: 'json', elements, ...extra });
}

function post(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { urn: `urn:li:activity:${id}`, author: 'Someone Example', text: `post ${id}`, kind: 'post', ...extra };
}

async function pageOf(text: string, options: { status?: number; url?: string } = {}) {
  const connector = createLinkedInConnector({
    session: fakeSession(() => captured(text, 1, options.status ?? 200, options.url ?? SAVED_URL)),
    clock: () => NOW,
  });
  return connector.getPage(null, SIGNAL);
}

describe('createLinkedInConnector: both data sources', () => {
  it('a captured json response and the dom cards for the same posts yield the same items', async () => {
    const fromDom = await pageOf(CARDS);
    const fromJson = await pageOf(JSON_PAGE);

    expect(fromJson.items).toEqual(fromDom.items);
    expect(fromJson.items).toHaveLength(3);
    expect(fromJson.childCount).toBe(6);
    expect(fromJson.skipped).toBe(3);
    // Paging says 6 of 20: more to come.
    expect(fromJson.exhausted).not.toBe(true);
    expect(fromJson.next).toBe('1:1:3');
  });

  it('ends a json listing when its paging reaches the total or an end marker is present', async () => {
    const elements = [{ urn: 'urn:li:activity:7100000000000000000', type: 'post', text: 'a' }];
    const byTotal = await pageOf(jsonPage(elements, { paging: { start: 0, count: 1, total: 1 } }));
    expect(byTotal.exhausted).toBe(true);
    expect(byTotal.next).toBeNull();
    const byMarker = await pageOf(jsonPage(elements, { endMarker: true }));
    expect(byMarker.exhausted).toBe(true);
    expect(byMarker.items).toHaveLength(1);
  });
});

describe('createLinkedInConnector: dates from the activity id', () => {
  it('decodes the post time from the id and marks it posted', async () => {
    const page = await pageOf(domPage([post('7100000000000000000')]));
    const item = page.items[0]!;
    expect(item.sortDate).toBe(Number(BigInt('7100000000000000000') >> 22n));
    expect(item.sortDate).toBeLessThan(NOW);
    expect(item.dateKind).toBe('posted');
  });

  it('falls back to the first-seen time when the id decodes before 2003 or after tomorrow', async () => {
    const page = await pageOf(
      domPage([post('1234567890'), post('9999999999999999999'), post('7100000000000000000')]),
    );
    expect(page.items.map((item) => [item.dateKind, item.sortDate === NOW])).toEqual([
      ['saved', true],
      ['saved', true],
      ['posted', false],
    ]);
  });
});

describe('createLinkedInConnector: mixed saved types and bad entries', () => {
  it('skips articles, jobs and events and counts them; a card with no urn is invalid, not skipped silently', async () => {
    const cards = [
      post('7100000000000000000'),
      post('7110000000000000001'),
      post('7120000000000000002'),
      post('7130000000000000003'),
      post('7140000000000000004'),
      post('7150000000000000005'),
      post('7160000000000000006'),
      post('7170000000000000007'),
      post('7180000000000000008'),
      { urn: 'urn:li:article:1', kind: 'article', text: 'x' },
      { urn: 'urn:li:jobPosting:2', kind: 'job', text: 'x' },
      { urn: 'urn:li:event:3', kind: 'event', text: 'x' },
      { urn: '', kind: 'post', text: 'no id' },
    ];
    // 1 invalid of 13 entries is inside the 20% tolerance.
    const page = await pageOf(domPage(cards));
    expect(page.items).toHaveLength(9);
    expect(page.childCount).toBe(13);
    expect(page.skipped).toBe(4);
  });

  it('reports a format change when more than 20% of entries are invalid', async () => {
    const cards = [post('7100000000000000000'), post('7110000000000000001'), { text: 'a' }, { text: 'b' }];
    await expect(pageOf(domPage(cards))).rejects.toMatchObject({ kind: 'schema_changed' });
  });

  it('reports a format change when a non-empty page has nothing usable', async () => {
    await expect(pageOf(domPage([{ text: 'a' }]))).rejects.toMatchObject({ kind: 'schema_changed' });
    await expect(pageOf(jsonPage([{ text: 'a' }]))).rejects.toMatchObject({ kind: 'schema_changed' });
  });

  it('reads an end-of-list marker in the content as the end of the list', async () => {
    const page = await pageOf(domPage([post('7100000000000000000')], { endMarker: true }));
    expect(page.exhausted).toBe(true);
    expect(page.next).toBeNull();
    expect(page.items).toHaveLength(1);
  });
});

describe('createLinkedInConnector: an empty saved list', () => {
  it('zero saved posts is a successful empty sync', async () => {
    for (const text of [
      domPage([], { emptyState: true }),
      domPage([], { endMarker: true }),
      jsonPage([]),
    ]) {
      const page = await pageOf(text);
      expect(page.items).toEqual([]);
      expect(page.exhausted).toBe(true);
      expect(page.next).toBeNull();
      expect(page.childCount).toBe(0);
    }
  });

  it('a page that shows neither cards nor an end marker is a format change, never success', async () => {
    await expect(pageOf(domPage([]))).rejects.toMatchObject({ kind: 'schema_changed' });
  });
});

describe('createLinkedInConnector: errors', () => {
  it('maps a login URL or a 401 to auth_required', async () => {
    await expect(pageOf(CARDS, { url: 'https://www.linkedin.com/login?session_redirect=x' })).rejects.toMatchObject({
      kind: 'auth_required',
    });
    await expect(pageOf(CARDS, { url: 'https://www.linkedin.com/authwall?trk=x' })).rejects.toMatchObject({
      kind: 'auth_required',
    });
    await expect(pageOf('{}', { status: 401 })).rejects.toMatchObject({ kind: 'auth_required', status: 401 });
  });

  it('maps a checkpoint or challenge URL, and status 999, to platform_blocked', async () => {
    for (const url of [
      'https://www.linkedin.com/checkpoint/challenge/abc?x=1',
      'https://www.linkedin.com/checkpoint/lg/review',
      'https://www.linkedin.com/challenge/verify',
    ]) {
      await expect(pageOf(CARDS, { url })).rejects.toMatchObject({ kind: 'platform_blocked' });
    }
    await expect(pageOf('', { status: 999 })).rejects.toMatchObject({ kind: 'platform_blocked' });
  });

  it('maps 429 to rate_limited, 5xx to network and anything else to unknown', async () => {
    await expect(pageOf('{}', { status: 429 })).rejects.toMatchObject({ kind: 'rate_limited' });
    await expect(pageOf('{}', { status: 503 })).rejects.toMatchObject({ kind: 'network' });
    await expect(pageOf('{}', { status: 404 })).rejects.toMatchObject({ kind: 'unknown' });
  });

  it('reports a format change for a body that is not JSON or has an unknown source', async () => {
    await expect(pageOf('<html>')).rejects.toBeInstanceOf(ConnectorError);
    await expect(pageOf('<html>')).rejects.toMatchObject({ kind: 'schema_changed' });
    await expect(pageOf(JSON.stringify({ source: 'xml', cards: [] }))).rejects.toMatchObject({
      kind: 'schema_changed',
    });
    await expect(pageOf(JSON.stringify([]))).rejects.toMatchObject({ kind: 'schema_changed' });
  });

  it('maps a stall with nothing captured to schema_changed and a stall after some cards to a partial page', async () => {
    const none = createLinkedInConnector({ session: fakeSession(() => ({ stalled: true, captured: 0 })) });
    await expect(none.getPage(null, SIGNAL)).rejects.toMatchObject({
      kind: 'schema_changed',
      message: expect.stringContaining('capture-no-response'),
    });
    // LinkedIn stopped loading more after some batches: not an error, not the end of the list. The engine
    // counts no failure for a partial page and the row says why the walk stopped.
    const some = createLinkedInConnector({ session: fakeSession(() => ({ stalled: true, captured: 2 })) });
    const page = await some.getPage('1:2:20', SIGNAL);
    expect(page).toMatchObject({ items: [], next: null, childCount: 0, skipped: 0, partial: { lists: [], reason: 'stalled' } });
    expect(page.exhausted).not.toBe(true);
  });

  it('passes a drained first-response read through as drained, never as the end of the list', async () => {
    const connector = createLinkedInConnector({ session: fakeSession(() => ({ drained: true })) });
    const page = await connector.getPage(null, SIGNAL);
    expect(page).toMatchObject({ items: [], next: null, drained: true });
    expect(page.exhausted).not.toBe(true);
  });
});

describe('createLinkedInConnector: account()', () => {
  it('shows the member name read from the page and opens the session once', async () => {
    const session = fakeSession(() => captured(CARDS), { account: 'Ada Lovelace' });
    const connector = createLinkedInConnector({ session });
    expect(await connector.account(SIGNAL)).toEqual({ name: 'Ada Lovelace' });
    await connector.getPage(null, SIGNAL);
    await connector.account(SIGNAL);
    expect(session.opens).toBe(1);
  });

  it('falls back to the fixed label when the name is missing, empty or unprintable', async () => {
    const cases: (string | null)[] = [null, '', '   ', 'bad\u0000name', 'x'.repeat(101)];
    for (const read of cases) {
      const connector = createLinkedInConnector({ session: fakeSession(() => captured(CARDS), { account: read }) });
      expect(await connector.account(SIGNAL)).toEqual({ name: 'LinkedIn account' });
    }
  });
});

describe('linkedinAccountExtract: reads the member name from the global nav', () => {
  /** A global nav holding only the named pieces: the nav photo, the small label, and any images in the Me menu. */
  function stubNav(nav: { photoAlt?: string; label?: string; meImages?: (string | null)[] }): void {
    const img = (alt: string | null) => ({ getAttribute: (name: string) => (name === 'alt' ? alt : null) });
    stubDocument({
      querySelector: (selector: string) => {
        if (selector === 'img.global-nav__me-photo') return nav.photoAlt === undefined ? null : img(nav.photoAlt);
        if (selector === '.global-nav__me .t-12') return nav.label === undefined ? null : { textContent: nav.label };
        return null;
      },
      querySelectorAll: (selector: string) => (selector.includes('.global-nav__me') && selector.includes('img') ? (nav.meImages ?? []).map(img) : []),
    } as unknown as FakeDocument);
  }

  it('is self-contained: no free variables beyond the document it reads', () => {
    expect(linkedinAccountExtract.toString()).not.toMatch(/\bimport\b|\brequire\b/);
  });

  it('prefers the nav photo alt, then the small label', () => {
    stubNav({ photoAlt: ' Ada Lovelace ', label: 'Someone Else', meImages: ['Third Name'] });
    expect(linkedinAccountExtract()).toBe('Ada Lovelace');
    stubNav({ label: 'Grace  Hopper', meImages: ['Third Name'] });
    expect(linkedinAccountExtract()).toBe('Grace Hopper');
  });

  it('reads the alt of an image inside the Me menu when neither existing selector matches', () => {
    stubNav({ meImages: [null, '   ', ' Sample Member '] });
    expect(linkedinAccountExtract()).toBe('Sample Member');
  });

  it('returns null when no source has a name', () => {
    stubNav({ meImages: [null, ''] });
    expect(linkedinAccountExtract()).toBeNull();
  });

  it('a name with a control character reaches the connector and falls back to the fixed label', async () => {
    stubNav({ meImages: ['Sample\u0000Member'] });
    const read = linkedinAccountExtract();
    const connector = createLinkedInConnector({ session: fakeSession(() => captured(CARDS), { account: read }) });
    expect(await connector.account(SIGNAL)).toEqual({ name: 'LinkedIn account' });
  });
});

describe('createLinkedInConnector: Show more results batches', () => {
  it('a settled end with the button gone is an exhausted page with no items', async () => {
    const page = await pageOf(domPage([], { total: 25, moreButton: false, endSettled: true }));
    expect(page.items).toEqual([]);
    expect(page.exhausted).toBe(true);
    expect(page.next).toBeNull();
    expect(page.childCount).toBe(0);
  });

  it('a settled end is not read while the button is still on the page', async () => {
    await expect(pageOf(domPage([], { total: 25, moreButton: true, endSettled: true }))).rejects.toMatchObject({
      kind: 'schema_changed',
    });
  });

  it('a batch response maps only its own cards and carries the read count in the cursor', async () => {
    const session = fakeSession((afterSeq) => captured(domPage([post('7100000000000000000'), post('7110000000000000001')], { total: 12, moreButton: true }), afterSeq + 1));
    const connector = createLinkedInConnector({ session });

    const first = await connector.getPage(null, SIGNAL);
    expect(first.items.map((item) => item.id)).toEqual([
      'linkedin:urn:li:activity:7100000000000000000',
      'linkedin:urn:li:activity:7110000000000000001',
    ]);
    expect(first.next).toBe('1:1:2');

    const second = await connector.getPage(first.next, SIGNAL);
    expect(session.nextCalls).toEqual([0, 1]);
    expect(second.next).toBe('1:2:4');
  });

  it('the older two-part cursor decodes as read 0', async () => {
    const session = fakeSession((afterSeq) => captured(domPage([post('7100000000000000000')]), afterSeq + 1));
    const connector = createLinkedInConnector({ session });
    const page = await connector.getPage('1:4', SIGNAL);
    expect(session.nextCalls).toEqual([4]);
    expect(page.next).toBe('1:5:1');
  });

  it('a cursor from another epoch starts the read count again', async () => {
    const session = fakeSession((afterSeq) => captured(domPage([post('7100000000000000000')]), afterSeq + 1), { epoch: 2 });
    const connector = createLinkedInConnector({ session });
    const page = await connector.getPage('1:4:30', SIGNAL);
    expect(session.nextCalls).toEqual([0]);
    expect(page.next).toBe('2:1:1');
  });
});

describe('domExtract: batches and the Show more results button', () => {
  interface FakeButton {
    textContent: string;
    disabled?: boolean;
    getAttribute(name: string): string | null;
    getClientRects(): { length: number };
  }

  const button = (text: string, over: Partial<FakeButton> = {}): FakeButton => ({
    textContent: text,
    getAttribute: () => null,
    getClientRects: () => ({ length: 1 }),
    ...over,
  });

  function stubPage(cardCount: number, buttons: FakeButton[]): void {
    const cards = Array.from({ length: cardCount }, (_, i) =>
      node({ 'data-urn': `urn:li:activity:${7100000000000000000n + BigInt(i)}` }, `post ${i}`, { 'content-summary': `post ${i}` }),
    );
    stubDocument({
      querySelectorAll: (selector: string) => {
        if (selector.includes('data-urn')) return cards;
        if (selector === 'button') return buttons as unknown as FakeNode[];
        return [];
      },
    });
  }

  it('returns only the cards after the offset, and the total number of cards on the page', () => {
    stubPage(25, []);
    const page = domExtract(10);
    expect(page.cards).toHaveLength(15);
    expect(page.total).toBe(25);
    expect(domExtract(25).cards).toEqual([]);
    expect(domExtract().cards).toHaveLength(25);
  });

  it('returns at most 100 cards per call', () => {
    stubPage(250, []);
    expect(domExtract(0).cards).toHaveLength(100);
    expect(domExtract(100).cards).toHaveLength(100);
    expect(domExtract(200).cards).toHaveLength(50);
    expect(domExtract(0).total).toBe(250);
  });

  it('reports the button only when it is visible, enabled and its whole text is "Show more results"', () => {
    stubPage(1, [button('Show more results')]);
    expect(domExtract().moreButton).toBe(true);
    stubPage(1, [button('  show   MORE results\n')]);
    expect(domExtract().moreButton).toBe(true);
    stubPage(1, [button('Show more results', { disabled: true })]);
    expect(domExtract().moreButton).toBe(false);
    stubPage(1, [button('Show more results', { getClientRects: () => ({ length: 0 }) })]);
    expect(domExtract().moreButton).toBe(false);
    stubPage(1, [button('Show more results from this author'), button('Unsave'), button('…see more')]);
    expect(domExtract().moreButton).toBe(false);
  });
});

describe('createLinkedInConnector: the 5,000-post cap', () => {
  /** Ids are decimal strings, so the numbers stay exact. */
  const batch = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => post(String(7100000000000000000n + BigInt(from + i))));

  it('cuts the page at maxPosts, ends the walk with next null and does not call it exhausted', async () => {
    const session = fakeSession((afterSeq) => captured(domPage(batch(afterSeq * 10, 10), { moreButton: true }), afterSeq + 1));
    const connector = createLinkedInConnector({ session, maxPosts: 25 });

    const first = await connector.getPage(null, SIGNAL);
    expect(first.items).toHaveLength(10);
    expect(first.next).toBe('1:1:10');
    const second = await connector.getPage(first.next, SIGNAL);
    expect(second.items).toHaveLength(10);
    expect(second.next).toBe('1:2:20');
    // The read count rides in the cursor: this batch would make 30, so it is cut to the 5 that fit.
    const third = await connector.getPage(second.next, SIGNAL);
    expect(third.items).toHaveLength(5);
    expect(third.next).toBeNull();
    expect(third.exhausted).not.toBe(true);
    expect(third.partial).toBeUndefined();
  });

  it('a batch that lands exactly on the cap also ends the walk', async () => {
    const session = fakeSession(() => captured(domPage(batch(0, 10), { moreButton: true })));
    const connector = createLinkedInConnector({ session, maxPosts: 10 });
    const page = await connector.getPage(null, SIGNAL);
    expect(page.items).toHaveLength(10);
    expect(page.next).toBeNull();
    expect(page.exhausted).not.toBe(true);
  });

  it('defaults to LINKEDIN_MAX_POSTS, which the registry caps at too', () => {
    expect(LINKEDIN_MAX_POSTS).toBe(5_000);
    const info = getPlatform('linkedin');
    expect(info.capHint).toEqual({ pages: Number.POSITIVE_INFINITY, items: LINKEDIN_MAX_POSTS });
    expect(info.budgetMs).toBe(120_000);
    expect(info.autoSync).toBe(false);
  });
});

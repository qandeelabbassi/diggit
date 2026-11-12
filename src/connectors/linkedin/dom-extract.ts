/**
 * What the saved-post card reader returns. Plain JSON on purpose: it crosses from the LinkedIn
 * page back to the service worker, and the service worker treats it as untrusted text.
 */
export interface DomCardRead {
  urn: string;
  author: string;
  text: string;
  /** post | article | job | event | unknown, from the URN type; the connector decides what to keep. */
  kind: string;
}

export interface DomPageRead {
  source: 'dom';
  cards: DomCardRead[];
  /** The list's end-of-results element is present. */
  endMarker: boolean;
  /** The "no saved posts" empty-state element is present. */
  emptyState: boolean;
}

/**
 * Runs inside the linkedin.com page (ISOLATED world), passed to `scripting.executeScript` as a
 * function, so it must stay self-contained: no imports, no closure variables, no helpers declared
 * outside it. It only reads: it never creates a node, never writes to an element, never listens
 * for anything. LinkedIn's markup is undocumented, so the selectors below are the best current
 * guess; spike S3 confirms or replaces them, and an unmatched selector reads as "no card".
 */
export function domExtract(): DomPageRead {
  const CARD = '[data-urn], [data-chameleon-result-urn]';
  const AUTHOR = [
    '.entity-result__title-text span[aria-hidden="true"]',
    '.update-components-actor__title span[aria-hidden="true"]',
    '.update-components-actor__name',
  ];
  const TEXT = [
    '.entity-result__content-summary',
    '.update-components-text',
    '.feed-shared-update-v2__description',
  ];
  const END = '.scaffold-finite-scroll__end, .artdeco-pagination__page-state';
  const EMPTY = '.artdeco-empty-state, .scaffold-finite-scroll__empty';
  const MAX_CARDS = 500;
  const MAX_FIELD = 12000;

  interface Readable {
    getAttribute(name: string): string | null;
    textContent: string | null;
    querySelector?(selector: string): Readable | null;
  }

  const clean = (value: string | null | undefined): string =>
    (value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_FIELD);

  // The first selector that matches inside the card wins; a stripped-down element without
  // `querySelector` simply has no sub-parts.
  const firstText = (card: Readable, selectors: string[]): string => {
    if (typeof card.querySelector !== 'function') return '';
    for (const selector of selectors) {
      const hit = card.querySelector(selector);
      const value = hit === null ? '' : clean(hit.textContent);
      if (value !== '') return value;
    }
    return '';
  };

  const kindOf = (urn: string): string => {
    const match = /^urn:li:([A-Za-z_]+):/.exec(urn);
    const type = match === null ? '' : (match[1] ?? '');
    if (type === 'activity' || type === 'ugcPost' || type === 'share') return 'post';
    if (type === 'article' || type === 'pulse') return 'article';
    if (type === 'jobPosting' || type === 'job') return 'job';
    if (type === 'event') return 'event';
    return 'unknown';
  };

  const cards: DomCardRead[] = [];
  const seen: Record<string, true> = {};
  const nodes = document.querySelectorAll(CARD) as unknown as ArrayLike<Readable>;
  for (let i = 0; i < nodes.length && cards.length < MAX_CARDS; i += 1) {
    const card = nodes[i];
    if (card === undefined) continue;
    const urn = clean(card.getAttribute('data-urn') ?? card.getAttribute('data-chameleon-result-urn'));
    // A card element can be nested inside another that carries the same URN: read it once.
    if (urn !== '' && seen[urn] === true) continue;
    if (urn !== '') seen[urn] = true;
    const text = firstText(card, TEXT);
    cards.push({
      urn,
      author: firstText(card, AUTHOR),
      text: text !== '' ? text : clean(card.textContent),
      kind: kindOf(urn),
    });
  }

  return {
    source: 'dom',
    cards,
    endMarker: document.querySelectorAll(END).length > 0,
    emptyState: document.querySelectorAll(EMPTY).length > 0,
  };
}

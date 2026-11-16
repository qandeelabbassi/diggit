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
  /** Only the cards after the requested offset, at most 100 per call: a batch, not the whole page. */
  cards: DomCardRead[];
  /** All distinct cards the page holds right now, so the caller can tell how many it has not read yet. */
  total: number;
  /** A visible, enabled "Show more results" button is on the page. */
  moreButton: boolean;
  /** The list's end-of-results element is present. */
  endMarker: boolean;
  /** The "no saved posts" empty-state element is present. */
  emptyState: boolean;
}

/** What the Show-more clicker reports: a matching button was found, and whether it was clicked. */
export interface ShowMoreResult {
  present: boolean;
  clicked: boolean;
}

/**
 * Runs inside the linkedin.com page (ISOLATED world), passed to `scripting.executeScript` as a
 * function, so it must stay self-contained: no imports, no closure variables, no helpers declared
 * outside it. It only reads: it never creates a node, never writes to an element, never listens
 * for anything. LinkedIn's markup is undocumented, so the selectors below are the best current
 * guess; spike S3 confirms or replaces them, and an unmatched selector reads as "no card".
 *
 * `from` is the number of cards the caller has already read: the result holds the cards after that
 * offset (at most 100), so each call returns only what is new.
 */
export function domExtract(from = 0): DomPageRead {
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
  const BATCH = 100;
  const MORE_TEXT = 'show more results';
  const MAX_FIELD = 12000;

  interface Readable {
    getAttribute(name: string): string | null;
    textContent: string | null;
    querySelector?(selector: string): Readable | null;
  }

  interface ButtonLike {
    textContent: string | null;
    disabled?: boolean;
    getAttribute(name: string): string | null;
    getClientRects?(): { length: number };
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

  const urnOf = (card: Readable): string =>
    clean(card.getAttribute('data-urn') ?? card.getAttribute('data-chameleon-result-urn'));

  // Every distinct card on the page, in page order; the batch is cut from this list.
  const seen: Record<string, true> = {};
  const unique: Readable[] = [];
  const nodes = document.querySelectorAll(CARD) as unknown as ArrayLike<Readable>;
  for (let i = 0; i < nodes.length; i += 1) {
    const card = nodes[i];
    if (card === undefined) continue;
    const urn = urnOf(card);
    // A card element can be nested inside another that carries the same URN: read it once.
    if (urn !== '' && seen[urn] === true) continue;
    if (urn !== '') seen[urn] = true;
    unique.push(card);
  }

  const start = Math.max(0, Math.floor(Number(from)) || 0);
  const cards: DomCardRead[] = [];
  for (let i = start; i < unique.length && cards.length < BATCH; i += 1) {
    const card = unique[i];
    if (card === undefined) continue;
    const urn = urnOf(card);
    const text = firstText(card, TEXT);
    cards.push({
      urn,
      author: firstText(card, AUTHOR),
      text: text !== '' ? text : clean(card.textContent),
      kind: kindOf(urn),
    });
  }

  // The one load-more control: a visible, enabled button whose whole text is "Show more results".
  let moreButton = false;
  const buttons = document.querySelectorAll('button') as unknown as ArrayLike<ButtonLike>;
  for (let i = 0; i < buttons.length && !moreButton; i += 1) {
    const button = buttons[i];
    if (button === undefined) continue;
    if (clean(button.textContent).toLowerCase() !== MORE_TEXT) continue;
    if (button.disabled === true || button.getAttribute('aria-disabled') === 'true') continue;
    if (typeof button.getClientRects === 'function' && button.getClientRects().length === 0) continue;
    moreButton = true;
  }

  return {
    source: 'dom',
    cards,
    total: unique.length,
    moreButton,
    endMarker: document.querySelectorAll(END).length > 0,
    emptyState: document.querySelectorAll(EMPTY).length > 0,
  };
}

/**
 * Runs inside the linkedin.com page (ISOLATED world), like `domExtract`, so it is self-contained. It is
 * the ONLY thing Diggit does to a LinkedIn page besides reading it: it clicks the one "Show more
 * results" button. It collects the visible, enabled buttons whose text, trimmed with whitespace
 * collapsed, is exactly "Show more results" (any case). When several match it keeps those carrying the
 * class scaffold-finite-scroll__load-button. Exactly one left: it clicks that one, once. None, or still
 * more than one: it clicks nothing. It never clicks or focuses any other element, never dispatches a
 * synthetic event, never requests anything and never edits the page. A wrong click on LinkedIn could be a
 * write (save, unsave, react), so this narrowness is the whole safety property (T-04-37).
 */
export function linkedinShowMore(): ShowMoreResult {
  interface ButtonLike {
    textContent: string | null;
    disabled?: boolean;
    classList?: { contains(name: string): boolean };
    getAttribute(name: string): string | null;
    getClientRects?(): { length: number };
    click(): void;
  }
  const LOAD_CLASS = 'scaffold-finite-scroll__load-button';
  const matches: ButtonLike[] = [];
  const buttons = document.querySelectorAll('button') as unknown as ArrayLike<ButtonLike>;
  for (let i = 0; i < buttons.length; i += 1) {
    const button = buttons[i];
    if (button === undefined) continue;
    if ((button.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase() !== 'show more results') continue;
    if (button.disabled === true || button.getAttribute('aria-disabled') === 'true') continue;
    if (typeof button.getClientRects === 'function' && button.getClientRects().length === 0) continue;
    matches.push(button);
  }
  const narrowed =
    matches.length > 1 ? matches.filter((button) => button.classList?.contains(LOAD_CLASS) === true) : matches;
  const target = narrowed.length === 1 ? narrowed[0] : undefined;
  if (target === undefined) return { present: matches.length > 0, clicked: false };
  target.click();
  return { present: true, clicked: true };
}

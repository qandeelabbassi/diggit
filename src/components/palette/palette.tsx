import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { ArrowUpRight } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { PaletteFooter, isMacPlatform } from '@/components/palette/palette-footer';
import { PaletteRow } from '@/components/palette/palette-row';
import { optionId } from '@/components/result-list';
import { SearchField } from '@/components/search-field';
import { Dialog, DialogDescription, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/dialog';
import { useRecentIds } from '@/hooks/use-recent-ids';
import { useRows } from '@/hooks/use-rows';
import { useSearch } from '@/hooks/use-search';
import type { Item } from '@/db/db';
import { countLabel, formatCount } from '@/lib/format';
import { safeHref } from '@/lib/safe-href';
import { cn } from '@/lib/utils';
import { bgMsg } from '@/messaging/protocol';

export interface PaletteProps {
  /** `overlay` floats over a host page inside the injected frame; `popup` fills the extension popup window. */
  variant: 'overlay' | 'popup';
  /** Removes the palette: the frame in the overlay, the popup window in the popup. */
  onClose(): void;
}

const LIST_ID = 'palette-results';

/** The palette lists at most this many results, however many the engine found (D-03). */
const MAX_RESULTS = 50;

const NO_IDS: string[] = [];

/** Before anything is typed the palette lists this many of the newest saves (D-02). */
const RECENT_COUNT = 8;

/** What the hidden polite region says after a background open; it clears after `OPENED_CLEAR_MS`. */
const OPENED_MESSAGE = 'Opened in a background tab';
const OPENED_CLEAR_MS = 2_000;

/** Screen readers hear the label row change at most this often, so per-keystroke counts never chatter (as StatusLine). */
const ANNOUNCE_EVERY_MS = 500;

/** `text` once per `ANNOUNCE_EVERY_MS` at most; `undefined` keeps what is shown (a search still in flight). */
function useThrottledText(text: string | undefined, initial: string): string {
  const [shown, setShown] = useState(initial);
  const lastChange = useRef(0);
  useEffect(() => {
    if (text === undefined || text === shown) return;
    const wait = Math.max(0, ANNOUNCE_EVERY_MS - (Date.now() - lastChange.current));
    const timer = setTimeout(() => {
      lastChange.current = Date.now();
      setShown(text);
    }, wait);
    return () => clearTimeout(timer);
  }, [text, shown]);
  return shown;
}

/**
 * The overlay panel (UI-SPEC "Overlay palette"): 640px, 20 percent from the top, over the dialog's own scrim. The
 * generated dialog is not edited; these classes replace its centring, padding, gap and fade, and nothing animates.
 */
export const PALETTE_PANEL_CLASS = [
  'fixed inset-x-4 top-1/5 z-50 mx-auto sm:max-w-160',
  'flex max-h-3/4 flex-col overflow-hidden rounded-xl bg-popover p-0 text-popover-foreground outline-none',
  'ring-1 shadow-lg ring-foreground/10 scheme-light @container dark:scheme-dark',
  'duration-0 data-open:animate-none data-closed:animate-none',
].join(' ');

/** The scrim keeps the generated look but never fades. */
const PALETTE_SCRIM_CLASS = 'duration-0 data-open:animate-none data-closed:animate-none';

/** The selection id of the "Open all" option; item ids are `platform:id`, so none looks like this. */
const OPEN_ALL_ID = 'palette:open-all';

/** The last option of the list: the whole result set continues on the full page (D-03). */
function PaletteOpenAll({
  total,
  selected,
  id,
  posInSet,
  setSize,
  onActivate,
}: {
  total: number;
  selected: boolean;
  id: string;
  posInSet: number;
  setSize: number;
  onActivate(): void;
}) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      aria-posinset={posInSet}
      aria-setsize={setSize}
      data-testid="palette-open-all"
      onClick={onActivate}
      // Focus stays in the search field when the option is pressed.
      onMouseDown={(event) => event.preventDefault()}
      className={cn(
        'flex h-10 items-center gap-2 rounded-lg px-4 text-sm leading-5 font-semibold transition-colors hover:bg-muted',
        selected && 'bg-muted',
      )}
    >
      <ArrowUpRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      {total === 1 ? 'Open 1 result in Diggit' : `Open all ${formatCount(total)} results in Diggit`}
    </div>
  );
}

/** The palette: the focused search field and the first results for it, driven from the keyboard. */
export function Palette({ variant, onClose }: PaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [now] = useState(() => Date.now());
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [fieldNode, setFieldNode] = useState<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const marked = useRef(false);
  const closed = useRef(false);
  // Items opened in a background tab during this palette session (the row keeps its Check), and the hidden announcement.
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const [announcement, setAnnouncement] = useState('');
  const announceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(announceTimer.current), []);

  // Enter, Esc and the scrim can race; the palette closes once.
  const close = useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    onClose();
  }, [onClose]);

  // The field sits in the dialog's portal, so it mounts after the palette does: the ref callback hands it over.
  const fieldRef = useCallback((node: HTMLInputElement | null) => {
    inputRef.current = node;
    setFieldNode(node);
  }, []);

  // The field takes focus when it mounts and whenever the frame window gets focus (the host page can hold it when the
  // frame loads). The host script never focuses the frame: that would wipe the focus set here.
  useEffect(() => {
    if (!fieldNode) return;
    const focus = () => {
      fieldNode.focus();
      if (!marked.current && document.activeElement === fieldNode) {
        marked.current = true;
        performance.mark('palette-ready');
      }
    };
    focus();
    window.addEventListener('focus', focus);
    return () => window.removeEventListener('focus', focus);
  }, [fieldNode]);

  // The popup has no dialog around it, so Esc is read on the window; in the overlay the dialog owns Esc.
  useEffect(() => {
    if (variant !== 'popup') return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      close();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [variant, close]);

  // The same engine, and so the same ids in the same order, as the full page: the palette only slices.
  const search = useSearch(query);
  const browsing = query.trim() === '';
  const searching = !browsing && search.status === 'ready' && search.response !== null;
  const recentIds = useRecentIds(RECENT_COUNT);
  const responseIds = searching ? search.response?.ids : undefined;
  const ids = useMemo(
    () => (browsing ? (recentIds ?? NO_IDS) : (responseIds?.slice(0, MAX_RESULTS) ?? NO_IDS)),
    [browsing, recentIds, responseIds],
  );
  const matched = searching ? search.response?.terms : undefined;
  const terms = useMemo(() => new Set(matched ?? []), [matched]);
  const meaningIds = searching ? search.response?.meaningOnly : undefined;
  const meaningOnly = useMemo(() => new Set(meaningIds ?? []), [meaningIds]);

  const rows = useRows(ids);
  const { ensure } = rows;
  // At most 50 rows: load them all, never window them.
  useEffect(() => {
    if (ids.length > 0) ensure(0, ids.length - 1);
  }, [ids, ensure]);

  // With a query and at least one result the list ends in the Open all option; the arrows can rest on it.
  const total = searching ? (search.response?.total ?? 0) : 0;
  const hasRows = ids.length > 0;
  const showOpenAll = hasRows && searching;
  const optionIds = useMemo(() => (showOpenAll ? [...ids, OPEN_ALL_ID] : ids), [ids, showOpenAll]);
  const followed = selectedId === undefined ? -1 : optionIds.indexOf(selectedId);
  const selected = followed >= 0 ? followed : Math.min(selectedIndex, Math.max(0, optionIds.length - 1));
  const openAllIndex = showOpenAll ? ids.length : -1;

  // The label row is the one polite live region: what the list holds, at most one change per 500 ms.
  const labelText = browsing ? 'Recent saves' : searching ? countLabel(total, 'search', query) : undefined;
  const label = useThrottledText(labelText, 'Recent saves');

  // A new query starts at the first result, at the top of the list.
  function changeQuery(next: string) {
    setQuery(next);
    setSelectedIndex(0);
    setSelectedId(undefined);
    if (listRef.current) listRef.current.scrollTop = 0;
  }

  // The service worker opens the tab (it re-checks the URL). A foreground open then closes the palette; a background
  // open leaves it as it is (focus, selection, query), marks the row and says so once the tab is really open.
  function open(item: Item | undefined, background: boolean) {
    if (!item) return;
    const sent = bgMsg.sendMessage('palette.open', { url: safeHref(item.url), background });
    if (!background) {
      void sent.catch(() => undefined).finally(close);
      return;
    }
    void sent.then(
      () => {
        setOpened((previous) => new Set(previous).add(item.id));
        // A trailing no-break space makes a repeated message a change, so each open is announced.
        setAnnouncement((previous) => (previous === OPENED_MESSAGE ? `${OPENED_MESSAGE}\u00a0` : OPENED_MESSAGE));
        clearTimeout(announceTimer.current);
        announceTimer.current = setTimeout(() => setAnnouncement(''), OPENED_CLEAR_MS);
      },
      () => undefined,
    );
  }

  // The service worker opens (or refocuses) the full page with the query, then the palette goes away.
  function openAll() {
    void bgMsg
      .sendMessage('palette.openApp', { query })
      .catch(() => undefined)
      .finally(close);
  }

  function onFieldKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!hasRows) return;
      const next = Math.min(optionIds.length - 1, Math.max(0, selected + (event.key === 'ArrowDown' ? 1 : -1)));
      setSelectedIndex(next);
      setSelectedId(optionIds[next]);
      document.getElementById(optionId(LIST_ID, next))?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (selected === openAllIndex) openAll();
      else if (hasRows) open(rows.get(ids[selected]!), event.metaKey || event.ctrlKey);
    }
  }

  function onRowClick(event: MouseEvent<HTMLAnchorElement>, item: Item | undefined) {
    if (event.button !== 0 || event.shiftKey || event.altKey) return;
    // Cmd or Ctrl plus click is a background open through the service worker: one validated path (never the anchor's own).
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      open(item, true);
      return;
    }
    event.preventDefault();
    open(item, false);
  }

  // A middle click is the same background open; preventing the default stops the browser's own tab.
  function onRowAuxClick(event: MouseEvent<HTMLAnchorElement>, item: Item | undefined) {
    if (event.button !== 1) return;
    event.preventDefault();
    open(item, true);
  }

  const field = (
    <div className="p-2">
      <SearchField
        ref={fieldRef}
        value={query}
        onValueChange={changeQuery}
        onClear={() => {
          changeQuery('');
          inputRef.current?.focus();
        }}
        onKeyDown={onFieldKeyDown}
        listId={LIST_ID}
        activeDescendant={hasRows ? optionId(LIST_ID, selected) : undefined}
        expanded={hasRows}
        showSlashHint={false}
      />
    </div>
  );

  const footer = <PaletteFooter mac={isMacPlatform()} />;

  const labelRow = (
    <p
      role="status"
      aria-live="polite"
      data-testid="palette-label"
      className="flex h-8 shrink-0 items-center px-6 text-xs text-muted-foreground"
    >
      <span className="min-w-0 truncate">{label}</span>
    </p>
  );

  // A second, visually hidden polite region (the label row is the first): it confirms a background open to a screen reader.
  const openedRegion = (
    <div aria-live="polite" className="sr-only">
      {announcement}
    </div>
  );

  const list = hasRows && (
    <div
      ref={listRef}
      id={LIST_ID}
      role="listbox"
      aria-label="Results"
      className={cn(
        'min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-py-2 px-2 pb-2',
        variant === 'overlay' ? 'max-h-114' : 'h-114',
      )}
    >
      {ids.map((id, index) => {
        const item = rows.get(id);
        return (
          <PaletteRow
            key={id}
            item={item}
            terms={terms}
            meaningOnly={meaningOnly.has(id)}
            selected={index === selected}
            id={optionId(LIST_ID, index)}
            posInSet={index + 1}
            setSize={optionIds.length}
            onClick={(event) => onRowClick(event, item)}
            onAuxClick={(event) => onRowAuxClick(event, item)}
            opened={opened.has(id)}
            now={now}
          />
        );
      })}
      {showOpenAll && (
        <PaletteOpenAll
          total={total}
          selected={selected === openAllIndex}
          id={optionId(LIST_ID, openAllIndex)}
          posInSet={optionIds.length}
          setSize={optionIds.length}
          onActivate={openAll}
        />
      )}
    </div>
  );

  if (variant === 'popup') {
    return (
      <main aria-label="Search Diggit" className="flex w-160 flex-col bg-popover">
        {field}
        {labelRow}
        {openedRegion}
        {list}
        {footer}
      </main>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogPortal>
        <DialogOverlay className={PALETTE_SCRIM_CLASS} />
        <DialogPrimitive.Popup
          data-slot="dialog-content"
          data-testid="palette-panel"
          initialFocus={() => inputRef.current}
          className={PALETTE_PANEL_CLASS}
        >
          <DialogTitle className="sr-only">Search Diggit</DialogTitle>
          <DialogDescription className="sr-only">
            Search everything you&apos;ve saved. Use the arrow keys to move through results and Enter to open one.
          </DialogDescription>
          {field}
          {labelRow}
          {openedRegion}
          {list}
          {footer}
        </DialogPrimitive.Popup>
      </DialogPortal>
    </Dialog>
  );
}

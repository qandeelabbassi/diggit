import { ArrowUpRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { PaletteRow } from '@/components/palette/palette-row';
import { optionId } from '@/components/result-list';
import { SearchField } from '@/components/search-field';
import { useRows } from '@/hooks/use-rows';
import { useSearch } from '@/hooks/use-search';
import type { Item } from '@/db/db';
import { formatCount } from '@/lib/format';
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
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const marked = useRef(false);

  // The field takes focus on mount and whenever the frame window gets focus (the host page can hold it when the frame
  // loads). The host script never focuses the frame: that would wipe the focus set here.
  useEffect(() => {
    const focus = () => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      if (!marked.current && document.activeElement === input) {
        marked.current = true;
        performance.mark('palette-ready');
      }
    };
    focus();
    window.addEventListener('focus', focus);
    return () => window.removeEventListener('focus', focus);
  }, []);

  // The same engine, and so the same ids in the same order, as the full page: the palette only slices.
  const search = useSearch(query);
  const searching = query.trim() !== '' && search.status === 'ready' && search.response !== null;
  const responseIds = searching ? search.response?.ids : undefined;
  const ids = useMemo(() => responseIds?.slice(0, MAX_RESULTS) ?? NO_IDS, [responseIds]);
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

  // A new query starts at the first result, at the top of the list.
  function changeQuery(next: string) {
    setQuery(next);
    setSelectedIndex(0);
    setSelectedId(undefined);
    if (listRef.current) listRef.current.scrollTop = 0;
  }

  // The service worker opens the tab (it re-checks the URL), then the palette goes away.
  function open(item: Item | undefined) {
    if (!item) return;
    void bgMsg
      .sendMessage('palette.open', { url: safeHref(item.url), background: false })
      .catch(() => undefined)
      .finally(onClose);
  }

  // The service worker opens (or refocuses) the full page with the query, then the palette goes away.
  function openAll() {
    void bgMsg
      .sendMessage('palette.openApp', { query })
      .catch(() => undefined)
      .finally(onClose);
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
      else if (hasRows) open(rows.get(ids[selected]!));
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  }

  function onRowClick(event: MouseEvent<HTMLAnchorElement>, item: Item | undefined) {
    // Only a plain left click is the palette's: modified clicks keep the browser's own behaviour.
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    open(item);
  }

  const field = (
    <div className="p-2">
      <SearchField
        ref={inputRef}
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
      />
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
        {list}
      </main>
    );
  }

  return (
    <div className="h-screen w-screen">
      <div
        data-testid="palette-panel"
        className={cn(
          'fixed inset-x-4 top-1/5 mx-auto max-w-160',
          'flex max-h-3/4 flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground',
          'ring-1 shadow-lg ring-foreground/10 scheme-light @container dark:scheme-dark',
        )}
      >
        {field}
        {list}
      </div>
    </div>
  );
}

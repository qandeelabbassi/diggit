import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { ArrowUpRight } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
  type RefObject,
} from 'react';
import { PaletteFooter, isMacPlatform } from '@/components/palette/palette-footer';
import { PaletteRow, PaletteSkeletonRows } from '@/components/palette/palette-row';
import { PickaxeMark } from '@/components/pickaxe-mark';
import { optionId } from '@/components/result-list';
import { SEARCH_PLACEHOLDER, SearchField } from '@/components/search-field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogDescription, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/dialog';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { db, type Item } from '@/db/db';
import { useRecentIds } from '@/hooks/use-recent-ids';
import { useRows } from '@/hooks/use-rows';
import { useSearch } from '@/hooks/use-search';
import type { ShortcutState } from '@/hooks/use-shortcut';
import { importingLabels, useAllDerivedStatus } from '@/hooks/use-sync-status';
import { useFollowTheme } from '@/hooks/use-theme';
import { countLabel, echoQuery, formatCount } from '@/lib/format';
import { safeHref } from '@/lib/safe-href';
import { cn } from '@/lib/utils';
import { bgMsg } from '@/messaging/protocol';
import { importingCopy } from '@/sync/status';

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
const NO_TERMS = new Set<string>();
const NO_SET: ReadonlySet<string> = new Set<string>();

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
export function PaletteOpenAll({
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

/**
 * What the list area shows. `list` is the recent saves or the results; `pending` is the first read (or a first query
 * still on its way) under an already usable field; `importing` is a first import with nothing saved yet; `first-run` is
 * an empty library with no import; `error` is a failed database or search; `no-match` is a final empty result.
 */
export type PaletteState = 'list' | 'pending' | 'importing' | 'first-run' | 'error' | 'no-match';

const MESSAGE_HEADING = 'text-base font-semibold wrap-anywhere';
const MESSAGE_BODY = 'text-sm leading-normal text-muted-foreground';

/** First run, error and no match, in the list area (UI-SPEC "States inside the list area"). */
function PaletteMessage({
  state,
  query,
  onOpenApp,
  openButtonRef,
}: {
  state: 'first-run' | 'error' | 'no-match';
  query: string;
  onOpenApp(): void;
  openButtonRef?: Ref<HTMLButtonElement>;
}) {
  if (state === 'no-match') {
    return (
      <Empty className="px-6 py-8">
        <EmptyHeader>
          <EmptyMedia variant="default">
            <PickaxeMark size={8} variant="strike-spark" className="text-muted-foreground" />
          </EmptyMedia>
          <EmptyTitle role="heading" aria-level={2} className={MESSAGE_HEADING}>
            Nothing matches “{echoQuery(query)}”
          </EmptyTitle>
          <EmptyDescription className={MESSAGE_BODY}>
            Try fewer words, or a word you remember from the post itself rather than its title.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  const firstRun = state === 'first-run';
  return (
    <Empty className="px-6 py-8">
      <EmptyHeader>
        <EmptyMedia variant="default">
          <PickaxeMark
            size={8}
            variant={firstRun ? 'strike' : 'static'}
            className={firstRun ? 'text-primary' : 'text-muted-foreground'}
          />
        </EmptyMedia>
        <EmptyTitle role="heading" aria-level={2} className={MESSAGE_HEADING}>
          {firstRun ? 'Nothing saved here yet' : "Search isn't available right now"}
        </EmptyTitle>
        <EmptyDescription className={MESSAGE_BODY}>
          {firstRun
            ? 'Open Diggit to connect a platform or try the sample library.'
            : "Diggit couldn't open its local library. Open Diggit to try again."}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button ref={openButtonRef} variant={firstRun ? 'default' : 'outline'} onClick={onOpenApp}>
          Open Diggit
        </Button>
      </EmptyContent>
    </Empty>
  );
}

export interface PaletteViewProps {
  /** Sizes the list area: the overlay grows with its content, the popup holds a fixed height. */
  variant: 'overlay' | 'popup';
  state: PaletteState;
  query: string;
  onQueryChange(query: string): void;
  onClear(): void;
  onKeyDown(event: KeyboardEvent<HTMLInputElement>): void;
  fieldRef?: Ref<HTMLInputElement>;
  /** The field is disabled while the library is empty (first run, importing) or the database failed. */
  fieldDisabled?: boolean;
  placeholder?: string;
  /** The label row's text, already throttled. */
  label: string;
  /** The text of the hidden polite region that confirms a background open; empty when nothing was just opened. */
  announcement?: string;
  /** Ids in display order (state `list`); an id whose item is not loaded yet renders a skeleton row. */
  ids?: readonly string[];
  getItem?(id: string): Item | undefined;
  terms?: Set<string>;
  meaningOnly?: ReadonlySet<string>;
  /** Items opened in a background tab this session (their rows show the Check). */
  opened?: ReadonlySet<string>;
  /** The selected option: a row index, or `ids.length` for the Open all option. */
  selected?: number;
  /** The engine's total, for the Open all option; the option shows only when `showOpenAll`. */
  total?: number;
  showOpenAll?: boolean;
  /** Epoch ms the relative dates are measured from. */
  now: number;
  /** Whether the footer shows the Command key; defaults to the platform. */
  mac?: boolean;
  listRef?: RefObject<HTMLDivElement | null>;
  /** The primary button of the first-run state and the outline button of the error state. */
  openButtonRef?: Ref<HTMLButtonElement>;
  onRowClick?(event: MouseEvent<HTMLAnchorElement>, item: Item | undefined): void;
  onRowAuxClick?(event: MouseEvent<HTMLAnchorElement>, item: Item | undefined): void;
  onOpenAll?(): void;
  onOpenApp?(): void;
  /** Replaces the live shortcut read in the footer (the kitchen sink). */
  shortcut?: ShortcutState;
  /** Called after Change shortcut asked for Chrome's shortcut settings. */
  onShortcutOpened?(): void;
  /** Prefixes the field and list element ids. Only the kitchen sink sets it: many palettes on one page need unique ids. */
  idPrefix?: string;
}

const NOOP = () => undefined;
const NO_ITEM = () => undefined;

/**
 * The palette's content, every state, from props only: the field, the label row, the list or state message and the
 * footer. `Palette` owns the hooks and the shell (dialog or popup landmark); the kitchen sink renders this directly.
 */
export function PaletteView({
  variant,
  state,
  query,
  onQueryChange,
  onClear,
  onKeyDown,
  fieldRef,
  fieldDisabled = false,
  placeholder = SEARCH_PLACEHOLDER,
  label,
  announcement = '',
  ids = NO_IDS,
  getItem = NO_ITEM,
  terms = NO_TERMS,
  meaningOnly = NO_SET,
  opened = NO_SET,
  selected = 0,
  total = 0,
  showOpenAll = false,
  now,
  mac,
  listRef,
  openButtonRef,
  onRowClick,
  onRowAuxClick,
  onOpenAll = NOOP,
  onOpenApp = NOOP,
  shortcut,
  onShortcutOpened,
  idPrefix,
}: PaletteViewProps) {
  const listId = idPrefix ? `${idPrefix}-results` : LIST_ID;
  const hasRows = state === 'list' && ids.length > 0;
  const optionCount = ids.length + (showOpenAll ? 1 : 0);
  const openAllIndex = showOpenAll ? ids.length : -1;
  // The state messages and skeleton rows sit in a region that keeps the list's height in the popup.
  // `flex-1` would override the height as the flex basis and let the popup grow with its content: the popup is exactly h-114.
  const region = cn('min-h-0 overflow-y-auto', variant === 'overlay' ? 'min-h-48 flex-1' : 'h-114 flex-none');

  return (
    <>
      <div className="p-2">
        <SearchField
          ref={fieldRef}
          value={query}
          onValueChange={onQueryChange}
          onClear={onClear}
          onKeyDown={onKeyDown}
          listId={listId}
          inputId={idPrefix ? `${idPrefix}-input` : undefined}
          activeDescendant={hasRows ? optionId(listId, selected) : undefined}
          expanded={hasRows}
          placeholder={placeholder}
          disabled={fieldDisabled}
          showSlashHint={false}
        />
      </div>
      <p
        role="status"
        aria-live="polite"
        data-testid="palette-label"
        className="flex h-8 shrink-0 items-center px-6 text-xs text-muted-foreground"
      >
        <span className="min-w-0 truncate">{label}</span>
      </p>
      {/* A second, visually hidden polite region (the label row is the first): it confirms a background open. */}
      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>
      {hasRows && (
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label="Results"
          // Chrome makes a scroll container a tab stop; the field drives the list (aria-activedescendant), so Tab skips it.
          tabIndex={-1}
          className={cn(
            'min-h-0 overflow-y-auto overscroll-contain scroll-py-2 px-2 pb-2',
            variant === 'overlay' ? 'max-h-114 flex-1' : 'h-114 flex-none',
          )}
        >
          {ids.map((id, index) => {
            const item = getItem(id);
            return (
              <PaletteRow
                key={id}
                item={item}
                terms={terms}
                meaningOnly={meaningOnly.has(id)}
                selected={index === selected}
                id={optionId(listId, index)}
                posInSet={index + 1}
                setSize={optionCount}
                onClick={onRowClick ? (event) => onRowClick(event, item) : undefined}
                onAuxClick={onRowAuxClick ? (event) => onRowAuxClick(event, item) : undefined}
                opened={opened.has(id)}
                now={now}
              />
            );
          })}
          {showOpenAll && (
            <PaletteOpenAll
              total={total}
              selected={selected === openAllIndex}
              id={optionId(listId, openAllIndex)}
              posInSet={optionCount}
              setSize={optionCount}
              onActivate={onOpenAll}
            />
          )}
        </div>
      )}
      {(state === 'pending' || state === 'importing') && (
        <div className={region}>
          <PaletteSkeletonRows />
        </div>
      )}
      {(state === 'first-run' || state === 'error' || state === 'no-match') && (
        <div className={region}>
          <PaletteMessage state={state} query={query.trim()} onOpenApp={onOpenApp} openButtonRef={openButtonRef} />
        </div>
      )}
      <PaletteFooter mac={mac ?? isMacPlatform()} shortcut={shortcut} onShortcutOpened={onShortcutOpened} />
    </>
  );
}

/** The palette: the focused search field and the first results for it, driven from the keyboard. */
export function Palette({ variant, onClose }: PaletteProps) {
  // Follows Diggit's theme and, under System, the browser preference while open (G-6-7). The popup is a top-level page and
  // owns its root colour scheme like theme-init.js; the overlay frame keeps its fixed `light dark` root.
  useFollowTheme(variant === 'overlay' ? 'overlay-frame' : 'page');
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [now] = useState(() => Date.now());
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [fieldNode, setFieldNode] = useState<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const marked = useRef(false);
  const closed = useRef(false);
  // Items opened in a background tab during this palette session (the row keeps its Check), and the hidden announcement.
  const [opened, setOpened] = useState<ReadonlySet<string>>(NO_SET);
  const [announcement, setAnnouncement] = useState('');
  const announceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(announceTimer.current), []);
  // A database that cannot open is an error state, never a blank palette (as the full page).
  const [dbFailed, setDbFailed] = useState(false);
  useEffect(() => {
    db.open().catch(() => setDbFailed(true));
  }, []);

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

  // What the list area shows. A zero-result response reaches `search.response` only when it is final or past the 3 s
  // meaning ceiling (`useSearch` keeps the previous list while `noMatchVisible` is false), so reading that response is
  // the same `Nothing matches` gate the full page uses.
  const libraryEmpty = recentIds !== undefined && recentIds.length === 0;
  // A first import running with nothing saved yet is its own state (the same rule as the full page, one helper).
  const { ready: syncReady, entries } = useAllDerivedStatus();
  const importingNow = importingLabels(entries);
  const importing = importingCopy(importingNow);
  const firstImportRunning = importingNow.length > 0;
  const total = searching ? (search.response?.total ?? 0) : 0;
  let state: PaletteState;
  if (dbFailed || search.status === 'error') state = 'error';
  else if (recentIds === undefined) state = 'pending';
  else if (libraryEmpty) state = !syncReady ? 'pending' : firstImportRunning ? 'importing' : 'first-run';
  else if (!browsing && !searching) state = 'pending';
  else if (searching && total === 0) state = 'no-match';
  else state = 'list';

  // With a query and at least one result the list ends in the Open all option; the arrows can rest on it.
  const hasRows = state === 'list' && ids.length > 0;
  const showOpenAll = hasRows && searching;
  const optionIds = useMemo(() => (showOpenAll ? [...ids, OPEN_ALL_ID] : ids), [ids, showOpenAll]);
  const followed = selectedId === undefined ? -1 : optionIds.indexOf(selectedId);
  const selected = followed >= 0 ? followed : Math.min(selectedIndex, Math.max(0, optionIds.length - 1));
  const openAllIndex = showOpenAll ? ids.length : -1;

  const fieldDisabled = dbFailed || state === 'first-run' || state === 'importing';
  let placeholder = SEARCH_PLACEHOLDER;
  if (state === 'importing') placeholder = importing.placeholder;
  else if (state === 'first-run') placeholder = 'Load a library to search';

  // The field takes focus when it mounts, whenever it becomes usable again, and whenever the frame window gets focus
  // (the host page can hold it when the frame loads). The host script never focuses the frame: that would wipe the
  // focus set here.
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
  }, [fieldNode, fieldDisabled]);

  // A disabled field cannot hold focus: the first-run button takes it (and Esc still closes, from the dialog).
  useEffect(() => {
    if (state === 'first-run') openButtonRef.current?.focus();
  }, [state]);

  // The label row is the one polite live region: what the list holds, at most one change per 500 ms.
  let labelText: string | undefined;
  if (state === 'first-run' || state === 'error') labelText = '';
  else if (state === 'importing') labelText = importing.status;
  else if (browsing) labelText = 'Recent saves';
  else if (searching) labelText = countLabel(total, 'search', query);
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
  function openApp(seed: string) {
    void bgMsg
      .sendMessage('palette.openApp', { query: seed })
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
      if (!hasRows) return;
      // On the Open all option Cmd or Ctrl changes nothing: it behaves like Enter.
      if (selected === openAllIndex) openApp(query);
      else open(rows.get(ids[selected]!), event.metaKey || event.ctrlKey);
    }
  }

  function onRowClick(event: MouseEvent<HTMLAnchorElement>, item: Item | undefined) {
    if (event.button !== 0 || event.shiftKey || event.altKey) return;
    // Cmd or Ctrl plus click is a background open through the service worker: one validated path (never the anchor's own).
    event.preventDefault();
    open(item, event.ctrlKey || event.metaKey);
  }

  // A middle click is the same background open; preventing the default stops the browser's own tab.
  function onRowAuxClick(event: MouseEvent<HTMLAnchorElement>, item: Item | undefined) {
    if (event.button !== 1) return;
    event.preventDefault();
    open(item, true);
  }

  const content = (
    <PaletteView
      variant={variant}
      state={state}
      query={query}
      onQueryChange={changeQuery}
      onClear={() => {
        changeQuery('');
        inputRef.current?.focus();
      }}
      onKeyDown={onFieldKeyDown}
      fieldRef={fieldRef}
      fieldDisabled={fieldDisabled}
      placeholder={placeholder}
      label={label}
      announcement={announcement}
      ids={ids}
      getItem={rows.get}
      terms={terms}
      meaningOnly={meaningOnly}
      opened={opened}
      selected={selected}
      total={total}
      showOpenAll={showOpenAll}
      now={now}
      listRef={listRef}
      openButtonRef={openButtonRef}
      onRowClick={onRowClick}
      onRowAuxClick={onRowAuxClick}
      onOpenAll={() => openApp(query)}
      onOpenApp={() => openApp('')}
      onShortcutOpened={close}
    />
  );

  if (variant === 'popup') {
    return (
      <main aria-label="Search Diggit" className="flex w-160 flex-col bg-popover">
        {content}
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
          initialFocus={() => openButtonRef.current ?? inputRef.current}
          className={PALETTE_PANEL_CLASS}
        >
          <DialogTitle className="sr-only">Search Diggit</DialogTitle>
          <DialogDescription className="sr-only">
            Search everything you&apos;ve saved. Use the arrow keys to move through results and Enter to open one.
          </DialogDescription>
          {content}
        </DialogPrimitive.Popup>
      </DialogPortal>
    </Dialog>
  );
}

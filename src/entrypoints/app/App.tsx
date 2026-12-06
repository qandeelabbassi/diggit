import { Component, useEffect, useEffectEvent, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { DemoSwitch } from '@/components/demo-switch';
import { Header } from '@/components/header';
import { PlatformsButton } from '@/components/platforms-button';
import { PlatformsSheet } from '@/components/platforms-sheet';
import { SyncIndicator } from '@/components/sync-indicator';
import { ResultList, optionId, type ResultListHandle } from '@/components/result-list';
import { SampleItemView } from '@/components/sample-item-view';
import { SEARCH_PLACEHOLDER, SearchField } from '@/components/search-field';
import { SkeletonRows, StateMessage } from '@/components/state-message';
import { ShortcutHint } from '@/components/shortcut-hint';
import { StatusLine } from '@/components/status-line';
import { db, type Item } from '@/db/db';
import { seedDemo } from '@/db/items';
import { iterateLibrary } from '@/demo/generator';
import { buildStandardLibrary } from '@/demo/standard-library';
import { useBrowseIds } from '@/hooks/use-browse-ids';
import { parseRoute, useRoute } from '@/hooks/use-route';
import { useSemanticStatus } from '@/hooks/use-semantic-status';
import { useSearch } from '@/hooks/use-search';
import { useAllDerivedStatus } from '@/hooks/use-sync-status';
import { countLabel, formatCount } from '@/lib/format';
import { notify } from '@/lib/notify';
import { awaitSeedGate, seedFailureProbe, useFirstReadHeld } from '@/lib/test-hooks';
import { attentionText, importingCopy } from '@/sync/status';

const LARGE_LIBRARY = 10_000;
const STANDARD_LIBRARY = buildStandardLibrary(0).length;
const SLICE = 1_000;
const LIST_ID = 'results';
const NO_IDS: string[] = [];

export default function App() {
  return (
    <ErrorBoundary>
      <Routes />
    </ErrorBoundary>
  );
}

/**
 * The status line with the on-device model's state. Polling lives here, so a progress update re-renders only this
 * subtree and never the result list. Semantic work never feeds the header's busy state.
 */
function SemanticStatusLine({
  text,
  enabled,
  allowed,
  focusSearch,
}: {
  text: string;
  enabled: boolean;
  allowed: boolean;
  focusSearch(): void;
}) {
  const status = useSemanticStatus(enabled);
  // The Retry button disappears once the model is loading again, so focus goes to the search field first.
  const onRetry = () => {
    focusSearch();
    void status.retry();
  };
  return (
    <StatusLine
      text={text}
      semantic={allowed ? status.view : undefined}
      onRetry={onRetry}
      retrying={status.retrying}
      trailing={<ShortcutHint variant="inline" />}
    />
  );
}

function Routes() {
  const route = useRoute();
  if (route.name === 'sample') return <SampleItemView id={route.id} />;
  return <Library />;
}

/** A render-time failure (for example a database that cannot open) shows the error message, never a blank page. */
class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="@container min-h-svh">
        <Header />
        <main className="mx-auto max-w-3xl px-6 @max-narrow:px-4">
          <StateMessage kind="error" />
        </main>
      </div>
    );
  }
}

/** True when the key event came from somewhere the user is typing. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

type SeedPhase = 'idle' | 'running' | 'settling';

/** The query the palette handed over in the hash (`#/?q=…`), or an empty string. */
function hashQuery(): string {
  const route = parseRoute(window.location.hash);
  return route.name === 'library' ? (route.q ?? '') : '';
}

function Library() {
  const held = useFirstReadHeld();
  const browseIds = useBrowseIds();
  // undefined until the first database read resolves (and while a test holds that read).
  const total = held ? undefined : browseIds?.length;
  const [phase, setPhase] = useState<SeedPhase>('idle');
  const [seedSize, setSeedSize] = useState(STANDARD_LIBRARY);
  const [seedError, setSeedError] = useState(false);
  const [dbFailed, setDbFailed] = useState(false);
  // A page opened by the palette's Open all starts with its query (read once; the hash is cleared below).
  const [query, setQuery] = useState(hashQuery);
  const [selectedIndex, setSelectedIndex] = useState(0);
  // Once the user moves the selection it follows that item, so rows arriving above it never move it.
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const search = useSearch(query);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<ResultListHandle>(null);
  const seedingRef = useRef(false);
  const forceFocus = useRef(false);
  const [platformsOpen, setPlatformsOpen] = useState(false);
  const { ready: syncReady, entries } = useAllDerivedStatus();
  const attentionLabels = entries.filter((entry) => entry.status.attention).map((entry) => entry.info.label);
  const attention = attentionText(attentionLabels);
  const syncingAny = entries.some((entry) => entry.status.syncing);
  // A first import is running for these platforms: connected, syncing, the first full walk has not
  // finished, and not parked as a partial import (a permanently partial row never claims to import).
  const importingLabels = entries
    .filter(
      (entry) =>
        entry.status.syncing &&
        entry.row?.connected === true &&
        entry.row.firstImportDone === false &&
        !entry.row.partialImport,
    )
    .map((entry) => entry.info.label);
  const firstImportRunning = importingLabels.length > 0;
  const importing = importingCopy(importingLabels);

  // Toast once when Reddit's first import finishes while this page is open.
  const reddit = entries.find((entry) => entry.info.id === 'reddit');
  const wasImporting = useRef<boolean | undefined>(undefined);
  const firstImportDone = reddit?.row?.firstImportDone;
  const redditCount = reddit?.count ?? 0;
  useEffect(() => {
    if (firstImportDone === undefined) return;
    if (wasImporting.current === true && firstImportDone) {
      notify(`Reddit import finished. ${formatCount(redditCount)} items are searchable.`);
    }
    wasImporting.current = !firstImportDone;
  }, [firstImportDone, redditCount]);

  // The seed only counts as done once the new rows reach the page, so first run never flashes in between.
  if (phase === 'settling' && total !== undefined && total > 0) setPhase('idle');
  const seeding = phase !== 'idle';
  const building = search.status === 'building';
  const searching = query.trim() !== '' && search.status === 'ready' && search.response !== null;

  let view: 'error' | 'seeding' | 'pending' | 'importing' | 'first-run' | 'no-match' | 'list';
  if (dbFailed || search.status === 'error') view = 'error';
  else if (seeding) view = 'seeding';
  else if (total === undefined) view = 'pending';
  else if (total === 0) view = !syncReady ? 'pending' : firstImportRunning ? 'importing' : 'first-run';
  else if (searching && search.response?.total === 0) view = 'no-match';
  else view = 'list';

  // Empty query: browse straight from Dexie (D-14). Otherwise the engine's ids, kept on screen
  // until the next response replaces them.
  const ids = (searching ? search.response?.ids : browseIds) ?? NO_IDS;
  const matched = searching ? search.response?.terms : undefined;
  const terms = useMemo(() => new Set(matched ?? []), [matched]);
  const meaningIds = searching ? search.response?.meaningOnly : undefined;
  const meaningOnly = useMemo(() => new Set(meaningIds ?? []), [meaningIds]);
  const followed = selectedId === undefined ? -1 : ids.indexOf(selectedId);
  const selected = followed >= 0 ? followed : Math.min(selectedIndex, Math.max(0, ids.length - 1));

  const fieldDisabled =
    dbFailed || view === 'pending' || view === 'seeding' || view === 'importing' || view === 'first-run';
  let placeholder = SEARCH_PLACEHOLDER;
  if (view === 'seeding') placeholder = 'Loading sample library…';
  else if (view === 'importing') placeholder = importing.placeholder;
  else if (view === 'first-run') placeholder = 'Load a library to search';

  // A database that cannot open is an error state, not a blank page.
  useEffect(() => {
    db.open().catch(() => setDbFailed(true));
  }, []);

  // Focus the field whenever it becomes usable: first load, and after a seed (even from the Switch).
  useEffect(() => {
    if (fieldDisabled || !inputRef.current) return;
    if (forceFocus.current || document.activeElement === document.body) {
      forceFocus.current = false;
      inputRef.current.focus();
    }
  }, [fieldDisabled]);

  // `/` focuses the field from anywhere that is not a text input.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target) || !inputRef.current || inputRef.current.disabled) return;
      event.preventDefault();
      inputRef.current.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // A new query starts at the first result, at the top of the list.
  function changeQuery(next: string) {
    setQuery(next);
    setSelectedIndex(0);
    setSelectedId(undefined);
    window.scrollTo({ top: 0 });
  }

  // The palette's query arrives in the hash. It is read once per arrival: the field takes it, focused with row 1
  // selected, and the hash goes back to `#/` (replaceState fires no hashchange) so a reload never searches again.
  // A page that opens with the hash does the same from its initial state; a page that is open gets a hashchange.
  const takeSeed = useEffectEvent(() => {
    const route = parseRoute(window.location.hash);
    if (route.name !== 'library' || route.q === undefined) return;
    changeQuery(route.q);
    const input = inputRef.current;
    // A field that is still disabled (the library is loading) takes focus the moment it is usable.
    if (input && !input.disabled) input.focus();
    else forceFocus.current = true;
    window.history.replaceState(null, '', '#/');
  });
  useEffect(() => {
    if (parseRoute(window.location.hash).name === 'library' && hashQuery() !== '') {
      forceFocus.current = true;
      window.history.replaceState(null, '', '#/');
    }
    const onArrive = () => takeSeed();
    window.addEventListener('hashchange', onArrive);
    return () => window.removeEventListener('hashchange', onArrive);
  }, []);

  function onFieldKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (ids.length === 0) return;
      const next = Math.min(ids.length - 1, Math.max(0, selected + (event.key === 'ArrowDown' ? 1 : -1)));
      setSelectedIndex(next);
      setSelectedId(ids[next]);
      listRef.current?.scrollToIndex(next, { align: 'auto' });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      // Activate the selected row's anchor: it opens in a new tab like a click would.
      document.getElementById(optionId(LIST_ID, selected))?.click();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (query !== '') changeQuery('');
      else inputRef.current?.blur();
    }
  }

  async function load(size: 'standard' | 'large') {
    // One seed at a time: a second click or switch flip while one runs does nothing.
    if (seedingRef.current) return;
    seedingRef.current = true;
    setSeedError(false);
    setSeedSize(size === 'standard' ? STANDARD_LIBRARY : LARGE_LIBRARY);
    setPhase('running');
    try {
      const now = Date.now();
      let items: Item[];
      if (size === 'standard') {
        items = buildStandardLibrary(now);
      } else {
        // Generate in slices, yielding between them, BEFORE the transaction opens: awaiting
        // anything but Dexie inside a transaction would commit it early.
        items = [];
        const source = iterateLibrary(LARGE_LIBRARY, now);
        while (items.length < LARGE_LIBRARY) {
          for (let i = 0; i < SLICE; i++) {
            const next = source.next();
            if (next.done) break;
            items.push(next.value);
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }
      await awaitSeedGate();
      // One transaction: a failure leaves zero demo items behind.
      await seedDemo(items, import.meta.env.MODE !== 'production' ? seedFailureProbe : undefined);
      forceFocus.current = true;
      setPhase('settling');
      notify('Sample library loaded');
    } catch {
      setSeedError(true);
      setPhase('idle');
    } finally {
      seedingRef.current = false;
    }
  }

  let statusText = '';
  if (view === 'seeding') statusText = `Adding ${formatCount(seedSize)} sample items`;
  else if (view === 'importing') statusText = importing.status;
  else if (view === 'list' || view === 'error') {
    if (total !== undefined && total > 0) {
      if (building) statusText = 'Getting search ready…';
      else {
        if (searching && search.response) statusText = countLabel(search.response.total, 'search', query.trim());
        else statusText = countLabel(total, 'browse');
        if (view === 'list' && firstImportRunning) statusText += importing.suffix;
      }
    }
  }

  function clearAndFocus() {
    changeQuery('');
    inputRef.current?.focus();
  }

  return (
    <div className="@container min-h-svh">
      <Header busy={seeding || building || syncingAny}>
        <div className="flex items-center gap-2">
          <SyncIndicator syncing={syncingAny} attentionLabels={attentionLabels} />
          <PlatformsButton onClick={() => setPlatformsOpen(true)} attention={attention} />
        </div>
        <PlatformsSheet open={platformsOpen} onOpenChange={setPlatformsOpen} />
        <DemoSwitch
          disabled={seeding}
          onTurnOn={() => void load('standard')}
          onRemoved={() => {
            setSeedError(false);
            changeQuery('');
          }}
          onFailure={() => setDbFailed(true)}
        />
      </Header>
      <main className="mx-auto max-w-3xl px-6 @max-narrow:px-4">
        {/* 24 + 48 + 36 + 8 = 116px: the scroll padding the list uses so a selected row clears it. */}
        <div className="sticky top-0 z-10 bg-background pt-6 pb-2">
          <SearchField
            ref={inputRef}
            value={query}
            onValueChange={changeQuery}
            onClear={clearAndFocus}
            onKeyDown={onFieldKeyDown}
            listId={LIST_ID}
            activeDescendant={view === 'list' && ids.length > 0 ? optionId(LIST_ID, selected) : undefined}
            expanded={view === 'list' && ids.length > 0}
            placeholder={placeholder}
            disabled={fieldDisabled}
          />
          <SemanticStatusLine
            text={statusText}
            enabled={total !== undefined && total > 0}
            allowed={(view === 'list' || view === 'no-match') && !building}
            focusSearch={() => inputRef.current?.focus()}
          />
        </div>
        {(view === 'pending' || view === 'seeding' || view === 'importing') && <SkeletonRows />}
        {view === 'first-run' && (
          <StateMessage
            kind="first-run"
            sampleCount={STANDARD_LIBRARY}
            failed={seedError}
            onLoad={(size) => void load(size)}
            onConnect={() => setPlatformsOpen(true)}
          />
        )}
        {view === 'no-match' && <StateMessage kind="no-match" query={query.trim()} onClear={clearAndFocus} />}
        {view === 'error' && <StateMessage kind="error" />}
        {view === 'list' && (
          <ResultList
            ref={listRef}
            ids={ids}
            terms={terms}
            meaningOnly={meaningOnly}
            selectedIndex={selected}
            listId={LIST_ID}
          />
        )}
      </main>
    </div>
  );
}

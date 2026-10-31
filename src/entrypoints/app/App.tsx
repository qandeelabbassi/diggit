import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { ResultList, optionId, type ResultListHandle } from '@/components/result-list';
import { SampleItemView } from '@/components/sample-item-view';
import { SearchField } from '@/components/search-field';
import { StatusLine } from '@/components/status-line';
import type { Item } from '@/db/db';
import { seedDemo } from '@/db/items';
import { iterateLibrary } from '@/demo/generator';
import { buildStandardLibrary } from '@/demo/standard-library';
import { useBrowseIds } from '@/hooks/use-browse-ids';
import { useRoute } from '@/hooks/use-route';
import { useSearch } from '@/hooks/use-search';
import { countLabel } from '@/lib/format';

const LARGE_LIBRARY = 10_000;
const SLICE = 1_000;
const LIST_ID = 'results';
const NO_IDS: string[] = [];

export default function App() {
  const route = useRoute();
  if (route.name === 'sample') return <SampleItemView id={route.id} />;
  return <Library />;
}

/** True when the key event came from somewhere the user is typing. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

function Library() {
  const browseIds = useBrowseIds();
  const total = browseIds?.length;
  const [seeding, setSeeding] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const search = useSearch(query);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<ResultListHandle>(null);

  const building = search.status === 'building';
  const searching = query.trim() !== '' && search.status === 'ready' && search.response !== null;
  // Empty query: browse straight from Dexie (D-14). Otherwise the engine's ids, kept on screen
  // until the next response replaces them.
  const ids = (searching ? search.response?.ids : browseIds) ?? NO_IDS;
  const matched = searching ? search.response?.terms : undefined;
  const terms = useMemo(() => new Set(matched ?? []), [matched]);
  const selected = Math.min(selectedIndex, Math.max(0, ids.length - 1));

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
    window.scrollTo({ top: 0 });
  }

  function onFieldKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (ids.length === 0) return;
      const next = Math.min(ids.length - 1, Math.max(0, selected + (event.key === 'ArrowDown' ? 1 : -1)));
      setSelectedIndex(next);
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
    setSeeding(true);
    try {
      const now = Date.now();
      if (size === 'standard') {
        await seedDemo(buildStandardLibrary(now));
      } else {
        // Generate in slices, yielding between them, BEFORE the transaction opens: awaiting
        // anything but Dexie inside a transaction would commit it early.
        const generated: Item[] = [];
        const source = iterateLibrary(LARGE_LIBRARY, now);
        while (generated.length < LARGE_LIBRARY) {
          for (let i = 0; i < SLICE; i++) {
            const next = source.next();
            if (next.done) break;
            generated.push(next.value);
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        await seedDemo(generated);
      }
    } finally {
      setSeeding(false);
    }
  }

  let statusText = total === undefined ? '' : countLabel(total, 'browse');
  if (building) statusText = 'Getting search ready…';
  else if (searching && search.response) statusText = countLabel(search.response.total, 'search', query.trim());

  return (
    <div className="@container min-h-svh">
      <header className="flex h-16 items-center border-b border-border">
        <div className="mx-auto w-full max-w-3xl px-6 @max-narrow:px-4">
          <h1 className="text-base font-semibold">Diggit</h1>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-6 @max-narrow:px-4">
        {total === 0 && (
          <div className="flex flex-col items-start gap-2 pt-6">
            <Button onClick={() => void load('standard')} disabled={seeding}>
              Load sample library
            </Button>
            <Button variant="ghost" onClick={() => void load('large')} disabled={seeding}>
              Load 10,000 items to test speed
            </Button>
          </div>
        )}
        {total !== undefined && total > 0 && (
          <>
            {/* 24 + 48 + 36 + 8 = 116px: the scroll padding the list uses so a selected row clears it. */}
            <div className="sticky top-0 z-10 bg-background pt-6 pb-2">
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
                activeDescendant={ids.length > 0 ? optionId(LIST_ID, selected) : undefined}
                expanded={ids.length > 0}
              />
              <StatusLine text={statusText} />
            </div>
            <ResultList ref={listRef} ids={ids} terms={terms} selectedIndex={selected} listId={LIST_ID} />
          </>
        )}
      </main>
    </div>
  );
}

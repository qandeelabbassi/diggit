import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Button } from '@/components/ui/button';
import { InputGroup, InputGroupInput } from '@/components/ui/input-group';
import { db, type Item } from '@/db/db';
import { seedDemo } from '@/db/items';
import { iterateLibrary } from '@/demo/generator';
import { buildStandardLibrary } from '@/demo/standard-library';
import { ResultList } from '@/components/result-list';
import { SampleItemView } from '@/components/sample-item-view';
import { useBrowseIds } from '@/hooks/use-browse-ids';
import { useRoute } from '@/hooks/use-route';
import { useSearch } from '@/hooks/use-search';

const plural = new Intl.PluralRules('en');
const number = new Intl.NumberFormat('en');
const LARGE_LIBRARY = 10_000;
const SLICE = 1_000;

function countLabel(n: number): string {
  return `${number.format(n)} saved ${plural.select(n) === 'one' ? 'item' : 'items'}, newest first`;
}

function resultsLabel(n: number, query: string): string {
  const echo = query.length > 60 ? `${query.slice(0, 60)}…` : query;
  return `${number.format(n)} ${plural.select(n) === 'one' ? 'result' : 'results'} for “${echo}”`;
}

const LIST_ID = 'results';
const NO_IDS: string[] = [];

export default function App() {
  const route = useRoute();
  if (route.name === 'sample') return <SampleItemView id={route.id} />;
  return <Library />;
}

function Library() {
  const browseIds = useBrowseIds();
  const count = useLiveQuery(() => db.items.count());
  const [seeding, setSeeding] = useState(false);
  const [query, setQuery] = useState('');
  const search = useSearch(query);

  const building = search.status === 'building';
  const searching = query.trim() !== '' && search.status === 'ready' && search.response !== null;
  // Empty query: browse straight from Dexie (D-14). Otherwise the engine's ids, kept on screen
  // until the next response replaces them.
  const ids = (searching ? search.response?.ids : browseIds) ?? NO_IDS;
  const matched = searching ? search.response?.terms : undefined;
  const terms = useMemo(() => new Set(matched ?? []), [matched]);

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

  let statusText = countLabel(count ?? 0);
  if (building) statusText = 'Getting search ready…';
  else if (searching && search.response) statusText = resultsLabel(search.response.total, query.trim());

  return (
    <main className="mx-auto flex min-h-svh max-w-3xl flex-col gap-4 p-6">
      <h1 className="text-base font-semibold">Diggit</h1>
      {count === 0 && (
        <div className="flex flex-col items-start gap-2">
          <Button onClick={() => void load('standard')} disabled={seeding}>
            Load sample library
          </Button>
          <Button variant="ghost" onClick={() => void load('large')} disabled={seeding}>
            Load 10,000 items to test speed
          </Button>
        </div>
      )}
      {count !== undefined && count > 0 && (
        <>
          <InputGroup>
            <InputGroupInput
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search your saved posts, threads and videos"
              aria-label="Search saved items"
            />
          </InputGroup>
          <p className="text-sm text-muted-foreground" role="status">
            {statusText}
          </p>
          <ResultList ids={ids} terms={terms} selectedIndex={0} listId={LIST_ID} />
        </>
      )}
    </main>
  );
}

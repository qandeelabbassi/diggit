import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Button } from '@/components/ui/button';
import { InputGroup, InputGroupInput } from '@/components/ui/input-group';
import { db, type Item } from '@/db/db';
import { seedDemo } from '@/db/items';
import { iterateLibrary } from '@/demo/generator';
import { buildStandardLibrary } from '@/demo/standard-library';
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

export default function App() {
  const items = useLiveQuery(() => db.items.orderBy('sortDate').reverse().limit(50).toArray());
  const count = useLiveQuery(() => db.items.count());
  const [seeding, setSeeding] = useState(false);
  const [query, setQuery] = useState('');
  const search = useSearch(query);
  const [matches, setMatches] = useState<Item[]>([]);

  const ids = search.response?.ids;

  useEffect(() => {
    if (!ids) return;
    let cancelled = false;
    void db.items.bulkGet(ids.slice(0, 50)).then((rows) => {
      if (!cancelled) setMatches(rows.filter((row) => row !== undefined));
    });
    return () => {
      cancelled = true;
    };
  }, [ids]);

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

  const building = search.status === 'building';
  const searching = query.trim() !== '' && search.status === 'ready' && search.response !== null;
  const rows = searching ? matches : items;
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
          <ul className="flex flex-col gap-2">
            {rows?.map((item) => (
              <li key={item.id} className="text-sm" data-testid="item-row">
                <span className="font-semibold">{item.author}</span>{' '}
                <span>{item.title ?? item.text.slice(0, 80)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}

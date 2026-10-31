import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Button } from '@/components/ui/button';
import { InputGroup, InputGroupInput } from '@/components/ui/input-group';
import { db, type Item } from '@/db/db';
import { seedDemo } from '@/db/items';
import { buildStandardLibrary } from '@/demo/standard-library';
import { useSearch } from '@/hooks/use-search';

const plural = new Intl.PluralRules('en');

function countLabel(n: number): string {
  return `${n} saved ${plural.select(n) === 'one' ? 'item' : 'items'}, newest first`;
}

function resultsLabel(n: number, query: string): string {
  const echo = query.length > 60 ? `${query.slice(0, 60)}…` : query;
  return `${n} ${plural.select(n) === 'one' ? 'result' : 'results'} for “${echo}”`;
}

export default function App() {
  const items = useLiveQuery(() => db.items.orderBy('sortDate').reverse().limit(50).toArray());
  const count = useLiveQuery(() => db.items.count());
  const [seeding, setSeeding] = useState(false);
  const [query, setQuery] = useState('');
  const search = useSearch(query);
  const [matches, setMatches] = useState<Item[]>([]);

  const searching = query.trim() !== '' && search.response !== null;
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

  async function load() {
    setSeeding(true);
    try {
      await seedDemo(buildStandardLibrary(Date.now()));
    } finally {
      setSeeding(false);
    }
  }

  const rows = searching ? matches : items;

  return (
    <main className="mx-auto flex min-h-svh max-w-3xl flex-col gap-4 p-6">
      <h1 className="text-base font-semibold">Diggit</h1>
      {count === 0 && (
        <Button onClick={() => void load()} disabled={seeding}>
          Load sample library
        </Button>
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
            {searching && search.response ? resultsLabel(search.response.total, query.trim()) : countLabel(count)}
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

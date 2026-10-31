import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Button } from '@/components/ui/button';
import { db } from '@/db/db';
import { seedDemo } from '@/db/items';
import { buildStandardLibrary } from '@/demo/standard-library';

const plural = new Intl.PluralRules('en');

function countLabel(n: number): string {
  return `${n} saved ${plural.select(n) === 'one' ? 'item' : 'items'}, newest first`;
}

export default function App() {
  const items = useLiveQuery(() => db.items.orderBy('sortDate').reverse().limit(50).toArray());
  const count = useLiveQuery(() => db.items.count());
  const [seeding, setSeeding] = useState(false);

  async function load() {
    setSeeding(true);
    try {
      await seedDemo(buildStandardLibrary(Date.now()));
    } finally {
      setSeeding(false);
    }
  }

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
          <p className="text-sm text-muted-foreground">{countLabel(count)}</p>
          <ul className="flex flex-col gap-2">
            {items?.map((item) => (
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

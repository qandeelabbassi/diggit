import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item';
import { db, type Item as SavedItem } from '@/db/db';
import { bumpSeq } from '@/db/items';
import { notify } from '@/lib/notify';

// Dev-only page (D-01, D-02): lists the saved items so the user can copy ids for eval/local/queries.json, and
// exports the whole library as the file `pnpm eval` reads. The entrypoint is skipped in production builds
// (wxt.config.ts) and asserted absent by scripts/assert-build.mjs.

const MAX_ROWS = 100;
const COPIED_MS = 1500;

interface LibraryFile {
  exportedAt: string;
  items: SavedItem[];
}

/** Real items first, then demo items; newest first inside each group. */
function order(items: SavedItem[]): SavedItem[] {
  return [...items].sort((a, b) => a.isDemo - b.isDemo || b.sortDate - a.sortDate);
}

function includeDemoFromUrl(): boolean {
  return new URLSearchParams(location.search).get('includeDemo') === '1';
}

/** Items the helper lists and exports: real items only, unless `?includeDemo=1` asks for the demo library too. */
async function loadItems(includeDemo: boolean): Promise<SavedItem[]> {
  const all = await db.items.toArray();
  return order(includeDemo ? all : all.filter((item) => item.isDemo === 0));
}

async function exportLibrary(includeDemo: boolean): Promise<LibraryFile> {
  return { exportedAt: new Date().toISOString(), items: await loadItems(includeDemo) };
}

/** Writes items into the library and bumps meta.seq so the offscreen index reconciles (parity spec, 03-09). */
async function importLibrary(input: LibraryFile | SavedItem[]): Promise<number> {
  const items = Array.isArray(input) ? input : input.items;
  await db.transaction('rw', db.items, db.meta, async () => {
    await db.items.bulkPut(items);
    await bumpSeq();
  });
  return items.length;
}

if (import.meta.env.MODE !== 'production') {
  (globalThis as Record<string, unknown>).diggitEvalHooks = {
    exportLibrary: () => exportLibrary(true),
    importLibrary,
  };
}

function download(file: LibraryFile): void {
  const blob = new Blob([JSON.stringify(file)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'library.json';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function matches(item: SavedItem, needle: string): boolean {
  return [item.title, item.author, item.id].some((field) => field?.toLowerCase().includes(needle));
}

export default function EvalHelper() {
  const includeDemo = useMemo(() => includeDemoFromUrl(), []);
  const [items, setItems] = useState<SavedItem[]>([]);
  const [filter, setFilter] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    void loadItems(includeDemo).then((loaded) => {
      if (!cancelled) setItems(loaded);
    });
    return () => {
      cancelled = true;
      clearTimeout(copiedTimer.current);
    };
  }, [includeDemo]);

  const needle = filter.trim().toLowerCase();
  const matching = useMemo(() => (needle ? items.filter((item) => matches(item, needle)) : items), [items, needle]);
  const shown = matching.slice(0, MAX_ROWS);

  async function copyId(id: string) {
    try {
      await navigator.clipboard.writeText(id);
    } catch {
      notify('Could not copy. Select the id in the row and copy it by hand.');
      return;
    }
    setCopiedId(id);
    clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopiedId(null), COPIED_MS);
  }

  async function exportAll() {
    download(await exportLibrary(includeDemo));
    notify('Library exported. Move the file to eval/local/.');
  }

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-6 py-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-base font-semibold text-foreground">Eval helper</h1>
        <p className="text-sm text-muted-foreground">
          Development only. Find an item and copy its id for the test-set file, or export the whole library to a local
          file. Never included in a production build.
        </p>
      </header>

      <div className="flex items-center gap-2">
        <Input
          className="flex-1"
          type="search"
          aria-label="Filter items"
          placeholder="Filter by title, author or id"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
        <Button variant="outline" onClick={() => void exportAll()}>
          Export library
        </Button>
      </div>

      {shown.length === 0 ? (
        items.length > 0 && (
          <p className="text-sm text-muted-foreground">
            No items match “{filter.trim()}”. Clear the filter to see all items.
          </p>
        )
      ) : (
        <ItemGroup>
          {shown.map((item) => (
            <Item key={item.id} variant="outline" role="listitem" data-testid="eval-row">
              <ItemContent>
                <ItemTitle>{item.title ?? `u/${item.author}`}</ItemTitle>
                <ItemDescription className="break-all">
                  {item.platform} · {item.author} · {item.id}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button variant="outline" onClick={() => void copyId(item.id)}>
                  {copiedId === item.id ? 'Copied' : 'Copy id'}
                </Button>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      )}

      {matching.length > MAX_ROWS && (
        <p className="text-xs text-muted-foreground">
          Showing {MAX_ROWS} of {matching.length}. Narrow the filter.
        </p>
      )}
    </main>
  );
}

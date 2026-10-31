import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { db, type Platform } from '@/db/db';
import { dateLabel } from '@/lib/dates';

const PLATFORM_LABEL: Record<Platform, string> = {
  x: 'X',
  reddit: 'Reddit',
  youtube: 'YouTube',
  linkedin: 'LinkedIn',
};

function backToLibrary() {
  window.location.assign('/app.html');
}

/** The page a demo item opens: demo items are fictional, so there is no original post to visit. */
export function SampleItemView({ id }: { id: string }) {
  const [now] = useState(() => Date.now());
  // undefined while the lookup is pending, null when the id is unknown or was removed.
  const item = useLiveQuery(async () => (await db.items.get(id)) ?? null, [id]);

  return (
    <main className="mx-auto flex min-h-svh max-w-3xl flex-col gap-4 px-6 py-6">
      <h1 className="text-base font-semibold">Diggit</h1>
      <Card>
        {item !== undefined && item !== null && (
          <>
            <CardHeader>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Badge variant="outline" className="shrink-0 font-semibold">
                  {PLATFORM_LABEL[item.platform]}
                </Badge>
                <span className="min-w-0 truncate">{item.author}</span>
                {item.context && item.context !== item.author && (
                  <span className="min-w-0 truncate">{item.context}</span>
                )}
                <span className="ml-auto shrink-0">{dateLabel(item, now)}</span>
              </div>
              <CardTitle>Sample item</CardTitle>
              <CardDescription>
                This item is part of Diggit's demo library, so there is no original post to open. With your own
                accounts connected, this opens the original on {PLATFORM_LABEL[item.platform]}.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {item.title && <p className="mb-1 text-sm leading-normal font-semibold wrap-anywhere">{item.title}</p>}
              <p className="text-sm leading-normal wrap-anywhere">{item.text}</p>
            </CardContent>
            <CardFooter>
              <Button variant="ghost" onClick={backToLibrary}>
                Back to library
              </Button>
            </CardFooter>
          </>
        )}
      </Card>
    </main>
  );
}

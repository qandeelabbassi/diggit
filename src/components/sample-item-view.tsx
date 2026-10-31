import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Header } from '@/components/header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { db, type Platform } from '@/db/db';
import { dateLabel } from '@/lib/dates';

const PLATFORM_LABEL: Record<Platform, string> = {
  x: 'X',
  reddit: 'Reddit',
  youtube: 'YouTube',
  linkedin: 'LinkedIn',
};

function BackButton() {
  return (
    <Button variant="ghost" onClick={() => window.location.assign('/app.html')}>
      Back to library
    </Button>
  );
}

/** The page a demo item opens: demo items are fictional, so there is no original post to visit. */
export function SampleItemView({ id }: { id: string }) {
  const [now] = useState(() => Date.now());
  // undefined while the lookup is pending, null when the id is unknown or was removed.
  const item = useLiveQuery(async () => (await db.items.get(id)) ?? null, [id]);

  return (
    <div className="@container min-h-svh">
      <Header />
      <main className="mx-auto flex max-w-3xl flex-col gap-4 px-6 py-6 @max-narrow:px-4">
        {item === undefined && (
          <Card aria-hidden="true" data-testid="sample-loading">
            <CardHeader>
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-4 w-1/4" />
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-4/5" />
            </CardContent>
          </Card>
        )}
        {item === null && (
          <Card>
            <CardHeader>
              <CardTitle>This sample item is gone</CardTitle>
              <CardDescription>Demo items are removed when Demo library is turned off.</CardDescription>
            </CardHeader>
            <CardFooter>
              <BackButton />
            </CardFooter>
          </Card>
        )}
        {item && (
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Badge variant="outline" className="shrink-0 font-semibold">
                  {PLATFORM_LABEL[item.platform]}
                </Badge>
                <span className="min-w-0 truncate">{item.author}</span>
                {item.context && item.context !== item.author && <span className="min-w-0 truncate">{item.context}</span>}
                <span className="ml-auto shrink-0">{dateLabel(item, now)}</span>
              </div>
              <CardTitle>Sample item</CardTitle>
              <CardDescription>
                This item is part of Diggit's demo library, so there is no original post to open. With your own accounts
                connected, this opens the original on {PLATFORM_LABEL[item.platform]}.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {item.title && <p className="mb-1 text-sm leading-normal font-semibold wrap-anywhere">{item.title}</p>}
              <p className="text-sm leading-normal wrap-anywhere">{item.text}</p>
            </CardContent>
            <CardFooter>
              <BackButton />
            </CardFooter>
          </Card>
        )}
      </main>
    </div>
  );
}

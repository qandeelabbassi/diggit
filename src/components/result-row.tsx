import type { Item, Platform } from '@/db/db';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { dateLabel } from '@/lib/dates';
import { highlight } from '@/lib/highlight';
import { safeHref } from '@/lib/safe-href';
import { snippet } from '@/lib/snippet';

const PLATFORM_LABEL: Record<Platform, string> = {
  x: 'X',
  reddit: 'Reddit',
  youtube: 'YouTube',
  linkedin: 'LinkedIn',
};

export interface ResultRowProps {
  item?: Item;
  /** Matched terms from the engine; empty in browse mode. */
  terms?: Set<string>;
  selected?: boolean;
  /** Renders the skeleton variant (same 128px box) while the row's data is loading. */
  loading?: boolean;
  /** Skeleton only: show the media block. */
  withMedia?: boolean;
  id?: string;
  posInSet?: number;
  setSize?: number;
  /** Epoch ms the relative dates are measured from. */
  now: number;
}

const NO_TERMS = new Set<string>();

function SkeletonRow() {
  return (
    <div aria-hidden="true" data-row="skeleton" className="h-32 overflow-hidden rounded-lg p-4">
      <div className="flex items-center gap-2">
        <Skeleton className="h-4 w-16" />
        <Skeleton className="h-4 w-30" />
        <Skeleton className="ml-auto h-4 w-24" />
      </div>
      <div className="mt-2 flex flex-col gap-1">
        <Skeleton className="h-3.5 w-7/10" />
        <Skeleton className="h-3.5 w-19/20" />
        <Skeleton className="h-3.5 w-4/5" />
      </div>
    </div>
  );
}

/**
 * One search or browse result: a fixed 128px anchor (so middle-click and Cmd/Ctrl-click are native).
 * Presentational only, no data fetching, so the Phase 4 palette can reuse it.
 */
export function ResultRow({
  item,
  terms = NO_TERMS,
  selected = false,
  loading = false,
  id,
  posInSet,
  setSize,
  now,
}: ResultRowProps) {
  if (loading || !item) return <SkeletonRow />;

  const showContext = item.context !== undefined && item.context !== '' && item.context !== item.author;

  return (
    <a
      id={id}
      href={safeHref(item.url)}
      target="_blank"
      rel="noopener noreferrer"
      role="option"
      tabIndex={-1}
      aria-selected={selected}
      aria-posinset={posInSet}
      aria-setsize={setSize}
      data-testid="item-row"
      // Focus stays in the search field when a row is pressed.
      onMouseDown={(event) => event.preventDefault()}
      className={cn('block h-32 overflow-hidden rounded-lg p-4 transition-colors hover:bg-muted', selected && 'bg-muted')}
    >
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Badge variant="outline" className="shrink-0 font-semibold">
          {PLATFORM_LABEL[item.platform]}
        </Badge>
        <span className="min-w-0 truncate">{highlight(item.author, terms)}</span>
        {showContext && <span className="min-w-0 truncate">{highlight(item.context!, terms)}</span>}
        <span className="ml-auto shrink-0">{dateLabel(item, now)}</span>
      </div>
      <div className="mt-2 grid gap-4">
        <div className="min-w-0">
          {item.title && (
            <div className="mb-1 truncate text-sm leading-normal font-semibold">{highlight(item.title, terms)}</div>
          )}
          <p className="line-clamp-2 text-sm leading-normal text-muted-foreground">
            {highlight(snippet(item.text, terms), terms)}
          </p>
        </div>
      </div>
    </a>
  );
}

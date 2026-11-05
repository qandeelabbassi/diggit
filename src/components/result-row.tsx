import { useState } from 'react';
import { Play } from 'lucide-react';
import type { Item, Platform } from '@/db/db';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { dateLabel, fullDate } from '@/lib/dates';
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
  /** In the meaning results but not the keyword results: shows the "Similar in meaning" Badge and no highlights. */
  meaningOnly?: boolean;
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

/** Reddit stores bare names; the row shows `u/` and `r/`. Demo items already carry the prefix. */
function redditName(value: string, prefix: 'u/' | 'r/'): string {
  return value.startsWith(prefix) ? value : `${prefix}${value}`;
}

/** Shared by the real thumbnail, its failure fallback and the skeleton, so none of them moves the layout. */
const MEDIA_BOX = 'aspect-video w-28 shrink-0 overflow-hidden rounded-md border border-border @max-narrow:aspect-4/3 @max-narrow:w-18';

function MediaSlot({ media }: { media: NonNullable<Item['media']> }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <div aria-hidden="true" className={cn(MEDIA_BOX, 'bg-muted')} />;
  const isVideo = media.kind === 'video';
  return (
    <div className={cn(MEDIA_BOX, 'relative')}>
      <img
        src={media.thumbnail}
        alt={isVideo ? 'Video thumbnail' : 'Post image'}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className="size-full object-cover"
      />
      {isVideo && (
        <>
          <span className="absolute inset-0 m-auto grid size-6.5 place-items-center rounded-full bg-scrim">
            <Play aria-hidden="true" className="size-3 fill-current text-scrim-foreground" />
          </span>
          {media.duration && (
            <span className="absolute right-1 bottom-1 rounded-sm bg-scrim-strong px-1 text-xs font-semibold text-scrim-foreground">
              {media.duration}
            </span>
          )}
        </>
      )}
    </div>
  );
}

function SkeletonRow({ withMedia }: { withMedia: boolean }) {
  return (
    <div aria-hidden="true" data-row="skeleton" className="h-32 overflow-hidden rounded-lg p-4">
      <div className="flex items-center gap-2">
        <Skeleton className="h-4 w-16" />
        <Skeleton className="h-4 w-30" />
        <Skeleton className="ml-auto h-4 w-24" />
      </div>
      <div className="mt-2 flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Skeleton className="h-3.5 w-7/10" />
          <Skeleton className="h-3.5 w-19/20" />
          <Skeleton className="h-3.5 w-4/5" />
        </div>
        {withMedia && <Skeleton className={cn(MEDIA_BOX, 'rounded-md border-0')} />}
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
  meaningOnly = false,
  loading = false,
  withMedia = false,
  id,
  posInSet,
  setSize,
  now,
}: ResultRowProps) {
  if (loading || !item) return <SkeletonRow withMedia={withMedia} />;

  // A meaning-only row matched no query term, so nothing in it is highlighted.
  const highlightTerms = meaningOnly ? NO_TERMS : terms;

  const isReddit = item.platform === 'reddit';
  const author = isReddit ? redditName(item.author, 'u/') : item.author;
  const context = item.context !== undefined && isReddit && item.context !== '' ? redditName(item.context, 'r/') : item.context;
  const showContext = context !== undefined && context !== '' && context !== author;
  // Real Reddit rows are text only: never a media slot, so never a remote image (UI-SPEC Reddit result rows).
  const media = isReddit && item.isDemo === 0 ? undefined : item.media;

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
      className={cn(
        'group/row block h-32 overflow-hidden rounded-lg p-4 transition-colors hover:bg-muted',
        selected && 'bg-muted',
      )}
    >
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Badge variant="outline" className="shrink-0 font-semibold">
          {PLATFORM_LABEL[item.platform]}
        </Badge>
        {meaningOnly && (
          // secondary equals the row's hover and selected fill, so the pill swaps to background there (UI-SPEC).
          <Badge
            variant="secondary"
            className={cn('shrink-0 font-semibold', selected ? 'bg-background' : 'group-hover/row:bg-background')}
          >
            Similar in meaning
          </Badge>
        )}
        <span className="min-w-0 truncate">{highlight(author, highlightTerms)}</span>
        {showContext && <span className="min-w-0 truncate">{highlight(context, highlightTerms)}</span>}
        <Tooltip>
          {/* A span, not the default button: the whole row is one link, so nothing inside it is interactive. */}
          <TooltipTrigger render={<span className="ml-auto shrink-0" />}>{dateLabel(item, now)}</TooltipTrigger>
          <TooltipContent>{fullDate(item.sortDate)}</TooltipContent>
        </Tooltip>
      </div>
      <div className="mt-2 flex items-start gap-4">
        <div className="min-w-0 flex-1">
          {item.title && (
            <div className="mb-1 truncate text-sm leading-normal font-semibold">
              {/* The prefix sits outside the highlighter and is not part of the indexed title. */}
              {item.kind === 'comment' && <span className="text-muted-foreground">Comment on </span>}
              {highlight(item.title, highlightTerms)}
            </div>
          )}
          {item.text !== '' && (
            <p className="line-clamp-2 text-sm leading-normal text-muted-foreground">
              {highlight(snippet(item.text, highlightTerms), highlightTerms)}
            </p>
          )}
        </div>
        {media && <MediaSlot key={item.id} media={media} />}
      </div>
    </a>
  );
}

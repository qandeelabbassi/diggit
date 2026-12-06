import { Check } from 'lucide-react';
import type { MouseEvent } from 'react';
import type { Item } from '@/db/db';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { PLATFORM_LABEL } from '@/components/result-row';
import { dateLabel } from '@/lib/dates';
import { highlight } from '@/lib/highlight';
import { safeHref } from '@/lib/safe-href';
import { snippet } from '@/lib/snippet';
import { cn } from '@/lib/utils';

export interface PaletteRowProps {
  /** Undefined while the row's block is loading: the skeleton shows in the same 56px box. */
  item?: Item;
  /** Matched terms from the engine. */
  terms?: Set<string>;
  selected?: boolean;
  /** In the meaning results but not the keyword results: shows the "Similar in meaning" Badge and no highlights. */
  meaningOnly?: boolean;
  id?: string;
  posInSet?: number;
  setSize?: number;
  /** A plain left click. The palette opens the item through the service worker, so it prevents the anchor's own navigation. */
  onClick?(event: MouseEvent<HTMLAnchorElement>): void;
  /** A middle click arrives here (`button` 1): the palette opens the item in a background tab through the service worker. */
  onAuxClick?(event: MouseEvent<HTMLAnchorElement>): void;
  /** The item was opened in a background tab during this palette session: a muted Check shows after the date. */
  opened?: boolean;
  /** Epoch ms the relative dates are measured from. */
  now: number;
}

const NO_TERMS = new Set<string>();

/** The 56px loading placeholder: the same box as a row, so nothing moves when the row arrives. */
function SkeletonPaletteRow() {
  return (
    <div aria-hidden="true" data-row="skeleton" className="h-14 overflow-hidden rounded-lg px-4 py-2">
      <div className="flex h-5 items-center gap-2">
        <Skeleton className="h-4 w-16" />
        <Skeleton className="h-3.5 w-7/10" />
      </div>
      <Skeleton className="mt-1 h-3.5 w-19/20" />
    </div>
  );
}

/** Five skeleton rows under a busy region: the first read, or an import with nothing to show yet. */
export function PaletteSkeletonRows({ className }: { className?: string }) {
  return (
    <div aria-busy="true" data-testid="palette-skeleton" className={cn('px-2 pb-2', className)}>
      {Array.from({ length: 5 }, (_, index) => (
        <SkeletonPaletteRow key={index} />
      ))}
    </div>
  );
}

/**
 * One palette result: a fixed 56px, two-line anchor (so middle-click and Cmd/Ctrl-click stay native). Platform and title
 * and date on line 1, a one-line snippet on line 2. Never a thumbnail. Presentational only: the data comes from the
 * same hooks as the full page.
 */
export function PaletteRow({
  item,
  terms = NO_TERMS,
  selected = false,
  meaningOnly = false,
  id,
  posInSet,
  setSize,
  onClick,
  onAuxClick,
  opened = false,
  now,
}: PaletteRowProps) {
  if (!item) return <SkeletonPaletteRow />;

  // A meaning-only row matched no query term, so nothing in it is highlighted.
  const highlightTerms = meaningOnly ? NO_TERMS : terms;
  const title = item.title || item.author;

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
      data-testid="palette-row"
      data-item-id={item.id}
      onClick={onClick}
      onAuxClick={onAuxClick}
      // Focus stays in the search field when a row is pressed.
      onMouseDown={(event) => event.preventDefault()}
      className={cn(
        'group/row block h-14 overflow-hidden rounded-lg px-4 py-2 transition-colors hover:bg-muted',
        selected && 'bg-muted',
      )}
    >
      <div className="flex h-5 items-center gap-2">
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
        <span className="min-w-0 flex-1 truncate text-sm leading-5 font-semibold">
          {/* The prefix sits outside the highlighter and is not part of the indexed title. */}
          {item.title && item.kind === 'comment' && <span className="text-muted-foreground">Comment on </span>}
          {highlight(title, highlightTerms)}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground @max-narrow:hidden">{dateLabel(item, now)}</span>
        {/* Decorative: the palette's hidden live region says "Opened in a background tab". */}
        {opened && <Check aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
      </div>
      {item.text !== '' && (
        <span className="block truncate text-sm leading-5 text-muted-foreground">
          {highlight(snippet(item.text, highlightTerms), highlightTerms)}
        </span>
      )}
    </a>
  );
}

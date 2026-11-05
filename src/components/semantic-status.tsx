import { Info, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  LOADING_TEXT,
  MODEL_LABEL,
  infoLabel,
  progressParts,
  tooltipLines,
  unavailableText,
  type SemanticView,
} from '@/lib/semantic-copy';

/**
 * The semantic segment inside the status line's live region (loading, building, unavailable). The digits of the
 * progress count are `aria-hidden`: they change several times a second, and the milestone region speaks instead.
 * It does not truncate: the count segment next to it gives way first (the one exception is the long unavailable
 * sentence on a narrow page, where it cannot fit beside Retry).
 */
export function SemanticSegment({ view }: { view: SemanticView }) {
  if (view.kind === 'loading') {
    return <span className="shrink-0 whitespace-nowrap">{LOADING_TEXT}</span>;
  }
  if (view.kind === 'building') {
    const { head, tail } = progressParts(view.n, view.m, view.backend);
    return (
      <span className="shrink-0 whitespace-nowrap tabular-nums" aria-hidden="true">
        {head}
        <span className="@max-narrow:hidden">{tail}</span>
      </span>
    );
  }
  if (view.kind === 'unavailable') {
    // The icon is decorative; the sentence carries the meaning and is read from the live region. On a narrow
    // page a sentence this long cannot fit beside Retry, so there (and only there) it gives way with an ellipsis.
    return (
      <span className="flex shrink-0 items-center gap-1 text-foreground @max-narrow:min-w-0 @max-narrow:shrink">
        <TriangleAlert className="size-4 shrink-0 text-destructive" aria-hidden="true" />
        <span className="whitespace-nowrap @max-narrow:truncate">{unavailableText(view.reason)}</span>
      </span>
    );
  }
  return null;
}

/** The control after the live region: Retry when unavailable, the info icon once meaning search is ready. */
export function SemanticControl({
  view,
  onRetry,
  retrying = false,
}: {
  view: SemanticView;
  onRetry?: (() => void) | undefined;
  retrying?: boolean;
}) {
  if (view.kind === 'unavailable') {
    return (
      <Button
        variant="outline"
        size="xs"
        className="-my-1"
        aria-label="Retry meaning search"
        disabled={retrying}
        onClick={onRetry}
      >
        Retry
      </Button>
    );
  }
  if (view.kind !== 'ready') return null;
  return <InfoTooltip view={view} />;
}

/** The model-status tooltip on the info icon. Esc closes it without reaching the search field's Esc-clears-query. */
function InfoTooltip({ view }: { view: Extract<SemanticView, { kind: 'ready' }> }) {
  const [open, setOpen] = useState(false);
  const lines = tooltipLines({ backend: view.backend, m: view.m, k: view.k, label: MODEL_LABEL });
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            className="-my-1"
            aria-label={infoLabel({ label: MODEL_LABEL, backend: view.backend, m: view.m })}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && open) event.stopPropagation();
            }}
          />
        }
      >
        <Info className="size-4" aria-hidden="true" />
      </TooltipTrigger>
      {/* Below the icon: the default (above) would cover the search field and its focus ring. */}
      <TooltipContent side="bottom" className="motion-reduce:animate-none">
        <div className="flex flex-col gap-1">
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

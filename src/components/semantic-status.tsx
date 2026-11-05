import { Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  LOADING_TEXT,
  MODEL_LABEL,
  infoLabel,
  progressParts,
  tooltipLines,
  type SemanticView,
} from '@/lib/semantic-copy';

/**
 * The semantic segment inside the status line's live region (loading and building). The digits of the progress
 * count are `aria-hidden`: they change several times a second, and the milestone region speaks instead.
 * Never truncates: the count segment next to it gives way first.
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
  return null;
}

/** The control after the live region: the info icon once meaning search is ready. */
export function SemanticControl({ view }: { view: SemanticView }) {
  if (view.kind !== 'ready') return null;
  const lines = tooltipLines({ backend: view.backend, m: view.m, k: view.k, label: MODEL_LABEL });
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            className="-my-1"
            aria-label={infoLabel({ label: MODEL_LABEL, backend: view.backend, m: view.m })}
          />
        }
      >
        <Info className="size-4" aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent className="motion-reduce:animate-none">
        <div className="flex flex-col gap-1">
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

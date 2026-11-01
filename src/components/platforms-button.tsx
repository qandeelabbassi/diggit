import { Plug, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export interface PlatformsButtonProps {
  onClick(): void;
  /** Names what needs attention (`Reddit needs attention`); undefined when nothing does. */
  attention?: string;
}

/** Opens the Platforms sheet. An outline button, never the accent colour. */
export function PlatformsButton({ onClick, attention }: PlatformsButtonProps) {
  const label = attention ? `Platforms. ${attention}` : 'Platforms';
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="outline" size="sm" aria-label={label} onClick={onClick} />}>
        {attention ? (
          <TriangleAlert aria-hidden="true" className="text-destructive" data-testid="attention-icon" />
        ) : (
          <Plug aria-hidden="true" />
        )}
        <span className="@max-narrow:sr-only">Platforms</span>
      </TooltipTrigger>
      <TooltipContent>{attention ?? 'Platforms'}</TooltipContent>
    </Tooltip>
  );
}

import { ArrowBigUp, ChevronUp, Command, Option } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { useShortcut, type ShortcutState } from '@/hooks/use-shortcut';
import type { ShortcutKey } from '@/lib/shortcut';
import { bgMsg } from '@/messaging/protocol';

const ICONS = { command: Command, shift: ArrowBigUp, option: Option, control: ChevronUp } as const;

/**
 * One key cap per key. A cap inside a ghost or outline button keeps its fill on hover and while the button's popover is
 * open (`Kbd` and the ghost hover fill are both `muted`).
 */
export function ShortcutKeys({ keys }: { keys: ShortcutKey[] }) {
  return (
    <>
      {keys.map((key, index) => {
        const Icon = key.icon ? ICONS[key.icon] : undefined;
        return (
          <Kbd key={`${index}:${key.label}`} className="group-hover/button:bg-background group-aria-expanded/button:bg-background">
            {Icon ? <Icon aria-hidden="true" /> : key.label}
          </Kbd>
        );
      })}
    </>
  );
}

export interface ChangeShortcutButtonProps {
  variant?: ComponentProps<typeof Button>['variant'];
  size?: ComponentProps<typeof Button>['size'];
  className?: string;
  /** Called after the request to open Chrome's shortcut settings was sent (a popover closes itself here). */
  onOpened?: () => void;
  children: ReactNode;
}

/**
 * Opens Chrome's own shortcut settings in a new tab, through the service worker (a chrome:// link is blocked from
 * extension pages). Diggit never changes the binding itself. A failure changes nothing visible.
 */
export function ChangeShortcutButton({ variant, size, className, onOpened, children }: ChangeShortcutButtonProps) {
  const onClick = () => {
    void bgMsg.sendMessage('shortcuts.open').catch(() => undefined);
    onOpened?.();
  };
  return (
    <Button variant={variant} size={size} className={className} onClick={onClick}>
      {children}
    </Button>
  );
}

export interface ShortcutHintProps {
  variant: 'inline' | 'footer';
  /** A given state (the kitchen sink) replaces the live read. */
  state?: ShortcutState;
  onOpened?: () => void;
}

/**
 * The active quick-search shortcut. `inline` is the full page's status-row hint: key caps and `from any page`, with a
 * popover that explains it and links to Chrome's shortcut settings. The footer variant and the unassigned line belong
 * to the palette plan (06-09).
 */
export function ShortcutHint({ variant, state, onOpened }: ShortcutHintProps) {
  const live = useShortcut();
  const shortcut = state ?? live;
  if (variant !== 'inline' || shortcut.status !== 'assigned') return null;
  return (
    <Popover>
      <PopoverTrigger
        render={<Button variant="ghost" size="xs" className="-my-1" />}
        aria-label={`Quick search shortcut: ${shortcut.spoken}, from any page`}
      >
        <ShortcutKeys keys={shortcut.keys} />
        <span className="@max-narrow:hidden">from any page</span>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end">
        <PopoverHeader>
          <PopoverTitle>Quick search shortcut</PopoverTitle>
          <PopoverDescription>Press it on any web page to search your saves without leaving the page.</PopoverDescription>
        </PopoverHeader>
        <div className="flex items-center gap-1">
          <ShortcutKeys keys={shortcut.keys} />
        </div>
        <ChangeShortcutButton variant="outline" onOpened={onOpened}>
          Change shortcut
        </ChangeShortcutButton>
        <p className="text-xs text-muted-foreground">Opens Chrome&apos;s shortcut settings in a new tab.</p>
      </PopoverContent>
    </Popover>
  );
}

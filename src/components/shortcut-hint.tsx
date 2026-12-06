import { ArrowBigUp, ChevronUp, Command, Option } from 'lucide-react';
import { Fragment, type ComponentProps, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { useShortcut, type ShortcutState } from '@/hooks/use-shortcut';
import type { ShortcutKey } from '@/lib/shortcut';
import { cn } from '@/lib/utils';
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
          <Fragment key={`${index}:${key.label}`}>
            {/* Whitespace between caps is invisible in the flex row, but keeps the button's text readable as words. */}
            {index > 0 && ' '}
            <Kbd className="group-hover/button:bg-background group-aria-expanded/button:bg-background">
              {Icon ? <Icon aria-hidden="true" /> : key.label}
            </Kbd>
          </Fragment>
        );
      })}
    </>
  );
}

/**
 * The keys as the hint's button shows them: a key with text says that text (`Ctrl`), an icon key says its word. The
 * button's accessible name is built from it, so it contains the button's visible text (WCAG 2.5.3, Label in Name).
 */
function visibleKeys(keys: ShortcutKey[]): string {
  return keys.map((key) => (key.icon ? key.spoken : key.label)).join(' ');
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
  /** Hides the whole hint below the container's narrow width (the status row's unavailable sentence needs the room). */
  hideWhenNarrow?: boolean;
}

/**
 * The active quick-search shortcut. `inline` is the full page's status-row hint: key caps and `from any page`, with a
 * popover that explains it and links to Chrome's shortcut settings. `footer` is the palette's: key caps (gone when
 * narrow) and a Change shortcut button that stays. When Chrome left the command unassigned both say so quietly:
 * `No shortcut set · Set one`, with no banner, toast or icon. Nothing renders until the first read finishes.
 */
export function ShortcutHint({ variant, state, onOpened, hideWhenNarrow = false }: ShortcutHintProps) {
  const live = useShortcut();
  const shortcut = state ?? live;
  if (shortcut.status === 'loading') return null;
  const footer = variant === 'footer';

  if (shortcut.status === 'unassigned') {
    return (
      <span className={cn('flex items-center', footer && 'ml-auto', hideWhenNarrow && '@max-narrow:hidden')}>
        <span className="whitespace-pre">No shortcut set · </span>
        <ChangeShortcutButton variant="ghost" size="xs" className="-my-1 underline" onOpened={onOpened}>
          Set one
        </ChangeShortcutButton>
      </span>
    );
  }

  if (footer) {
    return (
      <div className={cn('ml-auto flex items-center gap-1', hideWhenNarrow && '@max-narrow:hidden')}>
        <span
          role="img"
          aria-label={`Quick search shortcut: ${shortcut.spoken}`}
          className="flex items-center gap-1 @max-narrow:hidden"
        >
          <ShortcutKeys keys={shortcut.keys} />
        </span>
        <ChangeShortcutButton variant="ghost" size="xs" onOpened={onOpened}>
          Change shortcut
        </ChangeShortcutButton>
      </div>
    );
  }

  return (
    <Popover>
      <PopoverTrigger
        render={<Button variant="ghost" size="xs" className={cn('-my-1', hideWhenNarrow && '@max-narrow:hidden')} />}
        aria-label={`Quick search shortcut: ${visibleKeys(shortcut.keys)} from any page`}
      >
        <ShortcutKeys keys={shortcut.keys} />{' '}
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

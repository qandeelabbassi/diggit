import { ArrowDown, ArrowUp, Command, CornerDownLeft } from 'lucide-react';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { cn } from '@/lib/utils';

interface NavigatorWithUserAgentData extends Navigator {
  userAgentData?: { platform?: string };
}

/** Whether the shortcuts show the Command key: `navigator.userAgentData.platform`, else `navigator.platform`, says Mac. */
export function isMacPlatform(): boolean {
  const nav: NavigatorWithUserAgentData = navigator;
  return /mac/i.test(nav.userAgentData?.platform || nav.platform || '');
}

/** One key cap. The label is what a screen reader hears; the icon or short text is only the picture. */
function Cap({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Kbd role="img" aria-label={label}>
      {children}
    </Kbd>
  );
}

function Hint({ word, className, children }: { word: string; className?: string; children: React.ReactNode }) {
  return (
    <li className={cn('flex items-center gap-2', className)}>
      <KbdGroup>{children}</KbdGroup>
      <span>{word}</span>
    </li>
  );
}

/**
 * The palette's key hints (UI-SPEC "Footer"): each is key caps plus a word. Below 560px of panel width the move and
 * background hints give way. The right end stays free for the shortcut hint (06-09).
 */
export function PaletteFooter({ mac }: { mac: boolean }) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-4 border-t px-4 text-xs text-muted-foreground">
      <ul aria-label="Keyboard shortcuts" className="flex items-center gap-4">
        <Hint word="move" className="@max-narrow:hidden">
          <Cap label="Up arrow">
            <ArrowUp aria-hidden="true" />
          </Cap>
          <Cap label="Down arrow">
            <ArrowDown aria-hidden="true" />
          </Cap>
        </Hint>
        <Hint word="open">
          <Cap label="Enter">
            <CornerDownLeft aria-hidden="true" />
          </Cap>
        </Hint>
        <Hint word="background" className="@max-narrow:hidden">
          {mac ? (
            <Cap label="Command">
              <Command aria-hidden="true" />
            </Cap>
          ) : (
            <Cap label="Control">Ctrl</Cap>
          )}
          <Cap label="Enter">
            <CornerDownLeft aria-hidden="true" />
          </Cap>
        </Hint>
        <Hint word="close">
          <Cap label="Escape">esc</Cap>
        </Hint>
      </ul>
    </div>
  );
}

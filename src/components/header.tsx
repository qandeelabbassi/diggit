import type { ReactNode } from 'react';
import { PickaxeMark } from '@/components/pickaxe-mark';
import { ThemeControl } from '@/components/theme-control';

/**
 * The page header: pickaxe and wordmark on the left, page controls and the theme control on the right.
 * `busy` (a library is seeding or the search index is building) makes the pickaxe swing.
 */
export function Header({ children, busy = false }: { children?: ReactNode; busy?: boolean }) {
  return (
    <header className="flex h-16 items-center justify-between gap-4 border-b border-border px-6 @max-narrow:px-4">
      <div className="flex items-center gap-2">
        <PickaxeMark size={5.5} variant={busy ? 'loop' : 'static'} className="text-primary" />
        <h1 className="text-base font-semibold">Diggit</h1>
      </div>
      <div className="flex items-center gap-4">
        {children}
        <ThemeControl />
      </div>
    </header>
  );
}

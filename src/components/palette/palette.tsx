import { useEffect, useRef, useState } from 'react';
import { SearchField } from '@/components/search-field';
import { cn } from '@/lib/utils';

export interface PaletteProps {
  /** `overlay` floats over a host page inside the injected frame; `popup` fills the extension popup window. */
  variant: 'overlay' | 'popup';
}

const LIST_ID = 'palette-results';

/** The palette shell: the panel and its focused search field. Results, keys and closing arrive with 06-02. */
export function Palette({ variant }: PaletteProps) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const marked = useRef(false);

  // The field takes focus on mount and whenever the frame window gets focus (the host page can hold it when the frame
  // loads). The host script never focuses the frame: that would wipe the focus set here.
  useEffect(() => {
    const focus = () => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      if (!marked.current && document.activeElement === input) {
        marked.current = true;
        performance.mark('palette-ready');
      }
    };
    focus();
    window.addEventListener('focus', focus);
    return () => window.removeEventListener('focus', focus);
  }, []);

  const field = (
    <div className="p-2">
      <SearchField
        ref={inputRef}
        value={query}
        onValueChange={setQuery}
        onClear={() => {
          setQuery('');
          inputRef.current?.focus();
        }}
        onKeyDown={() => undefined}
        listId={LIST_ID}
        expanded={false}
      />
    </div>
  );

  if (variant === 'popup') {
    return (
      <main aria-label="Search Diggit" className="flex w-160 flex-col bg-popover">
        {field}
      </main>
    );
  }

  return (
    <div className="h-screen w-screen">
      <div
        data-testid="palette-panel"
        className={cn(
          'fixed inset-x-4 top-1/5 mx-auto max-w-160',
          'flex max-h-3/4 flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground',
          'ring-1 shadow-lg ring-foreground/10 scheme-light @container dark:scheme-dark',
        )}
      >
        {field}
      </div>
    </div>
  );
}

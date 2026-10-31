import { Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { isTheme, useTheme, type Theme } from '@/hooks/use-theme';

const OPTIONS: { value: Theme; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

const ICON = { light: Sun, dark: Moon, system: Monitor } as const;

/**
 * Light / Dark / System. Wide: a segmented ToggleGroup, the active item carries the `muted` fill.
 * Below the narrow container breakpoint it becomes an icon button opening the same three choices
 * in a menu, so the theme stays reachable at every width.
 */
export function ThemeControl() {
  const [theme, setTheme] = useTheme();
  const ActiveIcon = ICON[theme];
  return (
    <>
      <ToggleGroup
        aria-label="Theme"
        variant="outline"
        size="sm"
        spacing={0}
        className="@max-narrow:hidden"
        value={[theme]}
        onValueChange={(next) => {
          // Single select: clicking the active item reports an empty list, which keeps the choice.
          const picked = next[0];
          if (isTheme(picked)) setTheme(picked);
        }}
      >
        {OPTIONS.map((option) => (
          <ToggleGroupItem key={option.value} value={option.value} className="text-xs">
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon" aria-label="Choose theme" className="hidden @max-narrow:inline-flex" />}
        >
          <ActiveIcon aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuRadioGroup
            value={theme}
            onValueChange={(next) => {
              if (isTheme(next)) setTheme(next);
            }}
          >
            {OPTIONS.map((option) => (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { isTheme, useTheme, type Theme } from '@/hooks/use-theme';

const OPTIONS: { value: Theme; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

/** Light / Dark / System, single select. The active item carries the `muted` fill (aria-pressed). */
export function ThemeControl() {
  const [theme, setTheme] = useTheme();
  return (
    <ToggleGroup
      aria-label="Theme"
      variant="outline"
      size="sm"
      spacing={0}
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
  );
}

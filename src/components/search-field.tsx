import type { KeyboardEventHandler, Ref } from 'react';
import { Search, X } from 'lucide-react';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group';
import { Kbd } from '@/components/ui/kbd';
import { Label } from '@/components/ui/label';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export const SEARCH_PLACEHOLDER = 'Search your saved posts, threads and videos';

export interface SearchFieldProps {
  value: string;
  onValueChange(value: string): void;
  onClear(): void;
  onKeyDown: KeyboardEventHandler<HTMLInputElement>;
  /** The listbox this field controls. */
  listId: string;
  /** Id of the selected row; DOM focus never leaves the field, the selection is virtual. */
  activeDescendant?: string;
  expanded: boolean;
  placeholder?: string;
  disabled?: boolean;
  /** The `/` key hint of the full page; the palette has no such shortcut and hides it. */
  showSlashHint?: boolean;
  /** The input's element id. One field per page, so only the kitchen sink (many palettes on one page) sets it. */
  inputId?: string;
  ref?: Ref<HTMLInputElement>;
}

const INPUT_ID = 'search-input';

/** The 48px combobox every other part of the page orbits: focus stays here (UI-SPEC Interaction Contract). */
export function SearchField({
  value,
  onValueChange,
  onClear,
  onKeyDown,
  listId,
  activeDescendant,
  expanded,
  placeholder = SEARCH_PLACEHOLDER,
  disabled = false,
  showSlashHint = true,
  inputId = INPUT_ID,
  ref,
}: SearchFieldProps) {
  return (
    <InputGroup
      className={cn(
        'h-12 rounded-lg bg-card',
        'has-[[data-slot=input-group-control]:focus-visible]:border-primary',
        'has-[[data-slot=input-group-control]:focus-visible]:ring-3',
        'has-[[data-slot=input-group-control]:focus-visible]:ring-highlight',
        'has-disabled:cursor-not-allowed has-disabled:opacity-60',
      )}
    >
      <Label htmlFor={inputId} className="sr-only">
        Search saved items
      </Label>
      <InputGroupAddon>
        <Search aria-hidden="true" />
      </InputGroupAddon>
      <InputGroupInput
        id={inputId}
        ref={ref}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={!disabled}
        autoComplete="off"
        role="combobox"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeDescendant}
        // The group already dims a disabled field to 60%; the input must not dim it a second time.
        className="text-base disabled:opacity-100 md:text-base"
      />
      <InputGroupAddon align="inline-end">
        {value === '' ? (
          !disabled && showSlashHint && <Kbd>/</Kbd>
        ) : (
          <Tooltip>
            <TooltipTrigger
              render={<InputGroupButton size="icon-xs" aria-label="Clear search" onClick={onClear} />}
            >
              <X aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent>Clear search</TooltipContent>
          </Tooltip>
        )}
      </InputGroupAddon>
    </InputGroup>
  );
}

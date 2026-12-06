import { useEffect, type ReactNode } from 'react';
import { PaletteFooter } from '@/components/palette/palette-footer';
import { PaletteView, type PaletteViewProps } from '@/components/palette/palette';
import { ShortcutHint, ShortcutKeys } from '@/components/shortcut-hint';
import { StatusLine } from '@/components/status-line';
import { Button } from '@/components/ui/button';
import type { Item } from '@/db/db';
import type { ShortcutState } from '@/hooks/use-shortcut';
import { countLabel } from '@/lib/format';
import type { SemanticView } from '@/lib/semantic-copy';
import { parseShortcut } from '@/lib/shortcut';
import { cn } from '@/lib/utils';
import { importingCopy } from '@/sync/status';

// ---------------------------------------------------------------------------------------------------------
// Phase 6 view (`?view=phase6`): every palette state and every shortcut-hint state of 06-UI-SPEC (Enforcement,
// "Kitchen sink"). Everything is a prop: no database, no live shortcut read, no clock. The items are synthetic.
// ---------------------------------------------------------------------------------------------------------

/** A fixed clock, so relative dates never change between runs. */
const NOW = Date.UTC(2026, 9, 31, 12, 0, 0);
const DAY = 86_400_000;

const noop = () => undefined;

function fixture(fields: Pick<Item, 'id' | 'platform' | 'author' | 'text'> & Partial<Item>, daysAgo: number): Item {
  return {
    url: `/app.html#/sample/${encodeURIComponent(fields.id)}`,
    dateKind: 'saved',
    sortDate: NOW - daysAgo * DAY,
    isDemo: 1,
    ...fields,
  };
}

// The fixed edge items of the UI-SPEC Demo Data Contract: a 2,000-character post, an 80-character handle and an
// unbroken 200-character string.
const LONG_TEXT = 'A saved post that keeps going well past anything a one-line snippet can hold. '.repeat(30).slice(0, 2_000);
const LONG_HANDLE = `@${'long_handle_'.repeat(8)}`.slice(0, 80);
const UNBROKEN = 'abcdefghij'.repeat(20);

const KEYWORD = fixture(
  {
    id: 'reddit:sink-keyword',
    platform: 'reddit',
    author: 'u/poster_one',
    title: 'Pricing for agency retainers, explained',
    text: 'Most agency retainers are really a conversation about scope. A note on pricing tiers and how to say no to the third revision.',
  },
  3,
);
const MEANING_REST = fixture(
  {
    id: 'reddit:sink-meaning-rest',
    platform: 'reddit',
    author: 'u/poster_two',
    title: 'Charging by the project instead of by the hour',
    text: 'What changed for me was quoting an outcome, not a calendar. Clients stopped haggling over hours.',
  },
  9,
);
const MEANING_SELECTED = fixture(
  {
    id: 'youtube:sink-meaning-selected',
    platform: 'youtube',
    author: 'Workshop Hours',
    title: 'Quoting client work without underselling',
    text: 'A walkthrough of a one-page proposal and the three numbers every quote should carry.',
  },
  21,
);
const TITLELESS = fixture(
  {
    id: 'x:sink-titleless',
    platform: 'x',
    author: 'Dana Fieldwork',
    context: '@dana_fieldwork',
    text: 'Pricing is a story you tell about risk. Tell the story before you send the number.',
  },
  4,
);
const COMMENT = fixture(
  {
    id: 'reddit:sink-comment',
    platform: 'reddit',
    kind: 'comment',
    author: 'u/commenter_four',
    title: 'Thread about retainer pricing',
    text: 'Saved comment mentioning the one clause that keeps scope creep in check.',
  },
  14,
);
const OPENED = fixture(
  {
    id: 'linkedin:sink-opened',
    platform: 'linkedin',
    author: 'Priya Underhill',
    context: 'Head of Growth, Northwind',
    text: 'Seven lessons from pricing an agency for the first time, none of them about money.',
  },
  30,
);
const LONG_POST = fixture({ id: 'x:sink-long-post', platform: 'x', author: 'Quinn Holloway', text: LONG_TEXT }, 6);
const LONG_HANDLE_ITEM = fixture(
  {
    id: 'x:sink-long-handle',
    platform: 'x',
    author: LONG_HANDLE,
    text: 'A post from an account whose handle is exactly eighty characters long, shown in the title slot.',
  },
  8,
);
const UNBROKEN_ITEM = fixture(
  { id: 'reddit:sink-unbroken', platform: 'reddit', author: 'u/poster_five', title: UNBROKEN, text: UNBROKEN },
  11,
);
const NO_TEXT = fixture({ id: 'reddit:sink-no-text', platform: 'reddit', author: 'u/poster_six', title: 'A link post with no self-text', text: '' }, 5);
const BOTH_BADGES = fixture(
  {
    id: 'reddit:sink-both-badges',
    platform: 'reddit',
    author: 'u/a_very_long_reddit_author_name_that_cannot_possibly_fit_in_the_meta_line',
    title:
      'An exceptionally long post title that keeps going well past any sensible width so the single title line has to be cut off with an ellipsis instead of wrapping',
    text: 'A long self-text paragraph that must stay on one line inside the fixed 56px row, however many words follow it.',
  },
  12,
);
const SINGLE = fixture(
  {
    id: 'reddit:sink-single',
    platform: 'reddit',
    author: 'u/poster_seven',
    title: 'The one result for this query',
    text: 'Exactly one saved item matched, so the last option reads Open 1 result in Diggit.',
  },
  2,
);

const RECENT: Item[] = [
  fixture({ id: 'reddit:sink-recent-1', platform: 'reddit', author: 'u/poster_eight', title: 'Notes on a slow-cooked weekend project', text: 'Three small decisions that made the whole thing easier to finish.' }, 0),
  fixture({ id: 'x:sink-recent-2', platform: 'x', author: 'Soren Lindqvist', text: 'A thread on keeping a changelog nobody asks for and everybody reads.' }, 1),
  fixture({ id: 'youtube:sink-recent-3', platform: 'youtube', author: 'Pipeline Notes', title: 'Building a data pipeline you can explain', text: 'Start from the report and walk backwards to the source.' }, 2),
  fixture({ id: 'linkedin:sink-recent-4', platform: 'linkedin', author: 'Rosa Marchetti', text: 'What I wish I had known before my first hire.' }, 3),
  fixture({ id: 'reddit:sink-recent-5', platform: 'reddit', kind: 'comment', author: 'u/commenter_nine', title: 'Thread about desk upgrades', text: 'The monitor arm was the only upgrade that paid for itself.' }, 5),
  fixture({ id: 'x:sink-recent-6', platform: 'x', author: 'Odette Pembroke', text: 'Small tools beat big plans, most weeks.' }, 7),
  fixture({ id: 'youtube:sink-recent-7', platform: 'youtube', author: 'Trail Ledger', title: 'A field guide to quiet trails', text: '' }, 10),
  fixture({ id: 'reddit:sink-recent-8', platform: 'reddit', author: 'u/poster_ten', title: 'How I organise a year of reading notes', text: 'Tags were a mistake; folders by month worked.' }, 13),
];

const ALL_ITEMS = [
  KEYWORD,
  MEANING_REST,
  MEANING_SELECTED,
  TITLELESS,
  COMMENT,
  OPENED,
  LONG_POST,
  LONG_HANDLE_ITEM,
  UNBROKEN_ITEM,
  NO_TEXT,
  BOTH_BADGES,
  SINGLE,
  ...RECENT,
];
const BY_ID = new Map(ALL_ITEMS.map((item) => [item.id, item]));
const getItem = (id: string) => BY_ID.get(id);
const idsOf = (items: Item[]) => items.map((item) => item.id);

// Shortcut states: given, never read live (the page must not depend on the browser's own bindings).
function assigned(raw: string): ShortcutState {
  const parsed = parseShortcut(raw);
  if (!parsed) throw new Error(`Kitchen sink shortcut did not parse: ${raw}`);
  return { status: 'assigned', keys: parsed.keys, spoken: parsed.spoken };
}
const MAC: ShortcutState = assigned('⇧⌘K');
const WINDOWS: ShortcutState = assigned('Ctrl+Shift+K');
const UNASSIGNED: ShortcutState = { status: 'unassigned', keys: [], spoken: '' };

const IMPORTING = importingCopy(['Reddit']);

// ---------------------------------------------------------------------------------------------------------

/** The palette panel of the overlay (UI-SPEC "Overlay palette") with the host-page positioning taken out. */
const PANEL_BASE =
  'relative flex flex-col overflow-hidden rounded-xl bg-popover p-0 text-popover-foreground ring-1 shadow-lg ring-foreground/10 scheme-light @container dark:scheme-dark';
const WIDTH_640 = 'w-160 max-w-full';
const WIDTH_400 = 'w-100 max-w-full';

/** A plain host page behind the scrim: the palette is shown over it, as the overlay frame would be. */
function Host({ children }: { children: ReactNode }) {
  return (
    <div className="relative rounded-lg bg-background p-4 ring-1 ring-border">
      <div aria-hidden="true" className="absolute inset-0 rounded-lg bg-foreground/10" />
      {children}
    </div>
  );
}

function Group({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Sample({ name, caption, children }: { name: string; caption: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1" data-testid={`p6-${name}`}>
      <p className="text-xs text-muted-foreground">{caption}</p>
      {children}
    </div>
  );
}

type SampleView = Partial<PaletteViewProps> & Pick<PaletteViewProps, 'state' | 'label'>;

/** One palette over the fake host. Every prop the real palette derives from hooks is given here. */
function PaletteSample({
  name,
  caption,
  width = 640,
  query = '',
  ...view
}: SampleView & { name: string; caption: string; width?: 640 | 400; query?: string }) {
  return (
    <Sample name={name} caption={caption}>
      <Host>
        <div
          role="group"
          aria-label={caption}
          data-testid={`p6-${name}-panel`}
          className={cn(PANEL_BASE, 'mx-auto', width === 640 ? WIDTH_640 : WIDTH_400)}
        >
          <PaletteView
            variant="overlay"
            idPrefix={`p6-${name}`}
            query={query}
            onQueryChange={noop}
            onClear={noop}
            onKeyDown={noop}
            now={NOW}
            mac
            shortcut={MAC}
            getItem={getItem}
            {...view}
          />
        </div>
      </Host>
    </Sample>
  );
}

// The ids of the results lists. Two panels hold the edge rows so no list scrolls inside the sink (a list shows
// eight rows at most before it scrolls).
const RESULTS_A = [KEYWORD, MEANING_REST, MEANING_SELECTED, TITLELESS, COMMENT, OPENED];
const RESULTS_B = [LONG_POST, LONG_HANDLE_ITEM, UNBROKEN_ITEM, NO_TEXT, BOTH_BADGES];
const MEANING = new Set([MEANING_REST.id, MEANING_SELECTED.id, BOTH_BADGES.id]);
const TERMS = new Set(['pricing', 'agency']);

const RESULTS_A_PROPS = {
  state: 'list',
  query: 'pricing agency',
  label: countLabel(26, 'search', 'pricing agency'),
  ids: idsOf(RESULTS_A),
  terms: TERMS,
  meaningOnly: MEANING,
  opened: new Set([OPENED.id]),
  total: 26,
  showOpenAll: true,
} as const;

const RESULTS_B_PROPS = {
  state: 'list',
  query: 'pricing agency',
  label: countLabel(26, 'search', 'pricing agency'),
  ids: idsOf(RESULTS_B),
  terms: TERMS,
  meaningOnly: MEANING,
  total: 26,
  showOpenAll: true,
} as const;

const OPEN_ALL_SELECTED_PROPS = {
  state: 'list',
  query: 'retainer',
  label: countLabel(26, 'search', 'retainer'),
  ids: idsOf([KEYWORD, TITLELESS]),
  terms: new Set(['retainer']),
  total: 26,
  showOpenAll: true,
  selected: 2,
} as const;

const SINGLE_PROPS = {
  state: 'list',
  query: 'one result',
  label: countLabel(1, 'search', 'one result'),
  ids: idsOf([SINGLE]),
  terms: new Set(['one', 'result']),
  total: 1,
  showOpenAll: true,
} as const;

// The unavailable sentence is shown at 520px only (UI-SPEC lists it there): with the hint beside it, the sentence and
// Retry overflow the status row at every width the hint is visible. See deferred-items.md (06-10).
const SEMANTIC_STATES: { name: string; text: string; semantic: SemanticView }[] = [
  { name: 'loading', text: '40 saved items, newest first', semantic: { kind: 'loading' } },
  { name: 'building-webgpu', text: '1,200 saved items, newest first', semantic: { kind: 'building', n: 340, m: 1200, backend: 'webgpu' } },
  { name: 'building-wasm', text: '1,200 saved items, newest first', semantic: { kind: 'building', n: 340, m: 1200, backend: 'wasm' } },
  {
    name: 'building-importing',
    text: '1,200 saved items, newest first · Still importing from Reddit',
    semantic: { kind: 'building', n: 340, m: 1200, backend: 'webgpu' },
  },
  { name: 'searching-building', text: '12 results for “pricing”', semantic: { kind: 'building', n: 340, m: 1200, backend: 'webgpu' } },
  { name: 'nomatch-building', text: '', semantic: { kind: 'building', n: 340, m: 1200, backend: 'webgpu' } },
  { name: 'ready', text: '1,200 saved items, newest first', semantic: { kind: 'ready', m: 1200, k: 0, backend: 'webgpu' } },
  { name: 'ready-webgpu-k', text: '1,200 saved items, newest first', semantic: { kind: 'ready', m: 1196, k: 4, backend: 'webgpu' } },
  { name: 'ready-wasm', text: '1,200 saved items, newest first', semantic: { kind: 'ready', m: 1200, k: 0, backend: 'wasm' } },
  { name: 'ready-wasm-k', text: '1,200 saved items, newest first', semantic: { kind: 'ready', m: 1196, k: 4, backend: 'wasm' } },
];

/** The full page's status row with the hint at its right end, in a container of the given width class. */
function HintStatus({
  name,
  text,
  semantic,
  width,
}: {
  name: string;
  text: string;
  semantic: SemanticView;
  width: string;
}) {
  return (
    <div className={cn('@container rounded-lg border bg-background px-6', width)} data-testid={`p6-hint-status-${name}`}>
      <StatusLine
        text={text}
        semantic={semantic}
        onRetry={noop}
        trailing={<ShortcutHint variant="inline" state={MAC} hideWhenNarrow={semantic.kind === 'unavailable'} />}
      />
    </div>
  );
}

function FooterFrame({ name, label, width, mac, shortcut }: { name: string; label: string; width: string; mac: boolean; shortcut: ShortcutState }) {
  return (
    <Sample name={`footer-${name}`} caption={label}>
      <div className={cn('@container rounded-lg border bg-popover text-popover-foreground', width)}>
        <PaletteFooter mac={mac} shortcut={shortcut} onShortcutOpened={noop} />
      </div>
    </Sample>
  );
}

function InlineHint({ name, label, width, state, hideWhenNarrow }: { name: string; label: string; width: string; state: ShortcutState; hideWhenNarrow?: boolean }) {
  return (
    <Sample name={`hint-${name}`} caption={label}>
      <div className={cn('@container flex items-center justify-end rounded-lg border bg-background px-6 py-2 text-xs text-muted-foreground', width)}>
        {hideWhenNarrow && <span className="mr-auto">Status row (the hint is hidden here)</span>}
        <ShortcutHint variant="inline" state={state} hideWhenNarrow={hideWhenNarrow} />
      </div>
    </Sample>
  );
}

export default function Phase6Sink() {
  // Every field takes focus as it mounts; the page rests with none focused so no field shows its focus ring.
  useEffect(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  }, []);

  const none: ReadonlySet<string> = new Set();

  return (
    <div className="@container min-h-svh">
      <main className="mx-auto flex max-w-3xl flex-col gap-10 px-6 py-6 @max-narrow:px-4">
        <h1 className="text-base font-semibold">Kitchen sink</h1>
        <p className="text-sm text-muted-foreground">Phase 6: the quick-search palette and the shortcut hint.</p>

        <Group id="sink-p6-lists" title="Overlay palette: lists (640px)">
          <PaletteSample
            name="recent"
            caption="Recent saves, row 1 selected"
            state="list"
            label="Recent saves"
            ids={idsOf(RECENT)}
            selected={0}
          />
          <PaletteSample
            name="results-a"
            caption="Results: keyword highlights, Similar in meaning at rest and selected, title-less, saved comment, opened, Open all at rest"
            {...RESULTS_A_PROPS}
            query="pricing agency"
            selected={2}
          />
          <PaletteSample
            name="results-b"
            caption="Results: 2,000-character post, 80-character handle, unbroken string, no text, both Badges"
            {...RESULTS_B_PROPS}
            query="pricing agency"
            selected={4}
          />
          <PaletteSample
            name="open-all-selected"
            caption="Open all selected"
            {...OPEN_ALL_SELECTED_PROPS}
            opened={none}
          />
          <PaletteSample name="open-all-single" caption="Open all, singular: Open 1 result in Diggit" {...SINGLE_PROPS} />
        </Group>

        <Group id="sink-p6-narrow" title="Overlay palette: 400px">
          <PaletteSample
            name="results-a-400"
            caption="Results at 400px: date hidden, move and background hints hidden"
            width={400}
            {...RESULTS_A_PROPS}
            query="pricing agency"
            selected={2}
          />
          <PaletteSample
            name="results-b-400"
            caption="Long text at 400px: nothing overflows"
            width={400}
            {...RESULTS_B_PROPS}
            query="pricing agency"
            selected={4}
          />
          <PaletteSample
            name="recent-400"
            caption="Recent saves at 400px, unassigned shortcut"
            width={400}
            state="list"
            label="Recent saves"
            ids={idsOf(RECENT.slice(0, 4))}
            shortcut={UNASSIGNED}
          />
        </Group>

        <Group id="sink-p6-states" title="Overlay palette: states">
          <PaletteSample name="no-match" caption="No match" state="no-match" label="" query="zzqxv" />
          <PaletteSample name="first-run" caption="First run" state="first-run" label="" fieldDisabled placeholder="Load a library to search" />
          <PaletteSample
            name="importing"
            caption="Importing"
            state="importing"
            label={IMPORTING.status}
            fieldDisabled
            placeholder={IMPORTING.placeholder}
          />
          <PaletteSample name="error" caption="Error" state="error" label="" fieldDisabled />
          <PaletteSample name="loading" caption="Loading skeleton" state="pending" label="Recent saves" />
        </Group>

        <Group id="sink-p6-popup" title="Popup palette (640px, at most 592px high)">
          <Sample name="popup" caption="Recent saves in the popup">
            <div className="w-160 max-w-full overflow-hidden border border-border @container" data-testid="p6-popup-panel">
              <div className="flex flex-col bg-popover text-popover-foreground">
                <PaletteView
                  variant="popup"
                  idPrefix="p6-popup"
                  state="list"
                  query=""
                  onQueryChange={noop}
                  onClear={noop}
                  onKeyDown={noop}
                  label="Recent saves"
                  ids={idsOf(RECENT)}
                  getItem={getItem}
                  selected={0}
                  now={NOW}
                  mac
                  shortcut={MAC}
                />
              </div>
            </div>
          </Sample>
        </Group>

        <Group id="sink-p6-footer" title="Palette footer">
          <FooterFrame name="mac" label="Mac, assigned" width="w-160 max-w-full" mac shortcut={MAC} />
          <FooterFrame name="windows" label="Not Mac, assigned" width="w-160 max-w-full" mac={false} shortcut={WINDOWS} />
          <FooterFrame name="mac-unassigned" label="Mac, unassigned" width="w-160 max-w-full" mac shortcut={UNASSIGNED} />
          <FooterFrame name="windows-unassigned" label="Not Mac, unassigned" width="w-160 max-w-full" mac={false} shortcut={UNASSIGNED} />
          <FooterFrame name="narrow" label="400px, assigned" width="w-100 max-w-full" mac shortcut={MAC} />
          <FooterFrame name="narrow-unassigned" label="400px, unassigned" width="w-100 max-w-full" mac={false} shortcut={UNASSIGNED} />
        </Group>

        <Group id="sink-p6-hint" title="Shortcut hint, inline">
          <InlineHint name="mac" label="Assigned, Mac" width="w-160 max-w-full" state={MAC} />
          <InlineHint name="windows" label="Assigned, Windows (Ctrl+Shift+K)" width="w-160 max-w-full" state={WINDOWS} />
          <InlineHint name="unassigned" label="Unassigned" width="w-160 max-w-full" state={UNASSIGNED} />
          <InlineHint name="narrow" label="Narrow (400px): key caps stay, from any page goes" width="w-100 max-w-full" state={MAC} />
          <InlineHint name="narrow-unassigned" label="Narrow (400px), unassigned" width="w-100 max-w-full" state={UNASSIGNED} />
          <InlineHint name="narrow-hidden" label="Narrow (400px) while the unavailable sentence shows: hidden whole" width="w-100 max-w-full" state={MAC} hideWhenNarrow />
        </Group>

        <Group id="sink-p6-status" title="Shortcut hint inside each status state (640px, the unavailable sentence at 520px)">
          {SEMANTIC_STATES.map((state) => (
            <HintStatus key={state.name} {...state} width="w-160 max-w-full" />
          ))}
          <HintStatus name="unavailable-520" text="1,200 saved items, newest first" semantic={{ kind: 'unavailable', reason: 'load' }} width="w-130 max-w-full" />
        </Group>

        <Group id="sink-p6-xs" title="Button size xs with a key cap inside">
          <div className="flex items-center gap-2" data-testid="p6-xs-buttons">
            <Button variant="ghost" size="xs" data-testid="p6-xs-kbd">
              <ShortcutKeys keys={MAC.keys} />
              from any page
            </Button>
            <Button variant="outline" size="xs">
              Change shortcut
            </Button>
          </div>
        </Group>
      </main>
    </div>
  );
}

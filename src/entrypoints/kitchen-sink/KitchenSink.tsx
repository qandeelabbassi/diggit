import { useEffect, useState, type ReactNode } from 'react';
import { ChevronDown, RefreshCw, Search } from 'lucide-react';
import { DisconnectDialog } from '@/components/disconnect-dialog';
import { Header } from '@/components/header';
import { PickaxeMark, type PickaxeSize, type PickaxeVariant } from '@/components/pickaxe-mark';
import { PlatformRow } from '@/components/platform-row';
import { PlatformsButton } from '@/components/platforms-button';
import { ResultRow } from '@/components/result-row';
import { SearchField } from '@/components/search-field';
import { StatusLine } from '@/components/status-line';
import { SkeletonRows, StateMessage } from '@/components/state-message';
import { SyncIndicator } from '@/components/sync-indicator';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Kbd } from '@/components/ui/kbd';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Toggle } from '@/components/ui/toggle';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { toast } from '@/components/ui/toast';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { SemanticView } from '@/lib/semantic-copy';
import type { Item, SyncStateRow } from '@/db/db';
import { generateLibrary } from '@/demo/generator';
import { buildStandardLibrary } from '@/demo/standard-library';
import { PLATFORMS } from '@/sync/registry';
import { attentionText } from '@/sync/status';

/** A fixed clock, so relative dates ("3 days ago", "Mar 2026") never change between runs. */
const NOW = Date.UTC(2026, 9, 31, 12, 0, 0);

const standard = buildStandardLibrary(NOW);
// The fixed edge items of the generated library (UI-SPEC Demo Data Contract): 2,000-character post,
// 80-character handle, unbroken 200-character string.
const generated = generateLibrary(40, NOW);
const LONG_POST = generated[3]!;
const LONG_HANDLE = generated[7]!;
const UNBROKEN = generated[11]!;

function pick(label: string, item: Item | undefined): Item {
  if (!item) throw new Error(`Kitchen sink fixture missing: ${label}`);
  return item;
}

const WITH_TITLE = pick('reddit post with a title', standard.find((i) => i.platform === 'reddit' && i.title));
const WITHOUT_TITLE = pick('X post', standard.find((i) => i.platform === 'x'));
const VIDEO = pick('video', standard.find((i) => i.media?.kind === 'video'));
const IMAGE = pick(
  'image',
  [...standard, ...generateLibrary(300, NOW)].find((i) => i.media?.kind === 'image'),
);
const BROKEN_THUMB: Item = { ...VIDEO, id: 'youtube:demo-missing', media: { kind: 'video', thumbnail: '/demo-thumbs/missing.svg', duration: '4:20' } };
const POSTED = pick('posted item', standard.find((i) => i.dateKind === 'posted'));
const SAVED = pick('saved item', standard.find((i) => i.dateKind === 'saved'));
const HIGHLIGHTED = pick('item containing "pricing"', standard.find((i) => /pricing/i.test(`${i.title ?? ''} ${i.text}`)));


// Phase 2 fixtures. Everything is synthetic: no real title, name or permalink appears anywhere.
const MINUTE = 60_000;
const HOUR = 3_600_000;
const REDDIT_INFO = PLATFORMS[0]!;
// Every platform after Reddit, each as the sheet shows it with nothing connected: a live Connect row once its
// connector has shipped (YouTube), `Coming soon` until then. The per-state rows for them land in 04-12.
const OTHER_PLATFORMS = PLATFORMS.filter((info) => info.id !== 'reddit');

function redditItem(fields: Pick<Item, 'id' | 'kind' | 'title' | 'text'> & Partial<Item>): Item {
  return {
    platform: 'reddit',
    author: 'poster3',
    context: 'sub2',
    url: `https://www.reddit.com/r/sub2/comments/${fields.id.slice(7)}/post/`,
    dateKind: 'posted',
    sortDate: NOW - 9 * 86_400_000,
    isDemo: 0,
    nsfw: false,
    stillListed: true,
    ...fields,
  };
}

const REDDIT_POST = redditItem({
  id: 'reddit:t3_sink01',
  kind: 'post',
  title: 'Saved post number 12',
  text: 'Body text of saved post 12. It runs long enough to wrap onto a second line so the two-line snippet clamp is visible in the row.',
});
const REDDIT_LINK = redditItem({ id: 'reddit:t3_sink02', kind: 'post', title: 'A link post with no self-text', text: '' });
const REDDIT_COMMENT = redditItem({
  id: 'reddit:t1_sink03',
  kind: 'comment',
  title: 'Thread about topic 5',
  text: 'Saved comment number 14 mentioning a detail worth keeping, as a reminder for later.',
  author: 'commenter4',
  context: 'sub5',
});
const REDDIT_REMOVED = redditItem({
  id: 'reddit:t1_sink04',
  kind: 'comment',
  title: 'Thread about topic 9',
  text: '',
  author: 'commenter8',
  context: 'sub1',
});
const REDDIT_LONG = redditItem({
  id: 'reddit:t3_sink05',
  kind: 'post',
  title:
    'An exceptionally long post title that keeps going well past any sensible width so the single title line has to be cut off with an ellipsis instead of wrapping',
  text: 'A long self-text paragraph that should clamp to two lines inside the fixed 128px row, however many words follow it, and never push the row taller than its box.',
  author: 'a_very_long_reddit_author_name_that_cannot_possibly_fit_in_the_meta_line_at_all',
  context: 'a_very_long_subreddit_name_that_cannot_possibly_fit_in_the_meta_line_either_x',
});

function syncRow(fields: Partial<SyncStateRow>): SyncStateRow {
  return { platform: 'reddit', connected: true, accountName: 'diggit_tester', firstImportDone: true, skipped: 0, ...fields };
}

const JOB: NonNullable<SyncStateRow['job']> = {
  id: 'job-sink',
  mode: 'backfill',
  cursor: null,
  pageIndex: 0,
  itemsSeen: 0,
  startedAt: NOW - MINUTE,
};
const SYNCED_AT = NOW - 5 * MINUTE;

interface RowState {
  label: string;
  row: SyncStateRow | undefined;
  count: number;
  connecting?: boolean;
  declined?: boolean;
}

/** Every Reddit row state in the UI-SPEC Copywriting table; connected states carry the `u/` account line. */
const ROW_STATES: RowState[] = [
  { label: 'Not connected', row: undefined, count: 0 },
  { label: 'Connecting', row: undefined, count: 0, connecting: true },
  { label: 'Permission declined', row: undefined, count: 0, declined: true },
  { label: 'Syncing, no items yet', row: syncRow({ job: JOB, firstImportDone: false }), count: 0 },
  { label: 'Syncing, first import', row: syncRow({ job: JOB, firstImportDone: false }), count: 240 },
  { label: 'Syncing, later sync', row: syncRow({ job: JOB, lastSyncedAt: SYNCED_AT }), count: 412 },
  {
    label: 'Synced',
    row: syncRow({ lastSyncedAt: SYNCED_AT, lastFullImport: { at: SYNCED_AT, outcome: 'reachedEnd' } }),
    count: 412,
  },
  {
    label: 'Synced, hit the 1,000 cap',
    row: syncRow({ lastSyncedAt: SYNCED_AT, lastFullImport: { at: SYNCED_AT, outcome: 'hitCap' } }),
    count: 1000,
  },
  {
    label: 'Error: auth_required',
    row: syncRow({ lastSyncedAt: NOW - 3 * HOUR, error: { kind: 'auth_required', at: NOW - MINUTE } }),
    count: 412,
  },
  {
    label: 'Error: rate_limited',
    row: syncRow({ lastSyncedAt: NOW - 3 * HOUR, error: { kind: 'rate_limited', at: NOW - MINUTE, retryAt: NOW + 30 * MINUTE } }),
    count: 412,
  },
  {
    label: 'Error: schema_changed',
    row: syncRow({ lastSyncedAt: NOW - 3 * HOUR, error: { kind: 'schema_changed', at: NOW - MINUTE } }),
    count: 412,
  },
  {
    label: 'Error: network',
    row: syncRow({ lastSyncedAt: NOW - 3 * HOUR, error: { kind: 'network', at: NOW - MINUTE, retryAt: NOW + 15 * MINUTE } }),
    count: 412,
  },
  {
    label: 'Error: platform_blocked',
    row: syncRow({ lastSyncedAt: NOW - 3 * HOUR, error: { kind: 'platform_blocked', at: NOW - MINUTE, retryAt: NOW + HOUR } }),
    count: 412,
  },
  {
    label: 'Error: unknown',
    row: syncRow({ lastSyncedAt: NOW - 3 * HOUR, error: { kind: 'unknown', at: NOW - MINUTE } }),
    count: 412,
  },
];

const noop = () => undefined;

function StaticPlatformRow({ state }: { state: RowState }) {
  return (
    <PlatformRow
      info={REDDIT_INFO}
      row={state.row}
      count={state.count}
      now={NOW}
      connecting={state.connecting ?? false}
      declined={state.declined ?? false}
      loading={false}
      checkUpdatesDisabled={false}
      onConnect={noop}
      onSyncNow={noop}
      onLogin={noop}
      onCheckUpdates={noop}
      onDisconnect={noop}
    />
  );
}

/** The header as the app composes it: indicator and Platforms button inside the page header. */
function HeaderState({ syncing = false, attentionLabels = [] }: { syncing?: boolean; attentionLabels?: string[] }) {
  return (
    <Header busy={syncing}>
      <div className="flex items-center gap-2">
        <SyncIndicator syncing={syncing} attentionLabels={attentionLabels} />
        <PlatformsButton onClick={noop} attention={attentionText(attentionLabels)} />
      </div>
    </Header>
  );
}

/** Which disconnect dialog variant is open from the sink (the checkbox is ticked by the user). */
type DialogVariant = { count: number; syncing: boolean };
const DIALOGS: { label: string; variant: DialogVariant }[] = [
  { label: 'Open disconnect dialog', variant: { count: 412, syncing: false } },
  { label: 'Open disconnect dialog with no items', variant: { count: 0, syncing: false } },
  { label: 'Open disconnect dialog while syncing', variant: { count: 412, syncing: true } },
];

const SIZES: PickaxeSize[] = [4, 5.5, 8, 12, 32];
const VARIANTS: PickaxeVariant[] = ['static', 'loop', 'strike', 'strike-spark'];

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

function Rows({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="listbox" aria-label={label} className="flex flex-col">
      {children}
    </div>
  );
}

/**
 * One sticky search block as the app builds it (24 + 48 + 36 + 8 = 116px): a stand-in for the field (a real
 * field per sample would repeat its id) above the real status row, inside a container so the narrow rules apply.
 */
function StatusBlock({ name, text, semantic }: { name: string; text: string; semantic?: SemanticView }) {
  return (
    <div className="@container" data-testid={`p3-status-${name}`}>
      <div className="bg-background pt-6 pb-2">
        <div className="h-12 rounded-md border border-input" aria-hidden="true" />
        <StatusLine text={text} semantic={semantic} onRetry={noop} />
      </div>
    </div>
  );
}

/** Every inventory component, row state, state message and pickaxe variant, for screenshots and axe. */
export default function KitchenSink() {
  const [dialog, setDialog] = useState<DialogVariant | null>(null);
  // Kept after the dialog closes so its content does not change while it fades out.
  const [lastDialog, setLastDialog] = useState<DialogVariant>(DIALOGS[0]!.variant);

  useEffect(() => {
    // Raised after mount: the toast manager's provider subscribes in an effect of its own, which runs
    // after this one, and an `add` before that is lost. A ten-minute timeout keeps the toast up so a
    // screenshot never races its auto-dismiss (timeout 0 dismisses at once). Cleanup keeps
    // StrictMode's second effect run to a single toast.
    const timer = setTimeout(() => toast.add({ title: 'Sample library loaded', timeout: 600_000 }), 0);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="@container min-h-svh">
      <main className="mx-auto flex max-w-3xl flex-col gap-10 px-6 py-6 @max-narrow:px-4">
        <h1 className="text-base font-semibold">Kitchen sink</h1>

        <Group id="sink-buttons" title="Button">
          <div className="flex flex-wrap items-center gap-2">
            <Button>Default</Button>
            <Button variant="outline">Outline</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="link">Link</Button>
            <Button className="text-xs" size="sm">
              Small
            </Button>
            <Button disabled>Disabled</Button>
            <Button size="icon" variant="ghost" aria-label="Search">
              <Search aria-hidden="true" />
            </Button>
          </div>
        </Group>

        <Group id="sink-fields" title="Input, textarea and input group">
          <div className="flex flex-col gap-2">
            <Label htmlFor="sink-input">Input</Label>
            <Input id="sink-input" placeholder="Placeholder text" />
            <Label htmlFor="sink-textarea">Textarea</Label>
            <Textarea id="sink-textarea" placeholder="A longer note" />
            <Label htmlFor="sink-group">Input group</Label>
            <InputGroup className="h-12 rounded-lg bg-card">
              <InputGroupAddon>
                <Search aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput id="sink-group" placeholder="Search your saved posts, threads and videos" />
              <InputGroupAddon align="inline-end">
                <Kbd>/</Kbd>
              </InputGroupAddon>
            </InputGroup>
          </div>
        </Group>

        <Group id="sink-badges" title="Badge, Kbd and switch">
          <div className="flex flex-wrap items-center gap-2">
            <Badge>Default</Badge>
            <Badge variant="secondary">Secondary</Badge>
            <Badge variant="outline">Outline</Badge>
            <Kbd>/</Kbd>
            <Kbd>Esc</Kbd>
            <div className="flex items-center gap-2">
              <Switch id="sink-switch" defaultChecked />
              <Label htmlFor="sink-switch" className="text-sm">
                Demo library
              </Label>
            </div>
          </div>
        </Group>

        <Group id="sink-toggles" title="Toggle group, toggle, menu and tooltip">
          <div className="flex flex-wrap items-center gap-4">
            <ToggleGroup aria-label="Theme" variant="outline" size="sm" spacing={0} defaultValue={['light']}>
              <ToggleGroupItem value="light" className="text-xs">
                Light
              </ToggleGroupItem>
              <ToggleGroupItem value="dark" className="text-xs">
                Dark
              </ToggleGroupItem>
              <ToggleGroupItem value="system" className="text-xs">
                System
              </ToggleGroupItem>
            </ToggleGroup>
            <Toggle variant="outline" aria-label="Pin">
              Pin
            </Toggle>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" />}>
                Menu
                <ChevronDown aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem>Item one</DropdownMenuItem>
                <DropdownMenuItem>Item two</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Tooltip>
              <TooltipTrigger render={<Button variant="ghost" />}>Hover for a tooltip</TooltipTrigger>
              <TooltipContent>Tooltip text</TooltipContent>
            </Tooltip>
          </div>
        </Group>

        <Group id="sink-feedback" title="Skeleton, empty, alert, card">
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <Skeleton className="h-4 w-16" />
              <Skeleton className="h-4 w-30" />
            </div>
            <Empty className="border">
              <EmptyHeader>
                <EmptyTitle>Empty title</EmptyTitle>
                <EmptyDescription>Empty description</EmptyDescription>
              </EmptyHeader>
            </Empty>
            <Alert>
              <AlertTitle>Alert title</AlertTitle>
              <AlertDescription>Alert description</AlertDescription>
            </Alert>
            <Alert variant="destructive">
              <AlertTitle>Destructive alert</AlertTitle>
            </Alert>
            <Card>
              <CardHeader>
                <CardTitle>Card title</CardTitle>
                <CardDescription>Card description</CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-sm leading-normal">Card content</p>
              </CardContent>
              <CardFooter>
                <Button variant="ghost">Card action</Button>
              </CardFooter>
            </Card>
          </div>
        </Group>

        <Group id="sink-rows" title="Result rows">
          <Rows label="Row states">
            <ResultRow item={WITH_TITLE} now={NOW} />
            <ResultRow item={WITHOUT_TITLE} now={NOW} />
            <ResultRow item={VIDEO} now={NOW} />
            <ResultRow item={IMAGE} now={NOW} />
            <ResultRow item={BROKEN_THUMB} now={NOW} />
            <ResultRow item={POSTED} now={NOW} />
            <ResultRow item={SAVED} now={NOW} />
            <ResultRow item={HIGHLIGHTED} terms={new Set(['pricing'])} now={NOW} />
            <ResultRow item={WITH_TITLE} selected now={NOW} />
          </Rows>
        </Group>

        <Group id="sink-rows-edge" title="Result rows with edge content">
          <Rows label="Edge rows">
            <ResultRow item={LONG_POST} now={NOW} />
            <ResultRow item={LONG_HANDLE} now={NOW} />
            <ResultRow item={UNBROKEN} now={NOW} />
          </Rows>
        </Group>

        <Group id="sink-rows-loading" title="Result row loading">
          <SkeletonRows />
        </Group>

        <Group id="sink-states" title="State messages">
          <StateMessage kind="first-run" sampleCount={standard.length} onLoad={() => undefined} />
          <StateMessage kind="first-run" sampleCount={standard.length} failed onLoad={() => undefined} />
          <StateMessage kind="no-match" query="qzxvjkw" onClear={() => undefined} />
          <StateMessage kind="error" />
        </Group>

        <Group id="sink-header" title="Header">
          <div className="border border-border">
            <Header />
          </div>
          <div className="@container w-130 max-w-full border border-border">
            <Header />
          </div>
        </Group>

        <Group id="sink-narrow" title="Result rows in a 520px container">
          <div className="@container w-130 max-w-full border border-border">
            <Rows label="Narrow rows">
              <ResultRow item={VIDEO} now={NOW} />
              <ResultRow item={LONG_POST} now={NOW} />
            </Rows>
          </div>
        </Group>

        <Group id="sink-pickaxe" title="Pickaxe mark">
          <div className="flex flex-col gap-4">
            {VARIANTS.map((variant) => (
              <div key={variant} className="flex items-end gap-4 text-primary">
                {SIZES.map((size) => (
                  <PickaxeMark key={size} size={size} variant={variant} />
                ))}
              </div>
            ))}
          </div>
        </Group>

        <Group id="sink-p2-header" title="Header sync states">
          <div className="flex flex-col gap-4">
            <div className="border border-border" data-testid="p2-header-idle">
              <HeaderState />
            </div>
            <div className="border border-border" data-testid="p2-header-syncing">
              <HeaderState syncing />
            </div>
            <div className="border border-border" data-testid="p2-header-attention-one">
              <HeaderState attentionLabels={['Reddit']} />
            </div>
            <div className="border border-border" data-testid="p2-header-attention-many">
              <HeaderState attentionLabels={['Reddit', 'X']} />
            </div>
            <div className="@container w-130 max-w-full border border-border" data-testid="p2-header-narrow-syncing">
              <HeaderState syncing />
            </div>
            <div className="@container w-130 max-w-full border border-border" data-testid="p2-header-narrow-attention">
              <HeaderState attentionLabels={['Reddit']} />
            </div>
          </div>
        </Group>

        <Group id="sink-p2-platforms" title="Platforms sheet rows">
          <div className="flex max-w-md flex-col gap-2 rounded-lg border border-border bg-popover p-4 text-popover-foreground">
            <div className="flex flex-col gap-2">
              <Button variant="outline">
                <RefreshCw aria-hidden="true" />
                Sync all
              </Button>
              <Button variant="outline" disabled>
                <RefreshCw aria-hidden="true" />
                Sync all
              </Button>
              <p className="text-xs text-muted-foreground">Connect a platform to sync it.</p>
            </div>
            {ROW_STATES.map((state) => (
              <div key={state.label} className="flex flex-col gap-1" data-testid="p2-row-state">
                <p className="text-xs text-muted-foreground">{state.label}</p>
                <StaticPlatformRow state={state} />
              </div>
            ))}
            {OTHER_PLATFORMS.map((info) => (
              <PlatformRow
                key={info.id}
                info={info}
                row={undefined}
                count={0}
                now={NOW}
                connecting={false}
                declined={false}
                loading={false}
                checkUpdatesDisabled={false}
                onConnect={noop}
                onSyncNow={noop}
                onLogin={noop}
                onCheckUpdates={noop}
                onDisconnect={noop}
              />
            ))}
          </div>
        </Group>

        <Group id="sink-p2-overlays" title="Sheet and disconnect dialog">
          <div className="flex flex-wrap items-center gap-2">
            <Sheet>
              <SheetTrigger render={<Button variant="outline" />}>Open sheet</SheetTrigger>
              <SheetContent side="right" className="data-[side=right]:sm:max-w-md" data-testid="p2-sheet">
                <SheetHeader>
                  <SheetTitle>Platforms</SheetTitle>
                  <SheetDescription>
                    Connect the places you save things. Diggit only reads, and never changes anything.
                  </SheetDescription>
                </SheetHeader>
                <div className="flex flex-col gap-2 px-4">
                  <Button variant="outline" disabled>
                    <RefreshCw aria-hidden="true" />
                    Syncing…
                  </Button>
                </div>
                <div className="flex flex-col gap-4 overflow-y-auto px-4 pb-4">
                  <StaticPlatformRow state={ROW_STATES[4]!} />
                </div>
              </SheetContent>
            </Sheet>
            {DIALOGS.map(({ label, variant }) => (
              <Button
                key={label}
                variant="outline"
                onClick={() => {
                  setLastDialog(variant);
                  setDialog(variant);
                }}
              >
                {label}
              </Button>
            ))}
          </div>
          <DisconnectDialog
            open={dialog !== null}
            onOpenChange={(open) => {
              if (!open) setDialog(null);
            }}
            platform="reddit"
            count={(dialog ?? lastDialog).count}
            syncing={(dialog ?? lastDialog).syncing}
          />
        </Group>

        <Group id="sink-p2-rows" title="Reddit result rows">
          <Rows label="Reddit rows">
            <ResultRow item={REDDIT_POST} now={NOW} />
            <ResultRow item={REDDIT_LINK} now={NOW} />
            <ResultRow item={REDDIT_COMMENT} now={NOW} />
            <ResultRow item={REDDIT_REMOVED} now={NOW} />
            <ResultRow item={REDDIT_LONG} now={NOW} />
          </Rows>
        </Group>

        <Group id="sink-p2-states" title="First run and importing">
          <StateMessage kind="first-run" sampleCount={standard.length} onLoad={() => undefined} onConnect={() => undefined} />
          <div className="flex flex-col" data-testid="p2-importing">
            <SearchField
              value=""
              onValueChange={noop}
              onClear={noop}
              onKeyDown={noop}
              listId="sink-importing-list"
              expanded={false}
              placeholder="Importing from Reddit…"
              disabled
            />
            <StatusLine text="Importing your Reddit saves" />
            <SkeletonRows />
          </div>
          <StatusLine text="40 saved items, newest first · Still importing from Reddit" />
          <StatusLine text="3 results for “pricing” · Still importing from Reddit" />
        </Group>

        <Group id="sink-p3-rows" title="Meaning-only result rows">
          <div data-testid="p3-meaning-rows">
            <Rows label="Meaning-only rows">
              <ResultRow item={WITH_TITLE} meaningOnly now={NOW} />
              <ResultRow item={WITH_TITLE} meaningOnly selected now={NOW} />
              <ResultRow item={LONG_HANDLE} meaningOnly now={NOW} />
              <ResultRow item={REDDIT_COMMENT} meaningOnly now={NOW} />
              <ResultRow item={VIDEO} meaningOnly now={NOW} />
            </Rows>
          </div>
        </Group>

        <Group id="sink-p3-status" title="Meaning search status line">
          <StatusBlock name="browse-loading" text="40 saved items, newest first" semantic={{ kind: 'loading' }} />
          <StatusBlock
            name="building-webgpu"
            text="1,200 saved items, newest first"
            semantic={{ kind: 'building', n: 340, m: 1200, backend: 'webgpu' }}
          />
          <StatusBlock
            name="building-wasm"
            text="1,200 saved items, newest first"
            semantic={{ kind: 'building', n: 340, m: 1200, backend: 'wasm' }}
          />
          <StatusBlock
            name="building-importing"
            text="1,200 saved items, newest first · Still importing from Reddit"
            semantic={{ kind: 'building', n: 340, m: 1200, backend: 'webgpu' }}
          />
          <StatusBlock
            name="searching-building"
            text="12 results for “pricing”"
            semantic={{ kind: 'building', n: 340, m: 1200, backend: 'webgpu' }}
          />
          <StatusBlock name="nomatch-building" text="" semantic={{ kind: 'building', n: 340, m: 1200, backend: 'webgpu' }} />
          <StatusBlock name="unavailable" text="1,200 saved items, newest first" semantic={{ kind: 'unavailable', reason: 'load' }} />
          <StatusBlock
            name="ready"
            text="1,200 saved items, newest first"
            semantic={{ kind: 'ready', m: 1200, k: 0, backend: 'webgpu' }}
          />
          <StatusBlock
            name="ready-webgpu-k"
            text="1,200 saved items, newest first"
            semantic={{ kind: 'ready', m: 1196, k: 4, backend: 'webgpu' }}
          />
          <StatusBlock
            name="ready-wasm"
            text="1,200 saved items, newest first"
            semantic={{ kind: 'ready', m: 1200, k: 0, backend: 'wasm' }}
          />
          <StatusBlock
            name="ready-wasm-k"
            text="1,200 saved items, newest first"
            semantic={{ kind: 'ready', m: 1196, k: 4, backend: 'wasm' }}
          />
          <div className="flex items-center gap-2" data-testid="p3-buttons">
            <Button size="xs" variant="outline">
              Retry
            </Button>
            <Button size="icon-xs" variant="ghost" aria-label="Icon button, extra small">
              <ChevronDown aria-hidden="true" />
            </Button>
          </div>
        </Group>

        <Group id="sink-card-long" title="Sample item card with long text">
          <Card>
            <CardHeader>
              <CardTitle>Sample item</CardTitle>
              <CardDescription>A long unbroken string must wrap inside the card.</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm leading-normal wrap-anywhere">{UNBROKEN.text}</p>
              <p className="mt-2 text-sm leading-normal wrap-anywhere">{LONG_POST.text}</p>
            </CardContent>
          </Card>
        </Group>
      </main>
    </div>
  );
}

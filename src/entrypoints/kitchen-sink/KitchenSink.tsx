import { useEffect, type ReactNode } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { Header } from '@/components/header';
import { PickaxeMark, type PickaxeSize, type PickaxeVariant } from '@/components/pickaxe-mark';
import { ResultRow } from '@/components/result-row';
import { SkeletonRows, StateMessage } from '@/components/state-message';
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
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Toggle } from '@/components/ui/toggle';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { toast } from '@/components/ui/toast';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { Item } from '@/db/db';
import { generateLibrary } from '@/demo/generator';
import { buildStandardLibrary } from '@/demo/standard-library';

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

/** Every inventory component, row state, state message and pickaxe variant, for screenshots and axe. */
export default function KitchenSink() {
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

import { PickaxeMark } from '@/components/pickaxe-mark';
import { ResultRow } from '@/components/result-row';
import { Alert, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { echoQuery, formatCount } from '@/lib/format';

export type StateMessageProps =
  | {
      kind: 'first-run';
      /** How many items `Load sample library` adds (the fine print states it). */
      sampleCount: number;
      /** The last load failed: show the alert and relabel the button. */
      failed?: boolean;
      onLoad(size: 'standard' | 'large'): void;
      /** Opens the Platforms sheet; the `Connect a platform` button shows only when this is given. */
      onConnect?(): void;
    }
  | { kind: 'no-match'; query: string; onClear(): void }
  | { kind: 'error' };

const FRAME = 'py-16 px-6';
const HEADING = 'text-base font-semibold wrap-anywhere';
const BODY = 'text-sm leading-normal text-muted-foreground';

/** Five skeleton rows in the exact 128px row box, media on rows 2 and 4: the list never shows blank. */
export function SkeletonRows() {
  return (
    <div aria-busy="true">
      {Array.from({ length: 5 }, (_, index) => (
        <ResultRow key={index} loading withMedia={index === 1 || index === 3} now={0} />
      ))}
    </div>
  );
}

/** First run, seeding failure, no match and error: one wrapper over shadcn `Empty`. */
export function StateMessage(props: StateMessageProps) {
  if (props.kind === 'first-run') {
    const { failed = false, sampleCount, onLoad, onConnect } = props;
    return (
      <div className="flex flex-col gap-4">
        {failed && (
          <Alert variant="destructive" className="mx-auto mt-6 max-w-sm">
            <AlertTitle>Couldn't load the sample library. Nothing was added.</AlertTitle>
          </Alert>
        )}
        <Empty className={FRAME}>
          <EmptyHeader>
            <EmptyMedia variant="default">
              <PickaxeMark size={12} variant="strike" className="text-primary" />
            </EmptyMedia>
            <EmptyTitle role="heading" aria-level={2} className={HEADING}>
              Nothing saved here yet
            </EmptyTitle>
            <EmptyDescription className={BODY}>
              Try Diggit with a sample library of posts, threads and videos from X, Reddit, YouTube and LinkedIn, then
              search it like your own saves.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => onLoad('standard')}>
              {failed ? 'Load sample library again' : 'Load sample library'}
            </Button>
            <p className="text-xs text-muted-foreground">
              {formatCount(sampleCount)} made-up posts. Stored only on this device. Turn off Demo library to remove
              them.
            </p>
            <Button variant="ghost" onClick={() => onLoad('large')}>
              Load 10,000 items to test speed
            </Button>
            {onConnect && (
              <Button variant="outline" onClick={onConnect}>
                Connect a platform
              </Button>
            )}
          </EmptyContent>
        </Empty>
      </div>
    );
  }

  if (props.kind === 'no-match') {
    return (
      <Empty className={FRAME} role="status">
        <EmptyHeader>
          <EmptyMedia variant="default">
            <PickaxeMark size={12} variant="strike-spark" className="text-muted-foreground" />
          </EmptyMedia>
          <EmptyTitle role="heading" aria-level={2} className={HEADING}>
            Nothing matches “{echoQuery(props.query)}”
          </EmptyTitle>
          <EmptyDescription className={BODY}>
            Try fewer words, or a word you remember from the post itself rather than its title.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="ghost" onClick={props.onClear}>
            Clear search
          </Button>
        </EmptyContent>
      </Empty>
    );
  }

  return (
    <Empty className={FRAME}>
      <EmptyHeader>
        <EmptyMedia variant="default">
          <PickaxeMark size={12} className="text-muted-foreground" />
        </EmptyMedia>
        <EmptyTitle role="heading" aria-level={2} className={HEADING}>
          Search isn't available right now
        </EmptyTitle>
        <EmptyDescription className={BODY}>
          Diggit couldn't open its local library. Reload this page to try again. If it keeps happening, turn Demo
          library off and on.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={() => window.location.reload()}>Reload page</Button>
      </EmptyContent>
    </Empty>
  );
}

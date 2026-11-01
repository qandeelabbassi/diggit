import { useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { formatCount } from '@/lib/format';
import { notify } from '@/lib/notify';
import { bgMsg } from '@/messaging/protocol';

/**
 * Solid destructive fill for the confirm. The generated tinted `destructive` variant measures 3.97:1
 * (`#dc2626` on `#f7e5e5`, light) once the button is fully visible, under the 4.5:1 AA floor; the
 * solid fill with `primary-foreground` text is 4.8:1 light and above 6:1 dark. The fill is not
 * lightened on hover (a 90% alpha blend drops white text to about 4.4:1); hover is signalled with a
 * ring instead, so the contrast holds at rest and on hover. Tokens only.
 */
const DESTRUCTIVE_CONFIRM =
  'bg-destructive text-primary-foreground hover:bg-destructive hover:ring-3 hover:ring-destructive/30 dark:bg-destructive dark:hover:bg-destructive';

const plural =new Intl.PluralRules('en');

/** `1 item`, `412 items`, `1,000 items`. */
function items(n: number): string {
  return `${formatCount(n)} ${plural.select(n) === 'one' ? 'item' : 'items'}`;
}

export interface DisconnectDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Live count of Reddit's real items; the delete checkbox is omitted at 0. */
  count: number;
  /** The Reddit row is syncing right now, so the description says the sync will stop. */
  syncing: boolean;
}

/**
 * `Disconnect Reddit?` confirmation. The safe path is the visual default: `Keep Reddit connected`
 * takes initial focus, the delete box starts unticked, and the destructive confirm exists only
 * while the box is ticked. Confirming sends `sync.disconnect`; a failure closes the dialog with a
 * toast and leaves the row as it was. The dialog is max-w-lg from sm up so the destructive confirm
 * fits beside `Keep Reddit connected` (G-02-10), and the footer wraps rather than overflowing.
 */
export function DisconnectDialog({ open, onOpenChange, count, syncing }: DisconnectDialogProps) {
  const [deleteData, setDeleteData] = useState(false);
  const [running, setRunning] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);
  const canDelete = count > 0;
  const destructive = canDelete && deleteData;

  function close() {
    setDeleteData(false);
    onOpenChange(false);
  }

  async function confirm() {
    setRunning(true);
    try {
      const { deleted } = await bgMsg.sendMessage('sync.disconnect', { platform: 'reddit', deleteData: destructive });
      notify(destructive ? `Reddit disconnected and ${items(deleted)} deleted.` : 'Reddit disconnected. Your items are still here.');
    } catch {
      notify("Couldn't finish disconnecting Reddit. Try again.");
    } finally {
      setRunning(false);
      close();
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        // The dialog cannot be dismissed while the disconnect is running.
        if (running) return;
        if (next) onOpenChange(true);
        else close();
      }}
    >
      <AlertDialogContent initialFocus={keepRef} className="data-[size=default]:sm:max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>Disconnect Reddit?</AlertDialogTitle>
          <AlertDialogDescription>
            Diggit will stop syncing Reddit and give back its access to reddit.com. Nothing changes on your Reddit account.
            {syncing && ' The current sync will stop.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {canDelete && (
          <div className="flex items-center gap-2">
            <Checkbox
              id="disconnect-delete-items"
              checked={deleteData}
              disabled={running}
              onCheckedChange={(next) => setDeleteData(next)}
            />
            <Label htmlFor="disconnect-delete-items" className="text-sm">
              {`Also delete Reddit's ${items(count)} from Diggit`}
            </Label>
          </div>
        )}
        {canDelete && (
          <p aria-live="polite" className="text-xs text-muted-foreground empty:hidden">
            {deleteData
              ? "This can't be undone. Connecting again re-imports what Reddit still lists, up to your 1,000 most recent saves."
              : null}
          </p>
        )}
        <AlertDialogFooter className="sm:flex-wrap">
          <AlertDialogCancel ref={keepRef} disabled={running}>
            Keep Reddit connected
          </AlertDialogCancel>
          <AlertDialogAction
            variant={destructive ? 'destructive' : 'default'}
            className={destructive ? DESTRUCTIVE_CONFIRM : undefined}
            disabled={running}
            onClick={() => void confirm()}
          >
            {destructive ? 'Disconnect Reddit and delete items' : 'Disconnect Reddit'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

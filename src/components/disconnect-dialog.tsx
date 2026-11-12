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
import type { Platform } from '@/db/db';
import { formatCount } from '@/lib/format';
import { notify } from '@/lib/notify';
import { bgMsg } from '@/messaging/protocol';
import { PLATFORM_COPY } from '@/sync/status';

/**
 * Solid destructive fill for the confirm. The generated tinted `destructive` variant measures 3.97:1
 * (`#dc2626` on `#f7e5e5`, light) once the button is fully visible, under the 4.5:1 AA floor; the
 * solid fill with `primary-foreground` text is 4.8:1 light and above 6:1 dark. The fill is not
 * lightened on hover (a 90% alpha blend drops white text to about 4.4:1); hover is signalled with a
 * ring instead, so the contrast holds at rest and on hover. Tokens only.
 */
const DESTRUCTIVE_CONFIRM =
  'bg-destructive text-primary-foreground hover:bg-destructive hover:ring-3 hover:ring-destructive/30 dark:bg-destructive dark:hover:bg-destructive';

const plural = new Intl.PluralRules('en');

/** `1 item`, `412 items`, `1,000 items`. */
function items(n: number): string {
  return `${formatCount(n)} ${plural.select(n) === 'one' ? 'item' : 'items'}`;
}

export interface DisconnectDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** The platform being disconnected; every string and the `sync.disconnect` payload follow it. */
  platform: Platform;
  /** Live count of the platform's real items; the delete checkbox is omitted at 0. */
  count: number;
  /** The platform's row is syncing right now, so the description says the sync will stop. */
  syncing: boolean;
}

/**
 * `Disconnect {platform}?` confirmation (`Turn off LinkedIn?` for the opt-in platform). The safe
 * path is the visual default: the dismiss button takes initial focus, the delete box starts
 * unticked, and the destructive confirm exists only while the box is ticked. Confirming sends
 * `sync.disconnect`; a failure closes the dialog with a toast and leaves the row as it was. All
 * wording comes from `PLATFORM_COPY`. The dialog is max-w-lg from sm up so the destructive confirm
 * fits beside the dismiss button (G-02-10), and the footer wraps rather than overflowing.
 */
export function DisconnectDialog({ open, onOpenChange, platform, count, syncing }: DisconnectDialogProps) {
  const copy = PLATFORM_COPY[platform];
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
      const { deleted } = await bgMsg.sendMessage('sync.disconnect', { platform, deleteData: destructive });
      notify(destructive ? copy.toasts.disconnectedDeleted(items(deleted)) : copy.toasts.disconnectedKept);
    } catch {
      notify(copy.toasts.disconnectFailed);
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
          <AlertDialogTitle>{copy.disconnectDialog.title}</AlertDialogTitle>
          <AlertDialogDescription>
            {copy.disconnectDialog.description}
            {syncing && copy.disconnectDialog.syncingNote}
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
              {copy.disconnectDialog.deleteLabel(items(count))}
            </Label>
          </div>
        )}
        {canDelete && (
          <p aria-live="polite" className="text-xs text-muted-foreground empty:hidden">
            {deleteData ? copy.disconnectDialog.deleteHelper : null}
          </p>
        )}
        <AlertDialogFooter className="sm:flex-wrap">
          <AlertDialogCancel ref={keepRef} disabled={running}>
            {copy.disconnectDialog.keep}
          </AlertDialogCancel>
          <AlertDialogAction
            variant={destructive ? 'destructive' : 'default'}
            className={destructive ? DESTRUCTIVE_CONFIRM : undefined}
            disabled={running}
            onClick={() => void confirm()}
          >
            {destructive ? copy.disconnectDialog.confirmDelete : copy.disconnectDialog.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

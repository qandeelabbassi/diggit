import { RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { DisconnectDialog } from '@/components/disconnect-dialog';
import { PlatformRow } from '@/components/platform-row';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useNow, useSyncStatus } from '@/hooks/use-sync-status';
import { permissionOverride } from '@/lib/test-hooks';
import { notify } from '@/lib/notify';
import { bgMsg } from '@/messaging/protocol';
import { PLATFORMS, REDDIT_PERMISSION_ORIGIN } from '@/sync/registry';
import { getSyncState } from '@/sync/store';
import { connectFailureMessage, deriveStatus } from '@/sync/status';

const REDDIT_LOGIN_URL = 'https://www.reddit.com/login';
const UPDATE_LOCK_MS = 5_000;

export interface PlatformsSheetProps {
  open: boolean;
  onOpenChange(open: boolean): void;
}

/** The right-hand Platforms sheet: one row per platform in PLATFORMS order, plus `Sync all`. */
export function PlatformsSheet({ open, onOpenChange }: PlatformsSheetProps) {
  const { ready, row, count } = useSyncStatus('reddit');
  // Re-render once a minute while open so `Synced 5 min ago` keeps up.
  const now = useNow(open ? 60_000 : 3_600_000);
  const [connecting, setConnecting] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [updateLocked, setUpdateLocked] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const lockTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const focusListener = useRef<(() => void) | undefined>(undefined);

  function clearFocusListener() {
    if (focusListener.current) window.removeEventListener('focus', focusListener.current);
    focusListener.current = undefined;
  }

  useEffect(
    () => () => {
      clearTimeout(lockTimer.current);
      clearFocusListener();
    },
    [],
  );

  async function connect() {
    // Synchronous, before the permission prompt: the row reads `Waiting for Chrome…`.
    setConnecting(true);
    setDeclined(false);
    const startedAt = Date.now();
    try {
      // The request must be the first async call: Chrome only prompts inside the click gesture.
      // `permissionOverride` is null in production builds; e2e builds cannot click the prompt.
      const override = permissionOverride();
      const granted =
        override ?? (await browser.permissions.request({ origins: [REDDIT_PERMISSION_ORIGIN] }).catch(() => false));
      if (!granted) {
        setDeclined(true);
        return;
      }
      const result = await bgMsg.sendMessage('sync.connect', { platform: 'reddit' });
      if (result.ok) {
        notify('Reddit connected. Importing your saves.');
      } else {
        // Access was granted but the account lookup failed: say why instead of staying silent.
        const failed = (await getSyncState('reddit'))?.error;
        notify(connectFailureMessage(failed && failed.at >= startedAt ? failed.kind : undefined));
      }
    } catch {
      // The permission prompt was answered; only the hand-off to the background failed.
      notify("Diggit couldn't reach its background worker. Try again.");
    } finally {
      setConnecting(false);
    }
  }

  /** Asks the background to sync. A dropped message (worker restarting) is not worth an error. */
  function requestSync(platform: 'reddit' | 'all') {
    void bgMsg.sendMessage('sync.run', { platform }).catch(() => undefined);
  }

  function syncNow() {
    requestSync('reddit');
  }

  function login() {
    void browser.tabs.create({ url: REDDIT_LOGIN_URL });
    // One sync when the user comes back to this tab. A second click replaces the first listener,
    // and closing the sheet removes it, so a later focus never starts a surprise sync.
    clearFocusListener();
    const onFocus = () => {
      focusListener.current = undefined;
      requestSync('reddit');
    };
    focusListener.current = onFocus;
    window.addEventListener('focus', onFocus, { once: true });
  }

  async function checkUpdates() {
    setUpdateLocked(true);
    clearTimeout(lockTimer.current);
    lockTimer.current = setTimeout(() => setUpdateLocked(false), UPDATE_LOCK_MS);
    const found = await browser.runtime
      .requestUpdateCheck()
      .then((result) => result.status === 'update_available')
      .catch(() => false);
    notify(found ? 'Update found. Diggit will apply it shortly.' : "Diggit is up to date. A fix for Reddit isn't released yet.");
  }

  const status = deriveStatus(row, { now, count, connecting, declined });
  const connected = row?.connected === true;
  let syncAllDisabled = !ready || !connected || status.syncNowDisabled;
  let syncAllLabel = 'Sync all';
  if (connected && status.syncing) syncAllLabel = 'Syncing…';
  if (!ready) syncAllDisabled = true;

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        // The declined note clears when the sheet closes.
        if (!next) {
          setDeclined(false);
          clearFocusListener();
        }
        onOpenChange(next);
      }}
    >
      <SheetContent side="right" className="data-[side=right]:sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Platforms</SheetTitle>
          <SheetDescription>Connect the places you save things. Diggit only reads, and never changes anything.</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-2 px-4">
          <Button variant="outline" disabled={syncAllDisabled} onClick={() => requestSync('all')}>
            <RefreshCw aria-hidden="true" />
            {syncAllLabel}
          </Button>
          {!connected && <p className="text-xs text-muted-foreground">Connect a platform to sync it.</p>}
        </div>
        <div className="flex flex-col gap-4 overflow-y-auto px-4 pb-4" aria-live="polite">
          {PLATFORMS.map((info) => (
            <PlatformRow
              key={info.id}
              info={info}
              row={row}
              count={count}
              now={now}
              connecting={connecting}
              declined={declined}
              loading={!ready}
              checkUpdatesDisabled={updateLocked}
              onConnect={() => void connect()}
              onSyncNow={syncNow}
              onLogin={login}
              onCheckUpdates={() => void checkUpdates()}
              onDisconnect={() => setDisconnectOpen(true)}
            />
          ))}
        </div>
        <DisconnectDialog open={disconnectOpen} onOpenChange={setDisconnectOpen} count={count} syncing={status.syncing} />
      </SheetContent>
    </Sheet>
  );
}

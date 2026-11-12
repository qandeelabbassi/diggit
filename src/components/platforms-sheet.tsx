import { RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { DisconnectDialog } from '@/components/disconnect-dialog';
import { LinkedInConsentDialog } from '@/components/linkedin-consent-dialog';
import { PlatformRow } from '@/components/platform-row';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useAllDerivedStatus, useNow, useSyncStatus } from '@/hooks/use-sync-status';
import { permissionOverride } from '@/lib/test-hooks';
import { notify } from '@/lib/notify';
import { bgMsg } from '@/messaging/protocol';
import { PLATFORMS, type PlatformInfo } from '@/sync/registry';
import { getSyncState } from '@/sync/store';
import { connectFailureMessage, deriveStatus, PLATFORM_COPY } from '@/sync/status';

const UPDATE_LOCK_MS = 5_000;

export interface PlatformsSheetProps {
  open: boolean;
  onOpenChange(open: boolean): void;
}

/** Asks the background to sync. A dropped message (worker restarting) is not worth an error. */
function requestSync(platform: PlatformInfo['id'] | 'all') {
  void bgMsg.sendMessage('sync.run', { platform }).catch(() => undefined);
}

/**
 * One platform's row with its own state and handlers. Every handler reads the row's descriptor and
 * copy, so a platform going live is a descriptor change, not an edit here: Connect asks for the
 * descriptor's permission origin, Log in opens its login URL, Sync now and Try again run that
 * platform alone, and the disconnect dialog names it.
 */
function PlatformRowContainer({ info, now }: { info: PlatformInfo; now: number }) {
  const { ready, row, count } = useSyncStatus(info.id);
  const [connecting, setConnecting] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [updateLocked, setUpdateLocked] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const lockTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const focusListener = useRef<(() => void) | undefined>(undefined);

  function clearFocusListener() {
    if (focusListener.current) window.removeEventListener('focus', focusListener.current);
    focusListener.current = undefined;
  }

  // The rows only exist while the sheet is open, so closing it unmounts them: the declined note
  // clears with the state and an armed login refocus sync is removed here.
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
        override ?? (await browser.permissions.request({ origins: [info.permissionOrigin] }).catch(() => false));
      if (!granted) {
        setDeclined(true);
        return;
      }
      // An opt-in platform stores the moment its notice was accepted; the background refuses it without one.
      const result = await bgMsg.sendMessage('sync.connect', {
        platform: info.id,
        ...(info.requiresConsent ? { consentAt: Date.now() } : {}),
      });
      if (result.ok) {
        notify(PLATFORM_COPY[info.id].toasts.connected);
      } else {
        // Access was granted but the account lookup failed: say why instead of staying silent.
        const failed = (await getSyncState(info.id))?.error;
        notify(connectFailureMessage(failed && failed.at >= startedAt ? failed.kind : undefined, info.id));
      }
    } catch {
      // The permission prompt was answered; only the hand-off to the background failed.
      notify("Diggit couldn't reach its background worker. Try again.");
    } finally {
      setConnecting(false);
      // The notice closes on any outcome; a row that did not turn on gets focus back on its button.
      setConsentOpen(false);
    }
  }

  function syncNow() {
    requestSync(info.id);
  }

  function login() {
    void browser.tabs.create({ url: info.loginUrl });
    // One sync when the user comes back to this tab. A second click replaces the first listener,
    // and closing the sheet removes it, so a later focus never starts a surprise sync.
    clearFocusListener();
    const onFocus = () => {
      focusListener.current = undefined;
      requestSync(info.id);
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
    notify(
      found
        ? 'Update found. Diggit will apply it shortly.'
        : `Diggit is up to date. A fix for ${info.label} isn't released yet.`,
    );
  }

  const syncing = deriveStatus(row, { now, count, connecting, declined, platform: info.id }).syncing;

  return (
    <>
      <PlatformRow
        info={info}
        row={row}
        count={count}
        now={now}
        connecting={connecting}
        declined={declined}
        loading={!ready}
        checkUpdatesDisabled={updateLocked}
        onConnect={() => (info.requiresConsent ? setConsentOpen(true) : void connect())}
        onSyncNow={syncNow}
        onLogin={login}
        onCheckUpdates={() => void checkUpdates()}
        onDisconnect={() => setDisconnectOpen(true)}
      />
      {info.requiresConsent && (
        <LinkedInConsentDialog
          open={consentOpen}
          onOpenChange={setConsentOpen}
          waiting={connecting}
          onConfirm={() => void connect()}
        />
      )}
      <DisconnectDialog
        open={disconnectOpen}
        onOpenChange={setDisconnectOpen}
        platform={info.id}
        count={count}
        syncing={syncing}
      />
    </>
  );
}

/**
 * The sheet's content. It mounts only while the sheet is open, so the live queries and the
 * minute timer run only then. `Sync all` is the one control that spans platforms.
 */
function PlatformsSheetBody() {
  // Re-render once a minute while open so `Synced 5 min ago` keeps up.
  const now = useNow(60_000);
  const { ready, entries } = useAllDerivedStatus();

  const connected = entries.filter((entry) => entry.info.available && entry.row?.connected === true);
  // Sync all leaves out descriptors with autoSync false (LinkedIn): its own Sync now runs it.
  const eligible = connected.filter((entry) => entry.info.autoSync);
  // A paused platform counts as runnable: Sync all resumes it.
  const runnable = eligible.filter(
    (entry) => !entry.status.syncing && !(entry.row?.backoff !== undefined && entry.row.backoff.until > now),
  );
  const syncAllDisabled = !ready || runnable.length === 0;
  const syncAllLabel = eligible.length > 0 && eligible.every((entry) => entry.status.syncing) ? 'Syncing…' : 'Sync all';
  const skipNotes = connected
    .filter((entry) => !entry.info.autoSync)
    .map((entry) => PLATFORM_COPY[entry.info.id].syncAllNote)
    .filter((note): note is string => note !== undefined);

  return (
    <>
      <SheetHeader>
        <SheetTitle>Platforms</SheetTitle>
        <SheetDescription>Connect the places you save things. Diggit only reads, and never changes anything.</SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-2 px-4">
        <Button variant="outline" disabled={syncAllDisabled} onClick={() => requestSync('all')}>
          <RefreshCw aria-hidden="true" />
          {syncAllLabel}
        </Button>
        {connected.length === 0 && <p className="text-xs text-muted-foreground">Connect a platform to sync it.</p>}
        {skipNotes.map((note) => (
          <p key={note} className="text-xs text-muted-foreground">
            {note}
          </p>
        ))}
      </div>
      <div className="flex flex-col gap-4 overflow-y-auto px-4 pb-4" aria-live="polite">
        {PLATFORMS.map((info) => (
          <PlatformRowContainer key={info.id} info={info} now={now} />
        ))}
      </div>
    </>
  );
}

/** The right-hand Platforms sheet: one row per platform in PLATFORMS order, plus `Sync all`. */
export function PlatformsSheet({ open, onOpenChange }: PlatformsSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="data-[side=right]:sm:max-w-md">
        <PlatformsSheetBody />
      </SheetContent>
    </Sheet>
  );
}

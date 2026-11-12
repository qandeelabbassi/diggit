import { TriangleAlert } from 'lucide-react';
import { PickaxeMark } from '@/components/pickaxe-mark';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { SyncStateRow } from '@/db/db';
import type { PlatformInfo } from '@/sync/registry';
import { ALERT_KINDS, deriveStatus, LIST_LABELS, type StatusAction } from '@/sync/status';

export interface PlatformRowProps {
  info: PlatformInfo;
  /** Persisted sync state; undefined when never connected or still loading. */
  row: SyncStateRow | undefined;
  /** Live Dexie count of the platform's real items. */
  count: number;
  now: number;
  /** The Chrome permission prompt is open. */
  connecting: boolean;
  /** The last permission request was declined. */
  declined: boolean;
  /** Dexie has not answered yet: every control stays disabled. */
  loading: boolean;
  /** `Check for updates` is disabled for a few seconds after a click. */
  checkUpdatesDisabled: boolean;
  onConnect(): void;
  onSyncNow(): void;
  onLogin(): void;
  onCheckUpdates(): void;
  /** Opens the disconnect dialog; nothing changes until its confirm button. */
  onDisconnect(): void;
}

/**
 * One platform in the Platforms sheet. All wording comes from `deriveStatus`; this component only
 * lays it out. Platforms without a connector yet show a `Coming soon` badge and nothing else.
 */
export function PlatformRow({
  info,
  row,
  count,
  now,
  connecting,
  declined,
  loading,
  checkUpdatesDisabled,
  onConnect,
  onSyncNow,
  onLogin,
  onCheckUpdates,
  onDisconnect,
}: PlatformRowProps) {
  if (!info.available) {
    return (
      <Item variant="outline" data-testid={`platform-${info.id}`}>
        <ItemContent>
          <ItemTitle>{info.label}</ItemTitle>
        </ItemContent>
        <ItemActions>
          <Badge variant="outline">Coming soon</Badge>
        </ItemActions>
      </Item>
    );
  }

  const status = deriveStatus(row, { now, count, connecting, declined, platform: info.id });
  const showAlert = ALERT_KINDS.includes(status.kind);
  // The first Meta line of a platform with lists (YouTube): only the lists actually seen, in the order seen.
  // Absent until a page has been committed, and before any state note so the row shows at most three Meta lines.
  const lists =
    row?.lists && row.lists.length > 0
      ? `Lists: ${row.lists.map((key) => LIST_LABELS[key] ?? key).join(', ')}`
      : undefined;
  const sentence = (
    <span className="inline-flex items-start gap-2">
      {showAlert && <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />}
      {status.syncing && <PickaxeMark size={4} variant="loop" className="mt-0.5 shrink-0 text-primary" />}
      <span>{status.sentence}</span>
    </span>
  );

  function button(action: StatusAction) {
    const variant = status.primary === action ? 'default' : 'outline';
    switch (action) {
      case 'connect':
        return (
          <Button
            key={action}
            variant={variant}
            // A label that names no platform (LinkedIn `Turn on…`) carries it in the accessible name.
            {...(status.connectAriaLabel ? { 'aria-label': status.connectAriaLabel } : {})}
            disabled={loading || status.connectDisabled}
            onClick={onConnect}
          >
            {status.connectLabel}
          </Button>
        );
      case 'login':
        return (
          <Button key={action} variant={variant} onClick={onLogin}>
            {status.loginLabel}
          </Button>
        );
      case 'checkUpdates':
        return (
          <Button key={action} variant={variant} disabled={checkUpdatesDisabled} onClick={onCheckUpdates}>
            Check for updates
          </Button>
        );
      case 'syncNow':
        return (
          <Button
            key={action}
            variant={variant}
            // The accessible name starts with the visible label (WCAG 2.5.3) and names the platform so rows stay distinct.
            aria-label={`${status.syncNowLabel} for ${info.label}`}
            disabled={loading || status.syncNowDisabled}
            onClick={onSyncNow}
          >
            {status.syncNowLabel}
          </Button>
        );
      case 'disconnect':
        return (
          <Button key={action} variant="ghost" disabled={loading} onClick={onDisconnect}>
            {status.disconnectLabel}
          </Button>
        );
    }
  }

  return (
    <Item variant="outline" className="flex-col items-stretch" data-testid={`platform-${info.id}`}>
      <ItemContent>
        <ItemTitle>
          {info.label}
          {status.account && <span className="text-xs font-normal text-muted-foreground">{status.account}</span>}
        </ItemTitle>
        <ItemDescription className="line-clamp-none">
          {status.kind === 'synced' && row?.lastSyncedAt !== undefined ? (
            <Tooltip>
              <TooltipTrigger render={<span />}>{sentence}</TooltipTrigger>
              <TooltipContent>{new Date(row.lastSyncedAt).toLocaleString()}</TooltipContent>
            </Tooltip>
          ) : (
            sentence
          )}
        </ItemDescription>
        {lists && <p className="text-xs text-muted-foreground">{lists}</p>}
        {status.finePrint && <p className="text-xs text-muted-foreground">{status.finePrint}</p>}
        {status.windowNote && <p className="text-xs text-muted-foreground">{status.windowNote}</p>}
      </ItemContent>
      <ItemActions className="flex-wrap">{status.actions.map(button)}</ItemActions>
    </Item>
  );
}

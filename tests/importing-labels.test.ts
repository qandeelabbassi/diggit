import { describe, expect, it } from 'vitest';
import { importingLabels, type PlatformStatusEntry } from '@/hooks/use-sync-status';

interface Fields {
  label: string;
  syncing?: boolean;
  connected?: boolean;
  firstImportDone?: boolean;
  partialImport?: boolean;
  noRow?: boolean;
}

/** Only the fields the importing rule reads. */
function entry({ label, syncing = true, connected = true, firstImportDone = false, partialImport = false, noRow = false }: Fields) {
  return {
    info: { label },
    row: noRow ? undefined : { connected, firstImportDone, partialImport },
    status: { syncing },
  } as unknown as PlatformStatusEntry;
}

describe('importingLabels (the one importing rule of the full page and the palette)', () => {
  it('lists a connected platform that is syncing its first import', () => {
    expect(importingLabels([entry({ label: 'Reddit' })])).toEqual(['Reddit']);
  });

  it('keeps the order of the entries and skips the others', () => {
    expect(importingLabels([entry({ label: 'X', syncing: false }), entry({ label: 'Reddit' }), entry({ label: 'YouTube' })])).toEqual([
      'Reddit',
      'YouTube',
    ]);
  });

  it('skips a platform that is not syncing, not connected, or has no row', () => {
    expect(importingLabels([entry({ label: 'Reddit', syncing: false })])).toEqual([]);
    expect(importingLabels([entry({ label: 'Reddit', connected: false })])).toEqual([]);
    expect(importingLabels([entry({ label: 'Reddit', noRow: true })])).toEqual([]);
  });

  it('skips a platform whose first import is done, and a permanently partial import', () => {
    expect(importingLabels([entry({ label: 'Reddit', firstImportDone: true })])).toEqual([]);
    expect(importingLabels([entry({ label: 'Reddit', partialImport: true })])).toEqual([]);
  });
});

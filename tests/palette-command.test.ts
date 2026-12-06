import { describe, expect, it } from 'vitest';
import { handlePaletteCommand, type HostResult, type PaletteCommandDeps } from '@/palette/command';

/** In-memory deps that record every call: the handler takes everything through them, so no browser is needed. */
function fakeDeps(options: {
  activeTab?: number;
  inject?: (tabId: number) => Promise<HostResult | undefined>;
  warm?: () => void;
}) {
  const calls = { inject: [] as number[], noOverlay: [] as (number | undefined)[], warm: 0, activeTabId: 0 };
  const deps: PaletteCommandDeps = {
    activeTabId: async () => {
      calls.activeTabId += 1;
      return options.activeTab;
    },
    inject: async (tabId) => {
      calls.inject.push(tabId);
      return options.inject ? options.inject(tabId) : 'opened';
    },
    warm: () => {
      calls.warm += 1;
      options.warm?.();
    },
    noOverlay: async (tabId) => {
      calls.noOverlay.push(tabId);
    },
  };
  return { deps, calls };
}

describe('handlePaletteCommand', () => {
  it.each(['opened', 'closed'] as const)('returns %s as the host script reports it and never takes the no-overlay path', async (result) => {
    const { deps, calls } = fakeDeps({ inject: async () => result });
    expect(await handlePaletteCommand({ id: 7 }, deps)).toBe(result);
    expect(calls.inject).toEqual([7]);
    expect(calls.noOverlay).toEqual([]);
  });

  it('takes the no-overlay path once for an unsupported page (D-09)', async () => {
    const { deps, calls } = fakeDeps({ inject: async () => 'unsupported' });
    expect(await handlePaletteCommand({ id: 7 }, deps)).toBe('fallback');
    expect(calls.noOverlay).toEqual([7]);
  });

  it('takes the no-overlay path when the host script returns no result', async () => {
    const { deps, calls } = fakeDeps({ inject: async () => undefined });
    expect(await handlePaletteCommand({ id: 7 }, deps)).toBe('fallback');
    expect(calls.noOverlay).toEqual([7]);
  });

  it.each([
    'Cannot access a chrome:// URL',
    'The extensions gallery cannot be scripted.',
    'Cannot access contents of url "about:blank". Extension manifest must request permission to access this host.',
    'some wording this version of Chrome has not used before',
  ])('falls back on an injection rejected with "%s"', async (message) => {
    const { deps, calls } = fakeDeps({
      inject: async () => {
        throw new Error(message);
      },
    });
    expect(await handlePaletteCommand({ id: 3 }, deps)).toBe('fallback');
    expect(calls.noOverlay).toEqual([3]);
  });

  it('never injects when there is no tab id from the command or the active tab', async () => {
    const { deps, calls } = fakeDeps({ activeTab: undefined });
    expect(await handlePaletteCommand(undefined, deps)).toBe('fallback');
    expect(calls.inject).toEqual([]);
    expect(calls.noOverlay).toEqual([undefined]);
  });

  it("prefers the command's own tab over the active tab", async () => {
    const { deps, calls } = fakeDeps({ activeTab: 99 });
    await handlePaletteCommand({ id: 5 }, deps);
    expect(calls.inject).toEqual([5]);
    expect(calls.activeTabId).toBe(0);
  });

  it('uses the active tab when the command carries none', async () => {
    const { deps, calls } = fakeDeps({ activeTab: 42 });
    expect(await handlePaletteCommand({}, deps)).toBe('opened');
    expect(calls.inject).toEqual([42]);
  });

  it('warms the search backend, and a throwing warm-up never stops the injection', async () => {
    const { deps, calls } = fakeDeps({
      warm: () => {
        throw new Error('offscreen unavailable');
      },
    });
    expect(await handlePaletteCommand({ id: 1 }, deps)).toBe('opened');
    expect(calls.warm).toBe(1);
    expect(calls.inject).toEqual([1]);
  });
});

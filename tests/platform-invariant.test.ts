import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/db';
import { PLATFORMS } from '@/sync/registry';
import { chooseCaptureMode, connectorFactories } from '@/sync/runtime';
import { PLATFORM_COPY } from '@/sync/status';

/**
 * SYNC-08, checked mechanically: a platform is available only when every part of it exists. The descriptor
 * in PLATFORMS is the primary source (04-01 assumption-delta decision), so each part is looked up from it:
 * the connector factory, the status copy, the path allow-list and the manifest's optional host.
 *
 * The manifest is read as text rather than imported: wxt.config.ts is a build file that pulls in the WXT
 * toolchain, and the `optional_host_permissions` list is a plain array of string literals.
 */
const WXT_CONFIG = readFileSync(new URL('../wxt.config.ts', import.meta.url), 'utf8');

/** The string literals inside the `optional_host_permissions: [ ... ]` array (comments are skipped). */
function optionalHostPermissions(config: string): string[] {
  const start = config.indexOf('optional_host_permissions');
  expect(start, 'wxt.config.ts declares optional_host_permissions').toBeGreaterThanOrEqual(0);
  const open = config.indexOf('[', start);
  const close = config.indexOf(']', open);
  const body = config
    .slice(open + 1, close)
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');
  return [...body.matchAll(/'([^']+)'/g)].map((match) => match[1]!);
}

const AVAILABLE = PLATFORMS.filter((info) => info.available);
const CAPTURE = PLATFORMS.filter((info) => info.transport === 'capture');

describe('SYNC-08: every available platform is a complete connector', () => {
  const hosts = optionalHostPermissions(WXT_CONFIG);

  it('reads a non-empty optional host list from wxt.config.ts', () => {
    expect(hosts.length).toBeGreaterThan(0);
    for (const host of hosts) expect(host).toMatch(/^https:\/\/[^/]+\/\*$/);
  });

  it('there is at least one available platform and the ids are unique', () => {
    expect(AVAILABLE.length).toBeGreaterThan(0);
    expect(new Set(PLATFORMS.map((info) => info.id)).size).toBe(PLATFORMS.length);
  });

  describe.each(AVAILABLE.map((info) => [info.id, info] as const))('%s', (id, info) => {
    it('has a connector factory', () => {
      expect(connectorFactories[id], `no connector factory for ${id}`).toBeTypeOf('function');
    });

    it('has status copy', () => {
      const copy = PLATFORM_COPY[id];
      expect(copy, `no PLATFORM_COPY entry for ${id}`).toBeDefined();
      expect(Object.keys(copy).length).toBeGreaterThan(0);
    });

    it('has a non-empty path allow-list', () => {
      expect(info.paths.length).toBeGreaterThan(0);
      for (const path of info.paths) expect(path).toBeInstanceOf(RegExp);
    });

    it('asks for host access the manifest lists as optional', () => {
      expect(hosts, `${info.permissionOrigin} is missing from optional_host_permissions`).toContain(info.permissionOrigin);
    });

    it('has a label, an API origin on the permission host and a login URL', () => {
      expect(info.label.length).toBeGreaterThan(0);
      expect(info.permissionOrigin.startsWith(`${info.apiOrigin}/`)).toBe(true);
      expect(info.loginUrl).toMatch(/^https:\/\//);
    });
  });

  it('no manifest host is left without a platform', () => {
    const origins = PLATFORMS.map((info) => info.permissionOrigin);
    for (const host of hosts) expect(origins, `${host} has no platform descriptor`).toContain(host);
  });
});

describe('capture platforms never open a window by themselves', () => {
  beforeEach(async () => {
    await db.open();
    await db.syncState.clear();
  });

  it('there is at least one capture platform', () => {
    expect(CAPTURE.length).toBeGreaterThan(0);
  });

  it.each(CAPTURE.map((info) => [info.id, info] as const))(
    '%s is manual-only or reads the first response on an automatic run',
    async (id, info) => {
      if (!info.autoSync) return;
      // An automatic run with no session of its own is the first-response tier: an inactive tab, no window.
      expect(await chooseCaptureMode(id, false)).toBe('first-response');
    },
  );

  it('LinkedIn needs consent and is manual-only', () => {
    const linkedin = PLATFORMS.find((info) => info.id === 'linkedin');
    expect(linkedin?.requiresConsent).toBe(true);
    expect(linkedin?.autoSync).toBe(false);
  });
});

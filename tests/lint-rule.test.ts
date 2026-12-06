import { describe, expect, it } from 'vitest';
import { ESLint } from 'eslint';

// SET-04 proof: off-system styling must fail lint. The fixtures live as strings in this
// file (never as .tsx files) so `pnpm lint` stays green on the repo itself.

const eslint = new ESLint({ cwd: process.cwd() });

async function lint(source: string, filePath: string) {
  const [result] = await eslint.lintText(source, { filePath });
  return result?.messages ?? [];
}

const count = (messages: { ruleId: string | null }[], ruleId: string) =>
  messages.filter((m) => m.ruleId === ruleId).length;

const BAD = `
import { cn } from '@/lib/utils';
export function Bad() {
  return (
    <div
      style={{ width: 10 }}
      className={cn('w-[317px] bg-[#123456] text-red-500 font-bold bg-white space-y-2')}
    >
      {'#fff'}
    </div>
  );
}
`;

const COMPLIANT = `
import { cn } from '@/lib/utils';
export function Ok({ on }: { on: boolean }) {
  return (
    <div
      className={cn(
        'flex items-center gap-2 text-sm bg-highlight size-5.5 data-[state=on]:bg-muted [&_svg]:size-4',
        on && 'text-muted-foreground',
      )}
    />
  );
}
`;

const NO_CLASSNAME = `
export function Plain() {
  return <div />;
}
`;

// The first lint() call cold-starts ESLint with type-aware config, which can exceed
// Vitest's 5 s default when the full suite runs in parallel.
describe('SET-04 lint gate', { timeout: 30_000 }, () => {
  it('flags off-system styling in app code', async () => {
    const messages = await lint(BAD, 'src/components/fixture.tsx');
    expect(count(messages, 'better-tailwindcss/no-restricted-classes')).toBeGreaterThanOrEqual(5);
    expect(count(messages, 'no-restricted-syntax')).toBeGreaterThanOrEqual(2);
  });

  it('allows arbitrary values inside shadcn-owned components/ui but still bans raw palette colours', async () => {
    const arbitrary = await lint(
      `export const A = () => <div className="w-[317px]" />;`,
      'src/components/ui/fixture.tsx',
    );
    expect(count(arbitrary, 'better-tailwindcss/no-restricted-classes')).toBe(0);

    const palette = await lint(
      `export const A = () => <div className="text-red-500" />;`,
      'src/components/ui/fixture.tsx',
    );
    expect(count(palette, 'better-tailwindcss/no-restricted-classes')).toBeGreaterThanOrEqual(1);
  });

  describe('overlay black/white exemption (CONTEXT UI Lint Decision, 2026-11-01)', () => {
    const scrim = `export const A = () => <div className="bg-black/10" />;`;

    it('passes bg-black/10 in exactly the generated sheet, alert-dialog and dialog', async () => {
      for (const file of [
        'src/components/ui/sheet.tsx',
        'src/components/ui/alert-dialog.tsx',
        'src/components/ui/dialog.tsx',
      ]) {
        expect(count(await lint(scrim, file), 'better-tailwindcss/no-restricted-classes')).toBe(0);
      }
    });

    it('still fails bg-black/10 in app code and in other generated primitives', async () => {
      for (const file of ['src/components/platform-row.tsx', 'src/components/ui/card.tsx']) {
        expect(count(await lint(scrim, file), 'better-tailwindcss/no-restricted-classes')).toBeGreaterThanOrEqual(1);
      }
    });

    it('keeps the other colour rules in the exempt files', async () => {
      const palette = await lint(
        `export const A = () => <div className="bg-red-500" />;`,
        'src/components/ui/sheet.tsx',
      );
      expect(count(palette, 'better-tailwindcss/no-restricted-classes')).toBeGreaterThanOrEqual(1);
    });
  });

  it('passes a compliant component using only tokens, scale values and variants', async () => {
    const messages = await lint(COMPLIANT, 'src/components/fixture.tsx');
    expect(messages).toEqual([]);
  });

  it('passes a component with no className at all (rules never require classes)', async () => {
    const messages = await lint(NO_CLASSNAME, 'src/components/fixture.tsx');
    expect(messages).toEqual([]);
  });
});

// SYNC-07 (lint layer): a connector can only read, and only the two transports touch the network.
describe('SYNC-07 read-only boundary', () => {
  const ruleCount = (messages: { ruleId: string | null }[], ruleId: string) =>
    messages.filter((m) => m.ruleId === ruleId).length;
  const connectorFile = 'src/connectors/reddit/x.ts';

  describe('connector imports', () => {
    it.each([
      ["import { db } from '@/db/db';", 'the database'],
      ["import Dexie from 'dexie';", 'dexie'],
      ["import { commitPage } from '@/sync/store';", 'the sync store'],
      ["import { createXConnector } from '../x/index';", 'another connector by relative path'],
      ["import { createXConnector } from '@/connectors/x/index';", 'another connector by alias'],
    ])('errors on %s (%s)', async (source) => {
      const messages = await lint(`${source}\nexport const a = 1;\n`, connectorFile);
      expect(ruleCount(messages, 'no-restricted-imports')).toBeGreaterThanOrEqual(1);
    });

    it("passes the shared contract and the connector's own files", async () => {
      const source = [
        "import type { Connector } from '@/connectors/types';",
        "import { classify } from './classify';",
        'export type A = Connector;',
        'export const b = classify;',
        '',
      ].join('\n');
      expect(ruleCount(await lint(source, connectorFile), 'no-restricted-imports')).toBe(0);
    });
  });

  describe('connector globals', () => {
    it.each(['fetch', 'browser', 'chrome', 'XMLHttpRequest', 'WebSocket'])('errors on the %s global', async (name) => {
      const messages = await lint(`export const go = () => ${name};\n`, connectorFile);
      expect(ruleCount(messages, 'no-restricted-globals')).toBeGreaterThanOrEqual(1);
    });
  });

  describe('fetch anywhere in src', () => {
    const call = 'export const go = () => fetch("https://example.invalid", { method: "POST" });\n';

    it('errors in app code', async () => {
      const messages = await lint(call, 'src/components/x.tsx');
      expect(ruleCount(messages, 'no-restricted-globals')).toBeGreaterThanOrEqual(1);
    });

    it('errors for XMLHttpRequest in app code', async () => {
      const messages = await lint('export const x = new XMLHttpRequest();\n', 'src/lib/x.ts');
      expect(ruleCount(messages, 'no-restricted-globals')).toBeGreaterThanOrEqual(1);
    });

    it.each(['src/sync/transport-fetch.ts', 'src/sync/transport-tab.ts'])('passes in %s', async (file) => {
      expect(ruleCount(await lint(call, file), 'no-restricted-globals')).toBe(0);
    });

    it('errors in the engine and the other sync files', async () => {
      expect(ruleCount(await lint(call, 'src/sync/engine.ts'), 'no-restricted-globals')).toBeGreaterThanOrEqual(1);
    });
  });
});

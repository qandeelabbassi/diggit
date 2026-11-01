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

describe('SET-04 lint gate', () => {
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

    it('passes bg-black/10 in exactly the generated sheet and alert-dialog', async () => {
      for (const file of ['src/components/ui/sheet.tsx', 'src/components/ui/alert-dialog.tsx']) {
        expect(count(await lint(scrim, file), 'better-tailwindcss/no-restricted-classes')).toBe(0);
      }
    });

    it('still fails bg-black/10 in app code and in other generated primitives', async () => {
      for (const file of ['src/components/platform-row.tsx', 'src/components/ui/dialog.tsx']) {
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

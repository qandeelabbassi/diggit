import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

/**
 * SC5, checked mechanically: adding a platform never touches Reddit. The base commit is never written
 * in this file. Phase verify commands pass it explicitly (`DIGGIT_PHASE_BASE=<sha> pnpm exec vitest run
 * tests/reddit-untouched.test.ts`); without it the case is skipped, so later phases and shallow CI
 * clones never depend on a planning SHA. An explicit but unknown base fails loudly instead of passing.
 */
const BASE = process.env.DIGGIT_PHASE_BASE;
const ROOT = process.cwd();
const REDDIT_PATHS = [
  'src/connectors/reddit',
  'tests/reddit-connector.test.ts',
  'tests/sanitize-fixture.test.ts',
  'tests/transport-fallback.test.ts',
];

function git(args: string[]): string {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
}

describe('SC5: Reddit is untouched', () => {
  it.skipIf(!BASE)('no file under src/connectors/reddit or Reddit\'s connector tests changed since the phase base', () => {
    try {
      git(['cat-file', '-e', `${BASE}^{commit}`]);
    } catch {
      throw new Error(`DIGGIT_PHASE_BASE=${BASE} is not a commit in this repository, so SC5 cannot be checked`);
    }
    // Base against the working tree, so uncommitted edits fail too.
    expect(git(['diff', '--name-only', BASE!, '--', ...REDDIT_PATHS]).trim()).toBe('');
    // New untracked files under those paths are not in a diff against the base.
    expect(git(['status', '--porcelain', '--', ...REDDIT_PATHS]).trim()).toBe('');
  });
});

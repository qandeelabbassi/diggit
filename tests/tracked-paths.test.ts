import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

// Personal data and large assets must never be committed (T-03-14): the user's exported library and queries live
// in eval/local, the candidate models in eval/models, the shipped model and ORT runtime in public/models and
// public/ort, and spike recordings in spikes. `pnpm check` runs this file, so a tracked path fails the gate.
const PRIVATE_DIRS = ['eval/local', 'eval/models', 'public/models', 'public/ort', 'spikes', 'spike/raw'];
const ROOT = process.cwd();

function git(args: string[]): string {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
}

describe('personal-data paths stay out of git', () => {
  it('tracks no file under eval/local, eval/models, public/models, public/ort or spikes', () => {
    const tracked = git(['ls-files', '--', ...PRIVATE_DIRS])
      .split('\n')
      .filter(Boolean);
    expect(tracked).toEqual([]);
  });

  it.each(PRIVATE_DIRS)('git ignores %s', (dir) => {
    // check-ignore exits 0 and prints the path when ignored, exits 1 (execFileSync throws) when not.
    // A probe file inside the directory is used because the directory itself may not exist.
    const probe = `${dir}/diggit-ignore-probe.json`;
    expect(git(['check-ignore', probe]).trim()).toBe(probe);
  });
});

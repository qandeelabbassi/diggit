import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

// `pnpm eval`: model-quality and smoke runs in Node. Never part of `pnpm check` (D-04): they need the
// gitignored eval/models files and, later, the user's local library.
export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    environment: 'node',
    // The eval prints its result lines (per-model cosine, latency); show them.
    silent: false,
    reporters: ['verbose'],
    include: ['eval/**/*.eval.ts'],
    testTimeout: 3_600_000,
    hookTimeout: 3_600_000,
  },
});

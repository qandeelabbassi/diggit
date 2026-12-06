import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tailwind from 'eslint-plugin-better-tailwindcss';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

// SET-04: shadcn/ui is the only component and token system; off-system styling fails lint.
const PALETTE =
  '(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)';

const paletteRule = {
  pattern: `(^|:)(bg|text|border|ring|fill|stroke|from|via|to|outline|divide|decoration|shadow)-${PALETTE}-\\d{2,3}`,
  message: 'Raw palette colour. Use a token.',
};

const blackWhiteRule = {
  pattern: '(^|:)(bg-black|bg-white|text-black|text-white)(\\/\\d+)?$',
  message: 'Raw black/white. Use a token.',
};

const colorRules = [
  paletteRule,
  blackWhiteRule,
  {
    pattern: '(^|:)font-(thin|extralight|light|bold|extrabold|black)$',
    message: 'Only weights 400 and 600.',
  },
];

// Applies to app code only (D-15): shadcn's generated components/ui contain arbitrary values of their own.
const appOnlyRules = [
  {
    pattern: '\\[([^\\[\\]]*?)\\](?!:)',
    message: 'Arbitrary value. Use a scale token or a @theme/@utility entry in style.css.',
  },
  {
    pattern: '(^|:)space-[xy]-',
    message: 'Use flex with gap-*, not space-x/y-* (shadcn rule).',
  },
];

const networkGlobals = (names) =>
  names.map((name) => ({
    name,
    message: `${name} is not allowed here (SYNC-07). Network access goes through the Transport in src/sync/transport-*.ts.`,
  }));

export default defineConfig(
  {
    ignores: [
      '.output/**',
      '.wxt/**',
      'node_modules/**',
      'playwright-report/**',
      'test-results/**',
      // Fetched, gitignored third-party runtime and model files (scripts/copy-ort.mjs, fetch-models.mjs).
      'public/ort/**',
      'public/models/**',
      // Local, gitignored spike scripts (see .gitignore); not product code.
      'spikes/**',
      'eval/models/**',
      'eval/local/**',
      // Planning artifacts, agent tooling and sketch sources are not product code.
      '.planning/**',
      '.claude/**',
      '.agents/**',
      '.gsd/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'better-tailwindcss': tailwind, 'react-hooks': reactHooks },
    settings: { 'better-tailwindcss': { entryPoint: 'src/assets/style.css' } },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'better-tailwindcss/no-conflicting-classes': 'error',
      'better-tailwindcss/no-unknown-classes': 'error',
      'better-tailwindcss/no-restricted-classes': ['error', { restrict: [...colorRules, ...appOnlyRules] }],
    },
  },
  {
    // SYNC-07: nothing in src talks to a network except the three transports. Two are GET-only by
    // construction; transport-youtube.ts also holds the one allow-listed continuation POST. A write path to a platform has to get past this rule, the transport tests and
    // the fake server's request-log assertion.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/sync/transport-fetch.ts', 'src/sync/transport-tab.ts', 'src/sync/transport-youtube.ts'],
    rules: {
      'no-restricted-globals': ['error', ...networkGlobals(['fetch', 'XMLHttpRequest'])],
    },
  },
  {
    // SYNC-07: a connector is a pure parser over an injected transport. It cannot reach the
    // database, the sync engine, another connector, or any network or extension API directly.
    files: ['src/connectors/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/db', '@/db/**', 'dexie', 'dexie/**', '@/sync', '@/sync/**'],
              message: 'Connectors are read-only parsers: no database or sync imports. Use the injected Transport.',
            },
            {
              group: ['@/connectors/**', '!@/connectors/types', '../**'],
              message: 'A connector may import only @/connectors/types and its own files.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...networkGlobals(['fetch', 'XMLHttpRequest', 'WebSocket', 'browser', 'chrome']),
      ],
    },
  },
  {
    // Classic browser scripts shipped as-is from public/.
    files: ['public/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        document: 'readonly',
        // The palette host script (public/palette-host.js) reads chrome.runtime.getURL and listens for its close message.
        chrome: 'readonly',
        location: 'readonly',
        localStorage: 'readonly',
        matchMedia: 'readonly',
        // The capture hooks (public/capture) wrap the page's own request functions; they never call the network themselves.
        window: 'readonly',
        XMLHttpRequest: 'readonly',
        fetch: 'readonly',
        Symbol: 'readonly',
      },
    },
  },
  {
    files: ['src/components/ui/**/*.tsx'],
    rules: {
      'better-tailwindcss/no-restricted-classes': ['error', { restrict: colorRules }],
    },
  },
  {
    // CONTEXT UI Lint Decision (user, 2026-11-01): the generated sheet, alert-dialog and dialog carry
    // `bg-black/10` on their scrims and are never hand-edited. Exempt exactly these three files from
    // the black/white rule only; every other colour rule still applies, and app code keeps the lot.
    files: ['src/components/ui/sheet.tsx', 'src/components/ui/alert-dialog.tsx', 'src/components/ui/dialog.tsx'],
    rules: {
      'better-tailwindcss/no-restricted-classes': [
        'error',
        { restrict: colorRules.filter((rule) => rule !== blackWhiteRule) },
      ],
    },
  },
  {
    files: ['src/**/*.tsx'],
    ignores: [
      'src/components/result-list.tsx',
      // shadcn-generated, never hand-edited: toggle-group passes its `--gap` CSS custom property
      // through a style prop (`style={{ "--gap": spacing }}`).
      'src/components/ui/toggle-group.tsx',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='style']",
          message: 'No inline style prop (only result-list.tsx, for virtualizer offsets).',
        },
        {
          selector: 'Literal[value=/#[0-9a-fA-F]{3,8}\\b|\\b(rgb|rgba|hsl|hsla|oklch)\\(/]',
          message: 'No colour literals in TSX. Use a token.',
        },
      ],
    },
  },
);

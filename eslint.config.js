import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tailwind from 'eslint-plugin-better-tailwindcss';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

// SET-04: shadcn/ui is the only component and token system; off-system styling fails lint.
const PALETTE =
  '(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)';

const colorRules = [
  {
    pattern: `(^|:)(bg|text|border|ring|fill|stroke|from|via|to|outline|divide|decoration|shadow)-${PALETTE}-\\d{2,3}`,
    message: 'Raw palette colour. Use a token.',
  },
  {
    pattern: '(^|:)(bg-black|bg-white|text-black|text-white)(\\/\\d+)?$',
    message: 'Raw black/white. Use a token.',
  },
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

export default defineConfig(
  {
    ignores: [
      '.output/**',
      '.wxt/**',
      'node_modules/**',
      'playwright-report/**',
      'test-results/**',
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
    // Classic browser scripts shipped as-is from public/.
    files: ['public/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { document: 'readonly', localStorage: 'readonly', matchMedia: 'readonly' },
    },
  },
  {
    files: ['src/components/ui/**/*.tsx'],
    rules: {
      'better-tailwindcss/no-restricted-classes': ['error', { restrict: colorRules }],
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

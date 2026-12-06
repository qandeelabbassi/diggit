import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { applyTheme, resolveDark, type Theme, type ThemeRoot } from '@/hooks/use-theme';

/**
 * G-6-7, the code-side halves of the fix in plain Node (no browser, so they run on every platform): the pure
 * applyTheme for the full page and for the overlay frame, and public/theme-init-palette.js run in a vm context. The
 * real-preference proof is e2e/palette-theme.spec.ts.
 */

const THEMES: Theme[] = ['light', 'dark', 'system'];
const PREFERENCES = [true, false];

function fakeRoot(scheme = 'light dark'): ThemeRoot & { dark: boolean | undefined } {
  const root = {
    dark: undefined as boolean | undefined,
    classList: {
      toggle(name: string, force?: boolean) {
        if (name === 'dark') root.dark = force;
        return !!force;
      },
    },
    style: { colorScheme: scheme },
  };
  return root;
}

describe('resolveDark', () => {
  it('follows the preference only under system', () => {
    for (const prefersDark of PREFERENCES) {
      expect(resolveDark('dark', prefersDark)).toBe(true);
      expect(resolveDark('light', prefersDark)).toBe(false);
      expect(resolveDark('system', prefersDark)).toBe(prefersDark);
    }
  });
});

describe("applyTheme, target 'page'", () => {
  it('toggles .dark and sets the root color scheme to the resolved theme', () => {
    const dark = fakeRoot('normal');
    applyTheme(dark, 'dark', false, 'page');
    expect(dark.dark).toBe(true);
    expect(dark.style.colorScheme).toBe('dark');

    const light = fakeRoot('normal');
    applyTheme(light, 'system', false, 'page');
    expect(light.dark).toBe(false);
    expect(light.style.colorScheme).toBe('light');

    const system = fakeRoot('normal');
    applyTheme(system, 'system', true, 'page');
    expect(system.dark).toBe(true);
    expect(system.style.colorScheme).toBe('dark');
  });
});

describe("applyTheme, target 'overlay-frame'", () => {
  it('toggles .dark by the resolved theme and never changes the root color scheme (light dark stays light dark)', () => {
    for (const theme of THEMES) {
      for (const prefersDark of PREFERENCES) {
        const root = fakeRoot('light dark');
        applyTheme(root, theme, prefersDark, 'overlay-frame');
        expect(root.dark).toBe(resolveDark(theme, prefersDark));
        expect(root.style.colorScheme).toBe('light dark');
      }
    }
  });
});

describe('public/theme-init-palette.js', () => {
  const SOURCE = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'public', 'theme-init-palette.js'), 'utf8');

  /** Runs the script before first paint with a saved value (undefined: none; 'throws': storage is unavailable). */
  function run(saved: string | undefined | 'throws', prefersDark: boolean) {
    const root = fakeRoot('normal');
    const context = vm.createContext({
      document: { documentElement: root },
      localStorage: {
        getItem(key: string) {
          if (saved === 'throws') throw new Error('storage unavailable');
          return key === 'diggit-theme' ? (saved ?? null) : null;
        },
      },
      matchMedia: () => ({ matches: prefersDark }),
    });
    vm.runInContext(SOURCE, context);
    return root;
  }

  const CASES: [string | undefined | 'throws', Theme][] = [
    ['light', 'light'],
    ['dark', 'dark'],
    ['system', 'system'],
    ['garbage', 'system'],
    [undefined, 'system'],
    ['throws', 'system'],
  ];

  it('sets the fixed root scheme light dark for every saved theme and preference, and .dark from the saved theme', () => {
    for (const [saved, effective] of CASES) {
      for (const prefersDark of PREFERENCES) {
        const root = run(saved, prefersDark);
        expect(root.style.colorScheme, `saved ${String(saved)}`).toBe('light dark');
        expect(root.dark, `saved ${String(saved)}, prefers dark ${prefersDark}`).toBe(resolveDark(effective, prefersDark));
      }
    }
  });

  it("agrees with applyTheme(..., 'overlay-frame') on .dark in every theme and preference combination", () => {
    for (const theme of THEMES) {
      for (const prefersDark of PREFERENCES) {
        const first = run(theme, prefersDark);
        const later = fakeRoot('light dark');
        applyTheme(later, theme, prefersDark, 'overlay-frame');
        expect(first.dark).toBe(later.dark);
        expect(first.style.colorScheme).toBe(later.style.colorScheme);
      }
    }
  });
});

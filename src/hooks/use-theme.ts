import { useCallback, useEffect, useState } from 'react';
import { storage } from 'wxt/utils/storage';

export type Theme = 'light' | 'dark' | 'system';

/** The persisted choice. Mirrored to localStorage so public/theme-init.js can read it synchronously. */
export const themeItem = storage.defineItem<Theme>('local:theme', { fallback: 'system' });

const MIRROR_KEY = 'diggit-theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

export function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark' || value === 'system';
}

function readMirror(): Theme {
  try {
    const saved = localStorage.getItem(MIRROR_KEY);
    return isTheme(saved) ? saved : 'system';
  } catch {
    return 'system';
  }
}

function writeMirror(theme: Theme): void {
  try {
    localStorage.setItem(MIRROR_KEY, theme);
  } catch {
    // Storage unavailable: the choice still applies for this page and lives in chrome.storage.
  }
}

/** Where the theme is applied: a page owns its root colour scheme; the overlay frame must leave its root alone. */
export type ThemeTarget = 'page' | 'overlay-frame';

/** The part of the document root that applyTheme touches (structural, so it runs in plain Node tests). */
export interface ThemeRoot {
  classList: { toggle(name: string, force?: boolean): unknown };
  style: { colorScheme: string };
}

/** Whether the dark palette applies: an explicit choice wins, System follows the preference. */
export function resolveDark(theme: Theme, prefersDark: boolean): boolean {
  return theme === 'dark' || (theme === 'system' && prefersDark);
}

/**
 * Applies a theme to a document root. Every target toggles `.dark`. A 'page' (the full page, the popup) also sets the
 * root colour scheme to the resolved theme, as public/theme-init.js does before first paint. The 'overlay-frame' (the
 * palette inside the injected iframe) leaves the root scheme untouched: public/theme-init-palette.js fixes it to
 * `light dark`, matching the iframe element, so the canvas stays transparent over the host page (G-6-7).
 */
export function applyTheme(root: ThemeRoot, theme: Theme, prefersDark: boolean, target: ThemeTarget): void {
  const dark = resolveDark(theme, prefersDark);
  root.classList.toggle('dark', dark);
  if (target === 'page') root.style.colorScheme = dark ? 'dark' : 'light';
}

/**
 * Keeps the document in step with the persisted theme: reconciles the synchronous mirror with chrome.storage once,
 * follows a change made in any other context (another tab, the full page's control), and, while `system` is selected,
 * follows browser preference changes live (assumption A-01). Returns the theme and a setter that adopts it locally
 * only; `useTheme` adds persistence.
 */
export function useFollowTheme(target: ThemeTarget): [Theme, (next: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(readMirror);

  const adopt = useCallback(
    (next: Theme) => {
      setThemeState(next);
      writeMirror(next);
      applyTheme(document.documentElement, next, matchMedia(DARK_QUERY).matches, target);
    },
    [target],
  );

  useEffect(() => {
    let cancelled = false;
    // chrome.storage is the source of truth: reconcile the synchronous mirror with it once.
    void themeItem.getValue().then((stored) => {
      if (!cancelled && isTheme(stored)) adopt(stored);
    });
    const unwatch = themeItem.watch((next) => {
      if (isTheme(next)) adopt(next);
    });
    return () => {
      cancelled = true;
      unwatch();
    };
  }, [adopt]);

  useEffect(() => {
    if (theme !== 'system') return;
    const media = matchMedia(DARK_QUERY);
    const onChange = () => applyTheme(document.documentElement, 'system', media.matches, target);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [theme, target]);

  return [theme, adopt];
}

/**
 * Light, Dark or System for the full page. A change applies at once, persists, and reaches other open tabs.
 * While `system` is selected the page also follows OS changes live (assumption A-01).
 */
export function useTheme(): [Theme, (next: Theme) => void] {
  const [theme, adopt] = useFollowTheme('page');

  const setTheme = useCallback(
    (next: Theme) => {
      adopt(next);
      void themeItem.setValue(next);
    },
    [adopt],
  );

  return [theme, setTheme];
}

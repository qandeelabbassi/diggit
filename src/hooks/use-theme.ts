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

function apply(theme: Theme): void {
  const dark = theme === 'dark' || (theme === 'system' && matchMedia(DARK_QUERY).matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
}

/**
 * Light, Dark or System. A change applies at once, persists, and reaches other open tabs.
 * While `system` is selected the page also follows OS changes live (assumption A-01).
 */
export function useTheme(): [Theme, (next: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(readMirror);

  const adopt = useCallback((next: Theme) => {
    setThemeState(next);
    writeMirror(next);
    apply(next);
  }, []);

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
    const onChange = () => apply('system');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [theme]);

  const setTheme = useCallback(
    (next: Theme) => {
      adopt(next);
      void themeItem.setValue(next);
    },
    [adopt],
  );

  return [theme, setTheme];
}

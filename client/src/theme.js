import { useEffect, useState, useCallback } from 'react';

export const THEME_STORAGE_KEY = 'nju-hub-theme';
const THEME_EVENT = 'nju-theme-change';

export function getStoredThemeMode() {
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY);
    if (val === 'light' || val === 'dark' || val === 'system') return val;
  } catch {
    // ignore storage errors
  }
  return 'system';
}

export function getSystemPrefersDark() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

export function resolveIsDark(mode) {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  return getSystemPrefersDark();
}

export function applyThemeMode(mode) {
  const root = document.documentElement;
  if (mode === 'light' || mode === 'dark') {
    root.dataset.theme = mode;
  } else {
    delete root.dataset.theme;
  }
}

export function setStoredThemeMode(mode) {
  const next = mode === 'light' || mode === 'dark' ? mode : 'system';
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // ignore
  }
  applyThemeMode(next);
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: next }));
  return next;
}

export function nextThemeMode(current) {
  if (current === 'system') return 'light';
  if (current === 'light') return 'dark';
  return 'system';
}

export function useTheme() {
  const [mode, setModeState] = useState(() => getStoredThemeMode());
  const [systemDark, setSystemDark] = useState(() => getSystemPrefersDark());

  useEffect(() => {
    applyThemeMode(mode);
  }, [mode]);

  useEffect(() => {
    const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    const handleMedia = (e) => setSystemDark(Boolean(e.matches));
    if (mq) {
      setSystemDark(mq.matches);
      if (mq.addEventListener) mq.addEventListener('change', handleMedia);
      else if (mq.addListener) mq.addListener(handleMedia);
    }

    const handleStorage = (e) => {
      if (e.key === THEME_STORAGE_KEY) {
        const next = getStoredThemeMode();
        setModeState(next);
        applyThemeMode(next);
      }
    };
    const handleCustom = (e) => {
      const next = e.detail || getStoredThemeMode();
      setModeState(next);
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener(THEME_EVENT, handleCustom);
    return () => {
      if (mq) {
        if (mq.removeEventListener) mq.removeEventListener('change', handleMedia);
        else if (mq.removeListener) mq.removeListener(handleMedia);
      }
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(THEME_EVENT, handleCustom);
    };
  }, []);

  const setMode = useCallback((next) => {
    const saved = setStoredThemeMode(next);
    setModeState(saved);
  }, []);

  const cycleMode = useCallback(() => {
    setMode(nextThemeMode(mode));
  }, [mode, setMode]);

  const isDark = mode === 'dark' || (mode === 'system' && systemDark);
  return { mode, isDark, setMode, cycleMode };
}

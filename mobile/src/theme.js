import { useEffect, useState, useCallback } from 'react';
import { StatusBar, Style } from '@capacitor/status-bar';
import { isNativeAndroid, getNativeDynamicColorPalette } from './services/nativeBridge.js';

export const THEME_STORAGE_KEY = 'nju-hub-theme';
export const DYNAMIC_COLOR_STORAGE_KEY = 'nju-hub-dynamic-color';
const THEME_EVENT = 'nju-theme-change';

const DYNAMIC_COLOR_KEYS = [
  '--md-sys-color-primary',
  '--md-sys-color-on-primary',
  '--md-sys-color-primary-container',
  '--md-sys-color-on-primary-container',
  '--md-sys-color-secondary',
  '--md-sys-color-on-secondary',
  '--md-sys-color-secondary-container',
  '--md-sys-color-on-secondary-container',
  '--md-sys-color-tertiary',
  '--md-sys-color-on-tertiary',
  '--md-sys-color-tertiary-container',
  '--md-sys-color-on-tertiary-container',
  '--md-sys-color-surface',
  '--md-sys-color-surface-container-lowest',
  '--md-sys-color-surface-container-low',
  '--md-sys-color-surface-container',
  '--md-sys-color-surface-container-high',
  '--md-sys-color-surface-container-highest',
  '--md-sys-color-on-surface',
  '--md-sys-color-on-surface-variant',
  '--md-sys-color-outline',
  '--md-sys-color-outline-variant'
];

let cachedDynamicPalette = null;

export function getStoredThemeMode() {
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY);
    if (val === 'light' || val === 'dark' || val === 'system') return val;
  } catch {
    // ignore
  }
  return 'system';
}

export function getStoredDynamicColor() {
  try {
    return localStorage.getItem(DYNAMIC_COLOR_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function getSystemPrefersDark() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

function clearDynamicColorVars() {
  const root = document.documentElement;
  for (const key of DYNAMIC_COLOR_KEYS) {
    root.style.removeProperty(key);
  }
}

function applyDynamicColorVars(palette, isDark) {
  if (!palette?.supported) {
    clearDynamicColorVars();
    return null;
  }
  const map = isDark ? palette.dark : palette.light;
  if (!map) {
    clearDynamicColorVars();
    return null;
  }
  const root = document.documentElement;
  for (const [key, val] of Object.entries(map)) {
    if (val) root.style.setProperty(key, val);
  }
  return map['--md-sys-color-surface'] || null;
}

export async function applyThemeAndColors(mode, dynamicColorEnabled) {
  const root = document.documentElement;
  if (mode === 'light' || mode === 'dark') {
    root.dataset.theme = mode;
  } else {
    delete root.dataset.theme;
  }

  const isDark = mode === 'dark' || (mode === 'system' && getSystemPrefersDark());
  let surfaceHex = isDark ? '#171217' : '#fdf7fc';

  if (dynamicColorEnabled && isNativeAndroid()) {
    if (!cachedDynamicPalette) {
      cachedDynamicPalette = await getNativeDynamicColorPalette();
    }
    const appliedSurface = applyDynamicColorVars(cachedDynamicPalette, isDark);
    if (appliedSurface) surfaceHex = appliedSurface;
  } else {
    clearDynamicColorVars();
  }

  if (isNativeAndroid()) {
    StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light }).catch(() => {});
    StatusBar.setBackgroundColor({ color: surfaceHex }).catch(() => {});
  }
}

export function nextThemeMode(current) {
  if (current === 'system') return 'light';
  if (current === 'light') return 'dark';
  return 'system';
}

export function useTheme() {
  const [mode, setModeState] = useState(() => getStoredThemeMode());
  const [dynamicColor, setDynamicColorState] = useState(() => getStoredDynamicColor());
  const [dynamicSupported, setDynamicSupported] = useState(false);
  const [systemDark, setSystemDark] = useState(() => getSystemPrefersDark());

  useEffect(() => {
    let active = true;
    (async () => {
      if (isNativeAndroid()) {
        if (!cachedDynamicPalette) {
          cachedDynamicPalette = await getNativeDynamicColorPalette();
        }
        if (active) {
          setDynamicSupported(Boolean(cachedDynamicPalette?.supported));
        }
      }
      await applyThemeAndColors(mode, dynamicColor);
    })();
    return () => {
      active = false;
    };
  }, [mode, dynamicColor, systemDark]);

  useEffect(() => {
    const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    const handleMedia = (e) => setSystemDark(Boolean(e.matches));
    if (mq) {
      setSystemDark(mq.matches);
      if (mq.addEventListener) mq.addEventListener('change', handleMedia);
      else if (mq.addListener) mq.addListener(handleMedia);
    }
    const handleCustom = (e) => {
      if (e.detail?.mode) setModeState(e.detail.mode);
      if (typeof e.detail?.dynamicColor === 'boolean') setDynamicColorState(e.detail.dynamicColor);
    };
    window.addEventListener(THEME_EVENT, handleCustom);
    return () => {
      if (mq) {
        if (mq.removeEventListener) mq.removeEventListener('change', handleMedia);
        else if (mq.removeListener) mq.removeListener(handleMedia);
      }
      window.removeEventListener(THEME_EVENT, handleCustom);
    };
  }, []);

  const setMode = useCallback(
    (next) => {
      const safe = next === 'light' || next === 'dark' ? next : 'system';
      try {
        localStorage.setItem(THEME_STORAGE_KEY, safe);
      } catch {
        // ignore
      }
      setModeState(safe);
      applyThemeAndColors(safe, dynamicColor);
      window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: { mode: safe } }));
    },
    [dynamicColor]
  );

  const setDynamicColor = useCallback(
    (enabled) => {
      const flag = Boolean(enabled);
      try {
        localStorage.setItem(DYNAMIC_COLOR_STORAGE_KEY, flag ? '1' : '0');
      } catch {
        // ignore
      }
      setDynamicColorState(flag);
      applyThemeAndColors(mode, flag);
      window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: { dynamicColor: flag } }));
    },
    [mode]
  );

  const cycleMode = useCallback(() => {
    setMode(nextThemeMode(mode));
  }, [mode, setMode]);

  const isDark = mode === 'dark' || (mode === 'system' && systemDark);
  return {
    mode,
    isDark,
    setMode,
    cycleMode,
    dynamicColor,
    dynamicSupported,
    setDynamicColor
  };
}

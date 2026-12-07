import { Capacitor, registerPlugin } from '@capacitor/core';
import { Browser } from '@capacitor/browser';

const NjuNative = registerPlugin('NjuNative');

export function isNativeAndroid() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

/**
 * Performs a native Android HTTP request with manual redirect handling, custom Cookie/Referer headers,
 * binary/base64 body support, and zero CORS restrictions.
 */
export async function nativeHttpRequest(payload) {
  if (!isNativeAndroid()) {
    throw new Error('Native HTTP bridge is only available inside the Android app');
  }
  return await NjuNative.httpRequest(payload);
}

/**
 * Opens an in-app native Android WebView for NJU SSO (auto-extracts LMS + AMS cookies)
 * or Chaoxing login, returning the harvested cookie list.
 */
export async function nativeWebViewLogin({ mode, entryUrl, title }) {
  if (!isNativeAndroid()) {
    throw new Error('内置 WebView 登录仅在 Android App 中可用，桌面预览请使用下方 Cookie 导入');
  }
  return await NjuNative.webViewLogin({ mode, entryUrl, title });
}

/**
 * Syncs cookies, DotOJ credentials, known assignment baseline, and reminder preferences
 * into Android SharedPreferences so background WorkManager (SyncWorker) stays up to date.
 */
export async function syncNativeBackgroundState(stateJson) {
  if (!isNativeAndroid()) return;
  try {
    await NjuNative.syncBackgroundState({ stateJson: JSON.stringify(stateJson) });
  } catch (err) {
    console.warn('[NativeBridge] syncBackgroundState failed:', err);
  }
}

/**
 * Pulls any newly discovered assignment IDs or background sync logs written by SyncWorker.
 */
export async function pullNativeSyncReport() {
  if (!isNativeAndroid()) return null;
  try {
    const res = await NjuNative.getBackgroundSyncReport();
    return res?.reportJson ? JSON.parse(res.reportJson) : null;
  } catch {
    return null;
  }
}

/**
 * Configures Android WorkManager periodic background sync schedule (minutes >= 15, or disabled).
 */
export async function configureNativeBackgroundSync({ enabled, intervalMinutes }) {
  if (!isNativeAndroid()) return;
  try {
    await NjuNative.configureBackgroundSync({
      enabled: Boolean(enabled),
      intervalMinutes: Math.max(15, Number(intervalMinutes || 30))
    });
  } catch (err) {
    console.warn('[NativeBridge] configureBackgroundSync failed:', err);
  }
}

/**
 * Triggers an immediate one-shot WorkManager run to verify background sync & notifications.
 */
export async function triggerImmediateBackgroundSync() {
  if (!isNativeAndroid()) return;
  await NjuNative.triggerImmediateSync();
}

/**
 * Downloads an authenticated attachment natively to app cache and opens it via Android FileProvider chooser.
 */
export async function downloadAndOpenAttachment({ url, filename, cookieHeader, referer }) {
  if (!isNativeAndroid()) {
    window.open(url, '_blank');
    return;
  }
  return await NjuNative.downloadAndOpen({
    url,
    filename,
    cookieHeader: cookieHeader || '',
    referer: referer || ''
  });
}

/**
 * Reads Android 12+ (API 31+) Material You Dynamic Color tonal palette derived from wallpaper.
 */
export async function getNativeDynamicColorPalette() {
  if (!isNativeAndroid()) return { supported: false };
  try {
    return await NjuNative.getDynamicColorPalette();
  } catch {
    return { supported: false };
  }
}

/**
 * Opens Android Battery Optimization settings so user can whitelist the app for reliable background sync.
 */
export async function openBatteryOptimizationSettings() {
  if (!isNativeAndroid()) return;
  await NjuNative.openBatterySettings();
}

/**
 * Opens an external URL in Chrome Custom Tabs / system browser cleanly.
 */
export async function openExternalUrl(url) {
  if (!url) return;
  if (isNativeAndroid()) {
    await Browser.open({ url });
  } else {
    window.open(url, '_blank');
  }
}

export { NjuNative };

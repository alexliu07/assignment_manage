import { syncNativeBackgroundState } from './nativeBridge.js';

const KEY_SESSIONS = 'nju_mobile_sessions_v1';
const KEY_CACHE = 'nju_mobile_cache_v1';
const KEY_CW_CACHE = 'nju_mobile_cw_cache_v1';
const KEY_REMINDER_SETTINGS = 'nju_mobile_reminder_settings_v1';
const KEY_KNOWN_IDS = 'nju_mobile_known_ids_v1';
const KEY_CREDS = 'nju_mobile_saved_creds_v1';

export const DEFAULT_REMINDER_SETTINGS = {
  enabled: true,
  notifyNewAssignments: true,
  deadlineHours: [24, 6, 2],
  quietHoursEnabled: true,
  quietStartHour: 23,
  quietEndHour: 7,
  quietEndMinute: 30,
  syncIntervalMinutes: 30
};

function readStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn(`[MobileStore] Failed writing ${key}:`, err);
  }
}

class MobileSessionStore {
  constructor() {
    this.sessions = readStorage(KEY_SESSIONS, {});
    const rawCreds = readStorage(KEY_CREDS, {});
    // Self-heal any corrupted entries from earlier signature mismatch
    this.savedCreds = {};
    let credsCleaned = false;
    for (const [pid, rec] of Object.entries(rawCreds || {})) {
      if (rec && typeof rec.username === 'string' && rec.username !== '[object Object]' && rec.password) {
        this.savedCreds[pid] = rec;
      } else {
        credsCleaned = true;
      }
    }
    if (credsCleaned) {
      writeStorage(KEY_CREDS, this.savedCreds);
    }
    this.cache = readStorage(KEY_CACHE, {
      updatedAt: null,
      courses: [],
      assignments: [],
      platformErrors: {}
    });
    this.coursewareCache = readStorage(KEY_CW_CACHE, {
      updatedAt: null,
      courses: [],
      items: [],
      platformErrors: {}
    });
    this.reminderSettings = {
      ...DEFAULT_REMINDER_SETTINGS,
      ...readStorage(KEY_REMINDER_SETTINGS, {})
    };
    this.knownAssignmentIds = readStorage(KEY_KNOWN_IDS, {
      initialized: false,
      ids: []
    });
  }

  _pushToNativePrefs() {
    // Mirror everything Android WorkManager SyncWorker needs into SharedPreferences
    const payload = {
      sessions: this.sessions,
      savedCreds: this.savedCreds,
      reminderSettings: this.reminderSettings,
      knownAssignmentIds: this.knownAssignmentIds
    };
    syncNativeBackgroundState(payload);
  }

  save() {
    writeStorage(KEY_SESSIONS, this.sessions);
    this._pushToNativePrefs();
  }

  saveCache(cacheData) {
    this.cache = {
      ...this.cache,
      ...cacheData,
      updatedAt: new Date().toISOString()
    };
    writeStorage(KEY_CACHE, this.cache);
  }

  getCache() {
    return this.cache;
  }

  saveCoursewareCache(cacheData) {
    this.coursewareCache = {
      ...this.coursewareCache,
      ...cacheData,
      updatedAt: new Date().toISOString()
    };
    writeStorage(KEY_CW_CACHE, this.coursewareCache);
  }

  getCoursewareCache() {
    return this.coursewareCache;
  }

  getReminderSettings() {
    return { ...this.reminderSettings };
  }

  saveReminderSettings(patch) {
    this.reminderSettings = {
      ...this.reminderSettings,
      ...patch
    };
    writeStorage(KEY_REMINDER_SETTINGS, this.reminderSettings);
    this._pushToNativePrefs();
    return this.getReminderSettings();
  }

  getKnownAssignmentState() {
    return this.knownAssignmentIds;
  }

  saveKnownAssignmentIds(ids, initialized = true) {
    const dedup = Array.from(new Set(ids)).slice(-1500);
    this.knownAssignmentIds = { initialized: Boolean(initialized), ids: dedup };
    writeStorage(KEY_KNOWN_IDS, this.knownAssignmentIds);
    this._pushToNativePrefs();
  }

  getPlatformSession(platformId) {
    if (!this.sessions[platformId]) {
      this.sessions[platformId] = {
        cookies: [],
        user: null,
        tokenData: null,
        updatedAt: null
      };
    }
    return this.sessions[platformId];
  }

  setPlatformCookies(platformId, cookies, user = undefined) {
    const entry = this.getPlatformSession(platformId);
    entry.cookies = (cookies || [])
      .filter((c) => c && c.name)
      .map((c) => ({
        name: String(c.name),
        value: String(c.value ?? ''),
        domain: String(c.domain || ''),
        path: String(c.path || '/'),
        expires: typeof c.expires === 'number' ? c.expires : -1,
        httpOnly: Boolean(c.httpOnly),
        secure: Boolean(c.secure)
      }));
    if (user !== undefined) {
      entry.user = user;
    }
    entry.updatedAt = new Date().toISOString();
    this.save();
  }

  setPlatformUser(platformId, user) {
    const entry = this.getPlatformSession(platformId);
    entry.user = user;
    entry.updatedAt = new Date().toISOString();
    this.save();
  }

  setPlatformToken(platformId, tokenData, user = undefined) {
    const entry = this.getPlatformSession(platformId);
    entry.tokenData = tokenData ? { ...tokenData } : null;
    if (user !== undefined) {
      entry.user = user;
    }
    entry.updatedAt = new Date().toISOString();
    this.save();
  }

  hasToken(platformId) {
    return Boolean(this.sessions[platformId]?.tokenData?.token);
  }

  setSavedCredentials(platformId, usernameOrObj, maybePassword) {
    const isObj = usernameOrObj && typeof usernameOrObj === 'object';
    const rawUser = isObj ? usernameOrObj.username : usernameOrObj;
    const rawPass = isObj ? usernameOrObj.password : maybePassword;
    const username = String(rawUser || '').trim();
    const password = String(rawPass || '');
    if (!username || !password) return;
    this.savedCreds[platformId] = {
      username,
      password,
      savedAt: new Date().toISOString()
    };
    writeStorage(KEY_CREDS, this.savedCreds);
    this._pushToNativePrefs();
  }

  getSavedCredentials(platformId) {
    const rec = this.savedCreds[platformId];
    if (!rec?.username || rec.username === '[object Object]' || !rec?.password) return null;
    return { username: rec.username, password: rec.password };
  }

  hasSavedCredentials(platformId) {
    const rec = this.savedCreds[platformId];
    return Boolean(rec?.username && rec.username !== '[object Object]' && rec?.password);
  }

  getSavedCredentialMeta(platformId) {
    const rec = this.savedCreds[platformId];
    if (!rec?.username || rec.username === '[object Object]' || !rec?.password) return null;
    return { username: rec.username, savedAt: rec.savedAt || null };
  }

  clearSavedCredentials(platformId) {
    delete this.savedCreds[platformId];
    writeStorage(KEY_CREDS, this.savedCreds);
    this._pushToNativePrefs();
  }

  importCookieString(platformId, cookieHeader, defaultDomain) {
    const pairs = String(cookieHeader || '')
      .replace(/^Cookie:\s*/i, '')
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean);

    const parsed = [];
    for (const pair of pairs) {
      const idx = pair.indexOf('=');
      if (idx <= 0) continue;
      const name = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1).trim();
      if (!name) continue;
      parsed.push({
        name,
        value,
        domain: defaultDomain,
        path: '/',
        expires: -1,
        httpOnly: false,
        secure: true
      });
    }

    if (parsed.length === 0) {
      throw new Error('未解析到有效的 Cookie 键值对，请检查粘贴内容');
    }

    this.setPlatformCookies(platformId, parsed);
    return parsed.length;
  }

  mergeSetCookieHeaders(platformId, setCookieHeaders, requestUrl) {
    if (!setCookieHeaders || setCookieHeaders.length === 0) return;
    const entry = this.getPlatformSession(platformId);
    const urlObj = new URL(requestUrl);
    const cookieMap = new Map(
      entry.cookies.map((c) => [`${c.name}@@${c.domain || urlObj.hostname}@@${c.path || '/'}`, c])
    );

    for (const raw of setCookieHeaders) {
      if (!raw) continue;
      const parts = String(raw).split(';').map((s) => s.trim());
      const [first, ...attrs] = parts;
      const eq = first.indexOf('=');
      if (eq <= 0) continue;

      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      let domain = urlObj.hostname;
      let path = '/';
      let expires = -1;
      let secure = false;
      let httpOnly = false;

      for (const attr of attrs) {
        const [k, ...vParts] = attr.split('=');
        const key = k.trim().toLowerCase();
        const val = vParts.join('=').trim();
        if (key === 'domain' && val) domain = val;
        else if (key === 'path' && val) path = val;
        else if (key === 'secure') secure = true;
        else if (key === 'httponly') httpOnly = true;
        else if (key === 'max-age' && val) {
          const secs = Number(val);
          if (!Number.isNaN(secs)) expires = Math.floor(Date.now() / 1000) + secs;
        } else if (key === 'expires' && val) {
          const ts = Date.parse(val);
          if (!Number.isNaN(ts)) expires = Math.floor(ts / 1000);
        }
      }

      const mapKey = `${name}@@${domain}@@${path}`;
      if (value === '' || (expires > 0 && expires < Math.floor(Date.now() / 1000))) {
        cookieMap.delete(mapKey);
      } else {
        cookieMap.set(mapKey, { name, value, domain, path, expires, secure, httpOnly });
      }
    }

    entry.cookies = Array.from(cookieMap.values());
    entry.updatedAt = new Date().toISOString();
    this.save();
  }

  getCookieHeader(platformId, targetUrl) {
    const entry = this.sessions[platformId];
    if (!entry || !entry.cookies || entry.cookies.length === 0) return '';

    const urlObj = new URL(targetUrl);
    const host = urlObj.hostname.toLowerCase();
    const reqPath = urlObj.pathname || '/';
    const nowSec = Math.floor(Date.now() / 1000);

    const matched = entry.cookies.filter((c) => {
      if (c.expires > 0 && c.expires < nowSec) return false;
      if (c.domain) {
        const cleanDomain = c.domain.toLowerCase().replace(/^\./, '');
        const domainMatch = host === cleanDomain || host.endsWith(`.${cleanDomain}`);
        if (!domainMatch) return false;
      }
      if (c.path && !reqPath.startsWith(c.path)) return false;
      return true;
    });

    const byName = new Map();
    for (const c of matched) {
      byName.set(c.name, c.value);
    }

    return Array.from(byName.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  hasCookies(platformId) {
    return Boolean(this.sessions[platformId]?.cookies?.length);
  }

  clearPlatform(platformId, { keepCredentials = false } = {}) {
    delete this.sessions[platformId];
    if (!keepCredentials) {
      delete this.savedCreds[platformId];
      writeStorage(KEY_CREDS, this.savedCreds);
    }
    this.save();
  }
}

export const sessionStore = new MobileSessionStore();

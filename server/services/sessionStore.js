import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.NJU_HUB_DATA_DIR
  ? path.resolve(process.env.NJU_HUB_DATA_DIR)
  : path.resolve(__dirname, '../../data');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const CACHE_FILE = path.join(DATA_DIR, 'cache.json');
const COURSEWARE_CACHE_FILE = path.join(DATA_DIR, 'courseware-cache.json');
const KEYSTORE_FILE = path.join(DATA_DIR, '.keystore');

function getEncryptionKey() {
  ensureDataDir();
  if (fs.existsSync(KEYSTORE_FILE)) {
    const hex = fs.readFileSync(KEYSTORE_FILE, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) {
      return Buffer.from(hex, 'hex');
    }
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(KEYSTORE_FILE, key.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  return key;
}

function encryptSecretJson(obj) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(obj), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64')
  };
}

function decryptSecretJson(payload) {
  if (!payload?.iv || !payload?.tag || !payload?.data) return null;
  try {
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(payload.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(payload.data, 'base64')),
      decipher.final()
    ]);
    return JSON.parse(decrypted.toString('utf8'));
  } catch {
    return null;
  }
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  ensureDataDir();
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

class SessionStore {
  constructor() {
    this.listeners = new Set();
    this.sessions = readJsonSafe(SESSIONS_FILE, {});
    this.cache = readJsonSafe(CACHE_FILE, {
      updatedAt: null,
      courses: [],
      assignments: [],
      platformErrors: {}
    });
    this.coursewareCache = readJsonSafe(COURSEWARE_CACHE_FILE, {
      updatedAt: null,
      courses: [],
      items: [],
      platformErrors: {}
    });
  }

  onChange(listener) {
    if (typeof listener !== 'function') return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  save() {
    writeJsonAtomic(SESSIONS_FILE, this.sessions);
    for (const fn of this.listeners) {
      try {
        fn(this.sessions);
      } catch {
        // ignore listener errors
      }
    }
  }

  saveCache(cacheData) {
    this.cache = {
      ...this.cache,
      ...cacheData,
      updatedAt: new Date().toISOString()
    };
    writeJsonAtomic(CACHE_FILE, this.cache);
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
    writeJsonAtomic(COURSEWARE_CACHE_FILE, this.coursewareCache);
  }

  getCoursewareCache() {
    return this.coursewareCache;
  }

  getPlatformSession(platformId) {
    return this.sessions[platformId] || { cookies: [], tokenData: null, user: null, updatedAt: null };
  }

  setPlatformCookies(platformId, cookies, user = null) {
    const existing = this.getPlatformSession(platformId);
    this.sessions[platformId] = {
      ...existing,
      cookies: Array.isArray(cookies) ? cookies : [],
      user: user !== null ? user : existing.user,
      updatedAt: new Date().toISOString()
    };
    this.save();
  }

  setPlatformToken(platformId, tokenData, user = null) {
    const existing = this.getPlatformSession(platformId);
    this.sessions[platformId] = {
      ...existing,
      tokenData: tokenData || null,
      user: user !== null ? user : existing.user,
      updatedAt: new Date().toISOString()
    };
    this.save();
  }

  setSavedCredentials(platformId, { username, password }) {
    const existing = this.getPlatformSession(platformId);
    this.sessions[platformId] = {
      ...existing,
      encryptedCredentials: encryptSecretJson({
        username: String(username),
        password: String(password)
      }),
      savedUsername: String(username),
      updatedAt: new Date().toISOString()
    };
    this.save();
  }

  getSavedCredentials(platformId) {
    const sess = this.getPlatformSession(platformId);
    if (!sess.encryptedCredentials) return null;
    return decryptSecretJson(sess.encryptedCredentials);
  }

  hasSavedCredentials(platformId) {
    const sess = this.getPlatformSession(platformId);
    return Boolean(sess.encryptedCredentials?.data);
  }

  clearSavedCredentials(platformId) {
    const existing = this.getPlatformSession(platformId);
    if (!existing.encryptedCredentials && !existing.savedUsername) return;
    delete existing.encryptedCredentials;
    delete existing.savedUsername;
    this.sessions[platformId] = { ...existing, updatedAt: new Date().toISOString() };
    this.save();
  }

  hasAuth(platformId) {
    const sess = this.getPlatformSession(platformId);
    return (
      (Array.isArray(sess.cookies) && sess.cookies.length > 0) ||
      Boolean(sess.tokenData?.token) ||
      Boolean(sess.encryptedCredentials?.data)
    );
  }

  setPlatformUser(platformId, user) {
    const existing = this.getPlatformSession(platformId);
    this.sessions[platformId] = {
      ...existing,
      user,
      updatedAt: existing.updatedAt || new Date().toISOString()
    };
    this.save();
  }

  clearPlatformSession(platformId) {
    delete this.sessions[platformId];
    this.save();
  }

  clearAllSessions() {
    this.sessions = {};
    this.save();
  }

  setCookiesFromHeaderString(platformId, rawCookieHeader, defaultDomain) {
    const cleaned = String(rawCookieHeader || '')
      .replace(/^Cookie:\s*/i, '')
      .trim();
    if (!cleaned) {
      throw new Error('Cookie 内容不能为空');
    }
    const cookies = cleaned
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const eqIdx = part.indexOf('=');
        if (eqIdx <= 0) return null;
        return {
          name: part.slice(0, eqIdx).trim(),
          value: part.slice(eqIdx + 1).trim(),
          domain: defaultDomain,
          path: '/',
          secure: true
        };
      })
      .filter(Boolean);

    if (!cookies.length) {
      throw new Error('未能从输入中解析出有效的 Cookie 键值对');
    }

    this.setPlatformCookies(platformId, cookies, null);
    return cookies;
  }

  hasCookies(platformId) {
    const sess = this.getPlatformSession(platformId);
    return Array.isArray(sess.cookies) && sess.cookies.length > 0;
  }

  getCookieHeader(platformId, targetUrl) {
    const sess = this.getPlatformSession(platformId);
    if (!sess.cookies?.length) return '';

    let hostname = '';
    let pathname = '/';
    try {
      const parsed = new URL(targetUrl);
      hostname = parsed.hostname.toLowerCase();
      pathname = parsed.pathname || '/';
    } catch {
      return sess.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    }

    const nowSec = Date.now() / 1000;
    const matched = new Map();

    for (const c of sess.cookies) {
      if (!c?.name) continue;
      if (typeof c.expires === 'number' && c.expires > 0 && c.expires < nowSec) {
        continue;
      }
      const cookieDomain = (c.domain || '').toLowerCase().replace(/^\./, '');
      const domainMatch =
        !cookieDomain ||
        hostname === cookieDomain ||
        hostname.endsWith(`.${cookieDomain}`);
      const cookiePath = c.path || '/';
      const pathMatch = pathname.startsWith(cookiePath);
      if (domainMatch && pathMatch) {
        matched.set(c.name, c.value);
      }
    }

    return Array.from(matched.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  mergeSetCookieHeaders(platformId, setCookieHeaders, requestUrl) {
    if (!setCookieHeaders || !setCookieHeaders.length) return;
    let defaultDomain = '';
    try {
      defaultDomain = new URL(requestUrl).hostname;
    } catch {
      defaultDomain = '';
    }

    const sess = this.getPlatformSession(platformId);
    const map = new Map();
    for (const c of sess.cookies || []) {
      map.set(`${c.domain || ''}|${c.path || '/'}|${c.name}`, c);
    }

    let changed = false;
    for (const raw of setCookieHeaders) {
      const segments = String(raw).split(';').map((s) => s.trim());
      if (!segments.length) continue;
      const eqIdx = segments[0].indexOf('=');
      if (eqIdx <= 0) continue;

      const name = segments[0].slice(0, eqIdx).trim();
      const value = segments[0].slice(eqIdx + 1).trim();
      let domain = defaultDomain;
      let cookiePath = '/';
      let expires = -1;
      let secure = false;
      let httpOnly = false;

      for (let i = 1; i < segments.length; i++) {
        const seg = segments[i];
        const idx = seg.indexOf('=');
        const attrKey = (idx >= 0 ? seg.slice(0, idx) : seg).trim().toLowerCase();
        const attrVal = idx >= 0 ? seg.slice(idx + 1).trim() : '';

        if (attrKey === 'domain' && attrVal) domain = attrVal;
        else if (attrKey === 'path' && attrVal) cookiePath = attrVal;
        else if (attrKey === 'max-age' && attrVal) {
          const secs = Number(attrVal);
          if (!Number.isNaN(secs)) expires = Date.now() / 1000 + secs;
        } else if (attrKey === 'expires' && attrVal) {
          const ts = Date.parse(attrVal);
          if (!Number.isNaN(ts)) expires = ts / 1000;
        } else if (attrKey === 'secure') secure = true;
        else if (attrKey === 'httponly') httpOnly = true;
      }

      const key = `${domain}|${cookiePath}|${name}`;
      if (expires > 0 && expires <= Date.now() / 1000) {
        if (map.delete(key)) changed = true;
      } else {
        map.set(key, { name, value, domain, path: cookiePath, expires, secure, httpOnly });
        changed = true;
      }
    }

    if (changed) {
      this.sessions[platformId] = {
        ...sess,
        cookies: Array.from(map.values()),
        updatedAt: new Date().toISOString()
      };
      this.save();
    }
  }
}

export const sessionStore = new SessionStore();

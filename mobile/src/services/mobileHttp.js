import { sessionStore } from './mobileStore.js';
import { isNativeAndroid, nativeHttpRequest } from './nativeBridge.js';
import { uint8ToBase64, base64ToUint8 } from '../polyfills.js';

export class AuthExpiredError extends Error {
  constructor(platformId, message = '登录态已过期或尚未登录，请重新登录') {
    super(message);
    this.name = 'AuthExpiredError';
    this.platformId = platformId;
    this.statusCode = 401;
  }
}

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36';

const SSO_HOSTS = ['authserver.nju.edu.cn', 'lms-identity.nju.edu.cn'];

export function isSsoRedirectUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase();
    return (
      SSO_HOSTS.some((h) => host.includes(h)) ||
      /\/authserver\/login/i.test(u.pathname) ||
      (host.includes('passport2.chaoxing.com') && /\/login/i.test(u.pathname))
    );
  } catch {
    return false;
  }
}

function upgradeInsecureNjuUrl(urlStr) {
  return String(urlStr).replace(/^http:\/\/((?:lms|ams)\.nju\.edu\.cn)(?::80)?\//i, 'https://$1/');
}

async function serializeBodyForNative(body, headersObj) {
  if (body === undefined || body === null) {
    return { bodyType: 'none', bodyText: null, bodyBase64: null, multipartParts: null };
  }

  if (typeof body === 'string') {
    return { bodyType: 'text', bodyText: body, bodyBase64: null, multipartParts: null };
  }

  if (body instanceof URLSearchParams) {
    if (!Object.keys(headersObj).some((k) => k.toLowerCase() === 'content-type')) {
      headersObj['Content-Type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
    }
    return { bodyType: 'text', bodyText: body.toString(), bodyBase64: null, multipartParts: null };
  }

  if (body instanceof Uint8Array) {
    return { bodyType: 'base64', bodyText: null, bodyBase64: uint8ToBase64(body), multipartParts: null };
  }

  if (body instanceof ArrayBuffer) {
    return {
      bodyType: 'base64',
      bodyText: null,
      bodyBase64: uint8ToBase64(new Uint8Array(body)),
      multipartParts: null
    };
  }

  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    const ab = await body.arrayBuffer();
    return {
      bodyType: 'base64',
      bodyText: null,
      bodyBase64: uint8ToBase64(new Uint8Array(ab)),
      multipartParts: null
    };
  }

  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    const parts = [];
    for (const [name, val] of body.entries()) {
      if (typeof val === 'string') {
        parts.push({ name, kind: 'text', value: val });
      } else if (val && typeof val.arrayBuffer === 'function') {
        const ab = await val.arrayBuffer();
        parts.push({
          name,
          kind: 'file',
          filename: val.name || 'upload.bin',
          mimeType: val.type || 'application/octet-stream',
          base64: uint8ToBase64(new Uint8Array(ab))
        });
      }
    }
    return { bodyType: 'multipart', bodyText: null, bodyBase64: null, multipartParts: parts };
  }

  return { bodyType: 'text', bodyText: String(body), bodyBase64: null, multipartParts: null };
}

function buildFetchLikeResponse(nativeRes, finalUrl) {
  const status = Number(nativeRes.status || 0);
  const rawHeaders = nativeRes.headers || {};
  const setCookies = Array.isArray(nativeRes.setCookies) ? nativeRes.setCookies : [];

  const lowerHeaders = new Map();
  for (const [k, v] of Object.entries(rawHeaders)) {
    lowerHeaders.set(String(k).toLowerCase(), String(v));
  }

  const headersApi = {
    get(name) {
      return lowerHeaders.get(String(name).toLowerCase()) ?? null;
    },
    has(name) {
      return lowerHeaders.has(String(name).toLowerCase());
    },
    getSetCookie() {
      return setCookies;
    }
  };

  let cachedBytes = null;
  const getBytes = () => {
    if (cachedBytes) return cachedBytes;
    if (nativeRes.bodyBase64) {
      cachedBytes = base64ToUint8(nativeRes.bodyBase64);
    } else if (typeof nativeRes.bodyText === 'string') {
      cachedBytes = new TextEncoder().encode(nativeRes.bodyText);
    } else {
      cachedBytes = new Uint8Array(0);
    }
    return cachedBytes;
  };

  const getText = () => {
    if (typeof nativeRes.bodyText === 'string') return nativeRes.bodyText;
    return new TextDecoder('utf-8').decode(getBytes());
  };

  return {
    ok: status >= 200 && status < 300,
    status,
    headers: headersApi,
    finalUrl,
    url: finalUrl,
    async text() {
      return getText();
    },
    async json() {
      return JSON.parse(getText());
    },
    async arrayBuffer() {
      const b = getBytes();
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    }
  };
}

/**
 * Raw cross-origin native fetch replacement (used for direct Qiniu/S3/DotOJ calls in adapters).
 */
export async function nativeFetch(url, options = {}) {
  if (!isNativeAndroid()) {
    return await fetch(url, options);
  }
  const method = (options.method || 'GET').toUpperCase();
  const headersObj = {};
  if (options.headers) {
    const h = options.headers instanceof Headers ? options.headers : new Headers(options.headers);
    h.forEach((v, k) => {
      headersObj[k] = v;
    });
  }
  if (!Object.keys(headersObj).some((k) => k.toLowerCase() === 'user-agent')) {
    headersObj['User-Agent'] = DEFAULT_USER_AGENT;
  }

  const bodySpec =
    method === 'GET' || method === 'HEAD'
      ? { bodyType: 'none', bodyText: null, bodyBase64: null, multipartParts: null }
      : await serializeBodyForNative(options.body, headersObj);

  const followRedirects = options.redirect !== 'manual';
  const nativeRes = await nativeHttpRequest({
    url: String(url),
    method,
    headers: headersObj,
    followRedirects,
    ...bodySpec
  });
  return buildFetchLikeResponse(nativeRes, nativeRes.finalUrl || String(url));
}

/**
 * Patches global fetch on Android so external cross-origin requests made directly inside
 * shared server/adapters/* (e.g. DotOJ JWT API, LMS Qiniu/S3 uploads) bypass WebView CORS cleanly.
 */
export function installNativeFetchBridge() {
  if (!isNativeAndroid()) return;
  if (globalThis.__njuFetchPatched) return;
  const origFetch = globalThis.fetch.bind(globalThis);
  globalThis.__njuFetchPatched = true;

  globalThis.fetch = async (input, init = {}) => {
    const urlStr = typeof input === 'string' ? input : input?.url || '';
    // Keep local Capacitor asset requests on native WebView fetch
    if (!/^https?:\/\//i.test(urlStr) || urlStr.startsWith(window.location.origin)) {
      return origFetch(input, init);
    }
    return nativeFetch(urlStr, init);
  };
}

/**
 * Cookie-aware HTTP client with manual redirect tracking and SSO expiry detection.
 * Drop-in mobile replacement for server/services/httpClient.js.
 */
export async function platformFetch(platformId, rawUrl, options = {}) {
  const maxRedirects = options.maxRedirects ?? 10;
  let currentUrl = upgradeInsecureNjuUrl(rawUrl);
  let method = (options.method || 'GET').toUpperCase();
  let body = options.body;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const headers = new Headers(options.headers || {});
    if (!headers.has('User-Agent')) {
      headers.set('User-Agent', DEFAULT_USER_AGENT);
    }
    const cookieHeader = sessionStore.getCookieHeader(platformId, currentUrl);
    if (cookieHeader && !headers.has('Cookie')) {
      headers.set('Cookie', cookieHeader);
    }

    const res = await nativeFetch(currentUrl, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : body,
      redirect: 'manual',
      signal: options.signal
    });

    const setCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : res.headers.get('set-cookie')
          ? [res.headers.get('set-cookie')]
          : [];
    if (setCookies.length) {
      sessionStore.mergeSetCookieHeaders(platformId, setCookies, currentUrl);
    }

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location');
      if (!location) return res;
      const nextUrl = upgradeInsecureNjuUrl(new URL(location, currentUrl).toString());

      if (isSsoRedirectUrl(nextUrl) && !options.allowSsoRedirect) {
        throw new AuthExpiredError(platformId);
      }

      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
      currentUrl = nextUrl;
      continue;
    }

    if (res.status === 401 && !options.allowUnauthorized) {
      throw new AuthExpiredError(platformId);
    }

    res.finalUrl = currentUrl;
    return res;
  }

  throw new Error(`Too many redirects while requesting ${rawUrl}`);
}

import { sessionStore } from './sessionStore.js';

export class AuthExpiredError extends Error {
  constructor(platformId, message = '登录态已过期或尚未登录，请重新登录') {
    super(message);
    this.name = 'AuthExpiredError';
    this.platformId = platformId;
    this.statusCode = 401;
  }
}

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 Edg/132.0.0.0';

const SSO_HOSTS = [
  'authserver.nju.edu.cn',
  'lms-identity.nju.edu.cn'
];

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

function extractSetCookies(headers) {
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie();
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

/**
 * Cookie-aware HTTP client with manual redirect tracking and SSO expiry detection.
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

    const res = await fetch(currentUrl, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : body,
      redirect: 'manual',
      signal: options.signal
    });

    const setCookies = extractSetCookies(res.headers);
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

    // Attach final URL for caller inspection
    res.finalUrl = currentUrl;
    return res;
  }

  throw new Error(`Too many redirects while requesting ${rawUrl}`);
}

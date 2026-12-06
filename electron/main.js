import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, Menu, nativeTheme, session, shell } from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ICON_PATH = path.resolve(__dirname, 'icon.png');

function getWindowBackgroundColor() {
  return nativeTheme.shouldUseDarkColors ? '#0f1117' : '#f6f7fb';
}

// Resolve portable data directory BEFORE importing server modules (so SessionStore picks it up!)
function resolveDataDir() {
  // 1. electron-builder Portable exe sets PORTABLE_EXECUTABLE_DIR to the folder containing the .exe
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    return path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'nju-hub-data');
  }
  // 2. Unpacked production exe (win-unpacked): keep portable folder next to exe if writable
  if (app.isPackaged) {
    const besideExe = path.join(path.dirname(app.getPath('exe')), 'nju-hub-data');
    try {
      fs.mkdirSync(besideExe, { recursive: true });
      return besideExe;
    } catch {
      return path.join(app.getPath('userData'), 'data');
    }
  }
  // 3. Dev mode: reuse workspace data/
  return path.resolve(__dirname, '../data');
}

process.env.NJU_HUB_DATA_DIR = resolveDataDir();

let mainWindow = null;
let serverHandle = null;
let appBaseUrl = '';

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

/**
 * Syncs ALL saved platform cookies from our backend SessionStore into Electron's default session
 * proactively (on startup and whenever sessions change) so window.open() can return { action: 'allow' }
 * synchronously with a real WindowProxy and zero duplicate popups or blocked-popup warnings!
 */
async function syncAllPlatformCookies(sessionStore, getAllAdapters) {
  for (const adapter of getAllAdapters()) {
    const sess = sessionStore.getPlatformSession(adapter.id);
    for (const c of sess.cookies || []) {
      if (!c?.name || !c?.domain) continue;
      const cleanDomain = String(c.domain).replace(/^\./, '');
      const scheme = c.secure ? 'https' : 'http';
      const cookieUrl = `${scheme}://${cleanDomain}${c.path || '/'}`;
      const details = {
        url: cookieUrl,
        name: String(c.name),
        value: String(c.value ?? ''),
        path: c.path || '/',
        secure: Boolean(c.secure),
        httpOnly: Boolean(c.httpOnly)
      };
      if (String(c.domain).startsWith('.')) {
        details.domain = String(c.domain);
      }
      if (typeof c.expires === 'number' && c.expires > 0) {
        details.expirationDate = c.expires;
      }
      await session.defaultSession.cookies.set(details).catch(() => {});
    }
  }
}

/**
 * For DotOJ platforms (which store JWT in localStorage["dotoj-auth"]), injects the token
 * automatically when opening an external DotOJ problem/contest window!
 */
function buildDotOjAuthInjectionScript(targetUrl, sessionStore, getAllAdapters) {
  let origin = '';
  try {
    origin = new URL(targetUrl).origin.toLowerCase();
  } catch {
    return null;
  }

  for (const adapter of getAllAdapters()) {
    if (adapter.authType !== 'password') continue;
    try {
      if (new URL(adapter.baseUrl).origin.toLowerCase() !== origin) continue;
    } catch {
      continue;
    }
    const td = sessionStore.getPlatformSession(adapter.id)?.tokenData;
    if (!td?.token) return null;
    const payload = JSON.stringify({
      id: td.userId,
      username: td.username,
      fullName: td.fullName,
      token: td.token,
      issued: td.issued,
      expires: td.expires
    });
    return `try { if (!localStorage.getItem('dotoj-auth')) { localStorage.setItem('dotoj-auth', ${JSON.stringify(payload)}); location.reload(); } } catch {}`;
  }
  return null;
}

function attachWindowOpenInterceptor(win, { sessionStore, getAllAdapters }) {
  const recentOpenTimestamps = new Map();

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url) {
      return { action: 'deny' };
    }

    // Dedup guard: ignore accidental duplicate open calls for the same URL within 600ms
    if (url !== 'about:blank') {
      const now = Date.now();
      const prev = recentOpenTimestamps.get(url) || 0;
      if (now - prev < 600) {
        return { action: 'deny' };
      }
      recentOpenTimestamps.set(url, now);
    }

    const isInternal = url.startsWith(appBaseUrl);

    if (isInternal) {
      const isIde = url.includes('/ide');
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: isIde ? 1380 : 1240,
          height: isIde ? 880 : 840,
          minWidth: 820,
          minHeight: 560,
          autoHideMenuBar: true,
          icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
          backgroundColor: getWindowBackgroundColor()
        }
      };
    }

    // External http/https platform page (or about:blank popup): allow natively WITHOUT overriding
    // webPreferences so Electron keeps opener/child sandbox settings identical and returns a real WindowProxy!
    if (/^https?:\/\//i.test(url) || url === 'about:blank') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1260,
          height: 850,
          minWidth: 800,
          minHeight: 560,
          autoHideMenuBar: true,
          icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
          backgroundColor: getWindowBackgroundColor()
        }
      };
    }

    // Any other protocol (mailto:, etc.): delegate to OS
    shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  // Wire nested popups & automatic DotOJ JWT localStorage injection on newly opened child windows
  win.webContents.on('did-create-window', (childWin, details) => {
    attachWindowOpenInterceptor(childWin, { sessionStore, getAllAdapters });

    const initialUrl = details?.url || '';
    const dotOjScript = buildDotOjAuthInjectionScript(initialUrl, sessionStore, getAllAdapters);
    if (dotOjScript) {
      childWin.webContents.once('dom-ready', () => {
        if (!childWin.isDestroyed()) {
          childWin.webContents.executeJavaScript(dotOjScript).catch(() => {});
        }
      });
    }
  });
}

async function bootstrap() {
  // Dynamically import backend AFTER NJU_HUB_DATA_DIR is set
  const [{ startServer }, { sessionStore }, { getAllAdapters }] = await Promise.all([
    import('../server/index.js'),
    import('../server/services/sessionStore.js'),
    import('../server/adapters/registry.js')
  ]);

  // Keep Electron session cookies always synced with SessionStore
  await syncAllPlatformCookies(sessionStore, getAllAdapters);
  sessionStore.onChange(() => {
    syncAllPlatformCookies(sessionStore, getAllAdapters).catch(() => {});
  });

  const distDir = path.resolve(__dirname, '../client/dist');
  serverHandle = await startServer({
    port: 3456,
    distDir,
    allowRandomFallback: true
  });
  appBaseUrl = serverHandle.url;

  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    title: '南大作业整合中心 · NJU Assignment Hub',
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    backgroundColor: getWindowBackgroundColor(),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  attachWindowOpenInterceptor(mainWindow, { sessionStore, getAllAdapters });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  nativeTheme.on('updated', () => {
    const bg = getWindowBackgroundColor();
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.setBackgroundColor(bg);
      }
    }
  });

  await mainWindow.loadURL(appBaseUrl);
}

app.whenReady().then(() => {
  bootstrap().catch((err) => {
    console.error('[Electron Bootstrap Error]', err);
    app.quit();
  });
});

app.on('window-all-closed', () => {
  if (serverHandle?.server) {
    try {
      serverHandle.server.close();
    } catch {
      // ignore
    }
  }
  app.quit();
});

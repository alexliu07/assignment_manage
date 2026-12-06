import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { sessionStore } from './sessionStore.js';

const BROWSER_CANDIDATES = [
  { channel: 'msedge' },
  { channel: 'chrome' },
  { executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' },
  { executablePath: 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe' },
  { executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' },
  { executablePath: 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe' }
];

async function launchHeadlessBrowser() {
  let lastError = null;
  for (const candidate of BROWSER_CANDIDATES) {
    if (candidate.executablePath && !fs.existsSync(candidate.executablePath)) {
      continue;
    }
    try {
      return await chromium.launch({
        headless: true,
        ...candidate,
        args: ['--disable-blink-features=AutomationControlled']
      });
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(
    `未能启动后台认证服务 (Edge/Chrome): ${lastError?.message || '请确认已安装 Microsoft Edge 或 Google Chrome'}`
  );
}

function filterCookiesForDomains(allCookies, domains) {
  const normalized = domains.map((d) => d.toLowerCase().replace(/^\./, ''));
  return allCookies.filter((c) => {
    const cd = (c.domain || '').toLowerCase().replace(/^\./, '');
    return normalized.some((d) => cd === d || cd.endsWith(`.${d}`) || d.endsWith(`.${cd}`));
  });
}

async function waitForPlatformLogin(page, adapter, timeoutMs = 180000, onTick = null) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (page.isClosed()) {
      throw new Error('扫码登录会话已关闭，请重试');
    }
    const url = page.url();
    if (adapter.isLoggedInUrl(url)) {
      await page.waitForLoadState('domcontentloaded').catch(() => {});
      await new Promise((r) => setTimeout(r, 900));
      if (!page.isClosed() && adapter.isLoggedInUrl(page.url())) {
        return true;
      }
    }
    if (onTick) {
      await onTick(page).catch(() => {});
    }
    await new Promise((r) => setTimeout(r, 600));
  }
  throw new Error(`等待 ${adapter.name} 扫码登录超时，请重试`);
}

class SsoLoginManager {
  constructor() {
    this.activeBrowser = null;
    this.runToken = 0;
    this.state = {
      status: 'idle',
      mode: null,
      message: '',
      qrCodeDataUrl: null,
      currentPlatform: null,
      completedPlatforms: [],
      startedAt: null,
      finishedAt: null
    };
  }

  getStatus() {
    return { ...this.state };
  }

  setState(patch) {
    this.state = { ...this.state, ...patch };
  }

  async cancel() {
    this.runToken++;
    if (this.activeBrowser) {
      await this.activeBrowser.close().catch(() => {});
      this.activeBrowser = null;
    }
    this.setState({
      status: 'idle',
      mode: null,
      message: '',
      qrCodeDataUrl: null,
      currentPlatform: null,
      finishedAt: new Date().toISOString()
    });
  }

  async startQrLogin(adapters) {
    if (!adapters?.length) {
      throw new Error('没有可登录的平台');
    }

    if (this.activeBrowser) {
      await this.activeBrowser.close().catch(() => {});
      this.activeBrowser = null;
    }

    const token = ++this.runToken;
    const primary = adapters[0];
    this.setState({
      status: 'launching',
      mode: 'qr',
      message: `正在获取「${primary.name}」官方登录二维码…`,
      qrCodeDataUrl: null,
      currentPlatform: primary.id,
      completedPlatforms: [],
      startedAt: new Date().toISOString(),
      finishedAt: null
    });

    this._runQrLoginFlow(adapters, token).catch(() => {});
    return this.getStatus();
  }

  async _runQrLoginFlow(adapters, token) {
    let browser = null;
    try {
      browser = await launchHeadlessBrowser();
      if (token !== this.runToken) {
        await browser.close().catch(() => {});
        return;
      }
      this.activeBrowser = browser;

      const context = await browser.newContext({
        viewport: { width: 1200, height: 820 }
      });
      const page = await context.newPage();

      const primaryAdapter = adapters[0];
      const qrCfg = primaryAdapter.qrConfig || {
        tabSelector: '.qrcode_title',
        imgSelector: '#qr_img',
        hint: '请扫描下方二维码并在手机上确认登录…'
      };

      await page.goto(primaryAdapter.authEntryUrl, { waitUntil: 'networkidle', timeout: 35000 }).catch(() => {});
      if (token !== this.runToken) return;

      if (!primaryAdapter.isLoggedInUrl(page.url())) {
        if (qrCfg.tabSelector) {
          const qrTab = page.locator(qrCfg.tabSelector).first();
          if (await qrTab.isVisible().catch(() => false)) {
            await qrTab.click().catch(() => {});
            await page.waitForTimeout(800);
          }
        }

        const qrImg = page.locator(qrCfg.imgSelector).first();
        await qrImg.waitFor({ state: 'visible', timeout: 15000 });
        await page
          .waitForFunction(
            (sel) => {
              const img = document.querySelector(sel);
              return img && img.complete && img.naturalWidth > 50;
            },
            qrCfg.imgSelector,
            { timeout: 15000 }
          )
          .catch(() => {});

        const pngBuf = await qrImg.screenshot({ type: 'png' });
        const qrCodeDataUrl = `data:image/png;base64,${pngBuf.toString('base64')}`;

        if (token !== this.runToken) return;

        this.setState({
          status: 'waiting_qr',
          qrCodeDataUrl,
          message: qrCfg.hint || '请扫描下方二维码并在手机上确认登录…'
        });

        await waitForPlatformLogin(page, primaryAdapter, 180000, async (p) => {
          if (token !== this.runToken) return;
          const scannedVisible = await p
            .locator('.qr_success, .scan_success, #scan_success, .scan-success')
            .first()
            .isVisible()
            .catch(() => false);
          if (scannedVisible && this.state.status === 'waiting_qr') {
            this.setState({ message: '已扫码！请在手机上点击确认登录…' });
          }
        });
      }

      if (token !== this.runToken) return;

      this.setState({
        status: 'syncing',
        qrCodeDataUrl: null,
        message: `扫码成功！正在保存「${primaryAdapter.name}」会话状态…`
      });

      const completed = [];
      for (let i = 0; i < adapters.length; i++) {
        const adapter = adapters[i];
        if (token !== this.runToken) return;

        if (i > 0) {
          this.setState({
            status: 'syncing',
            currentPlatform: adapter.id,
            message: `已登录 ${completed.join('、')}，正在自动同步「${adapter.name}」登录态…`
          });
          await page.goto(adapter.authEntryUrl, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
          await waitForPlatformLogin(page, adapter, 60000);
        }

        await new Promise((r) => setTimeout(r, 800));

        const allCookies = await context.cookies();
        const matchedCookies = filterCookiesForDomains(allCookies, adapter.cookieDomains);
        sessionStore.setPlatformCookies(adapter.id, matchedCookies);

        try {
          const authInfo = await adapter.checkAuth();
          if (authInfo?.user) {
            sessionStore.setPlatformUser(adapter.id, authInfo.user);
          }
        } catch {
          // Non-fatal
        }

        completed.push(adapter.shortName);
        this.setState({ completedPlatforms: [...completed] });
      }

      if (token !== this.runToken) return;
      this.setState({
        status: 'success',
        qrCodeDataUrl: null,
        currentPlatform: null,
        message: `登录成功！已同步 ${completed.join('、')} 的会话状态。`,
        finishedAt: new Date().toISOString()
      });
    } catch (err) {
      if (token !== this.runToken) return;
      console.error('[SSO QR Error]', err);
      this.setState({
        status: 'error',
        qrCodeDataUrl: null,
        currentPlatform: null,
        message: err?.message || '扫码登录过程出现异常',
        finishedAt: new Date().toISOString()
      });
    } finally {
      if (browser) {
        await browser.close().catch(() => {});
      }
      if (this.activeBrowser === browser) {
        this.activeBrowser = null;
      }
    }
  }
}

export const ssoLoginManager = new SsoLoginManager();

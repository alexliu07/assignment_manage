import React, { useEffect, useState } from 'react';
import {
  X,
  QrCode,
  KeyRound,
  CheckCircle2,
  XCircle,
  Loader2,
  LogOut,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  RefreshCw
} from 'lucide-react';
import { api } from '../api.js';

function openPopupUrl(url) {
  if (!url) return;
  const width = Math.min(1220, Math.round(window.screen.availWidth * 0.85));
  const height = Math.min(820, Math.round(window.screen.availHeight * 0.85));
  const left = Math.max(20, Math.round((window.screen.availWidth - width) / 2));
  const top = Math.max(20, Math.round((window.screen.availHeight - height) / 2));
  const win = window.open(
    url,
    'nju_platform_portal',
    `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`
  );
  win?.focus?.();
}

export function AuthModal({ platforms, onClose, onAuthChanged, showToast }) {
  const [loginState, setLoginState] = useState({ status: 'idle', message: '', qrCodeDataUrl: null });
  const [qrSource, setQrSource] = useState('sso');
  const [expandedCookieId, setExpandedCookieId] = useState(null);
  const [expandedPwdId, setExpandedPwdId] = useState(null);
  const [cookieInputs, setCookieInputs] = useState({});
  const [pwdInputs, setPwdInputs] = useState({});
  const [busyPlatform, setBusyPlatform] = useState(null);

  const isPolling = ['launching', 'waiting_qr', 'syncing'].includes(loginState.status);

  useEffect(() => {
    api
      .getLoginStatus()
      .then((res) => {
        if (res.loginState && res.loginState.status !== 'error') {
          setLoginState(res.loginState);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let timer = null;
    if (isPolling) {
      timer = setInterval(async () => {
        try {
          const res = await api.getLoginStatus();
          const st = res.loginState || { status: 'idle' };
          setLoginState(st);
          if (st.status === 'success') {
            showToast(st.message || '登录成功，正在同步作业…', 'success');
            onAuthChanged?.(true);
          } else if (st.status === 'error') {
            showToast(st.message || '登录未完成', 'error');
          }
        } catch {
          // ignore poll blip
        }
      }, 800);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [isPolling]);

  const handleStartSsoQr = async () => {
    setQrSource('sso');
    try {
      const res = await api.startQrLogin();
      setLoginState(res.loginState);
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleStartPlatformQr = async (platformId) => {
    setQrSource(platformId);
    try {
      const res = await api.startPlatformQrLogin(platformId);
      setLoginState(res.loginState);
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleRefreshActiveQr = () => {
    if (qrSource === 'sso') handleStartSsoQr();
    else handleStartPlatformQr(qrSource);
  };

  const handleCancelLogin = async () => {
    await api.cancelLogin().catch(() => {});
    setLoginState({ status: 'idle', message: '', qrCodeDataUrl: null });
  };

  const handlePasswordLogin = async (platformId) => {
    const creds = pwdInputs[platformId] || {};
    const username = (creds.username || '').trim();
    const password = creds.password || '';
    const remember = creds.remember !== false; // default checked
    if (!username || !password) {
      showToast('请输入完整的账号和密码', 'error');
      return;
    }
    setBusyPlatform(platformId);
    try {
      await api.passwordLogin(platformId, username, password, remember);
      showToast(
        remember ? '登录成功！已加密记住账号密码（过期自动续登）' : '登录成功！正在同步该平台作业…',
        'success'
      );
      setExpandedPwdId(null);
      setPwdInputs((prev) => ({ ...prev, [platformId]: { username, password: '', remember } }));
      onAuthChanged?.(true);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusyPlatform(null);
    }
  };

  const handleForgetCredentials = async (platformId) => {
    await api.forgetCredentials(platformId);
    showToast('已清除本地保存的账号密码', 'info');
    onAuthChanged?.(false);
  };

  const handleImportCookie = async (platformId) => {
    const raw = (cookieInputs[platformId] || '').trim();
    if (!raw) {
      showToast('请先粘贴 Cookie 字符串', 'error');
      return;
    }
    setBusyPlatform(platformId);
    try {
      await api.importCookie(platformId, raw);
      showToast('Cookie 导入并验证成功！', 'success');
      setExpandedCookieId(null);
      setCookieInputs((prev) => ({ ...prev, [platformId]: '' }));
      onAuthChanged?.(true);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusyPlatform(null);
    }
  };

  const handleLogout = async (platformId = null) => {
    await api.logout(platformId);
    showToast(platformId ? '已清除该平台登录态' : '已退出所有平台', 'info');
    onAuthChanged?.(false);
  };

  const ssoPlatforms = platforms.filter((p) => p.authType === 'nju-sso');
  const independentPlatforms = platforms.filter((p) => p.authType !== 'nju-sso');

  const renderPlatformCard = (p) => {
    const isPasswordAuth = p.authType === 'password';
    const creds = pwdInputs[p.id] || {};
    return (
      <div key={p.id} className="platform-auth-card">
        <div className="platform-auth-top">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="platform-badge" style={{ background: p.accentColor }}>
                {p.shortName}
              </span>
              <strong>{p.name}</strong>
              {p.authenticated ? (
                <span className="status-pill graded">
                  <CheckCircle2 size={12} /> 已登录
                </span>
              ) : (
                <span className="status-pill overdue">
                  <XCircle size={12} /> 未登录
                </span>
              )}
              {p.hasSavedCredentials && (
                <span className="status-pill submitted" title="Token 过期时自动使用本地加密凭据无感续登">
                  自动续登
                </span>
              )}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 5 }}>
              {p.user?.name
                ? `当前账号：${p.user.name}${p.user.studentId ? ` (${p.user.studentId})` : ''}`
                : p.baseUrl}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6, flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {p.authType !== 'nju-sso' && p.supportsQr && (
              <button
                className="btn btn-sm btn-primary"
                disabled={isPolling}
                onClick={() => handleStartPlatformQr(p.id)}
              >
                <QrCode size={13} /> 扫码登录
              </button>
            )}
            {isPasswordAuth && (
              <button
                className="btn btn-sm btn-primary"
                onClick={() => setExpandedPwdId(expandedPwdId === p.id ? null : p.id)}
              >
                <KeyRound size={13} /> 账号密码登录
              </button>
            )}
            <button
              className="btn btn-sm"
              onClick={() => openPopupUrl(p.authEntryUrl || p.baseUrl)}
              title="使用 window.open 打开官方页面"
            >
              <ExternalLink size={13} /> 打开官网
            </button>
            {!isPasswordAuth && (
              <button
                className="btn btn-sm"
                onClick={() => setExpandedCookieId(expandedCookieId === p.id ? null : p.id)}
              >
                Cookie
                {expandedCookieId === p.id ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
            )}
            {p.authenticated && (
              <button
                className="btn btn-sm btn-ghost"
                title="退出该平台"
                onClick={() => handleLogout(p.id)}
              >
                <LogOut size={13} color="var(--danger)" />
              </button>
            )}
          </div>
        </div>

        {isPasswordAuth && expandedPwdId === p.id && (
          <form
            style={{
              marginTop: 12,
              paddingTop: 12,
              borderTop: '1px solid var(--border)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8
            }}
            onSubmit={(e) => {
              e.preventDefault();
              handlePasswordLogin(p.id);
            }}
          >
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input
                type="text"
                className="search-input"
                style={{ paddingLeft: 10 }}
                placeholder={p.usernameHint || '请输入账号 / 学工号'}
                value={creds.username || ''}
                onChange={(e) =>
                  setPwdInputs((prev) => ({
                    ...prev,
                    [p.id]: { ...(prev[p.id] || {}), username: e.target.value }
                  }))
                }
              />
              <input
                type="password"
                className="search-input"
                style={{ paddingLeft: 10 }}
                placeholder="请输入密码"
                value={creds.password || ''}
                onChange={(e) =>
                  setPwdInputs((prev) => ({
                    ...prev,
                    [p.id]: { ...(prev[p.id] || {}), password: e.target.value }
                  }))
                }
              />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={creds.remember !== false}
                  onChange={(e) =>
                    setPwdInputs((prev) => ({
                      ...prev,
                      [p.id]: { ...(prev[p.id] || {}), remember: e.target.checked }
                    }))
                  }
                />
                记住账号密码（本地 AES-256 加密，Token 过期自动无感续登）
              </label>

              <div style={{ display: 'flex', gap: 8 }}>
                {p.hasSavedCredentials && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => handleForgetCredentials(p.id)}
                  >
                    清除已存密码
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setExpandedPwdId(null)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-sm btn-primary"
                  disabled={busyPlatform === p.id}
                >
                  {busyPlatform === p.id ? '登录中…' : '立即登录并同步'}
                </button>
              </div>
            </div>
          </form>
        )}

        {!isPasswordAuth && expandedCookieId === p.id && (
          <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
            <textarea
              className="textarea-input"
              style={{ minHeight: 68, fontSize: 12 }}
              placeholder={`从浏览器开发者工具 (F12 -> Network -> Request Headers -> Cookie) 复制 ${p.baseUrl} 的 Cookie 粘贴至此…`}
              value={cookieInputs[p.id] || ''}
              onChange={(e) =>
                setCookieInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
              }
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
              <button
                className="btn btn-sm btn-primary"
                disabled={busyPlatform === p.id}
                onClick={() => handleImportCookie(p.id)}
              >
                {busyPlatform === p.id ? '校验中…' : '保存并校验 Cookie'}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>平台账号与登录管理</h2>
          <button className="btn btn-sm btn-ghost" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {loginState.status === 'waiting_qr' && loginState.qrCodeDataUrl ? (
          <div
            style={{
              background: 'var(--primary-soft)',
              borderRadius: 12,
              padding: 18,
              textAlign: 'center',
              border: '1px solid var(--primary-border)',
              marginBottom: 16
            }}
          >
            <img
              src={loginState.qrCodeDataUrl}
              alt="扫码登录二维码"
              style={{
                width: 190,
                height: 190,
                display: 'block',
                margin: '0 auto 10px',
                borderRadius: 8,
                background: '#fff',
                padding: 4,
                border: '1px solid var(--border)'
              }}
            />
            <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--primary)', marginBottom: 10 }}>
              {loginState.message}
            </div>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 8 }}>
              <button className="btn btn-sm" onClick={handleRefreshActiveQr}>
                <RefreshCw size={13} /> 刷新二维码
              </button>
              <button className="btn btn-sm btn-danger" onClick={handleCancelLogin}>
                取消
              </button>
            </div>
          </div>
        ) : isPolling ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              background: 'var(--primary-soft)',
              padding: '12px 14px',
              borderRadius: 10,
              border: '1px solid var(--primary-border)',
              marginBottom: 16
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--primary)', fontWeight: 600 }}>
              <Loader2 size={16} className="spin" style={{ flexShrink: 0 }} />
              <span>{loginState.message || '正在处理登录…'}</span>
            </span>
            <button className="btn btn-sm btn-danger" onClick={handleCancelLogin}>
              取消
            </button>
          </div>
        ) : (
          <div
            style={{
              padding: 16,
              borderRadius: 12,
              background: 'var(--primary-soft)',
              border: '1px solid var(--primary-border)',
              marginBottom: 16
            }}
          >
            <div style={{ fontWeight: 700, color: 'var(--primary)', marginBottom: 6 }}>
              南京大学统一身份认证（一次扫码自动同步 {ssoPlatforms.map((p) => p.shortName).join(' & ')}）
            </div>
            <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              使用微信或南大 APP 扫描官方二维码即可自动同步全部南大平台会话；下方独立账号平台（学习通、dotOJ、CPL OJ）各自单独登录。
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn btn-primary" onClick={handleStartSsoQr} style={{ flex: 1, minWidth: 180 }}>
                <QrCode size={15} /> 南大统一认证扫码登录
              </button>
              <button
                className="btn"
                onClick={() => openPopupUrl(ssoPlatforms[0]?.authEntryUrl || 'https://lms.nju.edu.cn')}
                style={{ flex: 1, minWidth: 180 }}
              >
                <ExternalLink size={15} /> 打开南大认证官网
              </button>
            </div>
          </div>
        )}

        {loginState.status === 'error' && loginState.message && (
          <div style={{ marginBottom: 12, fontSize: 12.5, color: 'var(--danger)' }}>
            {loginState.message}
          </div>
        )}
        {loginState.status === 'success' && loginState.message && (
          <div style={{ marginBottom: 12, fontSize: 12.5, color: 'var(--success)', fontWeight: 600 }}>
            {loginState.message}
          </div>
        )}

        {independentPlatforms.length > 0 && (
          <>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8, color: 'var(--text-secondary)' }}>
              独立账号平台（{independentPlatforms.filter((p) => p.authenticated).length}/{independentPlatforms.length}）
            </div>
            {independentPlatforms.map(renderPlatformCard)}
          </>
        )}

        <div style={{ fontSize: 13, fontWeight: 700, margin: '14px 0 8px', color: 'var(--text-secondary)' }}>
          南大统一认证平台（{ssoPlatforms.filter((p) => p.authenticated).length}/{ssoPlatforms.length}）
        </div>
        {ssoPlatforms.map(renderPlatformCard)}

        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14 }}>
          <button className="btn btn-sm btn-danger" onClick={() => handleLogout(null)}>
            <LogOut size={13} /> 清除全部会话
          </button>
          <button className="btn btn-sm" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
}

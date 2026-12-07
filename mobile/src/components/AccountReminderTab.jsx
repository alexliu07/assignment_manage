import React, { useState, useEffect } from 'react';
import {
  Bell,
  ShieldCheck,
  KeyRound,
  LogOut,
  BatteryCharging,
  RefreshCw,
  Monitor,
  Sun,
  Moon,
  Globe,
  CheckCircle2,
  Sparkles,
  Palette
} from 'lucide-react';
import { mobileApi } from '../services/mobileApi.js';
import { sessionStore } from '../services/mobileStore.js';
import {
  updateReminderSettings,
  sendTestNotification,
  getNotificationPermissionState,
  requestNotificationPermission
} from '../services/reminderEngine.js';
import {
  openBatteryOptimizationSettings,
  triggerImmediateBackgroundSync,
  pullNativeSyncReport,
  isNativeAndroid
} from '../services/nativeBridge.js';
import { useTheme } from '../theme.js';

function M3Switch({ checked, onChange, disabled = false }) {
  return (
    <label className="m3-switch" style={disabled ? { opacity: 0.45 } : undefined}>
      <input
        type="checkbox"
        checked={Boolean(checked)}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="m3-switch-track">
        <span className="m3-switch-thumb" />
      </span>
    </label>
  );
}

export function AccountReminderTab({ platforms, onAuthChanged, showToast }) {
  const {
    mode: themeMode,
    setMode: setThemeMode,
    dynamicColor,
    dynamicSupported,
    setDynamicColor
  } = useTheme();
  const [settings, setSettings] = useState(() => sessionStore.getReminderSettings());
  const [permState, setPermState] = useState('prompt');
  const [syncReport, setSyncReport] = useState(null);

  const [busyKey, setBusyKey] = useState(null);
  const [expandedCookieId, setExpandedCookieId] = useState(null);
  const [cookieInputs, setCookieInputs] = useState({});
  const [expandedPwdId, setExpandedPwdId] = useState(null);
  const [pwdInputs, setPwdInputs] = useState({});

  useEffect(() => {
    getNotificationPermissionState().then(setPermState);
    pullNativeSyncReport().then(setSyncReport);
  }, []);

  const handleWebViewLogin = async (mode) => {
    setBusyKey(`wv:${mode}`);
    try {
      const res = await mobileApi.loginWithWebView(mode);
      if (res.cancelled) return;
      showToast(`已成功同步登录：${res.synced.join('、')}`, 'success');
      onAuthChanged?.();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleImportCookie = async (platformId) => {
    const val = (cookieInputs[platformId] || '').trim();
    if (!val) {
      showToast('请先粘贴 Cookie 字符串', 'error');
      return;
    }
    setBusyKey(`cookie:${platformId}`);
    try {
      await mobileApi.importCookie(platformId, val);
      showToast('Cookie 导入并校验成功', 'success');
      setExpandedCookieId(null);
      setCookieInputs((prev) => ({ ...prev, [platformId]: '' }));
      onAuthChanged?.();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handlePasswordLogin = async (platformId) => {
    const entry = pwdInputs[platformId] || {};
    if (!entry.username?.trim() || !entry.password) {
      showToast('请输入账号和密码', 'error');
      return;
    }
    setBusyKey(`pwd:${platformId}`);
    try {
      await mobileApi.loginWithPassword(platformId, {
        username: entry.username.trim(),
        password: entry.password,
        remember: entry.remember !== false
      });
      showToast('登录成功，已记住凭据自动续签', 'success');
      setExpandedPwdId(null);
      setPwdInputs((prev) => ({
        ...prev,
        [platformId]: { username: entry.username.trim(), password: '', remember: true }
      }));
      onAuthChanged?.();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleLogout = async (platformId) => {
    await mobileApi.logoutPlatform(platformId, { forgetCredentials: true });
    showToast('已退出登录', 'info');
    onAuthChanged?.();
  };

  const patchSettings = async (patch) => {
    const next = await updateReminderSettings(patch);
    setSettings(next);
    showToast('提醒设置已保存', 'success');
  };

  const toggleLeadHour = (h) => {
    const cur = Array.isArray(settings.deadlineHours) ? settings.deadlineHours : [24, 6, 2];
    const next = cur.includes(h) ? cur.filter((x) => x !== h) : [...cur, h].sort((a, b) => b - a);
    patchSettings({ deadlineHours: next });
  };

  const handleTestNotify = async () => {
    const res = await sendTestNotification();
    showToast(res.message, res.ok ? 'success' : 'error');
  };

  const handleTriggerBgSync = async () => {
    try {
      await triggerImmediateBackgroundSync();
      showToast('已触发后台巡检任务，请留意通知栏', 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  return (
    <div>
      {/* 1. Material 3 Expressive Appearance & Material You Dynamic Color */}
      <div className="m3-group-header">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Palette size={14} /> 外观与动态取色
        </span>
      </div>
      <div className="m3-seg-group">
        <div className="m3-seg-item">
          <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 10 }}>深浅色模式</div>
          <div className="m3-connected-group">
            {[
              { id: 'system', label: '跟随系统', icon: Monitor },
              { id: 'light', label: '浅色', icon: Sun },
              { id: 'dark', label: '深色', icon: Moon }
            ].map((opt) => {
              const Icon = opt.icon;
              const active = themeMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`m3-connected-btn ${active ? 'active' : ''}`}
                  onClick={() => setThemeMode(opt.id)}
                >
                  <Icon size={14} /> {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="m3-seg-item">
          <div className="m-switch-row">
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Sparkles size={14} color="var(--primary)" />
                <strong style={{ fontSize: 13.5 }}>跟随系统壁纸动态取色</strong>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                {dynamicSupported
                  ? 'Material You (Android 12+) 已就绪，关闭时使用经典南大紫'
                  : '仅支持 Android 12+ 设备，当前使用经典南大紫主题'}
              </div>
            </div>
            <M3Switch
              checked={dynamicColor && dynamicSupported}
              disabled={!dynamicSupported}
              onChange={(val) => {
                setDynamicColor(val);
                showToast(val ? '已切换为系统壁纸动态取色' : '已恢复经典南大紫主题', 'success');
              }}
            />
          </div>
        </div>
      </div>

      {/* 2. Reminder & Background Sync Settings */}
      <div className="m3-group-header">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Bell size={14} /> 新作业与临期提醒
        </span>
      </div>

      {isNativeAndroid() && permState !== 'granted' && (
        <div className="m-banner warning">
          <span>尚未授予通知权限，无法弹出提醒</span>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={async () => {
              const p = await requestNotificationPermission();
              setPermState(p);
            }}
          >
            立即授权
          </button>
        </div>
      )}

      <div className="m3-seg-group">
        <div className="m3-seg-item">
          <div className="m-switch-row">
            <div>
              <strong style={{ fontSize: 13.5 }}>开启作业提醒总开关</strong>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                已提交或已批改的作业会自动取消后续提醒
              </div>
            </div>
            <M3Switch
              checked={settings.enabled}
              onChange={(val) => patchSettings({ enabled: val })}
            />
          </div>
        </div>

        <div className="m3-seg-item">
          <div className="m-switch-row">
            <div>
              <strong style={{ fontSize: 13.5 }}>发现新作业立即通知</strong>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                Android WorkManager 后台低功耗定时巡检 5 个平台
              </div>
            </div>
            <M3Switch
              checked={settings.notifyNewAssignments}
              onChange={(val) => patchSettings({ notifyNewAssignments: val })}
            />
          </div>
        </div>

        <div className="m3-seg-item">
          <div className="m-switch-row">
            <div>
              <strong style={{ fontSize: 13.5 }}>后台巡检间隔</strong>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                {syncReport?.lastSyncAt
                  ? `上次巡检：${new Date(syncReport.lastSyncAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
                  : '联网时自动运行'}
              </div>
            </div>
            <select
              className="m-select"
              value={settings.syncIntervalMinutes || 30}
              onChange={(e) => patchSettings({ syncIntervalMinutes: Number(e.target.value) })}
            >
              <option value={15}>每 15 分钟</option>
              <option value={30}>每 30 分钟</option>
              <option value={60}>每 1 小时</option>
              <option value={120}>每 2 小时</option>
            </select>
          </div>
        </div>

        <div className="m3-seg-item">
          <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 9 }}>临期倒计时提醒节点</div>
          <div className="m3-connected-group">
            {[
              { h: 24, label: '提前 24h' },
              { h: 6, label: '提前 6h' },
              { h: 2, label: '提前 2h' }
            ].map((item) => {
              const active = (settings.deadlineHours || []).includes(item.h);
              return (
                <button
                  key={item.h}
                  type="button"
                  className={`m3-connected-btn ${active ? 'active' : ''}`}
                  onClick={() => toggleLeadHour(item.h)}
                >
                  {active ? '✓ ' : ''}
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="m3-seg-item">
          <div className="m-switch-row">
            <div>
              <strong style={{ fontSize: 13.5 }}>夜间免打扰（23:00 – 07:30）</strong>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                非 2h 极紧急通知自动顺延至早 07:30 提醒
              </div>
            </div>
            <M3Switch
              checked={settings.quietHoursEnabled}
              onChange={(val) => patchSettings({ quietHoursEnabled: val })}
            />
          </div>
        </div>

        <div className="m3-seg-item">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-tonal btn-sm" style={{ flex: 1 }} onClick={handleTestNotify}>
              <Bell size={13} /> 测试通知
            </button>
            <button type="button" className="btn btn-tonal btn-sm" style={{ flex: 1 }} onClick={handleTriggerBgSync}>
              <RefreshCw size={13} /> 立即巡检
            </button>
            <button
              type="button"
              className="btn btn-sm btn-block"
              onClick={() => openBatteryOptimizationSettings()}
            >
              <BatteryCharging size={14} /> 加入电池优化白名单（防杀后台）
            </button>
          </div>
        </div>
      </div>

      {/* 3. Platform Accounts */}
      <div className="m3-group-header">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <ShieldCheck size={14} /> 平台账号管理
        </span>
      </div>

      <div className="m3-spotlight" style={{ cursor: 'default', marginBottom: 10 }}>
        <div className="m3-spotlight-eyebrow">
          <span>一键原生 WebView 登录</span>
        </div>
        <div style={{ fontSize: 13, opacity: 0.9, marginBottom: 12, lineHeight: 1.5 }}>
          内置原生浏览器完成统一身份认证，自动同步 LMS & AMS Cookie 至本机。
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ flex: 1 }}
            disabled={busyKey !== null}
            onClick={() => handleWebViewLogin('nju-sso')}
          >
            <Globe size={13} />
            {busyKey === 'wv:nju-sso' ? '登录中…' : '南大 SSO'}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            style={{ flex: 1, background: 'var(--md-sys-color-surface)', color: 'var(--md-sys-color-on-surface)' }}
            disabled={busyKey !== null}
            onClick={() => handleWebViewLogin('chaoxing')}
          >
            <Globe size={13} />
            {busyKey === 'wv:chaoxing' ? '登录中…' : '学习通登录'}
          </button>
        </div>
      </div>

      <div className="m3-seg-group">
        {platforms.map((p) => {
          const isPwd = p.authType === 'password';
          const pwdState = pwdInputs[p.id] || {
            username: p.savedUsername || p.user?.studentId || '',
            password: '',
            remember: true
          };
          return (
            <div key={p.id} className="m3-seg-item">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className="platform-badge" style={{ background: p.accentColor }}>
                      {p.shortName}
                    </span>
                    <strong style={{ fontSize: 14 }}>{p.name}</strong>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                    {p.authenticated ? (
                      <span style={{ color: 'var(--success)', fontWeight: 700 }}>
                        <CheckCircle2 size={12} style={{ verticalAlign: -2, marginRight: 3 }} />
                        已登录：{p.user?.name || p.user?.studentId || '已连接'}
                        {p.hasSavedCredentials ? ' · 自动续签' : ''}
                      </span>
                    ) : (
                      '未登录'
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  {isPwd ? (
                    <button
                      type="button"
                      className="btn btn-tonal btn-sm"
                      onClick={() => setExpandedPwdId((v) => (v === p.id ? null : p.id))}
                    >
                      <KeyRound size={12} /> {p.authenticated ? '重登' : '登录'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setExpandedCookieId((v) => (v === p.id ? null : p.id))}
                    >
                      Cookie
                    </button>
                  )}
                  {p.authenticated && (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger btn-icon"
                      onClick={() => handleLogout(p.id)}
                      title="退出登录"
                    >
                      <LogOut size={13} />
                    </button>
                  )}
                </div>
              </div>

              {expandedPwdId === p.id && isPwd && (
                <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <input
                    className="m-input"
                    placeholder={p.usernameHint || '账号 / 学号'}
                    value={pwdState.username}
                    onChange={(e) =>
                      setPwdInputs((prev) => ({
                        ...prev,
                        [p.id]: { ...pwdState, username: e.target.value }
                      }))
                    }
                  />
                  <input
                    className="m-input"
                    type="password"
                    placeholder="密码（保存于本机自动续签 Token）"
                    value={pwdState.password}
                    onChange={(e) =>
                      setPwdInputs((prev) => ({
                        ...prev,
                        [p.id]: { ...pwdState, password: e.target.value }
                      }))
                    }
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busyKey === `pwd:${p.id}`}
                    onClick={() => handlePasswordLogin(p.id)}
                  >
                    {busyKey === `pwd:${p.id}` ? '登录中…' : '登录并记住账号'}
                  </button>
                </div>
              )}

              {expandedCookieId === p.id && !isPwd && (
                <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <textarea
                    className="m-textarea"
                    style={{ minHeight: 70, fontSize: 12 }}
                    placeholder={`粘贴 ${p.shortName} 的 Cookie 字符串…`}
                    value={cookieInputs[p.id] || ''}
                    onChange={(e) =>
                      setCookieInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
                    }
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busyKey === `cookie:${p.id}`}
                    onClick={() => handleImportCookie(p.id)}
                  >
                    {busyKey === `cookie:${p.id}` ? '校验中…' : '导入并校验 Cookie'}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

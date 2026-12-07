import React, { useEffect, useMemo, useState, useCallback } from 'react';
import { App as CapApp } from '@capacitor/app';
import {
  CheckSquare,
  ListTodo,
  FolderOpen,
  UserCircle2,
  RefreshCw,
  Search,
  AlertTriangle,
  KeyRound,
  Sparkles,
  Monitor,
  Sun,
  Moon,
  ArrowRight,
  Clock
} from 'lucide-react';
import { mobileApi } from './services/mobileApi.js';
import { initReminderEngine } from './services/reminderEngine.js';
import { isNativeAndroid } from './services/nativeBridge.js';
import { AssignmentCard, getCountdown, formatDateTime } from './components/AssignmentCard.jsx';
import { AssignmentSheet } from './components/AssignmentSheet.jsx';
import { CoursewareTab } from './components/CoursewareTab.jsx';
import { AccountReminderTab } from './components/AccountReminderTab.jsx';
import { useTheme } from './theme.js';

function groupAssignmentsForM3(list) {
  const now = Date.now();
  const urgent24h = [];
  const thisWeek = [];
  const laterPending = [];
  const completed = [];

  for (const a of list) {
    if (a.status !== 'pending') {
      completed.push(a);
      continue;
    }
    const dl = a.deadline ? Date.parse(a.deadline) : Number.MAX_SAFE_INTEGER;
    const diff = dl - now;
    if (diff > 0 && diff <= 24 * 3600 * 1000) {
      urgent24h.push(a);
    } else if (diff > 0 && diff <= 7 * 24 * 3600 * 1000) {
      thisWeek.push(a);
    } else {
      laterPending.push(a);
    }
  }

  const groups = [];
  if (urgent24h.length) groups.push({ key: 'urgent24h', label: `24 小时内紧急 · ${urgent24h.length}`, urgent: true, items: urgent24h });
  if (thisWeek.length) groups.push({ key: 'thisWeek', label: `本周待办 · ${thisWeek.length}`, urgent: false, items: thisWeek });
  if (laterPending.length) groups.push({ key: 'later', label: `更晚截止 · ${laterPending.length}`, urgent: false, items: laterPending });
  if (completed.length) groups.push({ key: 'completed', label: `已提交 / 已批改 / 已结束 · ${completed.length}`, urgent: false, items: completed });
  return groups;
}

export default function App() {
  const { mode: themeMode, cycleMode } = useTheme();
  const [tab, setTab] = useState('todo'); // 'todo' | 'all' | 'courseware' | 'account'

  const [platforms, setPlatforms] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [platformErrors, setPlatformErrors] = useState({});
  const [updatedAt, setUpdatedAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const [search, setSearch] = useState('');
  const [platformFilter, setPlatformFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const [coursewareItems, setCoursewareItems] = useState([]);
  const [cwLoading, setCwLoading] = useState(false);
  const [cwSyncing, setCwSyncing] = useState(false);
  const [cwLoaded, setCwLoaded] = useState(false);

  const [selectedAssignment, setSelectedAssignment] = useState(null);
  const [toast, setToast] = useState(null);

  const showToast = useCallback((message, type = 'info') => {
    setToast({ message, type, id: Date.now() });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!isNativeAndroid()) return;
    const listener = CapApp.addListener('backButton', () => {
      if (selectedAssignment) {
        setSelectedAssignment(null);
      } else if (tab !== 'todo') {
        setTab('todo');
      } else {
        CapApp.minimizeApp().catch(() => {});
      }
    });
    return () => {
      listener.then((l) => l.remove()).catch(() => {});
    };
  }, [selectedAssignment, tab]);

  const loadPlatforms = useCallback(async (verify = false) => {
    const res = await mobileApi.getPlatforms(verify);
    setPlatforms(res.platforms || []);
    return res.platforms || [];
  }, []);

  const loadAssignments = useCallback(
    async (refresh = false) => {
      setSyncing(true);
      try {
        const res = await mobileApi.getAssignments({ refresh });
        setAssignments(res.assignments || []);
        setPlatformErrors(res.platformErrors || {});
        setUpdatedAt(res.updatedAt || null);
        if (refresh) {
          const newCnt = res.reminderSummary?.newCount || 0;
          const schedCnt = res.reminderSummary?.scheduledCount || 0;
          showToast(
            newCnt > 0
              ? `发现 ${newCnt} 项新作业！已更新 ${schedCnt} 条临期提醒`
              : `已同步 ${res.assignments?.length || 0} 项作业与测试`,
            'success'
          );
        }
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setSyncing(false);
        setLoading(false);
      }
    },
    [showToast]
  );

  const loadCourseware = useCallback(
    async (refresh = false) => {
      if (!cwLoaded) setCwLoading(true);
      setCwSyncing(true);
      try {
        const res = await mobileApi.getCourseware({ refresh });
        setCoursewareItems(res.items || []);
        setCwLoaded(true);
        if (refresh) {
          showToast(`已同步 ${res.items?.length || 0} 项课件与章节`, 'success');
        }
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setCwLoading(false);
        setCwSyncing(false);
      }
    },
    [cwLoaded, showToast]
  );

  useEffect(() => {
    (async () => {
      await initReminderEngine();
      const list = await loadPlatforms(false);
      if (list.some((p) => p.authenticated)) {
        await loadAssignments(false);
      } else {
        setLoading(false);
      }
    })();
  }, [loadPlatforms, loadAssignments]);

  useEffect(() => {
    if (tab === 'courseware' && !cwLoaded && platforms.some((p) => p.authenticated)) {
      loadCourseware(false);
    }
  }, [tab, cwLoaded, platforms, loadCourseware]);

  const stats = useMemo(() => {
    let pending = 0;
    let urgent = 0;
    let submitted = 0;
    let graded = 0;
    for (const a of assignments) {
      if (a.status === 'pending') {
        pending++;
        if (getCountdown(a.deadline, a.status).isUrgent) urgent++;
      } else if (a.status === 'submitted') submitted++;
      else if (a.status === 'graded') graded++;
    }
    return { pending, urgent, submitted, graded };
  }, [assignments]);

  // Spotlight: the single soonest upcoming pending assignment
  const spotlightItem = useMemo(() => {
    const now = Date.now();
    const candidates = assignments.filter(
      (a) => a.status === 'pending' && a.deadline && Date.parse(a.deadline) > now
    );
    if (!candidates.length) return null;
    candidates.sort((a, b) => Date.parse(a.deadline) - Date.parse(b.deadline));
    return candidates[0];
  }, [assignments]);

  const spotlightCountdown = spotlightItem
    ? getCountdown(spotlightItem.deadline, spotlightItem.status)
    : null;
  const spotlightUnder24h =
    spotlightItem && Date.parse(spotlightItem.deadline) - Date.now() <= 24 * 3600 * 1000;

  const displayedAssignments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assignments.filter((a) => {
      if (tab === 'todo' && a.status !== 'pending') return false;
      if (tab === 'all' && statusFilter !== 'all') {
        if (statusFilter === 'urgent') {
          if (a.status !== 'pending' || !getCountdown(a.deadline, a.status).isUrgent) return false;
        } else if (a.status !== statusFilter) {
          return false;
        }
      }
      if (platformFilter !== 'all' && a.platform !== platformFilter) return false;
      if (q) {
        const hay = `${a.title} ${a.courseName} ${a.platformName} ${a.platformShortName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [assignments, tab, statusFilter, platformFilter, search]);

  const groupedAssignments = useMemo(
    () => groupAssignmentsForM3(displayedAssignments),
    [displayedAssignments]
  );

  const anyAuthed = platforms.some((p) => p.authenticated);
  const expiredPlatforms = Object.entries(platformErrors)
    .filter(([, err]) => err?.code === 'AUTH_EXPIRED')
    .map(([id]) => platforms.find((p) => p.id === id)?.shortName || id);

  const handleAuthChanged = async () => {
    const list = await loadPlatforms(false);
    if (list.some((p) => p.authenticated)) {
      await loadAssignments(true);
    } else {
      setAssignments([]);
      setCoursewareItems([]);
    }
  };

  const topTitle =
    tab === 'todo'
      ? '待办作业'
      : tab === 'all'
        ? '全部任务'
        : tab === 'courseware'
          ? '课程课件'
          : '提醒与账号';

  return (
    <div className="m-shell">
      {/* Expressive Top App Bar */}
      <header className="m-topbar">
        <div className="m-brand">
          <div className="m-brand-badge">南</div>
          <div>
            <div className="m-brand-title">{topTitle}</div>
            <div className="m-brand-sub">
              {updatedAt
                ? `更新于 ${new Date(updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
                : '南大作业助手 · Material 3 Expressive'}
            </div>
          </div>
        </div>

        <div className="m-topbar-actions">
          <button
            type="button"
            className="btn btn-icon"
            onClick={cycleMode}
            title="切换深浅色模式"
          >
            {themeMode === 'system' ? (
              <Monitor size={16} />
            ) : themeMode === 'dark' ? (
              <Moon size={16} />
            ) : (
              <Sun size={16} />
            )}
          </button>
        </div>
      </header>

      {/* Main Scroll Body */}
      <main className="m-scroll">
        {expiredPlatforms.length > 0 && tab !== 'account' && (
          <div className="m-banner warning">
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <AlertTriangle size={15} />
              {expiredPlatforms.join('、')} 登录已过期
            </span>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => setTab('account')}>
              去登录
            </button>
          </div>
        )}

        {(tab === 'todo' || tab === 'all') && (
          <>
            {!anyAuthed && !loading ? (
              <div className="m-empty">
                <div className="m3-scallop">
                  <KeyRound size={28} />
                </div>
                <h3>欢迎使用南大作业助手</h3>
                <p>
                  整合智汇南雍、作业提交系统、学习通与两大 C 语言 OJ，支持原生文件上传、新作业后台推送与截止前 24h / 6h / 2h 精准提醒。
                </p>
                <button type="button" className="btn btn-primary" onClick={() => setTab('account')}>
                  <KeyRound size={15} /> 登录平台账号
                </button>
              </div>
            ) : (
              <>
                {/* Expressive Next-Deadline Spotlight Card (on Todo Home) */}
                {tab === 'todo' && spotlightItem && !search && platformFilter === 'all' && (
                  <div
                    className={`m3-spotlight ${spotlightUnder24h ? 'urgent' : ''}`}
                    onClick={() => setSelectedAssignment(spotlightItem)}
                  >
                    <div className="m3-spotlight-eyebrow">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <Clock size={13} />
                        {spotlightUnder24h ? '最紧急 · 24 小时内截止' : '下一项最近截止'}
                      </span>
                      <span>{spotlightItem.platformShortName}</span>
                    </div>
                    <div className="m3-spotlight-countdown">
                      {spotlightCountdown?.text || '即将截止'}
                    </div>
                    <h3 className="m3-spotlight-title">{spotlightItem.title}</h3>
                    <div className="m3-spotlight-footer">
                      <span className="m3-spotlight-meta">
                        {spotlightItem.courseName} · {formatDateTime(spotlightItem.deadline)}
                      </span>
                      <span className="m3-spotlight-cta">
                        去处理 <ArrowRight size={13} />
                      </span>
                    </div>
                  </div>
                )}

                {tab === 'todo' && (
                  <div className="m-stats">
                    <div className="m-stat" onClick={() => setTab('todo')}>
                      <div className="m-stat-val" style={{ color: 'var(--primary)' }}>{stats.pending}</div>
                      <div className="m-stat-lbl">待完成</div>
                    </div>
                    <div className="m-stat" onClick={() => { setTab('all'); setStatusFilter('urgent'); }}>
                      <div className="m-stat-val" style={{ color: 'var(--danger)' }}>{stats.urgent}</div>
                      <div className="m-stat-lbl">即将截止</div>
                    </div>
                    <div className="m-stat" onClick={() => { setTab('all'); setStatusFilter('submitted'); }}>
                      <div className="m-stat-val" style={{ color: 'var(--info)' }}>{stats.submitted}</div>
                      <div className="m-stat-lbl">已提交</div>
                    </div>
                    <div className="m-stat" onClick={() => { setTab('all'); setStatusFilter('graded'); }}>
                      <div className="m-stat-val" style={{ color: 'var(--success)' }}>{stats.graded}</div>
                      <div className="m-stat-lbl">已批改</div>
                    </div>
                  </div>
                )}

                <div className="m-search">
                  <Search size={16} />
                  <input
                    className="m-input"
                    placeholder="搜索作业、测试标题或课程…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>

                {tab === 'all' && (
                  <div className="m-chip-row">
                    {[
                      { id: 'all', label: '全部状态' },
                      { id: 'pending', label: `待完成 (${stats.pending})` },
                      { id: 'urgent', label: `即将截止 (${stats.urgent})` },
                      { id: 'submitted', label: `已提交 (${stats.submitted})` },
                      { id: 'graded', label: `已批改 (${stats.graded})` },
                      { id: 'overdue', label: '已截止' }
                    ].map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className={`m-chip ${statusFilter === s.id ? 'active' : ''}`}
                        onClick={() => setStatusFilter(s.id)}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                )}

                <div className="m-chip-row">
                  <button
                    type="button"
                    className={`m-chip ${platformFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setPlatformFilter('all')}
                  >
                    全部平台
                  </button>
                  {platforms.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`m-chip ${platformFilter === p.id ? 'active' : ''}`}
                      onClick={() => setPlatformFilter(p.id)}
                    >
                      {p.shortName}
                    </button>
                  ))}
                </div>

                {loading ? (
                  <div className="m-empty">
                    <RefreshCw size={26} className="spin" color="var(--primary)" />
                    <h3>正在加载作业列表…</h3>
                  </div>
                ) : groupedAssignments.length === 0 ? (
                  <div className="m-empty">
                    <div className="m3-scallop">
                      <Sparkles size={28} />
                    </div>
                    <h3>{tab === 'todo' ? '全部清空，暂无待交作业！' : '暂无符合条件的作业'}</h3>
                    <p>
                      {tab === 'todo'
                        ? '太棒了，Android 后台将继续按计划为你监测新作业。'
                        : '试试切换筛选条件或点击右下角同步。'}
                    </p>
                  </div>
                ) : (
                  groupedAssignments.map((group) => (
                    <div key={group.key}>
                      <div className={`m3-group-header ${group.urgent ? 'urgent' : ''}`}>
                        <span>{group.label}</span>
                      </div>
                      <div className="m3-seg-group">
                        {group.items.map((a) => (
                          <AssignmentCard
                            key={a.uid}
                            assignment={a}
                            onSelect={setSelectedAssignment}
                          />
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </>
            )}
          </>
        )}

        {tab === 'courseware' && (
          <CoursewareTab
            items={coursewareItems}
            loading={cwLoading}
            syncing={cwSyncing}
            onRefresh={() => loadCourseware(true)}
            showToast={showToast}
            onItemsChanged={() => loadCourseware(false)}
          />
        )}

        {tab === 'account' && (
          <AccountReminderTab
            platforms={platforms}
            onAuthChanged={handleAuthChanged}
            showToast={showToast}
          />
        )}
      </main>

      {/* M3 Expressive Floating Sync FAB */}
      {anyAuthed && tab !== 'account' && (
        <button
          type="button"
          className="m3-fab"
          disabled={tab === 'courseware' ? cwSyncing : syncing}
          onClick={() => (tab === 'courseware' ? loadCourseware(true) : loadAssignments(true))}
        >
          <RefreshCw size={18} className={(tab === 'courseware' ? cwSyncing : syncing) ? 'spin' : ''} />
          <span>
            {(tab === 'courseware' ? cwSyncing : syncing)
              ? '同步中…'
              : tab === 'courseware'
                ? '同步课件'
                : '同步作业'}
          </span>
        </button>
      )}

      {/* M3 Expressive Bottom Navigation Bar with Pill Active Indicator */}
      <nav className="m-bottom-nav">
        <button
          type="button"
          className={`m-nav-btn ${tab === 'todo' ? 'active' : ''}`}
          onClick={() => setTab('todo')}
        >
          <span className="m-nav-pill">
            <CheckSquare size={20} />
            {stats.pending > 0 && <span className="m-nav-badge">{stats.pending}</span>}
          </span>
          <span>待办</span>
        </button>

        <button
          type="button"
          className={`m-nav-btn ${tab === 'all' ? 'active' : ''}`}
          onClick={() => setTab('all')}
        >
          <span className="m-nav-pill">
            <ListTodo size={20} />
          </span>
          <span>全部</span>
        </button>

        <button
          type="button"
          className={`m-nav-btn ${tab === 'courseware' ? 'active' : ''}`}
          onClick={() => setTab('courseware')}
        >
          <span className="m-nav-pill">
            <FolderOpen size={20} />
          </span>
          <span>课件</span>
        </button>

        <button
          type="button"
          className={`m-nav-btn ${tab === 'account' ? 'active' : ''}`}
          onClick={() => setTab('account')}
        >
          <span className="m-nav-pill">
            <UserCircle2 size={20} />
          </span>
          <span>提醒与账号</span>
        </button>
      </nav>

      {/* Assignment Detail & Upload Sheet */}
      {selectedAssignment && (
        <AssignmentSheet
          assignment={selectedAssignment}
          onClose={() => setSelectedAssignment(null)}
          onSubmitted={() => loadAssignments(true)}
          showToast={showToast}
        />
      )}

      {toast && <div className={`m-toast ${toast.type}`}>{toast.message}</div>}
    </div>
  );
}

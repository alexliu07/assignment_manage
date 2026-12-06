import React, { useEffect, useMemo, useState, useCallback } from 'react';
import { KeyRound, RefreshCw, Inbox, AlertTriangle } from 'lucide-react';
import { api } from './api.js';
import { Sidebar } from './components/Sidebar.jsx';
import { HeaderBar } from './components/HeaderBar.jsx';
import { StatsStrip } from './components/StatsStrip.jsx';
import { AssignmentCard, formatDateTime } from './components/AssignmentCard.jsx';
import { AssignmentDrawer } from './components/AssignmentDrawer.jsx';
import { AuthModal } from './components/AuthModal.jsx';
import { CoursewareView } from './components/CoursewareView.jsx';

export default function App() {
  const [activeTab, setActiveTab] = useState('assignments'); // 'assignments' | 'courseware'
  const [platforms, setPlatforms] = useState([]);

  // Assignments & Tests state
  const [courses, setCourses] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [platformErrors, setPlatformErrors] = useState({});
  const [updatedAt, setUpdatedAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const [statusFilter, setStatusFilter] = useState('all');
  const [platformFilter, setPlatformFilter] = useState('all');
  const [courseFilter, setCourseFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('smart');

  // Courseware & Chapters state (strictly separate from assignments!)
  const [coursewareItems, setCoursewareItems] = useState([]);
  const [coursewareUpdatedAt, setCoursewareUpdatedAt] = useState(null);
  const [coursewareLoading, setCoursewareLoading] = useState(false);
  const [coursewareSyncing, setCoursewareSyncing] = useState(false);
  const [coursewareLoadedOnce, setCoursewareLoadedOnce] = useState(false);

  const [cwCategoryFilter, setCwCategoryFilter] = useState('all');
  const [cwPlatformFilter, setCwPlatformFilter] = useState('all');
  const [cwCourseFilter, setCwCourseFilter] = useState('all');
  const [cwSearchQuery, setCwSearchQuery] = useState('');

  const [selectedAssignment, setSelectedAssignment] = useState(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [toast, setToast] = useState(null);

  const showToast = useCallback((message, type = 'info') => {
    setToast({ message, type, id: Date.now() });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3800);
    return () => clearTimeout(t);
  }, [toast]);

  const loadPlatforms = useCallback(async (verify = false) => {
    const res = await api.getPlatforms(verify);
    setPlatforms(res.platforms || []);
    return res.platforms || [];
  }, []);

  const loadAssignments = useCallback(
    async (refresh = false) => {
      setSyncing(true);
      try {
        const res = await api.getAssignments({ refresh });
        setCourses(res.courses || []);
        setAssignments(res.assignments || []);
        setPlatformErrors(res.platformErrors || {});
        setUpdatedAt(res.updatedAt || null);
        if (refresh) {
          const errCount = Object.values(res.platformErrors || {}).filter(
            (e) => e.code !== 'NOT_LOGGED_IN'
          ).length;
          if (errCount > 0) {
            showToast('部分平台同步失败或登录已过期，请检查提示', 'error');
          } else {
            showToast(`已同步最新作业与测试（共 ${res.assignments?.length || 0} 项）`, 'success');
          }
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
      if (!coursewareLoadedOnce) setCoursewareLoading(true);
      setCoursewareSyncing(true);
      try {
        const res = await api.getCourseware({ refresh });
        setCoursewareItems(res.items || []);
        setCoursewareUpdatedAt(res.updatedAt || null);
        setCoursewareLoadedOnce(true);
        if (refresh) {
          showToast(`已同步最新课件与章节（共 ${res.items?.length || 0} 项）`, 'success');
        }
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setCoursewareLoading(false);
        setCoursewareSyncing(false);
      }
    },
    [coursewareLoadedOnce, showToast]
  );

  useEffect(() => {
    (async () => {
      try {
        const list = await loadPlatforms(false);
        const anyAuthed = list.some((p) => p.authenticated);
        if (anyAuthed) {
          await loadAssignments(false);
        } else {
          setLoading(false);
        }
      } catch {
        setLoading(false);
      }
    })();
  }, [loadPlatforms, loadAssignments]);

  // Auto-refresh assignments when the user gets AC inside an opened /ide window
  useEffect(() => {
    const onMsg = (ev) => {
      if (ev.data?.type === 'nju-oj-submitted') {
        loadAssignments(true);
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [loadAssignments]);

  // Lazily load courseware the first time user switches to the 课程课件 tab
  useEffect(() => {
    if (activeTab === 'courseware' && !coursewareLoadedOnce && platforms.some((p) => p.authenticated)) {
      loadCourseware(false);
    }
  }, [activeTab, coursewareLoadedOnce, platforms, loadCourseware]);

  const filteredAssignments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const now = Date.now();

    const list = assignments.filter((a) => {
      if (platformFilter !== 'all' && a.platform !== platformFilter) return false;
      if (courseFilter !== 'all' && `${a.platform}:${a.courseName}` !== courseFilter) return false;
      if (typeFilter !== 'all' && (a.itemType || 'homework') !== typeFilter) return false;

      if (statusFilter === 'urgent') {
        if (a.status !== 'pending' || !a.deadline) return false;
        const diff = Date.parse(a.deadline) - now;
        if (diff < 0 || diff > 48 * 3600 * 1000) return false;
      } else if (statusFilter !== 'all' && a.status !== statusFilter) {
        return false;
      }

      if (q) {
        const hay = `${a.title} ${a.courseName} ${a.platformName} ${a.platformShortName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    const statusWeight = { pending: 0, submitted: 1, graded: 2, overdue: 3 };
    return [...list].sort((a, b) => {
      const da = a.deadline ? Date.parse(a.deadline) : Number.MAX_SAFE_INTEGER;
      const db = b.deadline ? Date.parse(b.deadline) : Number.MAX_SAFE_INTEGER;

      if (sortBy === 'deadline_asc') return da - db;
      if (sortBy === 'deadline_desc') {
        const xa = a.deadline ? Date.parse(a.deadline) : 0;
        const xb = b.deadline ? Date.parse(b.deadline) : 0;
        return xb - xa;
      }
      if (sortBy === 'course') {
        const cmp = (a.courseName || '').localeCompare(b.courseName || '', 'zh-CN');
        if (cmp !== 0) return cmp;
        return da - db;
      }

      const wa = statusWeight[a.status] ?? 9;
      const wb = statusWeight[b.status] ?? 9;
      if (wa !== wb) return wa - wb;
      if (a.status === 'pending') return da - db;
      const xa = a.deadline ? Date.parse(a.deadline) : 0;
      const xb = b.deadline ? Date.parse(b.deadline) : 0;
      return xb - xa;
    });
  }, [assignments, platformFilter, courseFilter, statusFilter, typeFilter, searchQuery, sortBy]);

  const filteredCourseware = useMemo(() => {
    const q = cwSearchQuery.trim().toLowerCase();
    return coursewareItems.filter((item) => {
      if (cwPlatformFilter !== 'all' && item.platform !== cwPlatformFilter) return false;
      if (cwCourseFilter !== 'all' && `${item.platform}:${item.courseName}` !== cwCourseFilter) return false;
      if (cwCategoryFilter !== 'all' && item.category !== cwCategoryFilter) return false;
      if (q) {
        const fileNames = (item.files || []).map((f) => f.name).join(' ');
        const hay = `${item.title} ${item.courseName} ${item.sectionName} ${fileNames} ${item.platformName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [coursewareItems, cwPlatformFilter, cwCourseFilter, cwCategoryFilter, cwSearchQuery]);

  const handleMarkLmsRead = useCallback(
    async (item, uploadId = null) => {
      if (!item?.activityId) return;
      try {
        const res = await api.markCoursewareRead(item.platform, item.activityId, uploadId);
        const isFull = res.result?.completeness === 'full' || !item.hasRequirement;
        setCoursewareItems((prev) =>
          prev.map((x) =>
            x.uid === item.uid
              ? {
                  ...x,
                  readState: isFull ? 'completed' : 'pending',
                  statusText: isFull ? (x.hasRequirement ? '已完成' : '已读') : '进行中（待完成）'
                }
              : x
          )
        );
      } catch {
        // Non-fatal: preview still works even if read reporting fails
      }
    },
    []
  );

  const anyAuthed = platforms.some((p) => p.authenticated);
  const expiredPlatforms = Object.entries(platformErrors)
    .filter(([, err]) => err?.code === 'AUTH_EXPIRED')
    .map(([id]) => platforms.find((p) => p.id === id)?.name || id);

  return (
    <div className="app-shell">
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        platforms={platforms}
        courses={courses}
        assignments={assignments}
        statusFilter={statusFilter}
        setStatusFilter={setStatusFilter}
        platformFilter={platformFilter}
        setPlatformFilter={setPlatformFilter}
        courseFilter={courseFilter}
        setCourseFilter={setCourseFilter}
        coursewareItems={coursewareItems}
        cwCategoryFilter={cwCategoryFilter}
        setCwCategoryFilter={setCwCategoryFilter}
        cwPlatformFilter={cwPlatformFilter}
        setCwPlatformFilter={setCwPlatformFilter}
        cwCourseFilter={cwCourseFilter}
        setCwCourseFilter={setCwCourseFilter}
        onOpenAuth={() => setShowAuthModal(true)}
      />

      <div className="main-area">
        <HeaderBar
          activeTab={activeTab}
          searchQuery={activeTab === 'courseware' ? cwSearchQuery : searchQuery}
          setSearchQuery={activeTab === 'courseware' ? setCwSearchQuery : setSearchQuery}
          typeFilter={typeFilter}
          setTypeFilter={setTypeFilter}
          sortBy={sortBy}
          setSortBy={setSortBy}
          syncing={activeTab === 'courseware' ? coursewareSyncing : syncing}
          onRefresh={() =>
            activeTab === 'courseware' ? loadCourseware(true) : loadAssignments(true)
          }
          platforms={platforms}
          onOpenAuth={() => setShowAuthModal(true)}
        />

        <main className="content-scroll">
          {expiredPlatforms.length > 0 && (
            <div className="alert-banner warning">
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={16} />
                {expiredPlatforms.join('、')} 登录态已过期，请重新完成认证。
              </span>
              <button className="btn btn-sm btn-primary" onClick={() => setShowAuthModal(true)}>
                立即重新登录
              </button>
            </div>
          )}

          {!anyAuthed && !loading ? (
            <div className="empty-state">
              <KeyRound size={42} color="var(--primary)" />
              <h3>欢迎使用南大作业整合中心</h3>
              <p>
                已内置支持 <strong>智汇南雍 (LMS)</strong>、<strong>作业提交系统 (AMS)</strong> 与{' '}
                <strong>学习通</strong>。点击下方按钮完成登录后，即可统一管理作业、测试与课程课件。
              </p>
              <button className="btn btn-primary" onClick={() => setShowAuthModal(true)}>
                <KeyRound size={15} /> 登录平台账号
              </button>
            </div>
          ) : activeTab === 'courseware' ? (
            <CoursewareView
              items={filteredCourseware}
              totalItemsCount={coursewareItems.length}
              updatedAt={coursewareUpdatedAt}
              loading={coursewareLoading}
              syncing={coursewareSyncing}
              searchQuery={cwSearchQuery}
              onRefresh={() => loadCourseware(true)}
              onMarkLmsRead={handleMarkLmsRead}
              onResetFilters={() => {
                setCwCategoryFilter('all');
                setCwPlatformFilter('all');
                setCwCourseFilter('all');
                setCwSearchQuery('');
              }}
            />
          ) : (
            <>
              <StatsStrip assignments={assignments} onSelectStatus={setStatusFilter} />

              <div className="list-meta">
                <span>
                  当前展示 <strong>{filteredAssignments.length}</strong> 项作业与测试
                  {assignments.length !== filteredAssignments.length && `（共 ${assignments.length} 项）`}
                </span>
                <span>
                  {updatedAt ? `上次同步：${formatDateTime(updatedAt)}` : '尚未同步最新数据'}
                </span>
              </div>

              {loading ? (
                <div className="empty-state">
                  <RefreshCw size={28} className="spin" color="var(--primary)" />
                  <p style={{ marginTop: 12 }}>正在加载多平台作业数据…</p>
                </div>
              ) : filteredAssignments.length === 0 ? (
                <div className="empty-state">
                  <Inbox size={36} color="var(--text-muted)" />
                  <h3>当前筛选条件下没有作业</h3>
                  <p>可以尝试切换左侧状态/课程筛选，或点击右上角“刷新作业”从各平台拉取最新数据。</p>
                  <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
                    <button
                      className="btn"
                      onClick={() => {
                        setStatusFilter('all');
                        setPlatformFilter('all');
                        setCourseFilter('all');
                        setTypeFilter('all');
                        setSearchQuery('');
                      }}
                    >
                      重置筛选
                    </button>
                    <button className="btn btn-primary" onClick={() => loadAssignments(true)}>
                      <RefreshCw size={14} /> 立即同步
                    </button>
                  </div>
                </div>
              ) : (
                <div className="assignment-list">
                  {filteredAssignments.map((a) => (
                    <AssignmentCard
                      key={a.uid}
                      assignment={a}
                      onSelect={setSelectedAssignment}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {selectedAssignment && (
        <AssignmentDrawer
          assignment={selectedAssignment}
          onClose={() => setSelectedAssignment(null)}
          onSubmitted={() => loadAssignments(true)}
          showToast={showToast}
        />
      )}

      {showAuthModal && (
        <AuthModal
          platforms={platforms}
          onClose={() => setShowAuthModal(false)}
          onAuthChanged={async (shouldSync) => {
            await loadPlatforms(false);
            if (shouldSync) {
              setShowAuthModal(false);
              await loadAssignments(true);
              if (activeTab === 'courseware') {
                await loadCourseware(true);
              }
            }
          }}
          showToast={showToast}
        />
      )}

      {toast && <div className={`toast ${toast.type}`}>{toast.message}</div>}
    </div>
  );
}

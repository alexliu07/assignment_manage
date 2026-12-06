import React from 'react';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Layers,
  Award,
  XCircle,
  Puzzle,
  FolderOpen,
  FileText,
  Video,
  ListTree,
  ClipboardList
} from 'lucide-react';

export function Sidebar({
  activeTab,
  setActiveTab,
  platforms,
  courses,
  assignments,
  statusFilter,
  setStatusFilter,
  platformFilter,
  setPlatformFilter,
  courseFilter,
  setCourseFilter,
  coursewareItems,
  cwCategoryFilter,
  setCwCategoryFilter,
  cwPlatformFilter,
  setCwPlatformFilter,
  cwCourseFilter,
  setCwCourseFilter,
  onOpenAuth
}) {
  const now = Date.now();
  const countByStatus = {
    all: assignments.length,
    pending: assignments.filter((a) => a.status === 'pending').length,
    urgent: assignments.filter((a) => {
      if (a.status !== 'pending' || !a.deadline) return false;
      const diff = Date.parse(a.deadline) - now;
      return diff >= 0 && diff <= 48 * 3600 * 1000;
    }).length,
    submitted: assignments.filter((a) => a.status === 'submitted').length,
    graded: assignments.filter((a) => a.status === 'graded').length,
    overdue: assignments.filter((a) => a.status === 'overdue').length
  };

  const countByPlatform = {};
  for (const a of assignments) {
    countByPlatform[a.platform] = (countByPlatform[a.platform] || 0) + 1;
  }

  const countByCourse = {};
  for (const a of assignments) {
    const key = `${a.platform}:${a.courseName}`;
    countByCourse[key] = (countByCourse[key] || 0) + 1;
  }

  const uniqueCourses = [];
  const seenCourse = new Set();
  for (const c of courses) {
    const key = `${c.platform}:${c.name}`;
    if (!seenCourse.has(key)) {
      seenCourse.add(key);
      uniqueCourses.push({
        key,
        platform: c.platform,
        name: c.name,
        count: countByCourse[key] || 0
      });
    }
  }
  for (const a of assignments) {
    const key = `${a.platform}:${a.courseName}`;
    if (!seenCourse.has(key) && a.courseName) {
      seenCourse.add(key);
      uniqueCourses.push({
        key,
        platform: a.platform,
        name: a.courseName,
        count: countByCourse[key] || 0
      });
    }
  }

  // Courseware counts (kept completely separate from assignments!)
  const cwPlatforms = platforms.filter((p) => p.capabilities?.listCourseware);
  const cwCountByCategory = {
    all: coursewareItems.length,
    material: coursewareItems.filter((i) => i.category === 'material').length,
    video: coursewareItems.filter((i) => i.category === 'video').length,
    chapter: coursewareItems.filter((i) => i.category === 'chapter').length,
    folder: coursewareItems.filter((i) => i.category === 'folder').length
  };
  const cwCountByPlatform = {};
  const cwCoursesMap = new Map();
  for (const item of coursewareItems) {
    cwCountByPlatform[item.platform] = (cwCountByPlatform[item.platform] || 0) + 1;
    const key = `${item.platform}:${item.courseName}`;
    if (!cwCoursesMap.has(key)) {
      cwCoursesMap.set(key, { key, platform: item.platform, name: item.courseName, count: 0 });
    }
    cwCoursesMap.get(key).count += 1;
  }
  const cwCourses = Array.from(cwCoursesMap.values());

  const platformAccent = Object.fromEntries(platforms.map((p) => [p.id, p.accentColor]));

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-icon">南</div>
        <div>
          <div className="brand-title">南大作业整合中心</div>
          <div className="brand-sub">NJU Assignment Hub</div>
        </div>
      </div>

      {/* Top-level Module Switcher: strictly separates Assignments/Tests from Courseware */}
      <div className="mode-switcher">
        <button
          type="button"
          className={`mode-btn ${activeTab === 'assignments' ? 'active' : ''}`}
          onClick={() => setActiveTab('assignments')}
        >
          <ClipboardList size={14} />
          作业与测试
        </button>
        <button
          type="button"
          className={`mode-btn ${activeTab === 'courseware' ? 'active' : ''}`}
          onClick={() => setActiveTab('courseware')}
        >
          <FolderOpen size={14} />
          课程课件
        </button>
      </div>

      {activeTab === 'assignments' ? (
        <>
          <div className="nav-section">
            <div className="nav-section-title">作业视图</div>
            <button
              className={`nav-item ${statusFilter === 'all' ? 'active' : ''}`}
              onClick={() => setStatusFilter('all')}
            >
              <span className="nav-item-left"><Layers size={15} />全部作业与测试</span>
              <span className="nav-count">{countByStatus.all}</span>
            </button>
            <button
              className={`nav-item ${statusFilter === 'pending' ? 'active' : ''}`}
              onClick={() => setStatusFilter('pending')}
            >
              <span className="nav-item-left"><Clock size={15} />待提交</span>
              <span className="nav-count">{countByStatus.pending}</span>
            </button>
            <button
              className={`nav-item ${statusFilter === 'urgent' ? 'active' : ''}`}
              onClick={() => setStatusFilter('urgent')}
            >
              <span className="nav-item-left"><AlertTriangle size={15} />48小时内截止</span>
              <span className={`nav-count ${countByStatus.urgent > 0 ? 'urgent' : ''}`}>
                {countByStatus.urgent}
              </span>
            </button>
            <button
              className={`nav-item ${statusFilter === 'submitted' ? 'active' : ''}`}
              onClick={() => setStatusFilter('submitted')}
            >
              <span className="nav-item-left"><CheckCircle2 size={15} />已提交</span>
              <span className="nav-count">{countByStatus.submitted}</span>
            </button>
            <button
              className={`nav-item ${statusFilter === 'graded' ? 'active' : ''}`}
              onClick={() => setStatusFilter('graded')}
            >
              <span className="nav-item-left"><Award size={15} />已批改</span>
              <span className="nav-count">{countByStatus.graded}</span>
            </button>
            <button
              className={`nav-item ${statusFilter === 'overdue' ? 'active' : ''}`}
              onClick={() => setStatusFilter('overdue')}
            >
              <span className="nav-item-left"><XCircle size={15} />已截止/逾期</span>
              <span className="nav-count">{countByStatus.overdue}</span>
            </button>
          </div>

          <div className="nav-section">
            <div className="nav-section-title">
              <span>已接入平台</span>
              <button
                className="btn-ghost"
                style={{ border: 'none', color: 'var(--primary)', fontSize: 11, cursor: 'pointer', padding: 0 }}
                onClick={onOpenAuth}
              >
                管理登录
              </button>
            </div>
            <button
              className={`nav-item ${platformFilter === 'all' ? 'active' : ''}`}
              onClick={() => {
                setPlatformFilter('all');
                setCourseFilter('all');
              }}
            >
              <span className="nav-item-left">
                <span className="dot" style={{ background: '#64748b' }} />
                <span className="nav-item-label">全部平台</span>
              </span>
              <span className="nav-count">{assignments.length}</span>
            </button>
            {platforms.map((p) => (
              <button
                key={p.id}
                className={`nav-item ${platformFilter === p.id ? 'active' : ''}`}
                onClick={() => {
                  setPlatformFilter(p.id);
                  setCourseFilter('all');
                }}
              >
                <span className="nav-item-left">
                  <span className="dot" style={{ background: p.accentColor }} />
                  <span className="nav-item-label">{p.name}</span>
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span
                    className={`status-dot ${p.authenticated ? 'online' : 'offline'}`}
                    title={p.authenticated ? '已登录' : '未登录'}
                  />
                  <span className="nav-count">{countByPlatform[p.id] || 0}</span>
                </span>
              </button>
            ))}
          </div>

          {uniqueCourses.length > 0 && (
            <div className="nav-section">
              <div className="nav-section-title">
                <span>课程筛选</span>
                {courseFilter !== 'all' && (
                  <button
                    className="btn-ghost"
                    style={{ border: 'none', color: 'var(--primary)', fontSize: 11, cursor: 'pointer', padding: 0 }}
                    onClick={() => setCourseFilter('all')}
                  >
                    清除
                  </button>
                )}
              </div>
              <div className="course-scroll">
                {uniqueCourses
                  .filter((c) => platformFilter === 'all' || c.platform === platformFilter)
                  .map((c) => (
                    <button
                      key={c.key}
                      className={`nav-item ${courseFilter === c.key ? 'active' : ''}`}
                      onClick={() => setCourseFilter(courseFilter === c.key ? 'all' : c.key)}
                    >
                      <span className="nav-item-left">
                        <BookOpen size={14} style={{ color: platformAccent[c.platform] || '#64748b', flexShrink: 0 }} />
                        <span className="nav-item-label" title={c.name}>{c.name}</span>
                      </span>
                      <span className="nav-count">{c.count}</span>
                    </button>
                  ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="nav-section">
            <div className="nav-section-title">课件分类</div>
            <button
              className={`nav-item ${cwCategoryFilter === 'all' ? 'active' : ''}`}
              onClick={() => setCwCategoryFilter('all')}
            >
              <span className="nav-item-left"><Layers size={15} />全部课件与章节</span>
              <span className="nav-count">{cwCountByCategory.all}</span>
            </button>
            <button
              className={`nav-item ${cwCategoryFilter === 'material' ? 'active' : ''}`}
              onClick={() => setCwCategoryFilter('material')}
            >
              <span className="nav-item-left"><FileText size={15} />文档课件 / 资料</span>
              <span className="nav-count">{cwCountByCategory.material}</span>
            </button>
            <button
              className={`nav-item ${cwCategoryFilter === 'video' ? 'active' : ''}`}
              onClick={() => setCwCategoryFilter('video')}
            >
              <span className="nav-item-left"><Video size={15} />教学视频</span>
              <span className="nav-count">{cwCountByCategory.video}</span>
            </button>
            <button
              className={`nav-item ${cwCategoryFilter === 'chapter' ? 'active' : ''}`}
              onClick={() => setCwCategoryFilter('chapter')}
            >
              <span className="nav-item-left"><ListTree size={15} />课程章节</span>
              <span className="nav-count">{cwCountByCategory.chapter}</span>
            </button>
            {cwCountByCategory.folder > 0 && (
              <button
                className={`nav-item ${cwCategoryFilter === 'folder' ? 'active' : ''}`}
                onClick={() => setCwCategoryFilter('folder')}
              >
                <span className="nav-item-left"><FolderOpen size={15} />课程资料夹</span>
                <span className="nav-count">{cwCountByCategory.folder}</span>
              </button>
            )}
          </div>

          <div className="nav-section">
            <div className="nav-section-title">课件平台</div>
            <button
              className={`nav-item ${cwPlatformFilter === 'all' ? 'active' : ''}`}
              onClick={() => {
                setCwPlatformFilter('all');
                setCwCourseFilter('all');
              }}
            >
              <span className="nav-item-left">
                <span className="dot" style={{ background: '#64748b' }} />
                <span className="nav-item-label">全部平台</span>
              </span>
              <span className="nav-count">{coursewareItems.length}</span>
            </button>
            {cwPlatforms.map((p) => (
              <button
                key={p.id}
                className={`nav-item ${cwPlatformFilter === p.id ? 'active' : ''}`}
                onClick={() => {
                  setCwPlatformFilter(p.id);
                  setCwCourseFilter('all');
                }}
              >
                <span className="nav-item-left">
                  <span className="dot" style={{ background: p.accentColor }} />
                  <span className="nav-item-label">{p.name}</span>
                </span>
                <span className="nav-count">{cwCountByPlatform[p.id] || 0}</span>
              </button>
            ))}
          </div>

          {cwCourses.length > 0 && (
            <div className="nav-section">
              <div className="nav-section-title">
                <span>课程目录</span>
                {cwCourseFilter !== 'all' && (
                  <button
                    className="btn-ghost"
                    style={{ border: 'none', color: 'var(--primary)', fontSize: 11, cursor: 'pointer', padding: 0 }}
                    onClick={() => setCwCourseFilter('all')}
                  >
                    清除
                  </button>
                )}
              </div>
              <div className="course-scroll">
                {cwCourses
                  .filter((c) => cwPlatformFilter === 'all' || c.platform === cwPlatformFilter)
                  .map((c) => (
                    <button
                      key={c.key}
                      className={`nav-item ${cwCourseFilter === c.key ? 'active' : ''}`}
                      onClick={() => setCwCourseFilter(cwCourseFilter === c.key ? 'all' : c.key)}
                    >
                      <span className="nav-item-left">
                        <BookOpen size={14} style={{ color: platformAccent[c.platform] || '#64748b', flexShrink: 0 }} />
                        <span className="nav-item-label" title={c.name}>{c.name}</span>
                      </span>
                      <span className="nav-count">{c.count}</span>
                    </button>
                  ))}
              </div>
            </div>
          )}
        </>
      )}

      <div className="extensible-tip">
        <strong style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <Puzzle size={13} /> 可扩展适配器架构
        </strong>
        后续新增其他作业平台只需在 <code>server/adapters/</code> 添加适配器并注册，界面与认证将自动接入。
      </div>
    </aside>
  );
}

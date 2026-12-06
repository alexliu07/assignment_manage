import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  ExternalLink,
  FileText,
  FolderOpen,
  Link2,
  ListTree,
  RefreshCw,
  Video,
  CheckSquare
} from 'lucide-react';
import { formatDateTime } from './AssignmentCard.jsx';

function formatBytes(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function openCoursewarePopup(url, windowName = 'nju_courseware_subwindow') {
  if (!url) return;
  const width = Math.min(1260, Math.round(window.screen.availWidth * 0.88));
  const height = Math.min(860, Math.round(window.screen.availHeight * 0.88));
  const left = Math.max(20, Math.round((window.screen.availWidth - width) / 2));
  const top = Math.max(20, Math.round((window.screen.availHeight - height) / 2));
  const win = window.open(
    url,
    windowName,
    `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`
  );
  win?.focus?.();
}

function openBuiltInPreview(platform, file, originUrl = '', extra = {}) {
  const qs = new URLSearchParams();
  qs.set('platform', platform);
  qs.set('uploadId', String(file.id || '0'));
  if (file.referenceId) qs.set('refId', String(file.referenceId));
  qs.set('name', file.name || '资源预览');
  qs.set('allowDownload', file.allowDownload !== false ? '1' : '0');
  if (file.downloadUrl) qs.set('downloadUrl', file.downloadUrl);
  if (originUrl) qs.set('originUrl', originUrl);
  if (extra.completionCriterion) qs.set('criterion', extra.completionCriterion);
  if (extra.statusText) qs.set('statusText', extra.statusText);
  openCoursewarePopup(`/preview?${qs.toString()}`, `nju_preview_${file.id || Date.now()}`);
}

function openBuiltInChapterReader(item) {
  try {
    const u = new URL(item.url);
    const courseId = u.searchParams.get('courseId') || item.courseId || '';
    const clazzId = u.searchParams.get('clazzid') || '';
    const chapterId = u.searchParams.get('chapterId') || '';
    const cpi = u.searchParams.get('cpi') || '';
    if (courseId && clazzId && chapterId) {
      const qs = new URLSearchParams({
        mode: 'chapter',
        platform: item.platform,
        courseId,
        clazzId,
        chapterId,
        cpi,
        title: item.title || '章节阅读',
        courseName: item.courseName || '',
        statusText: item.statusText || '',
        originUrl: item.url
      });
      openCoursewarePopup(`/preview?${qs.toString()}`, `nju_chapter_${chapterId}`);
      return;
    }
  } catch {
    // fallback below
  }
  openCoursewarePopup(item.url);
}

function CategoryIcon({ category }) {
  if (category === 'video') return <Video size={15} color="#7c3aed" />;
  if (category === 'chapter') return <ListTree size={15} color="#059669" />;
  if (category === 'folder') return <FolderOpen size={15} color="#d97706" />;
  if (category === 'link') return <Link2 size={15} color="#0284c7" />;
  return <FileText size={15} color="#2563eb" />;
}

export function CoursewareView({
  items,
  totalItemsCount,
  updatedAt,
  loading,
  syncing,
  searchQuery,
  onRefresh,
  onResetFilters,
  onMarkLmsRead
}) {
  const [collapsedCourses, setCollapsedCourses] = useState({});
  const [onlyPendingTasks, setOnlyPendingTasks] = useState(false);
  const [onlyUnread, setOnlyUnread] = useState(false);

  const pendingTaskCount = useMemo(
    () => items.filter((i) => /待完成/.test(i.statusText || '')).length,
    [items]
  );

  const unreadCount = useMemo(
    () => items.filter((i) => i.readState === 'unread' || i.statusText === '未读').length,
    [items]
  );

  const displayItems = useMemo(() => {
    return items.filter((i) => {
      if (onlyPendingTasks && !/待完成/.test(i.statusText || '')) return false;
      if (onlyUnread && i.readState !== 'unread' && i.statusText !== '未读') return false;
      return true;
    });
  }, [items, onlyPendingTasks, onlyUnread]);

  const groupedCourses = useMemo(() => {
    const courseMap = new Map();
    for (const item of displayItems) {
      const cKey = `${item.platform}:${item.courseName}`;
      if (!courseMap.has(cKey)) {
        courseMap.set(cKey, {
          key: cKey,
          platform: item.platform,
          platformName: item.platformName,
          platformShortName: item.platformShortName,
          accentColor: item.accentColor,
          courseName: item.courseName,
          totalCount: 0,
          sectionsMap: new Map()
        });
      }
      const cg = courseMap.get(cKey);
      cg.totalCount += 1;

      const sKey = item.sectionName || '未分组';
      if (!cg.sectionsMap.has(sKey)) {
        cg.sectionsMap.set(sKey, {
          name: sKey,
          order: item.sectionOrder ?? 999,
          items: []
        });
      }
      cg.sectionsMap.get(sKey).items.push(item);
    }

    return Array.from(courseMap.values()).map((cg) => ({
      ...cg,
      sections: Array.from(cg.sectionsMap.values()).sort((a, b) => a.order - b.order)
    }));
  }, [displayItems]);

  const isCourseExpanded = (courseKey, idx) => {
    if (courseKey in collapsedCourses) return !collapsedCourses[courseKey];
    if (searchQuery.trim() || onlyPendingTasks || onlyUnread || groupedCourses.length <= 2) return true;
    return idx < 2;
  };

  const toggleCourse = (courseKey, currentExpanded) => {
    setCollapsedCourses((prev) => ({ ...prev, [courseKey]: currentExpanded }));
  };

  const expandAll = () => {
    const next = {};
    for (const g of groupedCourses) next[g.key] = false;
    setCollapsedCourses(next);
  };

  const collapseAll = () => {
    const next = {};
    for (const g of groupedCourses) next[g.key] = true;
    setCollapsedCourses(next);
  };

  if (loading) {
    return (
      <div className="empty-state">
        <RefreshCw size={28} className="spin" color="var(--primary)" />
        <p style={{ marginTop: 12 }}>正在同步 LMS 与学习通的课程课件和章节目录…</p>
      </div>
    );
  }

  if (displayItems.length === 0) {
    return (
      <div className="empty-state">
        <FolderOpen size={38} color="var(--text-muted)" />
        <h3>{totalItemsCount === 0 ? '尚未拉取课程课件' : '当前筛选条件下没有课件或章节'}</h3>
        <p>
          {totalItemsCount === 0
            ? '点击下方按钮从 LMS（智汇南雍）与学习通同步各门课程的课件文档、教学视频与章节目录。'
            : '可以尝试切换左侧分类/课程筛选，或取消“仅看待完成任务点”过滤。'}
        </p>
        <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
          {(totalItemsCount > 0 || onlyPendingTasks || onlyUnread) && (
            <button
              className="btn"
              onClick={() => {
                setOnlyPendingTasks(false);
                setOnlyUnread(false);
                onResetFilters();
              }}
            >
              重置筛选
            </button>
          )}
          <button className="btn btn-primary" onClick={onRefresh} disabled={syncing}>
            <RefreshCw size={14} className={syncing ? 'spin' : ''} /> 立即同步课件
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="list-meta" style={{ marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span>
            共 <strong>{groupedCourses.length}</strong> 门课程、<strong>{displayItems.length}</strong> 项课件与章节
            {totalItemsCount !== displayItems.length && `（全部 ${totalItemsCount} 项）`}
          </span>
          {pendingTaskCount > 0 && (
            <button
              type="button"
              className={`btn btn-sm ${onlyPendingTasks ? 'btn-primary' : ''}`}
              style={{ height: 26, fontSize: 12 }}
              onClick={() => {
                setOnlyPendingTasks((v) => !v);
                setOnlyUnread(false);
              }}
            >
              <CheckSquare size={12} />
              仅看待完成任务点 ({pendingTaskCount})
            </button>
          )}
          {unreadCount > 0 && (
            <button
              type="button"
              className={`btn btn-sm ${onlyUnread ? 'btn-primary' : ''}`}
              style={{ height: 26, fontSize: 12 }}
              onClick={() => {
                setOnlyUnread((v) => !v);
                setOnlyPendingTasks(false);
              }}
            >
              仅看未读 ({unreadCount})
            </button>
          )}
        </span>

        <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {groupedCourses.length > 0 && (
            <>
              <button
                type="button"
                className="btn-ghost"
                style={{ border: 'none', color: 'var(--primary)', fontSize: 12, cursor: 'pointer', padding: 0 }}
                onClick={expandAll}
              >
                全部展开
              </button>
              <button
                type="button"
                className="btn-ghost"
                style={{ border: 'none', color: 'var(--text-secondary)', fontSize: 12, cursor: 'pointer', padding: 0 }}
                onClick={collapseAll}
              >
                全部收起
              </button>
            </>
          )}
          <span>{updatedAt ? `上次同步：${formatDateTime(updatedAt)}` : ''}</span>
        </span>
      </div>

      <div className="courseware-course-list">
        {groupedCourses.map((cg, idx) => {
          const expanded = isCourseExpanded(cg.key, idx);
          return (
            <div key={cg.key} className="cw-course-card">
              <div
                className="cw-course-header"
                onClick={() => toggleCourse(cg.key, expanded)}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                  <span
                    className="platform-badge"
                    style={{ background: cg.accentColor || '#4f46e5' }}
                  >
                    {cg.platformShortName}
                  </span>
                  <BookOpen size={15} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
                  <strong className="cw-course-name" title={cg.courseName}>{cg.courseName}</strong>
                </div>
                <span className="nav-count">{cg.totalCount} 项</span>
              </div>

              {expanded && (
                <div className="cw-course-body">
                  {cg.sections.map((sec) => (
                    <div key={sec.name} className="cw-section">
                      <div className="cw-section-title">{sec.name}</div>
                      <div className="cw-items">
                        {sec.items.map((item) => {
                          const hasFiles = item.files?.length > 0;
                          const isCxChapter = item.platform === 'chaoxing' && item.category === 'chapter';
                          const handlePreviewFile = (f) => {
                            openBuiltInPreview(item.platform, f, item.url, {
                              completionCriterion: item.completionCriterion,
                              statusText: item.statusText
                            });
                            // For LMS document/material views, genuinely report read state when user opens the file
                            if (item.platform === 'lms' && item.category === 'material' && item.activityId) {
                              onMarkLmsRead?.(item, f.id);
                            }
                          };
                          return (
                            <div key={item.uid} className="cw-item-row">
                              <div className="cw-item-main">
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                  <CategoryIcon category={item.category} />
                                  <span
                                    className="cw-item-title"
                                    style={
                                      isCxChapter || (hasFiles && item.files.length === 1)
                                        ? { cursor: 'pointer' }
                                        : undefined
                                    }
                                    onClick={() => {
                                      if (isCxChapter) openBuiltInChapterReader(item);
                                      else if (hasFiles && item.files.length === 1) {
                                        handlePreviewFile(item.files[0]);
                                      }
                                    }}
                                  >
                                    {item.title}
                                  </span>
                                  <span className="course-pill" style={{ fontSize: 11 }}>
                                    {item.categoryLabel}
                                  </span>
                                  {item.statusText && (
                                    <span
                                      title={item.completionCriterion || ''}
                                      className={`status-pill ${
                                        item.statusText.includes('已完成') || item.statusText === '已读'
                                          ? 'graded'
                                          : item.statusText.includes('已关闭') || item.statusText === '未读'
                                            ? 'overdue'
                                            : 'pending'
                                      }`}
                                    >
                                      {item.statusText}
                                    </span>
                                  )}
                                  {item.completionCriterion && item.readState !== 'completed' && (
                                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                                      要求：{item.completionCriterion}
                                    </span>
                                  )}
                                </div>

                                {hasFiles && (
                                  <div className="cw-file-chips">
                                    {item.files.map((f) => (
                                      <div key={`${f.id}-${f.referenceId}`} className="cw-file-chip">
                                        <span
                                          className="cw-file-chip-name"
                                          title={`点击在线预览：${f.name}`}
                                          style={{ cursor: 'pointer', color: 'var(--text)', fontWeight: 500 }}
                                          onClick={() => handlePreviewFile(f)}
                                        >
                                          {f.name}
                                          {f.size ? ` (${formatBytes(f.size)})` : ''}
                                        </span>
                                        <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                                          <button
                                            type="button"
                                            className="btn btn-sm btn-primary"
                                            style={{ height: 24, padding: '0 9px', fontSize: 11.5 }}
                                            onClick={() => handlePreviewFile(f)}
                                          >
                                            <Eye size={12} /> 预览
                                          </button>
                                          {f.allowDownload && f.downloadUrl && (
                                            <a
                                              href={f.downloadUrl}
                                              download={f.name}
                                              className="btn btn-sm"
                                              title="下载原文件"
                                              style={{ height: 24, padding: '0 7px', fontSize: 11.5, textDecoration: 'none' }}
                                            >
                                              <Download size={12} />
                                            </a>
                                          )}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>

                              {/* Only show right-side action when there are no per-file chips (prevents duplicate Preview buttons!) */}
                              {!hasFiles && (
                                <div className="cw-item-actions">
                                  {isCxChapter ? (
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-primary"
                                      onClick={() => openBuiltInChapterReader(item)}
                                    >
                                      <Eye size={13} /> 在线阅读 / 任务点
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      className="btn btn-sm"
                                      onClick={() => openCoursewarePopup(item.url)}
                                    >
                                      <ExternalLink size={13} /> 打开原页
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

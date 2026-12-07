import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  CheckCircle2,
  FileText,
  Video,
  ListTree,
  Search,
  RefreshCw,
  FolderOpen
} from 'lucide-react';
import { mobileApi } from '../services/mobileApi.js';
import { openExternalUrl } from '../services/nativeBridge.js';

function formatBytes(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function CoursewareTab({ items, loading, syncing, onRefresh, showToast, onItemsChanged }) {
  const [search, setSearch] = useState('');
  const [platformFilter, setPlatformFilter] = useState('all');
  const [expandedCourses, setExpandedCourses] = useState({});
  const [markingId, setMarkingId] = useState(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (platformFilter !== 'all' && item.platform !== platformFilter) return false;
      if (q) {
        const hay = `${item.title} ${item.courseName} ${item.sectionTitle || ''} ${(item.files || [])
          .map((f) => f.name)
          .join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, platformFilter, search]);

  const groupedCourses = useMemo(() => {
    const map = new Map();
    for (const item of filtered) {
      const key = `${item.platform}:${item.courseId}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          platform: item.platform,
          platformShortName: item.platformShortName,
          accentColor: item.accentColor,
          courseName: item.courseName || '未分类课程',
          items: []
        });
      }
      map.get(key).items.push(item);
    }
    return Array.from(map.values());
  }, [filtered]);

  const handleMarkRead = async (item) => {
    setMarkingId(item.uid);
    try {
      const actId = item.activityId || item.itemId || String(item.uid || '').replace(/^lms:cw:/, '');
      const firstUploadId = item.files?.[0]?.id || null;
      await mobileApi.markLmsActivityRead(actId, firstUploadId);
      showToast('已标记为已读', 'success');
      onItemsChanged?.();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setMarkingId(null);
    }
  };

  const handleOpenFile = async (item, file) => {
    try {
      await mobileApi.openAttachment(item.platform, file);
    } catch (err) {
      showToast(`打开附件失败：${err.message}`, 'error');
    }
  };

  return (
    <div>
      <div className="m-search">
        <Search size={15} />
        <input
          className="m-input"
          placeholder="搜索课件名称、章节或课程…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="m-chip-row">
        {[
          { id: 'all', label: `全部 (${items.length})` },
          { id: 'lms', label: '智汇南雍 LMS' },
          { id: 'chaoxing', label: '学习通章节' }
        ].map((chip) => (
          <button
            key={chip.id}
            type="button"
            className={`m-chip ${platformFilter === chip.id ? 'active' : ''}`}
            onClick={() => setPlatformFilter(chip.id)}
          >
            {chip.label}
          </button>
        ))}
        <button
          type="button"
          className="m-chip"
          onClick={onRefresh}
          disabled={syncing}
          style={{ marginLeft: 'auto' }}
        >
          <RefreshCw size={12} className={syncing ? 'spin' : ''} />
          {syncing ? '同步中' : '刷新'}
        </button>
      </div>

      {loading ? (
        <div className="m-empty">
          <RefreshCw size={24} className="spin" color="var(--primary)" />
          <h3>正在拉取精简课件列表…</h3>
        </div>
      ) : groupedCourses.length === 0 ? (
        <div className="m-empty">
          <FolderOpen size={30} color="var(--text-muted)" />
          <h3>暂无课件资料</h3>
          <p>请先在「我的」中登录智汇南雍或学习通，然后点击刷新。</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={onRefresh}>
            <RefreshCw size={13} /> 立即同步课件
          </button>
        </div>
      ) : (
        <div className="m-list">
          {groupedCourses.map((cg, idx) => {
            const isOpen = cg.key in expandedCourses ? expandedCourses[cg.key] : idx === 0;
            return (
              <div key={cg.key} className="m-section" style={{ padding: 0, overflow: 'hidden' }}>
                <div
                  onClick={() =>
                    setExpandedCourses((prev) => ({ ...prev, [cg.key]: !isOpen }))
                  }
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '12px 13px',
                    cursor: 'pointer'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                    <span
                      className="platform-badge"
                      style={{ background: cg.accentColor || '#63065f' }}
                    >
                      {cg.platformShortName}
                    </span>
                    <strong
                      style={{
                        fontSize: 14,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {cg.courseName}
                    </strong>
                  </div>
                  <span className="course-pill">{cg.items.length} 项</span>
                </div>

                {isOpen && (
                  <div
                    style={{
                      borderTop: '1px solid var(--border)',
                      padding: '10px 12px',
                      background: 'var(--bg)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8
                    }}
                  >
                    {cg.items.map((item) => (
                      <div key={item.uid} className="m-section" style={{ padding: '10px 11px' }}>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            justifyContent: 'space-between',
                            gap: 8
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                                flexWrap: 'wrap',
                                marginBottom: 4
                              }}
                            >
                              {item.category === 'video' ? (
                                <Video size={14} color="#7c3aed" />
                              ) : item.category === 'chapter' ? (
                                <ListTree size={14} color="#059669" />
                              ) : (
                                <FileText size={14} color="#2563eb" />
                              )}
                              <strong style={{ fontSize: 13.5 }}>{item.title}</strong>
                            </div>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              {item.sectionTitle && (
                                <span className="course-pill">{item.sectionTitle}</span>
                              )}
                              {(item.statusText || item.completionStatusText) && (
                                <span
                                  className={`status-pill ${
                                    item.readState === 'completed' || item.isCompleted ? 'graded' : 'pending'
                                  }`}
                                >
                                  {item.statusText || item.completionStatusText}
                                </span>
                              )}
                              {item.meta?.pendingTaskCount > 0 && (
                                <span className="status-pill urgent">
                                  {item.meta.pendingTaskCount} 待完成任务点
                                </span>
                              )}
                            </div>
                          </div>

                          <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                            {item.platform === 'lms' && item.readState !== 'completed' && !item.isCompleted && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={markingId === item.uid}
                                onClick={() => handleMarkRead(item)}
                              >
                                <CheckCircle2 size={12} />
                                {markingId === item.uid ? '处理中' : '标已读'}
                              </button>
                            )}
                            {item.url && (
                              <button
                                type="button"
                                className="btn btn-sm btn-icon"
                                onClick={() => openExternalUrl(item.url)}
                                title="打开原页"
                              >
                                <ExternalLink size={13} />
                              </button>
                            )}
                          </div>
                        </div>

                        {item.files?.length > 0 && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                            {item.files.map((f, fIdx) => (
                              <div key={f.id || fIdx} className="m-row-item">
                                <span
                                  style={{
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                    flex: 1
                                  }}
                                >
                                  {f.name}
                                  {f.size ? ` (${formatBytes(f.size)})` : ''}
                                </span>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  onClick={() => handleOpenFile(item, f)}
                                >
                                  <Download size={12} /> 打开
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

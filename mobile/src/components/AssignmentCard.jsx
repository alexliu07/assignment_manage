import React from 'react';
import { Calendar, Clock, Paperclip } from 'lucide-react';

export function formatDateTime(iso) {
  if (!iso) return '未设置截止时间';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd} ${hh}:${mi}`;
}

export function getCountdown(iso, status) {
  if (!iso) return { text: '', tone: 'past', isUrgent: false };
  const diff = Date.parse(iso) - Date.now();
  if (Number.isNaN(diff)) return { text: '', tone: 'past', isUrgent: false };

  if (status === 'submitted' || status === 'graded') {
    return { text: diff > 0 ? '已完成' : '已结束', tone: 'ok', isUrgent: false };
  }
  if (diff <= 0) {
    return { text: '已截止', tone: 'past', isUrgent: false };
  }

  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);

  if (days >= 3) return { text: `剩 ${days} 天`, tone: 'ok', isUrgent: false };
  if (days >= 1) return { text: `剩 ${days} 天 ${hours % 24} 小时`, tone: 'soon', isUrgent: true };
  if (hours >= 1) return { text: `剩 ${hours} 小时 ${mins % 60} 分`, tone: 'urgent', isUrgent: true };
  return { text: `剩 ${Math.max(1, mins)} 分钟`, tone: 'urgent', isUrgent: true };
}

const STATUS_LABELS = {
  pending: '待提交',
  submitted: '已提交',
  graded: '已批改',
  overdue: '已截止'
};

export function AssignmentCard({ assignment, onSelect }) {
  const isExam = assignment.itemType === 'exam';
  const countdown = getCountdown(assignment.deadline, assignment.status);
  const statusClass = countdown.isUrgent ? 'urgent' : assignment.status;
  const statusLabel = countdown.isUrgent
    ? '即将截止'
    : isExam && assignment.status === 'pending'
      ? '待测试'
      : STATUS_LABELS[assignment.status] || assignment.rawStatus || '待办';

  const borderClass = countdown.isUrgent
    ? 'urgent-border'
    : assignment.status === 'pending'
      ? 'pending-border'
      : '';

  return (
    <div className={`m-card ${borderClass}`} onClick={() => onSelect(assignment)}>
      <div className="m-badges">
        <span
          className="platform-badge"
          style={{ background: assignment.accentColor || '#63065f' }}
        >
          {assignment.platformShortName || assignment.platform.toUpperCase()}
        </span>
        <span
          className="course-pill"
          style={
            isExam
              ? { background: 'var(--warning-soft)', color: 'var(--warning-text)', fontWeight: 700 }
              : { background: 'var(--hw-soft)', color: 'var(--hw-text)', fontWeight: 600 }
          }
        >
          {isExam ? '测试' : '作业'}
        </span>
        <span className="course-pill">{assignment.courseName || '未分类课程'}</span>
        <span className={`status-pill ${statusClass}`}>{statusLabel}</span>
      </div>

      <h3 className="m-card-title">{assignment.title}</h3>

      <div className="m-card-meta">
        <span className="m-meta-chip">
          <Calendar size={12} />
          {formatDateTime(assignment.deadline)}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {assignment.meta?.attachmentCount > 0 && (
            <span className="m-meta-chip">
              <Paperclip size={12} />
              {assignment.meta.attachmentCount}
            </span>
          )}
          {assignment.score && (
            <span className="status-pill graded">{assignment.score}</span>
          )}
          {countdown.text && (
            <span className={`m-meta-chip countdown-${countdown.tone}`}>
              <Clock size={12} />
              {countdown.text}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

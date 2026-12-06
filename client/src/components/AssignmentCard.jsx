import React from 'react';
import { Calendar, Clock, ChevronRight, Paperclip } from 'lucide-react';

export function formatDateTime(iso) {
  if (!iso) return '无截止时间';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function getCountdownInfo(iso, status) {
  if (!iso) return { text: '', tone: 'past', isUrgent: false };
  const diff = Date.parse(iso) - Date.now();
  if (Number.isNaN(diff)) return { text: '', tone: 'past', isUrgent: false };

  if (diff < 0) {
    const absHours = Math.floor(Math.abs(diff) / 3600000);
    const days = Math.floor(absHours / 24);
    const text = days > 0 ? `已过 ${days} 天` : `已过 ${absHours} 小时`;
    return { text, tone: 'past', isUrgent: false };
  }

  const totalMin = Math.floor(diff / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;

  let text = '';
  if (days > 0) text = `剩余 ${days} 天 ${hours} 小时`;
  else if (hours > 0) text = `剩余 ${hours} 小时 ${mins} 分钟`;
  else text = `剩余 ${Math.max(1, mins)} 分钟`;

  const isUrgent = status === 'pending' && diff <= 48 * 3600 * 1000;
  const tone = status !== 'pending' ? 'past' : diff <= 24 * 3600 * 1000 ? 'urgent' : diff <= 72 * 3600 * 1000 ? 'soon' : 'ok';
  return { text, tone, isUrgent };
}

const STATUS_LABELS = {
  pending: '待提交',
  submitted: '已提交',
  graded: '已批改',
  overdue: '已截止'
};

export function AssignmentCard({ assignment, onSelect }) {
  const isExam = assignment.itemType === 'exam';
  const countdown = getCountdownInfo(assignment.deadline, assignment.status);
  const statusClass = countdown.isUrgent ? 'urgent' : assignment.status;
  const statusLabel = countdown.isUrgent
    ? '即将截止'
    : isExam && assignment.status === 'pending'
      ? '待测试'
      : STATUS_LABELS[assignment.status] || assignment.rawStatus;

  const borderClass = countdown.isUrgent
    ? 'urgent-border'
    : assignment.status === 'pending'
      ? 'pending-border'
      : '';

  return (
    <div className={`assignment-card ${borderClass}`} onClick={() => onSelect(assignment)}>
      <div className="card-main">
        <div className="card-top-row">
          <span
            className="platform-badge"
            style={{ background: assignment.accentColor || '#4f46e5' }}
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

        <h3 className="card-title" title={assignment.title}>
          {assignment.title}
        </h3>

        <div className="card-bottom-row">
          <span className="meta-chip">
            <Calendar size={13} />
            截止：{formatDateTime(assignment.deadline)}
          </span>
          {countdown.text && (
            <span className={`meta-chip countdown-text ${countdown.tone}`}>
              <Clock size={13} />
              {countdown.text}
            </span>
          )}
          {assignment.meta?.attachmentCount > 0 && (
            <span className="meta-chip">
              <Paperclip size={13} />
              {assignment.meta.attachmentCount} 个附件
            </span>
          )}
        </div>
      </div>

      <div className="card-right">
        {assignment.score !== null && assignment.score !== undefined && (
          <span className="score-badge">
            {/AC|\//.test(String(assignment.score)) ? assignment.score : `${assignment.score} 分`}
          </span>
        )}
        <button
          className={`btn btn-sm ${assignment.status === 'pending' ? 'btn-primary' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(assignment);
          }}
        >
          {assignment.status === 'pending' ? (isExam ? '查看 / 测试' : '查看 / 提交') : '查看详情'}
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}

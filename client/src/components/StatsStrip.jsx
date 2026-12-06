import React from 'react';
import { Clock, AlertTriangle, CheckCircle2, Award } from 'lucide-react';

export function StatsStrip({ assignments, onSelectStatus }) {
  const now = Date.now();
  const pending = assignments.filter((a) => a.status === 'pending').length;
  const urgent = assignments.filter((a) => {
    if (a.status !== 'pending' || !a.deadline) return false;
    const diff = Date.parse(a.deadline) - now;
    return diff >= 0 && diff <= 48 * 3600 * 1000;
  }).length;
  const submitted = assignments.filter((a) => a.status === 'submitted').length;
  const graded = assignments.filter((a) => a.status === 'graded').length;

  return (
    <div className="stats-strip">
      <div className="stat-card" onClick={() => onSelectStatus('pending')}>
        <div className="stat-label">
          <span>待提交作业</span>
          <Clock size={14} color="var(--primary)" />
        </div>
        <div className="stat-value pending">{pending}</div>
      </div>

      <div className="stat-card" onClick={() => onSelectStatus('urgent')}>
        <div className="stat-label">
          <span>48小时内截止</span>
          <AlertTriangle size={14} color="var(--danger)" />
        </div>
        <div className="stat-value urgent">{urgent}</div>
      </div>

      <div className="stat-card" onClick={() => onSelectStatus('submitted')}>
        <div className="stat-label">
          <span>已提交待批改</span>
          <CheckCircle2 size={14} color="var(--info)" />
        </div>
        <div className="stat-value submitted">{submitted}</div>
      </div>

      <div className="stat-card" onClick={() => onSelectStatus('graded')}>
        <div className="stat-label">
          <span>已批改</span>
          <Award size={14} color="var(--success)" />
        </div>
        <div className="stat-value graded">{graded}</div>
      </div>
    </div>
  );
}

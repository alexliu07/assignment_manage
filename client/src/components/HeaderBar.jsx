import React from 'react';
import { Search, RefreshCw, KeyRound, ShieldCheck, Monitor, Sun, Moon } from 'lucide-react';
import { useTheme } from '../theme.js';

export function HeaderBar({
  activeTab,
  searchQuery,
  setSearchQuery,
  typeFilter,
  setTypeFilter,
  sortBy,
  setSortBy,
  syncing,
  onRefresh,
  platforms,
  onOpenAuth
}) {
  const authedCount = platforms.filter((p) => p.authenticated).length;
  const userName = platforms.find((p) => p.user?.name)?.user?.name;
  const isCourseware = activeTab === 'courseware';
  const { mode: themeMode, isDark, cycleMode } = useTheme();
  const themeLabel =
    themeMode === 'system'
      ? `外观：跟随系统（当前${isDark ? '深色' : '浅色'}），点击切换`
      : themeMode === 'dark'
        ? '外观：深色模式，点击切换为跟随系统'
        : '外观：浅色模式，点击切换为深色';

  return (
    <header className="header-bar">
      <div className="search-box">
        <Search size={15} />
        <input
          type="text"
          className="search-input"
          placeholder={
            isCourseware
              ? '搜索课件名称、章节、文件名或课程…'
              : '搜索作业、测试标题、课程名称或平台…'
          }
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>

      {!isCourseware && (
        <>
          <select
            className="select-input"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="任务类型"
          >
            <option value="all">全部类型（作业 + 测试）</option>
            <option value="homework">仅看作业</option>
            <option value="exam">仅看测试</option>
          </select>

          <select
            className="select-input"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            aria-label="排序方式"
          >
            <option value="smart">智能排序（待提交紧急优先）</option>
            <option value="deadline_asc">截止时间：从近到远</option>
            <option value="deadline_desc">截止时间：从远到近</option>
            <option value="course">按课程名称分组</option>
          </select>
        </>
      )}

      <div className="header-actions">
        <button
          type="button"
          className="btn"
          onClick={cycleMode}
          title={themeLabel}
          aria-label={themeLabel}
          style={{ padding: '0 10px' }}
        >
          {themeMode === 'system' ? (
            <Monitor size={15} />
          ) : themeMode === 'dark' ? (
            <Moon size={15} />
          ) : (
            <Sun size={15} />
          )}
        </button>

        <button className="btn" onClick={onRefresh} disabled={syncing}>
          <RefreshCw size={14} className={syncing ? 'spin' : ''} />
          {syncing ? '同步中…' : isCourseware ? '刷新课件' : '刷新作业'}
        </button>

        <button
          className={`btn ${authedCount === 0 ? 'btn-primary' : ''}`}
          onClick={onOpenAuth}
        >
          {authedCount > 0 ? <ShieldCheck size={15} /> : <KeyRound size={15} />}
          {authedCount > 0
            ? `${userName || '已登录'} (${authedCount}/${platforms.length})`
            : '登录平台账号'}
        </button>
      </div>
    </header>
  );
}

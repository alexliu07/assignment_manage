import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Code2,
  Copy,
  ExternalLink,
  FileCode2,
  Loader2,
  Play,
  Send,
  Upload,
  Clock
} from 'lucide-react';
import { api } from '../api.js';
import { formatDateTime } from './AssignmentCard.jsx';
import { MarkdownMath } from './MarkdownMath.jsx';

export function OjContestPanel({ detail, assignment, onSubmitted, showToast, onOpenNativePopup }) {
  const [selectedProbMeta, setSelectedProbMeta] = useState(null);
  const [probLoading, setProbLoading] = useState(false);
  const [problem, setProblem] = useState(null);

  const defaultLangId = useMemo(() => {
    const langs = detail.languages || [];
    const scoring = langs.find((l) => l.isScoring);
    return scoring?.id ?? langs[0]?.id ?? 1;
  }, [detail.languages]);

  const [languageId, setLanguageId] = useState(defaultLangId);
  const [code, setCode] = useState('');
  const [customInput, setCustomInput] = useState('');
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [liveResult, setLiveResult] = useState(null);
  const [viewingSub, setViewingSub] = useState(null);
  const [loadingSubId, setLoadingSubId] = useState(null);

  const pollTimerRef = useRef(null);
  const fileInputRef = useRef(null);
  const labFileInputRef = useRef(null);

  useEffect(() => {
    setLanguageId(defaultLangId);
  }, [defaultLangId]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, []);

  // Group problems by section
  const sections = useMemo(() => {
    const map = new Map();
    for (const p of detail.problems || []) {
      const key = p.sectionName || '题目列表';
      if (!map.has(key)) {
        map.set(key, { name: key, order: p.sectionOrder ?? 99, items: [] });
      }
      map.get(key).items.push(p);
    }
    return Array.from(map.values()).sort((a, b) => a.order - b.order);
  }, [detail.problems]);

  const openProblem = async (pMeta) => {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    setSelectedProbMeta(pMeta);
    setProblem(null);
    setLiveResult(null);
    setViewingSub(null);
    setProbLoading(true);
    try {
      const res = await api.getOjProblemDetail(
        assignment.platform,
        assignment.assignmentId,
        pMeta.id
      );
      setProblem(res.problem);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setProbLoading(false);
    }
  };

  const pollSubmissionUntilDone = (subId) => {
    if (!subId) return;
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);

    let attempts = 0;
    const check = async () => {
      attempts++;
      try {
        const res = await api.getOjSubmissionDetail(assignment.platform, subId);
        const sub = res.submission;
        setLiveResult(sub);
        if (!sub.isPending || attempts >= 25) {
          clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
          // Refresh problem submissions & contest AC progress
          if (selectedProbMeta) {
            const pRes = await api
              .getOjProblemDetail(assignment.platform, assignment.assignmentId, selectedProbMeta.id)
              .catch(() => null);
            if (pRes?.problem) setProblem(pRes.problem);
          }
          if (sub.verdictCode === 3) {
            showToast('恭喜！Accepted 通过评测！', 'success');
            onSubmitted?.();
          }
        }
      } catch {
        if (attempts >= 5) {
          clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
      }
    };

    check();
    pollTimerRef.current = setInterval(check, 1200);
  };

  const handleSubmitCode = async (useCustomInput = false) => {
    if (!problem) return;
    if (!code.trim()) {
      showToast('请先输入或导入 C/C++ 代码', 'error');
      return;
    }
    setSubmitting(true);
    setLiveResult(null);
    try {
      const res = await api.submitJsonAssignment(assignment.platform, assignment.assignmentId, {
        problemId: problem.id,
        problemType: problem.type || 0,
        language: Number(languageId),
        code,
        customInput: useCustomInput ? customInput : ''
      });
      showToast(useCustomInput ? '已提交自定测试，正在运行…' : '代码已提交，正在等待评测结果…', 'info');
      if (res.result?.submissionId) {
        pollSubmissionUntilDone(res.result.submissionId);
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLabUpload = async (file) => {
    if (!file || !problem) return;
    setSubmitting(true);
    try {
      const res = await api.submitOjLabFile(
        assignment.platform,
        assignment.assignmentId,
        problem.id,
        file
      );
      showToast('Lab 文件已上传提交！', 'success');
      if (res.result?.submissionId) {
        pollSubmissionUntilDone(res.result.submissionId);
      }
      onSubmitted?.();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoadSourceFile = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCode(String(reader.result || ''));
      showToast(`已加载本地源码文件：${file.name}`, 'info');
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleInspectSubmission = async (subId) => {
    setLoadingSubId(subId);
    try {
      const res = await api.getOjSubmissionDetail(assignment.platform, subId);
      setViewingSub(res.submission);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoadingSubId(null);
    }
  };

  const openOnlineIde = (pMeta) => {
    const qs = new URLSearchParams({
      platform: assignment.platform,
      contestId: String(assignment.assignmentId),
      problemId: String(pMeta.id),
      label: pMeta.label || '',
      platformName: assignment.platformShortName || assignment.platform,
      accentColor: assignment.accentColor || '#63065f'
    });
    const width = Math.min(1440, Math.round(window.screen.availWidth * 0.94));
    const height = Math.min(920, Math.round(window.screen.availHeight * 0.92));
    const left = Math.max(10, Math.round((window.screen.availWidth - width) / 2));
    const top = Math.max(10, Math.round((window.screen.availHeight - height) / 2));
    const win = window.open(
      `/ide?${qs.toString()}`,
      `nju_ide_${assignment.platform}_${pMeta.id}`,
      `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`
    );
    win?.focus?.();
  };

  // View 1: Contest Problem List
  if (!selectedProbMeta) {
    return (
      <>
        {detail.descriptionHtml && (
          <div className="detail-section">
            <h4 className="detail-section-title">作业说明</h4>
            <MarkdownMath content={detail.descriptionHtml} />
          </div>
        )}

        <div className="detail-section">
          <h4 className="detail-section-title">
            <Code2 size={15} /> 题目列表（共 {detail.problems?.length || 0} 题 · 点击进入看题与提交代码）
          </h4>

          {!detail.problems?.length ? (
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>该作业下暂无题目。</div>
          ) : (
            sections.map((sec) => (
              <div key={sec.name} style={{ marginBottom: 14 }}>
                {sections.length > 1 && (
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: 'var(--text-secondary)',
                      marginBottom: 8,
                      paddingLeft: 8,
                      borderLeft: '3px solid var(--primary)'
                    }}
                  >
                    {sec.name}
                  </div>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {sec.items.map((p) => (
                    <div
                      key={p.id}
                      className="attachment-row"
                      style={{
                        cursor: 'pointer',
                        padding: '11px 14px',
                        borderLeft: p.solved
                          ? '3.5px solid var(--success)'
                          : p.attempted
                            ? '3.5px solid var(--warning)'
                            : '3.5px solid transparent'
                      }}
                      onClick={() => openProblem(p)}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, flex: 1 }}>
                        <strong
                          style={{
                            minWidth: 28,
                            color: p.solved ? 'var(--success)' : 'var(--primary)',
                            fontFamily: 'monospace',
                            fontSize: 13.5
                          }}
                        >
                          {p.label}
                        </strong>
                        <span
                          style={{
                            fontWeight: 600,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }}
                          title={p.title}
                        >
                          {p.title}
                        </span>
                        {!p.scored && (
                          <span className="course-pill" style={{ fontSize: 11 }}>不计分</span>
                        )}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                        {p.acceptedContestants != null && p.totalContestants != null && (
                          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            {p.acceptedContestants}/{p.totalContestants} 人通过
                          </span>
                        )}
                        <span
                          className={`status-pill ${
                            p.solved ? 'graded' : p.attempted ? 'pending' : 'overdue'
                          }`}
                        >
                          {p.solved
                            ? '✓ AC'
                            : p.bestScore != null
                              ? `${p.bestScore} 分`
                              : p.attempted
                                ? '已尝试'
                                : '未做'}
                        </span>
                        {p.type === 0 && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            style={{ height: 26, padding: '0 9px', fontSize: 11.5 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              openOnlineIde(p);
                            }}
                          >
                            <Code2 size={12} /> 在线 IDE
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </>
    );
  }

  // View 2: Problem Detail + Code Editor + Submission History
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            if (pollTimerRef.current) clearInterval(pollTimerRef.current);
            setSelectedProbMeta(null);
            setProblem(null);
          }}
        >
          <ArrowLeft size={14} /> 返回题目列表
        </button>

        <div style={{ display: 'flex', gap: 8 }}>
          {selectedProbMeta.type === 0 && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => openOnlineIde(selectedProbMeta)}
            >
              <Code2 size={13} /> 打开在线 IDE（代码补全 + 本地运行）
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onOpenNativePopup?.(selectedProbMeta.url)}
          >
            <ExternalLink size={13} /> 在原站打开此题
          </button>
        </div>
      </div>

      {probLoading || !problem ? (
        <div style={{ padding: '44px 0', textAlign: 'center', color: 'var(--text-secondary)' }}>
          <Loader2 size={24} className="spin" style={{ marginBottom: 8 }} />
          <div>正在加载题面、样例与历史提交…</div>
        </div>
      ) : (
        <>
          {/* Statement */}
          <div className="detail-section">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
              <h3 style={{ margin: 0, fontSize: 16 }}>
                {selectedProbMeta.label}. {problem.title}
              </h3>
              <div style={{ display: 'flex', gap: 8, fontSize: 12, color: 'var(--text-secondary)' }}>
                {problem.timeLimit != null && (
                  <span className="course-pill">
                    <Clock size={11} style={{ marginRight: 3 }} />
                    {problem.timeLimit} ms
                  </span>
                )}
                {problem.memoryLimit != null && (
                  <span className="course-pill">{Math.round(problem.memoryLimit / 1024) || problem.memoryLimit} MB</span>
                )}
                {problem.hasSpecialJudge && <span className="course-pill">Special Judge</span>}
              </div>
            </div>

            {problem.description && (
              <div style={{ marginBottom: 12 }}>
                <div className="question-sublabel">题目描述</div>
                <MarkdownMath content={problem.description} />
              </div>
            )}

            {problem.inputFormat && (
              <div style={{ marginBottom: 12 }}>
                <div className="question-sublabel">输入格式</div>
                <MarkdownMath content={problem.inputFormat} />
              </div>
            )}

            {problem.outputFormat && (
              <div style={{ marginBottom: 12 }}>
                <div className="question-sublabel">输出格式</div>
                <MarkdownMath content={problem.outputFormat} />
              </div>
            )}

            {problem.samples?.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <div className="question-sublabel">公开样例</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {problem.samples.map((s) => (
                    <div
                      key={s.number}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: 10,
                        background: 'var(--surface)',
                        border: '1px solid var(--border)',
                        borderRadius: 8,
                        padding: 10
                      }}
                    >
                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                          <strong style={{ fontSize: 12, color: 'var(--text-secondary)' }}>样例输入 #{s.number}</strong>
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button
                              type="button"
                              className="btn-ghost"
                              style={{ border: 'none', fontSize: 11, color: 'var(--primary)', cursor: 'pointer', padding: '0 4px' }}
                              onClick={() => {
                                navigator.clipboard?.writeText(s.input || '');
                                showToast('已复制样例输入', 'info');
                              }}
                            >
                              <Copy size={11} /> 复制
                            </button>
                            <button
                              type="button"
                              className="btn-ghost"
                              style={{ border: 'none', fontSize: 11, color: 'var(--info)', cursor: 'pointer', padding: '0 4px' }}
                              onClick={() => {
                                setCustomInput(s.input || '');
                                setShowCustomInput(true);
                              }}
                            >
                              填入测试
                            </button>
                          </div>
                        </div>
                        <pre style={{ margin: 0, padding: 8, borderRadius: 6, background: 'var(--code-block-bg)', fontSize: 12, overflowX: 'auto' }}>
                          {s.input || '(空)'}
                        </pre>
                      </div>
                      <div>
                        <div style={{ marginBottom: 4 }}>
                          <strong style={{ fontSize: 12, color: 'var(--text-secondary)' }}>样例输出 #{s.number}</strong>
                        </div>
                        <pre style={{ margin: 0, padding: 8, borderRadius: 6, background: 'var(--code-block-bg)', fontSize: 12, overflowX: 'auto' }}>
                          {s.output || '(空)'}
                        </pre>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {problem.footNote && (
              <div style={{ marginTop: 12 }}>
                <div className="question-sublabel">提示 / 数据范围</div>
                <MarkdownMath content={problem.footNote} className="md-muted" />
              </div>
            )}
          </div>

          {/* Code Submission / Lab Upload Panel */}
          <div className="detail-section">
            <h4 className="detail-section-title">
              <FileCode2 size={15} /> {problem.type === 1 ? '上传 Lab 作业文件' : '在线编写并提交代码'}
            </h4>

            {problem.type === 1 ? (
              <div>
                <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 0 }}>
                  本题为 Lab 文件提交题，点击下方按钮选择压缩包/源码文件直接提交评判：
                </p>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={submitting}
                  onClick={() => labFileInputRef.current?.click()}
                >
                  <Upload size={14} /> {submitting ? '上传提交中…' : '选择文件并提交'}
                </button>
                <input
                  ref={labFileInputRef}
                  type="file"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    handleLabUpload(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
                  <select
                    className="select-input"
                    value={languageId}
                    onChange={(e) => setLanguageId(Number(e.target.value))}
                  >
                    {(detail.languages || [{ id: 1, name: 'C (gcc)' }]).map((lang) => (
                      <option key={lang.id} value={lang.id}>
                        {lang.name}{lang.compiler ? ` (${lang.compiler})` : ''}{lang.isScoring ? ' ★ 计分语言' : ''}
                      </option>
                    ))}
                  </select>

                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload size={13} /> 导入本地 .c / .cpp 文件
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setShowCustomInput((v) => !v)}
                    >
                      {showCustomInput ? '收起自定测试' : '自定测试输入'}
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".c,.cpp,.cc,.cxx,.h,.hpp,.py,.java,.go,.rs,.txt"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        handleLoadSourceFile(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </div>
                </div>

                <textarea
                  className="textarea-input"
                  style={{
                    minHeight: 220,
                    fontFamily: 'Consolas, "Fira Code", Monaco, monospace',
                    fontSize: 13,
                    lineHeight: 1.55,
                    tabSize: 4
                  }}
                  placeholder={`#include <stdio.h>\n\nint main(void) {\n    return 0;\n}`}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Tab') {
                      e.preventDefault();
                      const el = e.target;
                      const start = el.selectionStart;
                      const end = el.selectionEnd;
                      const next = code.slice(0, start) + '    ' + code.slice(end);
                      setCode(next);
                      requestAnimationFrame(() => {
                        el.selectionStart = el.selectionEnd = start + 4;
                      });
                    }
                  }}
                />

                {showCustomInput && (
                  <div style={{ marginTop: 10 }}>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 4 }}>
                      自定测试标准输入 (stdin)
                    </label>
                    <textarea
                      className="textarea-input"
                      style={{ minHeight: 72, fontFamily: 'Consolas, monospace', fontSize: 12.5 }}
                      placeholder="输入测试数据后点击「运行自定测试」…"
                      value={customInput}
                      onChange={(e) => setCustomInput(e.target.value)}
                    />
                  </div>
                )}

                <div className="submit-actions">
                  {showCustomInput && (
                    <button
                      type="button"
                      className="btn"
                      disabled={submitting}
                      onClick={() => handleSubmitCode(true)}
                    >
                      <Play size={14} /> 运行自定测试
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={submitting}
                    onClick={() => handleSubmitCode(false)}
                  >
                    {submitting ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
                    {submitting ? '提交中…' : '提交代码评判'}
                  </button>
                </div>
              </>
            )}

            {/* Live Judge Result */}
            {liveResult && (
              <div
                style={{
                  marginTop: 14,
                  padding: 12,
                  borderRadius: 8,
                  background: 'var(--surface)',
                  border: '1.5px solid var(--primary)'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {liveResult.isPending && <Loader2 size={14} className="spin" color="var(--primary)" />}
                    <strong>实时评测结果 (#{liveResult.id})</strong>
                    <span className={`status-pill ${liveResult.verdictTone}`}>{liveResult.verdictLabel}</span>
                    {liveResult.score != null && <span className="course-pill">{liveResult.score} 分</span>}
                  </span>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    {liveResult.time != null ? `${liveResult.time} ms` : ''}
                    {liveResult.memory != null ? ` · ${Math.round(liveResult.memory / 1024)} KB` : ''}
                  </span>
                </div>
                {liveResult.message && (
                  <pre
                    style={{
                      margin: '8px 0 0',
                      padding: 8,
                      borderRadius: 6,
                      background: 'var(--code-block-bg)',
                      fontSize: 12,
                      overflowX: 'auto',
                      whiteSpace: 'pre-wrap'
                    }}
                  >
                    {liveResult.message}
                  </pre>
                )}
              </div>
            )}
          </div>

          {/* Past Submissions */}
          <div className="detail-section">
            <h4 className="detail-section-title">
              <CheckCircle2 size={15} /> 本题提交记录（{problem.submissions?.length || 0}）
            </h4>
            {!problem.submissions?.length ? (
              <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>暂无提交记录。</div>
            ) : (
              problem.submissions.map((s) => (
                <div key={s.id} className="submission-item">
                  <div className="submission-head" style={{ marginBottom: viewingSub?.id === s.id ? 8 : 0 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className={`status-pill ${s.verdictTone}`}>{s.verdictLabel}</span>
                      {s.score != null && <strong>{s.score} 分</strong>}
                      <span>{formatDateTime(s.createdAt)}</span>
                      {s.time != null && <span>{s.time} ms</span>}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={loadingSubId === s.id}
                      onClick={() =>
                        viewingSub?.id === s.id ? setViewingSub(null) : handleInspectSubmission(s.id)
                      }
                    >
                      {loadingSubId === s.id
                        ? '加载中…'
                        : viewingSub?.id === s.id
                          ? '收起代码'
                          : '查看代码 / 详情'}
                    </button>
                  </div>

                  {viewingSub?.id === s.id && (
                    <div style={{ marginTop: 8 }}>
                      {viewingSub.message && (
                        <pre
                          style={{
                            margin: '0 0 8px',
                            padding: 8,
                            borderRadius: 6,
                            background: 'var(--danger-soft)',
                            color: 'var(--danger-text)',
                            fontSize: 12,
                            whiteSpace: 'pre-wrap'
                          }}
                        >
                          {viewingSub.message}
                        </pre>
                      )}
                      {viewingSub.code && (
                        <pre
                          style={{
                            margin: 0,
                            padding: 10,
                            borderRadius: 6,
                            background: '#0f172a',
                            color: '#e2e8f0',
                            fontSize: 12,
                            overflowX: 'auto',
                            maxHeight: 320
                          }}
                        >
                          {viewingSub.code}
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </>
      )}
    </>
  );
}

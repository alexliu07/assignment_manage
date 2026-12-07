import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  ArrowLeft,
  ExternalLink,
  Upload,
  FileText,
  Download,
  Send,
  Save,
  RotateCcw,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Image as ImageIcon,
  Copy,
  Code2
} from 'lucide-react';
import { mobileApi } from '../services/mobileApi.js';
import { openExternalUrl } from '../services/nativeBridge.js';
import { formatDateTime } from './AssignmentCard.jsx';
import { MarkdownMath } from './MarkdownMath.jsx';

function formatBytes(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function compressImageToDataUrl(file, maxBytes = 270 * 1024) {
  const imgUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('无法读取该图片文件'));
      i.src = imgUrl;
    });
    const maxDim = 1600;
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    if (Math.max(w, h) > maxDim) {
      const ratio = maxDim / Math.max(w, h);
      w = Math.round(w * ratio);
      h = Math.round(h * ratio);
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    for (let quality = 0.85; quality >= 0.35; quality -= 0.12) {
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      if (dataUrl.length * 0.75 <= maxBytes) return dataUrl;
    }
    return canvas.toDataURL('image/jpeg', 0.35);
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

function MobileOjContestSection({ assignment, detail, showToast, onSubmitted }) {
  const [selectedProb, setSelectedProb] = useState(null);
  const [probLoading, setProbLoading] = useState(false);
  const [problem, setProblem] = useState(null);
  const [languageId, setLanguageId] = useState(() => {
    const langs = detail.languages || [];
    return (langs.find((l) => l.isScoring) || langs[0])?.id || 1;
  });
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [liveResult, setLiveResult] = useState(null);
  const fileInputRef = useRef(null);
  const labFileRef = useRef(null);
  const pollRef = useRef(null);

  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  const loadProblem = async (pMeta) => {
    setSelectedProb(pMeta);
    setProbLoading(true);
    setProblem(null);
    setLiveResult(null);
    if (pollRef.current) clearInterval(pollRef.current);
    try {
      const res = await mobileApi.getOjProblemDetail(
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

  const startPolling = (subId) => {
    if (!subId) return;
    if (pollRef.current) clearInterval(pollRef.current);
    let tries = 0;
    const tick = async () => {
      tries++;
      try {
        const res = await mobileApi.getOjSubmissionDetail(assignment.platform, subId);
        setLiveResult(res.submission);
        if (!res.submission?.isPending || tries >= 25) {
          clearInterval(pollRef.current);
          pollRef.current = null;
          if (!res.submission?.isPending) {
            onSubmitted?.();
          }
        }
      } catch {
        if (tries >= 5) {
          clearInterval(pollRef.current);
          pollRef.current = null;
        }
      }
    };
    tick();
    pollRef.current = setInterval(tick, 1800);
  };

  const handleImportCodeFile = async (file) => {
    if (!file) return;
    const text = await file.text();
    setCode(text);
    showToast(`已载入 ${file.name} (${text.length} 字符)`, 'info');
  };

  const handleSubmitCode = async () => {
    if (!problem) return;
    if (!code.trim()) {
      showToast('请先粘贴代码或导入源码文件', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await mobileApi.submitAssignment(assignment.platform, assignment.assignmentId, {
        problemId: problem.id,
        problemType: 0,
        language: languageId,
        code
      });
      showToast('代码已提交，正在评测…', 'success');
      startPolling(res.result?.submissionId);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUploadLab = async (file) => {
    if (!file || !problem) return;
    setSubmitting(true);
    try {
      const res = await mobileApi.submitAssignment(assignment.platform, assignment.assignmentId, {
        problemId: problem.id,
        problemType: 1,
        files: [file]
      });
      showToast('Lab 文件已上传提交！', 'success');
      startPolling(res.result?.submissionId);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (!selectedProb) {
    return (
      <>
        {detail.descriptionHtml && (
          <div className="m-section">
            <h4 className="m-section-title">作业说明</h4>
            <MarkdownMath content={detail.descriptionHtml} />
          </div>
        )}
        <div className="m-section">
          <h4 className="m-section-title">
            <Code2 size={15} /> 题目列表（{detail.problems?.length || 0} 题）
          </h4>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {(detail.problems || []).map((p) => (
              <div
                key={p.id}
                className="m-row-item"
                style={{ cursor: 'pointer' }}
                onClick={() => loadProblem(p)}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                    {p.label}. {p.title}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                    {p.sectionName}
                    {p.type === 1 ? ' · Lab 文件题' : ''}
                  </div>
                </div>
                <span className={`status-pill ${p.solved ? 'graded' : p.attempted ? 'urgent' : 'pending'}`}>
                  {p.solved ? '已通过' : p.attempted ? '未通过' : '未提交'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <button type="button" className="btn btn-sm" onClick={() => setSelectedProb(null)}>
          <ArrowLeft size={13} /> 返回题目列表
        </button>
        {selectedProb.url && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => openExternalUrl(selectedProb.url)}
          >
            <ExternalLink size={12} /> 题目原页
          </button>
        )}
      </div>

      {probLoading || !problem ? (
        <div className="m-empty">
          <Loader2 size={24} className="spin" color="var(--primary)" />
          <h3>正在加载题面与样例…</h3>
        </div>
      ) : (
        <>
          <div className="m-section">
            <h4 className="m-section-title">
              {selectedProb.label}. {problem.title}
            </h4>
            {problem.description && <MarkdownMath content={problem.description} />}
            {problem.inputFormat && (
              <div style={{ marginTop: 12 }}>
                <strong style={{ fontSize: 12.5, color: 'var(--primary)' }}>输入格式</strong>
                <MarkdownMath content={problem.inputFormat} style={{ marginTop: 4 }} />
              </div>
            )}
            {problem.outputFormat && (
              <div style={{ marginTop: 12 }}>
                <strong style={{ fontSize: 12.5, color: 'var(--primary)' }}>输出格式</strong>
                <MarkdownMath content={problem.outputFormat} style={{ marginTop: 4 }} />
              </div>
            )}
            {problem.samples?.length > 0 && (
              <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {problem.samples.map((s) => (
                  <div key={s.number} style={{ background: 'var(--bg)', padding: 10, borderRadius: 10, border: '1px solid var(--border)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <strong style={{ fontSize: 12 }}>样例 #{s.number} 输入</strong>
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ height: 24, fontSize: 11 }}
                        onClick={() => {
                          navigator.clipboard?.writeText(s.input || '');
                          showToast('已复制样例输入', 'info');
                        }}
                      >
                        <Copy size={11} /> 复制
                      </button>
                    </div>
                    <pre className="m-pre">{s.input || '(空)'}</pre>
                    <strong style={{ fontSize: 12, display: 'block', marginTop: 6 }}>样例 #{s.number} 输出</strong>
                    <pre className="m-pre">{s.output || '(空)'}</pre>
                  </div>
                ))}
              </div>
            )}
            {problem.footNote && (
              <div style={{ marginTop: 12 }}>
                <strong style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>提示 / 数据范围</strong>
                <MarkdownMath content={problem.footNote} style={{ marginTop: 4 }} />
              </div>
            )}
          </div>

          <div className="m-section">
            <h4 className="m-section-title">
              <Upload size={15} /> {problem.type === 1 ? '上传 Lab 文件提交' : '导入源码文件 / 粘贴代码提交'}
            </h4>

            {problem.type === 1 ? (
              <>
                <button
                  type="button"
                  className="btn btn-primary btn-block"
                  disabled={submitting}
                  onClick={() => labFileRef.current?.click()}
                >
                  <Upload size={14} /> {submitting ? '上传提交中…' : '选择文件并提交'}
                </button>
                <input
                  ref={labFileRef}
                  type="file"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    handleUploadLab(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </>
            ) : (
              <>
                <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
                  <select
                    className="m-select"
                    style={{ flex: 1 }}
                    value={languageId}
                    onChange={(e) => setLanguageId(Number(e.target.value))}
                  >
                    {(detail.languages || [{ id: 1, name: 'C (gcc)' }]).map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                        {l.isScoring ? ' ★' : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={13} /> 导入文件
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".c,.cpp,.cc,.h,.hpp,.py,.java,.txt"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      handleImportCodeFile(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </div>
                <textarea
                  className="m-textarea"
                  style={{ minHeight: 150, fontFamily: 'Consolas, Monaco, monospace', fontSize: 12.5 }}
                  placeholder="粘贴源码，或点击上方「导入文件」选择 .c / .cpp 文件…"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-block"
                  style={{ marginTop: 10 }}
                  disabled={submitting}
                  onClick={handleSubmitCode}
                >
                  {submitting ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
                  {submitting ? '提交中…' : '提交到 OJ 评判'}
                </button>
              </>
            )}

            {liveResult && (
              <div style={{ marginTop: 12, padding: 10, borderRadius: 10, background: 'var(--bg)', border: '1px solid var(--primary)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {liveResult.isPending && <Loader2 size={13} className="spin" color="var(--primary)" />}
                  <strong>评测 #{liveResult.id}</strong>
                  <span className={`status-pill ${liveResult.verdictTone}`}>{liveResult.verdictLabel}</span>
                  {liveResult.score != null && <span className="course-pill">{liveResult.score} 分</span>}
                </div>
                {liveResult.message && <pre className="m-pre" style={{ marginTop: 8 }}>{liveResult.message}</pre>}
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}

export function AssignmentSheet({ assignment, onClose, onSubmitted, showToast }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);

  // LMS file & text submission state
  const [comment, setComment] = useState('');
  const [queuedFiles, setQueuedFiles] = useState([]);
  const [existingFiles, setExistingFiles] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  // AMS form answers
  const [amsAnswers, setAmsAnswers] = useState({});

  // Chaoxing form answers
  const [cxAnswers, setCxAnswers] = useState({});
  const [cxBlanks, setCxBlanks] = useState({});

  // LMS exam paper review
  const [activeExamResult, setActiveExamResult] = useState(null);
  const [loadingExamSubId, setLoadingExamSubId] = useState(null);

  const lmsFileInputRef = useRef(null);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await mobileApi.getAssignmentDetail(assignment.platform, assignment.assignmentId);
      const d = res.detail;
      setDetail(d);
      setActiveExamResult(d.examResult || null);

      if (d.latestDraft) {
        setComment(d.latestDraft.comment || '');
        setExistingFiles(d.latestDraft.files || []);
      } else {
        setComment('');
        setExistingFiles([]);
      }
      setQueuedFiles([]);

      if (d.formMeta?.answerFields) {
        const init = {};
        for (const f of d.formMeta.answerFields) init[f.name] = f.initialValue || '';
        setAmsAnswers(init);
      }

      if (d.submissionMode === 'chaoxing_work' && Array.isArray(d.questions)) {
        const initAns = {};
        const initBlanks = {};
        for (const q of d.questions) {
          const checkedLetters = (q.options || [])
            .filter((o) => o.checked && o.letter)
            .map((o) => o.letter)
            .join('');
          initAns[q.qid] = q.initialAnswer || checkedLetters || '';
          if (q.blankCount > 0) initBlanks[q.qid] = Array(q.blankCount).fill('');
        }
        setCxAnswers(initAns);
        setCxBlanks(initBlanks);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [assignment.platform, assignment.assignmentId]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const handleLmsSubmit = async (isDraft) => {
    if (!detail) return;
    if (!isDraft && queuedFiles.length === 0 && existingFiles.length === 0 && !comment.trim()) {
      showToast('请至少选择一个附件或填写作业文字说明', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await mobileApi.submitAssignment(assignment.platform, assignment.assignmentId, {
        comment,
        files: queuedFiles,
        existingUploadIds: existingFiles.map((f) => f.id),
        isDraft,
        draftId: detail.latestDraft?.id || null,
        mode: detail.mode || 'normal'
      });
      showToast(isDraft ? '草稿已保存至智汇南雍' : '作业已成功提交！', 'success');
      await loadDetail();
      onSubmitted?.();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetract = async (submissionId) => {
    if (!window.confirm('确定撤回本次提交吗？')) return;
    setSubmitting(true);
    try {
      await mobileApi.retractSubmission(assignment.platform, submissionId);
      showToast('已撤回本次提交', 'info');
      await loadDetail();
      onSubmitted?.();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAmsInsertImage = async (fieldName, file) => {
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file);
      setAmsAnswers((prev) => ({
        ...prev,
        [fieldName]: `${prev[fieldName] || ''}<p><img src="${dataUrl}" style="max-width:100%;" /></p>`
      }));
      showToast('已自动压缩并插入图片', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const handleAmsSubmit = async () => {
    setSubmitting(true);
    try {
      await mobileApi.submitAssignment(assignment.platform, assignment.assignmentId, {
        formMeta: detail.formMeta,
        answers: amsAnswers
      });
      showToast('AMS 作业提交成功！', 'success');
      await loadDetail();
      onSubmitted?.();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleChaoxingSubmit = async (isDraft) => {
    setSubmitting(true);
    try {
      await mobileApi.submitAssignment(assignment.platform, assignment.assignmentId, {
        formMeta: detail.formMeta,
        answers: cxAnswers,
        blankAnswers: cxBlanks,
        isDraft
      });
      showToast(isDraft ? '已暂存到学习通' : '学习通作业提交成功！', 'success');
      await loadDetail();
      onSubmitted?.();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleCxChoice = (q, letter) => {
    const isMulti = q.qtype === '1' || /多选/.test(q.typeName || '');
    setCxAnswers((prev) => {
      const cur = String(prev[q.qid] || '');
      if (!isMulti) return { ...prev, [q.qid]: letter };
      const set = new Set(cur.split('').filter(Boolean));
      if (set.has(letter)) set.delete(letter);
      else set.add(letter);
      return { ...prev, [q.qid]: Array.from(set).sort().join('') };
    });
  };

  const handleLoadExamPaper = async (subId) => {
    setLoadingExamSubId(String(subId));
    try {
      const res = await mobileApi.getExamSubmissionResult(
        assignment.platform,
        detail.rawExamId || assignment.assignmentId,
        subId
      );
      setActiveExamResult(res.result);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoadingExamSubId(null);
    }
  };

  return (
    <div className="m-sheet-overlay">
      <div className="m-sheet-header">
        <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label="返回">
          <ArrowLeft size={16} />
        </button>
        <div className="m-sheet-title">{detail?.title || assignment.title}</div>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => openExternalUrl(detail?.openPortalUrl || detail?.url || assignment.url)}
        >
          <ExternalLink size={13} /> 原页
        </button>
      </div>

      <div className="m-sheet-body">
        {/* Header Summary */}
        <div className="m-section" style={{ padding: '11px 13px' }}>
          <div className="m-badges">
            <span className="platform-badge" style={{ background: assignment.accentColor || '#63065f' }}>
              {assignment.platformShortName || assignment.platform}
            </span>
            <span className="course-pill">{assignment.courseName}</span>
            {(detail?.score ?? assignment.score) && (
              <span className="status-pill graded">得分：{detail?.score ?? assignment.score}</span>
            )}
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            截止时间：{formatDateTime(detail?.deadline || assignment.deadline)}
          </div>
        </div>

        {loading ? (
          <div className="m-empty">
            <Loader2 size={26} className="spin" color="var(--primary)" />
            <h3>正在加载作业详情…</h3>
          </div>
        ) : error ? (
          <div className="m-banner warning">
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <AlertCircle size={15} /> {error}
            </span>
            <button type="button" className="btn btn-sm" onClick={loadDetail}>
              重试
            </button>
          </div>
        ) : detail ? (
          <>
            {/* 1. LMS Homework (File Upload + Text + Draft + Submit + Retract) */}
            {detail.submissionMode === 'file_and_text' && (
              <>
                {detail.descriptionHtml && (
                  <div className="m-section">
                    <h4 className="m-section-title">
                      <FileText size={15} /> 作业要求
                    </h4>
                    <div
                      className="rich-html"
                      dangerouslySetInnerHTML={{ __html: detail.descriptionHtml }}
                    />
                  </div>
                )}

                {detail.attachments?.length > 0 && (
                  <div className="m-section">
                    <h4 className="m-section-title">
                      <Download size={15} /> 作业附件（{detail.attachments.length}）
                    </h4>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {detail.attachments.map((att) => (
                        <div key={att.id} className="m-row-item">
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                            {att.name} {att.size ? `(${formatBytes(att.size)})` : ''}
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => mobileApi.openAttachment('lms', att).catch((e) => showToast(e.message, 'error'))}
                          >
                            <Download size={12} /> 打开
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {detail.canSubmit && (
                  <div className="m-section">
                    <h4 className="m-section-title">
                      <Upload size={15} /> 上传并提交作业
                    </h4>

                    <div
                      className="m-dropzone"
                      onClick={() => lmsFileInputRef.current?.click()}
                    >
                      <Upload size={22} color="var(--primary)" />
                      <div style={{ fontSize: 13, fontWeight: 600, marginTop: 4 }}>
                        点击选择手机文件 / 文档 / 图片（支持多选）
                      </div>
                      <input
                        ref={lmsFileInputRef}
                        type="file"
                        multiple
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const picked = Array.from(e.target.files || []);
                          if (picked.length) setQueuedFiles((prev) => [...prev, ...picked]);
                          e.target.value = '';
                        }}
                      />
                    </div>

                    {(existingFiles.length > 0 || queuedFiles.length > 0) && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
                        {existingFiles.map((f) => (
                          <div key={`ex-${f.id}`} className="m-row-item">
                            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              [草稿已传] {f.name}
                            </span>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger btn-icon"
                              onClick={() => setExistingFiles((prev) => prev.filter((x) => x.id !== f.id))}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        ))}
                        {queuedFiles.map((f, idx) => (
                          <div key={`q-${idx}`} className="m-row-item">
                            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {f.name} ({formatBytes(f.size)})
                            </span>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger btn-icon"
                              onClick={() => setQueuedFiles((prev) => prev.filter((_, i) => i !== idx))}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <textarea
                      className="m-textarea"
                      style={{ marginTop: 10 }}
                      placeholder="作业说明 / 文本内容（选填）…"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                    />

                    <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                      <button
                        type="button"
                        className="btn"
                        style={{ flex: 1 }}
                        disabled={submitting}
                        onClick={() => handleLmsSubmit(true)}
                      >
                        <Save size={14} /> 存草稿
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ flex: 2 }}
                        disabled={submitting}
                        onClick={() => handleLmsSubmit(false)}
                      >
                        {submitting ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
                        {submitting ? '上传提交中…' : '正式提交'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="m-section">
                  <h4 className="m-section-title">
                    <CheckCircle2 size={15} /> 提交记录（{detail.submissions?.length || 0}）
                  </h4>
                  {!detail.submissions?.length ? (
                    <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>暂无提交记录。</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {detail.submissions.map((sub) => (
                        <div key={sub.id} style={{ padding: 10, borderRadius: 10, background: 'var(--bg)', border: '1px solid var(--border)' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                              {sub.isDraft ? '草稿' : '已提交'} · {formatDateTime(sub.createdAt)}
                            </span>
                            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                              {sub.score !== null && <span className="status-pill graded">{sub.score} 分</span>}
                              {sub.canRetract && (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-danger"
                                  disabled={submitting}
                                  onClick={() => handleRetract(sub.id)}
                                >
                                  <RotateCcw size={12} /> 撤回
                                </button>
                              )}
                            </div>
                          </div>
                          {sub.comment && (
                            <div className="rich-html" style={{ marginTop: 6, fontSize: 13 }} dangerouslySetInnerHTML={{ __html: sub.comment }} />
                          )}
                          {sub.files?.length > 0 && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 6 }}>
                              {sub.files.map((f) => (
                                <div key={f.id} className="m-row-item" style={{ background: 'var(--surface)' }}>
                                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={() => mobileApi.openAttachment('lms', f).catch((e) => showToast(e.message, 'error'))}
                                  >
                                    <Download size={12} />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                          {sub.instructorComment && (
                            <div style={{ marginTop: 8, padding: 8, borderRadius: 8, background: 'var(--success-soft)', color: 'var(--success-text)', fontSize: 12.5 }}>
                              <strong>教师评语：</strong>{sub.instructorComment}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            {/* 2. LMS / Chaoxing Exam Portal */}
            {detail.submissionMode === 'exam_portal' && (
              <>
                <div className="m-section">
                  <h4 className="m-section-title">在线测试信息</h4>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12.5 }}>
                    <div className="m-row-item"><span>题数</span><strong>{detail.examMeta?.subjectsCount ?? '-'}</strong></div>
                    <div className="m-row-item"><span>限时</span><strong>{detail.examMeta?.limitTime ? `${detail.examMeta.limitTime} 分钟` : '不限时'}</strong></div>
                    <div className="m-row-item"><span>次数</span><strong>{detail.examMeta?.submittedTimes ?? 0}/{detail.examMeta?.submitTimes || '∞'}</strong></div>
                    <div className="m-row-item"><span>成绩</span><strong>{detail.score || '未出分'}</strong></div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-block"
                    style={{ marginTop: 12 }}
                    onClick={() => openExternalUrl(detail.url)}
                  >
                    <ExternalLink size={14} /> {detail.canSubmit ? '在浏览器进入测试' : '打开测试原页'}
                  </button>
                </div>

                {detail.submissions?.length > 0 && (
                  <div className="m-section">
                    <h4 className="m-section-title">交卷记录（{detail.submissions.length}）</h4>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {detail.submissions.map((sub, i) => (
                        <div key={sub.id} className="m-row-item">
                          <div>
                            <strong>第 {i + 1} 次</strong> · {formatDateTime(sub.createdAt)}
                            {sub.score !== null && <span className="status-pill graded" style={{ marginLeft: 6 }}>{sub.score} 分</span>}
                          </div>
                          {assignment.platform === 'lms' && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={loadingExamSubId === String(sub.id)}
                              onClick={() => handleLoadExamPaper(sub.id)}
                            >
                              {loadingExamSubId === String(sub.id) ? '加载中' : '看答卷'}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {activeExamResult && !activeExamResult.paperHidden && activeExamResult.questions?.length > 0 && (
                  <div className="m-section">
                    <h4 className="m-section-title">答卷详情（共 {activeExamResult.questions.length} 题）</h4>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {activeExamResult.questions.map((q) => (
                        <div key={q.id} style={{ padding: 10, borderRadius: 10, background: 'var(--bg)', border: '1px solid var(--border)' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, fontSize: 12.5 }}>
                            <strong>第 {q.index} 题 · {q.typeLabel}</strong>
                            <span className={`status-pill ${q.isCorrect === true ? 'graded' : q.isCorrect === false ? 'urgent' : 'submitted'}`}>
                              {q.earnedScore ?? '-'} 分
                            </span>
                          </div>
                          <div className="rich-html" dangerouslySetInnerHTML={{ __html: q.descriptionHtml || '' }} />
                          {q.options?.length > 0 && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 8 }}>
                              {q.options.map((opt) => (
                                <div
                                  key={opt.id}
                                  style={{
                                    padding: '6px 9px',
                                    borderRadius: 7,
                                    fontSize: 13,
                                    border: `1px solid ${opt.isCorrect === true ? 'var(--success)' : opt.selected && opt.isCorrect === false ? 'var(--danger)' : 'var(--border)'}`,
                                    background: opt.isCorrect === true ? 'var(--success-soft)' : opt.selected && opt.isCorrect === false ? 'var(--danger-soft)' : 'var(--surface)'
                                  }}
                                >
                                  <strong>{opt.letter}. </strong>
                                  <span dangerouslySetInnerHTML={{ __html: opt.contentHtml }} />
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {/* 3. AMS / Completed Chaoxing Question View + AMS Dynamic Form Submission */}
            {detail.submissionMode === 'question_answers' && (
              <>
                {detail.questions?.map((q) => (
                  <div key={q.index} className="m-section">
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                      <strong>{q.number}</strong>
                      <span className="course-pill">{q.status}</span>
                    </div>
                    <div className="rich-html" dangerouslySetInnerHTML={{ __html: q.stemHtml }} />
                    {q.answerHtml && (
                      <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 4 }}>作答与反馈</div>
                        <div className="rich-html" dangerouslySetInnerHTML={{ __html: q.answerHtml }} />
                      </div>
                    )}
                  </div>
                ))}

                {detail.canSubmit && detail.formMeta?.answerFields?.length > 0 && (
                  <div className="m-section">
                    <h4 className="m-section-title">
                      <Upload size={15} /> 在线作答提交（AMS）
                    </h4>
                    {detail.formMeta.answerFields.map((field, idx) => (
                      <div key={field.name} style={{ marginBottom: 12 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                          <strong style={{ fontSize: 12.5 }}>第 {idx + 1} 题答案</strong>
                          <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                            <ImageIcon size={12} /> 拍照/插图
                            <input
                              type="file"
                              accept="image/*"
                              style={{ display: 'none' }}
                              onChange={(e) => {
                                handleAmsInsertImage(field.name, e.target.files?.[0]);
                                e.target.value = '';
                              }}
                            />
                          </label>
                        </div>
                        <textarea
                          className="m-textarea"
                          value={amsAnswers[field.name] || ''}
                          onChange={(e) =>
                            setAmsAnswers((prev) => ({ ...prev, [field.name]: e.target.value }))
                          }
                          placeholder="输入作答内容，或点击右上角插入手写照片（自动压缩至 300KB 内）…"
                        />
                      </div>
                    ))}
                    <button
                      type="button"
                      className="btn btn-primary btn-block"
                      disabled={submitting}
                      onClick={handleAmsSubmit}
                    >
                      {submitting ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
                      提交 AMS 作业
                    </button>
                  </div>
                )}
              </>
            )}

            {/* 4. Chaoxing Interactive Homework Submission */}
            {detail.submissionMode === 'chaoxing_work' && (
              <>
                {detail.questions?.map((q) => {
                  const selected = String(cxAnswers[q.qid] || '');
                  const isMulti = q.qtype === '1' || /多选/.test(q.typeName || '');
                  return (
                    <div key={q.qid} className="m-section">
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                        <strong>第 {q.index + 1} 题</strong>
                        <span className="course-pill">{q.typeName}</span>
                      </div>
                      <div className="rich-html" dangerouslySetInnerHTML={{ __html: q.stemHtml }} />
                      {q.options?.length > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginTop: 10 }}>
                          {q.options.map((opt, optIdx) => {
                            const letter = opt.letter || String.fromCharCode(65 + optIdx);
                            const active = isMulti
                              ? selected.includes(letter)
                              : selected === letter;
                            return (
                              <button
                                key={`${letter}-${optIdx}`}
                                type="button"
                                onClick={() => toggleCxChoice(q, letter)}
                                style={{
                                  display: 'flex',
                                  alignItems: 'flex-start',
                                  gap: 8,
                                  textAlign: 'left',
                                  padding: '10px 12px',
                                  borderRadius: active ? 14 : 18,
                                  border: `1.5px solid ${active ? 'var(--primary)' : 'var(--border)'}`,
                                  background: active ? 'var(--primary-soft)' : 'var(--md-sys-color-surface-container)',
                                  color: 'var(--text)',
                                  cursor: 'pointer'
                                }}
                              >
                                <strong style={{ color: active ? 'var(--primary)' : 'var(--text-secondary)', flexShrink: 0 }}>
                                  {letter}.
                                </strong>
                                <span
                                  className="rich-html"
                                  style={{ fontSize: 13.5, flex: 1 }}
                                  dangerouslySetInnerHTML={{ __html: opt.html || '' }}
                                />
                              </button>
                            );
                          })}
                        </div>
                      ) : q.blankCount > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
                          {Array.from({ length: q.blankCount }, (_, bIdx) => (
                            <input
                              key={bIdx}
                              className="m-input"
                              placeholder={`第 ${bIdx + 1} 空答案…`}
                              value={(cxBlanks[q.qid] || [])[bIdx] || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                setCxBlanks((prev) => {
                                  const arr = [...(prev[q.qid] || Array(q.blankCount).fill(''))];
                                  arr[bIdx] = val;
                                  return { ...prev, [q.qid]: arr };
                                });
                              }}
                            />
                          ))}
                        </div>
                      ) : (
                        <textarea
                          className="m-textarea"
                          style={{ marginTop: 10 }}
                          placeholder="输入简答题答案…"
                          value={selected}
                          onChange={(e) =>
                            setCxAnswers((prev) => ({ ...prev, [q.qid]: e.target.value }))
                          }
                        />
                      )}
                    </div>
                  );
                })}

                {detail.canSubmit && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn"
                      style={{ flex: 1 }}
                      disabled={submitting}
                      onClick={() => handleChaoxingSubmit(true)}
                    >
                      <Save size={14} /> 暂存
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ flex: 2 }}
                      disabled={submitting}
                      onClick={() => handleChaoxingSubmit(false)}
                    >
                      <Send size={14} /> 提交学习通作业
                    </button>
                  </div>
                )}
              </>
            )}

            {/* 5. DotOJ Contest & File/Code Submission */}
            {detail.submissionMode === 'oj_contest' && (
              <MobileOjContestSection
                assignment={assignment}
                detail={detail}
                showToast={showToast}
                onSubmitted={onSubmitted}
              />
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}

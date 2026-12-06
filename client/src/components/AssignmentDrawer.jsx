import React, { useEffect, useState, useRef } from 'react';
import {
  X,
  Eye,
  ExternalLink,
  Paperclip,
  Download,
  Upload,
  Trash2,
  Send,
  Save,
  RotateCcw,
  FileText,
  CheckCircle2,
  Loader2,
  ImagePlus,
  AlertCircle
} from 'lucide-react';
import { api } from '../api.js';
import { formatDateTime } from './AssignmentCard.jsx';
import { OjContestPanel } from './OjContestPanel.jsx';

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Compresses an image file on a browser canvas to a JPEG data URI <= maxBytes
 * (AMS student accounts enforce a 300KB inline base64 image limit in commonUtil.js).
 */
async function compressImageToDataUri(file, maxBytes = 280 * 1024) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  let width = bitmap.width;
  let height = bitmap.height;
  const maxDim = 1600;
  if (width > maxDim || height > maxDim) {
    const scale = maxDim / Math.max(width, height);
    width = Math.round(width * scale);
    height = Math.round(height * scale);
  }
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);

  let quality = 0.85;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (dataUrl.length * 0.75 > maxBytes && quality > 0.25) {
    quality -= 0.12;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  return dataUrl;
}

export function AssignmentDrawer({ assignment, onClose, onSubmitted, showToast }) {
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);

  // LMS submission state
  const [comment, setComment] = useState('');
  const [queuedFiles, setQueuedFiles] = useState([]);
  const [existingUploadIds, setExistingUploadIds] = useState([]);
  const [existingFiles, setExistingFiles] = useState([]);
  const [dragOver, setDragOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [retractingId, setRetractingId] = useState(null);
  const fileInputRef = useRef(null);

  // AMS question-answer state (used when an active editable form is present)
  const [amsAnswers, setAmsAnswers] = useState({});

  // Chaoxing unsubmitted homework answer state
  const [cxAnswers, setCxAnswers] = useState({});
  const [cxBlanks, setCxBlanks] = useState({});

  // LMS exam submission result viewer state
  const [activeExamResult, setActiveExamResult] = useState(null);
  const [loadingExamResultId, setLoadingExamResultId] = useState(null);
  const [showExamConfirm, setShowExamConfirm] = useState(false);
  const [examWindowActive, setExamWindowActive] = useState(false);
  const examWatchTimerRef = useRef(null);

  const loadDetail = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAssignmentDetail(assignment.platform, assignment.assignmentId);
      const d = res.detail;
      setDetail(d);
      setActiveExamResult(d.examResult || null);

      // Restore draft if LMS has one
      if (d.latestDraft) {
        setComment(d.latestDraft.comment || '');
        setExistingFiles(d.latestDraft.files || []);
        setExistingUploadIds((d.latestDraft.files || []).map((f) => f.id));
      } else {
        setComment('');
        setExistingFiles([]);
        setExistingUploadIds([]);
      }
      setQueuedFiles([]);

      if (d.formMeta?.answerFields?.length) {
        const init = {};
        for (const f of d.formMeta.answerFields) {
          init[f.name] = f.initialValue || '';
        }
        setAmsAnswers(init);
      }

      if (d.submissionMode === 'chaoxing_work' && Array.isArray(d.questions)) {
        const initAns = {};
        const initBlank = {};
        for (const q of d.questions) {
          initAns[q.qid] = q.initialAnswer || '';
          if (q.blankCount > 0) {
            initBlank[q.qid] = Array.from({ length: q.blankCount }, () => '');
          }
        }
        setCxAnswers(initAns);
        setCxBlanks(initBlank);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (assignment) loadDetail();
    return () => {
      if (examWatchTimerRef.current) {
        clearInterval(examWatchTimerRef.current);
        examWatchTimerRef.current = null;
      }
    };
  }, [assignment?.uid]);

  const handleFilesSelected = (fileList) => {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;
    setQueuedFiles((prev) => [...prev, ...incoming]);
  };

  const handleLmsSubmit = async (isDraft) => {
    if (!isDraft && queuedFiles.length === 0 && existingUploadIds.length === 0 && !comment.trim()) {
      showToast('请至少选择一个附件或填写作业说明后再提交', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await api.submitLmsAssignment(assignment.platform, assignment.assignmentId, {
        comment,
        files: queuedFiles,
        existingUploadIds,
        isDraft,
        draftId: detail?.latestDraft?.id || null,
        mode: detail?.mode || 'normal'
      });
      showToast(isDraft ? '草稿已保存到智汇南雍！' : '作业提交成功！', 'success');
      await loadDetail();
      onSubmitted?.();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetract = async (submissionId) => {
    if (!window.confirm('确定要撤回这条作业提交记录吗？撤回后可以重新上传提交。')) return;
    setRetractingId(submissionId);
    try {
      await api.retractSubmission(assignment.platform, submissionId);
      showToast('已撤回提交记录', 'success');
      await loadDetail();
      onSubmitted?.();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setRetractingId(null);
    }
  };

  const handleAmsImageAttach = async (fieldName, file) => {
    if (!file) return;
    try {
      const dataUri = await compressImageToDataUri(file);
      setAmsAnswers((prev) => ({
        ...prev,
        [fieldName]: `${prev[fieldName] || ''}\n<p><img src="${dataUri}" alt="${file.name}" /></p>`
      }));
      showToast(`图片已自动压缩并插入到答案中`, 'info');
    } catch (err) {
      showToast(`图片处理失败: ${err.message}`, 'error');
    }
  };

  const handleAmsSubmit = async () => {
    setSubmitting(true);
    try {
      await api.submitJsonAssignment(assignment.platform, assignment.assignmentId, {
        formMeta: detail.formMeta,
        answers: amsAnswers
      });
      showToast('AMS 作业已提交！', 'success');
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
      await api.submitJsonAssignment(assignment.platform, assignment.assignmentId, {
        formMeta: detail.formMeta,
        answers: cxAnswers,
        blankAnswers: cxBlanks,
        isDraft
      });
      showToast(isDraft ? '已暂时保存到学习通！' : '学习通作业提交成功！', 'success');
      await loadDetail();
      onSubmitted?.();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleChaoxingChoice = (q, letter) => {
    const isMulti = q.qtype === '1' || /多选/.test(q.typeName || '');
    setCxAnswers((prev) => {
      const curr = String(prev[q.qid] || '');
      if (!isMulti) {
        return { ...prev, [q.qid]: letter };
      }
      const set = new Set(curr.split('').filter(Boolean));
      if (set.has(letter)) set.delete(letter);
      else set.add(letter);
      return { ...prev, [q.qid]: Array.from(set).sort().join('') };
    });
  };

  const handleLoadExamSubmission = async (submissionId) => {
    setLoadingExamResultId(String(submissionId));
    try {
      const res = await api.getExamSubmissionResult(
        assignment.platform,
        assignment.assignmentId,
        submissionId
      );
      setActiveExamResult(res.result);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoadingExamResultId(null);
    }
  };

  // Primary: native browser popup via window.open (crisp HiDPI rendering + full audio support!)
  const handleOpenNativePopup = (targetUrlOverride = null, { watchForExamRefresh = false } = {}) => {
    const targetUrl = targetUrlOverride || detail?.openPortalUrl || detail?.url || assignment.url;
    const width = Math.min(1280, Math.round(window.screen.availWidth * 0.88));
    const height = Math.min(860, Math.round(window.screen.availHeight * 0.88));
    const left = Math.max(20, Math.round((window.screen.availWidth - width) / 2));
    const top = Math.max(20, Math.round((window.screen.availHeight - height) / 2));
    const features = `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`;

    const isElectron = /Electron\//i.test(navigator.userAgent || '');
    const popup = window.open(targetUrl, 'nju_assignment_subwindow', features);
    if (!popup) {
      if (!isElectron) {
        showToast('浏览器拦截了弹窗，请在地址栏允许本站弹出窗口后重试', 'error');
        return false;
      }
      return true;
    }

    popup.focus?.();
    if (watchForExamRefresh) {
      setExamWindowActive(true);
      if (examWatchTimerRef.current) clearInterval(examWatchTimerRef.current);
      examWatchTimerRef.current = setInterval(() => {
        if (popup.closed) {
          clearInterval(examWatchTimerRef.current);
          examWatchTimerRef.current = null;
          setExamWindowActive(false);
          showToast('检测到测试窗口已关闭，正在自动刷新成绩与答卷…', 'info');
          loadDetail();
          onSubmitted?.();
        }
      }, 1000);
    }
    return true;
  };

  const handlePreviewAttachment = (file) => {
    const qs = new URLSearchParams();
    qs.set('platform', assignment.platform);
    qs.set('uploadId', String(file.id || '0'));
    if (file.referenceId) qs.set('refId', String(file.referenceId));
    qs.set('name', file.name || '附件预览');
    qs.set('allowDownload', file.allowDownload !== false ? '1' : '0');
    if (file.downloadUrl) qs.set('downloadUrl', file.downloadUrl);
    handleOpenNativePopup(`/preview?${qs.toString()}`);
  };

  const handleOpenInSyncedBrowser = () => {
    handleOpenNativePopup();
  };

  return (
    <div className="backdrop" onClick={onClose}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-header">
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span
                className="platform-badge"
                style={{ background: assignment.accentColor || '#4f46e5' }}
              >
                {assignment.platformName}
              </span>
              <span className="course-pill">{assignment.courseName}</span>
              {(detail?.score ?? assignment.score) && (
                <span className="status-pill graded">得分：{detail?.score ?? assignment.score}</span>
              )}
            </div>
            <h2 className="drawer-title">{detail?.title || assignment.title}</h2>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              <span>截止时间：{formatDateTime(detail?.deadline || assignment.deadline)}</span>
              {detail?.scoreBanner && <span>{detail.scoreBanner}</span>}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button
              className="btn btn-sm"
              onClick={handleOpenInSyncedBrowser}
              title="通过 window.open 弹出原生高清子窗口打开原页面（支持音频与原生交互）"
            >
              <ExternalLink size={14} /> 原页面
            </button>
            <button className="btn btn-sm btn-ghost" onClick={onClose} aria-label="关闭">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="drawer-body">
          {loading ? (
            <div style={{ padding: '48px 0', textAlign: 'center', color: 'var(--text-secondary)' }}>
              <Loader2 size={24} className="spin" style={{ marginBottom: 8 }} />
              <div>正在加载作业详情与提交记录…</div>
            </div>
          ) : error ? (
            <div className="alert-banner warning">
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertCircle size={16} />
                加载详情失败：{error}
              </span>
              <button className="btn btn-sm" onClick={loadDetail}>重试</button>
            </div>
          ) : (
            <>
              {/* DotOJ Contest / Problem List / Code Submission Workspace */}
              {detail.submissionMode === 'oj_contest' && (
                <OjContestPanel
                  detail={detail}
                  assignment={assignment}
                  onSubmitted={onSubmitted}
                  showToast={showToast}
                  onOpenNativePopup={handleOpenNativePopup}
                />
              )}

              {/* LMS Description & Reference Attachments */}
              {detail.submissionMode === 'file_and_text' && (
                <>
                  <div className="detail-section">
                    <h4 className="detail-section-title">
                      <FileText size={15} /> 作业要求与说明
                    </h4>
                    {detail.descriptionHtml ? (
                      <div
                        className="rich-html"
                        dangerouslySetInnerHTML={{ __html: detail.descriptionHtml }}
                      />
                    ) : (
                      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>老师未填写文字说明。</div>
                    )}

                    {detail.attachments?.length > 0 && (
                      <div style={{ marginTop: 14 }}>
                        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', marginBottom: 8 }}>
                          参考附件（{detail.attachments.length}）
                        </div>
                        <div className="attachment-list">
                          {detail.attachments.map((att) => (
                            <div key={`${att.id}-${att.referenceId}`} className="attachment-row">
                              <span className="attachment-name" title={att.name}>
                                <Paperclip size={14} />
                                {att.name}
                                <span style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>
                                  ({formatBytes(att.size)})
                                </span>
                              </span>
                              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  onClick={() => handlePreviewAttachment(att)}
                                >
                                  <Eye size={13} /> 预览
                                </button>
                                <a
                                  className="btn btn-sm"
                                  href={att.downloadUrl}
                                  download={att.name}
                                  style={{ textDecoration: 'none' }}
                                >
                                  <Download size={13} /> 下载
                                </a>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* LMS Integrated Upload & Submission Panel */}
                  <div className="detail-section">
                    <h4 className="detail-section-title">
                      <Upload size={15} /> 在线提交作业
                      {detail.latestDraft && (
                        <span className="status-pill pending" style={{ marginLeft: 6 }}>
                          已恢复草稿
                        </span>
                      )}
                    </h4>

                    {!detail.canSubmit ? (
                      <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                        该作业已截止且未开放补交，当前不可提交。
                      </div>
                    ) : (
                      <>
                        <div
                          className={`dropzone ${dragOver ? 'dragover' : ''}`}
                          onClick={() => fileInputRef.current?.click()}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDragOver(true);
                          }}
                          onDragLeave={() => setDragOver(false)}
                          onDrop={(e) => {
                            e.preventDefault();
                            setDragOver(false);
                            handleFilesSelected(e.dataTransfer.files);
                          }}
                        >
                          <Upload size={22} color="var(--primary)" />
                          <p>
                            <strong>点击选择文件</strong> 或将作业文件拖拽到此处（支持多文件，单文件最大 100MB）
                          </p>
                          <input
                            ref={fileInputRef}
                            type="file"
                            multiple
                            style={{ display: 'none' }}
                            onChange={(e) => {
                              handleFilesSelected(e.target.files);
                              e.target.value = '';
                            }}
                          />
                        </div>

                        {(existingFiles.length > 0 || queuedFiles.length > 0) && (
                          <div className="file-queue">
                            {existingFiles.map((f) => (
                              <div key={`existing-${f.id}`} className="attachment-row">
                                <span className="attachment-name">
                                  <Paperclip size={14} color="var(--info)" />
                                  {f.name} <span style={{ fontSize: 11, color: 'var(--info)' }}>(草稿已有)</span>
                                </span>
                                <button
                                  className="btn btn-sm btn-ghost"
                                  onClick={() => {
                                    setExistingFiles((prev) => prev.filter((x) => x.id !== f.id));
                                    setExistingUploadIds((prev) => prev.filter((id) => id !== f.id));
                                  }}
                                >
                                  <Trash2 size={14} color="var(--danger)" />
                                </button>
                              </div>
                            ))}

                            {queuedFiles.map((file, idx) => (
                              <div key={`new-${file.name}-${idx}`} className="attachment-row">
                                <span className="attachment-name">
                                  <Paperclip size={14} color="var(--primary)" />
                                  {file.name}
                                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                                    ({formatBytes(file.size)})
                                  </span>
                                </span>
                                <button
                                  className="btn btn-sm btn-ghost"
                                  onClick={() => setQueuedFiles((prev) => prev.filter((_, i) => i !== idx))}
                                >
                                  <Trash2 size={14} color="var(--danger)" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}

                        <div style={{ marginTop: 12 }}>
                          <label
                            style={{
                              display: 'block',
                              fontSize: 12.5,
                              fontWeight: 600,
                              color: 'var(--text-secondary)',
                              marginBottom: 6
                            }}
                          >
                            文字说明 / 答案内容（可选）
                          </label>
                          <textarea
                            className="textarea-input"
                            placeholder="输入文字答案或给助教/老师的备注…"
                            value={comment}
                            onChange={(e) => setComment(e.target.value)}
                          />
                        </div>

                        <div className="submit-actions">
                          <button
                            className="btn"
                            disabled={submitting}
                            onClick={() => handleLmsSubmit(true)}
                          >
                            {submitting ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
                            保存草稿
                          </button>
                          <button
                            className="btn btn-primary"
                            disabled={submitting}
                            onClick={() => handleLmsSubmit(false)}
                          >
                            {submitting ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
                            {submitting ? '正在上传并提交…' : '正式提交作业'}
                          </button>
                        </div>
                      </>
                    )}
                  </div>

                  {/* LMS Submission History */}
                  <div className="detail-section">
                    <h4 className="detail-section-title">
                      <CheckCircle2 size={15} /> 提交记录（{detail.submissions?.length || 0}）
                    </h4>

                    {!detail.submissions?.length ? (
                      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>暂无提交记录。</div>
                    ) : (
                      detail.submissions.map((sub) => (
                        <div key={sub.id} className="submission-item">
                          <div className="submission-head">
                            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <strong>{sub.isDraft ? '草稿' : '正式提交'}</strong>
                              <span>{formatDateTime(sub.createdAt)}</span>
                              {sub.score !== null && (
                                <span className="status-pill graded">{sub.score} 分</span>
                              )}
                            </span>
                            {sub.canRetract && (
                              <button
                                className="btn btn-sm btn-danger"
                                disabled={retractingId === sub.id}
                                onClick={() => handleRetract(sub.id)}
                              >
                                <RotateCcw size={13} />
                                {retractingId === sub.id ? '撤回中…' : '撤回提交'}
                              </button>
                            )}
                          </div>

                          {sub.comment && (
                            <div
                              className="rich-html"
                              style={{ fontSize: 13, marginBottom: 8 }}
                              dangerouslySetInnerHTML={{ __html: sub.comment }}
                            />
                          )}

                          {sub.files?.length > 0 && (
                            <div className="attachment-list">
                              {sub.files.map((f) => (
                                <div key={f.id} className="attachment-row">
                                  <span className="attachment-name">
                                    <Paperclip size={13} />
                                    {f.name}
                                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                                      ({formatBytes(f.size)})
                                    </span>
                                  </span>
                                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-primary"
                                      onClick={() => handlePreviewAttachment(f)}
                                    >
                                      <Eye size={13} /> 预览
                                    </button>
                                    <a
                                      className="btn btn-sm"
                                      href={f.downloadUrl}
                                      download={f.name}
                                      style={{ textDecoration: 'none' }}
                                    >
                                      <Download size={13} /> 下载
                                    </a>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          {sub.instructorComment && (
                            <div
                              style={{
                                marginTop: 8,
                                padding: '8px 10px',
                                borderRadius: 6,
                                background: 'var(--success-soft)',
                                color: 'var(--success-text)',
                                fontSize: 12.5
                              }}
                            >
                              <strong>教师评语：</strong>
                              {sub.instructorComment}
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}

              {/* LMS Exam / Test Detail View */}
              {detail.submissionMode === 'exam_portal' && (
                <>
                  <div className="detail-section">
                    <h4 className="detail-section-title">
                      <FileText size={15} /> 在线测试信息
                    </h4>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                        gap: 10,
                        fontSize: 13,
                        marginBottom: 14
                      }}
                    >
                      <div className="attachment-row">
                        <span style={{ color: 'var(--text-secondary)' }}>开放时间</span>
                        <strong>{formatDateTime(detail.startTime)}</strong>
                      </div>
                      <div className="attachment-row">
                        <span style={{ color: 'var(--text-secondary)' }}>截止时间</span>
                        <strong>{formatDateTime(detail.deadline)}</strong>
                      </div>
                      <div className="attachment-row">
                        <span style={{ color: 'var(--text-secondary)' }}>题目数量 / 总分</span>
                        <strong>
                          {detail.examMeta?.subjectsCount ?? '-'} 题 / {detail.examMeta?.totalPoints ?? '-'} 分
                        </strong>
                      </div>
                      <div className="attachment-row">
                        <span style={{ color: 'var(--text-secondary)' }}>答题限时</span>
                        <strong>
                          {detail.examMeta?.limitTime ? `${detail.examMeta.limitTime} 分钟` : '不限时'}
                        </strong>
                      </div>
                      <div className="attachment-row">
                        <span style={{ color: 'var(--text-secondary)' }}>作答次数</span>
                        <strong>
                          已提交 {detail.examMeta?.submittedTimes ?? 0} 次
                          {detail.examMeta?.submitTimes ? ` / 限 ${detail.examMeta.submitTimes} 次` : ''}
                        </strong>
                      </div>
                      <div className="attachment-row">
                        <span style={{ color: 'var(--text-secondary)' }}>当前成绩</span>
                        <strong style={{ color: detail.score ? 'var(--success)' : 'var(--text-muted)' }}>
                          {detail.score ? `${detail.score} 分` : '尚未出分'}
                        </strong>
                      </div>
                    </div>

                    {detail.examMeta?.antiCheatHints?.length > 0 && (
                      <div
                        style={{
                          padding: '9px 12px',
                          borderRadius: 8,
                          background: 'var(--warning-soft)',
                          color: 'var(--warning-text)',
                          fontSize: 12.5,
                          marginBottom: 12
                        }}
                      >
                        <strong>考试规则提示：</strong>
                        {detail.examMeta.antiCheatHints.join(' · ')}
                      </div>
                    )}

                    {detail.descriptionHtml && (
                      <div
                        className="rich-html"
                        style={{ marginBottom: 14 }}
                        dangerouslySetInnerHTML={{ __html: detail.descriptionHtml }}
                      />
                    )}

                    {(() => {
                      const isAppOnly = (detail.examMeta?.antiCheatHints || []).some((h) =>
                        /只允许手机|仅限手机|手机APP/i.test(h)
                      );
                      if (isAppOnly) {
                        return (
                          <div
                            style={{
                              padding: '10px 12px',
                              borderRadius: 8,
                              background: 'var(--surface)',
                              border: '1px solid var(--border)',
                              fontSize: 13,
                              color: 'var(--text-secondary)'
                            }}
                          >
                            该测试要求在<strong>学习通手机客户端</strong>参加，PC 网页端暂不开放作答入口。
                          </div>
                        );
                      }
                      return (
                        <>
                          {showExamConfirm && detail.canSubmit && (
                            <div
                              style={{
                                padding: 14,
                                borderRadius: 10,
                                background: 'var(--surface)',
                                border: '1.5px solid var(--primary)',
                                marginBottom: 12
                              }}
                            >
                              <div style={{ fontWeight: 700, color: 'var(--primary)', marginBottom: 8, fontSize: 14 }}>
                                考前确认（防误触提示）
                              </div>
                              <ul style={{ margin: '0 0 12px', paddingLeft: 18, fontSize: 13, lineHeight: 1.7, color: 'var(--text)' }}>
                                <li>
                                  <strong>作答次数：</strong>
                                  {detail.examMeta?.submitTimes
                                    ? `最多允许 ${detail.examMeta.submitTimes} 次（已提交 ${detail.examMeta.submittedTimes ?? 0} 次）`
                                    : '以平台页面提示为准'}
                                </li>
                                <li>
                                  <strong>答题限时：</strong>
                                  {detail.examMeta?.limitTime ? `${detail.examMeta.limitTime} 分钟（进入后开始计时）` : '不限时'}
                                </li>
                                <li>
                                  <strong>打开方式：</strong>
                                  将通过原生浏览器子窗口（<code>window.open</code>）直接打开官方测试页，高清渲染且完整支持听力音频，零丢卷风险；交卷关闭窗口后会自动刷新成绩。
                                </li>
                              </ul>
                              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => setShowExamConfirm(false)}
                                >
                                  暂不开考
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  onClick={() => {
                                    setShowExamConfirm(false);
                                    handleOpenNativePopup(null, { watchForExamRefresh: true });
                                  }}
                                >
                                  <ExternalLink size={14} /> 确认开考（弹出测试窗口）
                                </button>
                              </div>
                            </div>
                          )}

                          {examWindowActive && (
                            <div className="alert-banner info" style={{ marginBottom: 12 }}>
                              <span>测试窗口已打开，交卷并关闭窗口后将自动刷新成绩与答卷。</span>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => {
                                  setExamWindowActive(false);
                                  loadDetail();
                                  onSubmitted?.();
                                }}
                              >
                                我已交卷，立即刷新
                              </button>
                            </div>
                          )}

                          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
                            {detail.canSubmit ? (
                              <button
                                type="button"
                                className="btn btn-primary"
                                onClick={() => setShowExamConfirm(true)}
                              >
                                <ExternalLink size={14} /> 在线参加测试
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-primary"
                                onClick={() => handleOpenNativePopup()}
                              >
                                <ExternalLink size={14} /> 打开测试原页面
                              </button>
                            )}
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  <div className="detail-section">
                    <h4 className="detail-section-title">
                      <CheckCircle2 size={15} /> 交卷记录（{detail.submissions?.length || 0}）
                    </h4>
                    {!detail.submissions?.length ? (
                      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>尚未参加本次测试。</div>
                    ) : (
                      detail.submissions.map((sub, idx) => {
                        const isSelected = String(activeExamResult?.submissionId) === String(sub.id);
                        return (
                          <div
                            key={sub.id}
                            className="submission-item"
                            style={isSelected ? { borderColor: 'var(--primary)', background: 'var(--primary-soft)' } : undefined}
                          >
                            <div className="submission-head" style={{ marginBottom: 0 }}>
                              <span style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <strong>第 {idx + 1} 次 · {sub.submitMethod || '已交卷'}</strong>
                                <span>交卷时间：{formatDateTime(sub.createdAt)}</span>
                                {sub.score !== null && (
                                  <span className="status-pill graded">{sub.score} 分</span>
                                )}
                              </span>
                              {assignment.platform === 'lms' && (
                                <button
                                  type="button"
                                  className={`btn btn-sm ${isSelected ? 'btn-primary' : ''}`}
                                  disabled={loadingExamResultId === String(sub.id)}
                                  onClick={() => handleLoadExamSubmission(sub.id)}
                                >
                                  {loadingExamResultId === String(sub.id)
                                    ? '加载中…'
                                    : isSelected
                                      ? '当前查看中'
                                      : '查看答卷'}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Detailed LMS Exam Result & Paper Review */}
                  {activeExamResult && (
                    <div className="detail-section">
                      <h4 className="detail-section-title">
                        <FileText size={15} /> 测试结果与答卷详情
                        {activeExamResult.score !== null && (
                          <span className="status-pill graded" style={{ marginLeft: 6 }}>
                            总分 {activeExamResult.score} 分
                          </span>
                        )}
                        {!activeExamResult.paperHidden && activeExamResult.questions?.length > 0 && (
                          <span className="course-pill" style={{ marginLeft: 4 }}>
                            共 {activeExamResult.questions.length} 题
                            {activeExamResult.questions.some((q) => q.isCorrect !== null) &&
                              ` · 答对 ${activeExamResult.questions.filter((q) => q.isCorrect === true).length} 题`}
                          </span>
                        )}
                      </h4>

                      {activeExamResult.paperHidden ? (
                        <>
                          <div
                            style={{
                              padding: '10px 12px',
                              borderRadius: 8,
                              background: 'var(--warning-soft)',
                              color: 'var(--warning-text)',
                              fontSize: 12.5,
                              marginBottom: 12
                            }}
                          >
                            教师设置了「不公布试卷与答案」，以下展示各题得分明细：
                          </div>
                          {activeExamResult.scoreBreakdown?.length > 0 ? (
                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))',
                                gap: 8
                              }}
                            >
                              {activeExamResult.scoreBreakdown.map((item) => (
                                <div key={item.subjectId} className="attachment-row" style={{ justifyContent: 'space-between' }}>
                                  <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>第 {item.index} 题</span>
                                  <strong style={{ color: Number(item.earnedScore) > 0 ? 'var(--success)' : 'var(--danger)' }}>
                                    {item.earnedScore} 分
                                  </strong>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>暂无分题得分明细。</div>
                          )}
                        </>
                      ) : (
                        <>
                          {!activeExamResult.answersAnnounced && (
                            <div
                              style={{
                                padding: '9px 12px',
                                borderRadius: 8,
                                background: 'var(--info-soft)',
                                color: 'var(--info)',
                                fontSize: 12.5,
                                marginBottom: 12
                              }}
                            >
                              教师设置了「暂不公布标准答案」，以下展示题目、你的作答与各题得分。
                            </div>
                          )}

                          {activeExamResult.questions.map((q) => {
                            const scoreBadgeClass =
                              q.isCorrect === true
                                ? 'graded'
                                : q.isCorrect === false
                                  ? 'urgent'
                                  : 'submitted';
                            return (
                              <div key={q.id} className="question-card">
                                <div className="question-head">
                                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <span>第 {q.index} 题</span>
                                    <span className="course-pill">{q.typeLabel}</span>
                                  </span>
                                  <span className={`status-pill ${scoreBadgeClass}`}>
                                    {q.earnedScore !== null
                                      ? `${q.earnedScore}${q.point ? ` / ${q.point}` : ''} 分`
                                      : q.point
                                        ? `满分 ${q.point} 分`
                                        : '已作答'}
                                  </span>
                                </div>

                                <div
                                  className="rich-html"
                                  style={{ marginBottom: 10 }}
                                  dangerouslySetInnerHTML={{ __html: q.descriptionHtml || '' }}
                                />

                                {q.options?.length > 0 ? (
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                    {q.options.map((opt) => {
                                      const isRight = opt.isCorrect === true;
                                      const isWrongPick = opt.selected && opt.isCorrect === false;
                                      const isNeutralPick = opt.selected && opt.isCorrect === null;

                                      let borderColor = 'var(--border)';
                                      let bg = 'var(--bg)';
                                      let tag = null;
                                      if (opt.selected && isRight) {
                                        borderColor = 'var(--success)';
                                        bg = 'var(--success-soft)';
                                        tag = <span style={{ color: 'var(--success)', fontSize: 11.5, fontWeight: 700, flexShrink: 0 }}>✓ 你的选择（正确）</span>;
                                      } else if (isWrongPick) {
                                        borderColor = 'var(--danger)';
                                        bg = 'var(--danger-soft)';
                                        tag = <span style={{ color: 'var(--danger)', fontSize: 11.5, fontWeight: 700, flexShrink: 0 }}>✗ 你的选择</span>;
                                      } else if (isRight) {
                                        borderColor = 'var(--success)';
                                        bg = 'var(--success-soft)';
                                        tag = <span style={{ color: 'var(--success)', fontSize: 11.5, fontWeight: 700, flexShrink: 0 }}>✓ 正确答案</span>;
                                      } else if (isNeutralPick) {
                                        borderColor = 'var(--info)';
                                        bg = 'var(--info-soft)';
                                        tag = <span style={{ color: 'var(--info)', fontSize: 11.5, fontWeight: 700, flexShrink: 0 }}>你的选择</span>;
                                      }

                                      return (
                                        <div
                                          key={opt.id}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'flex-start',
                                            justifyContent: 'space-between',
                                            gap: 10,
                                            padding: '8px 11px',
                                            borderRadius: 8,
                                            border: `1.5px solid ${borderColor}`,
                                            background: bg
                                          }}
                                        >
                                          <div style={{ display: 'flex', gap: 8, minWidth: 0, flex: 1 }}>
                                            <strong style={{ flexShrink: 0 }}>{opt.letter}.</strong>
                                            <div
                                              className="rich-html"
                                              style={{ fontSize: 13.5 }}
                                              dangerouslySetInnerHTML={{ __html: opt.contentHtml }}
                                            />
                                          </div>
                                          {tag}
                                        </div>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  <div style={{ fontSize: 13.5, display: 'flex', flexDirection: 'column', gap: 6 }}>
                                    <div style={{ padding: '8px 10px', borderRadius: 6, background: 'var(--bg)' }}>
                                      <strong>我的答案：</strong>
                                      <span
                                        className="rich-html"
                                        dangerouslySetInnerHTML={{
                                          __html: q.studentAnswerHtml || '<span style="color:var(--text-muted)">未作答</span>'
                                        }}
                                      />
                                    </div>
                                    {q.correctAnswerHtml && (
                                      <div style={{ padding: '8px 10px', borderRadius: 6, background: 'var(--success-soft)', color: 'var(--success-text)' }}>
                                        <strong>参考答案：</strong>
                                        <span
                                          className="rich-html"
                                          dangerouslySetInnerHTML={{ __html: q.correctAnswerHtml }}
                                        />
                                      </div>
                                    )}
                                  </div>
                                )}

                                {q.explanationHtml && (
                                  <div
                                    style={{
                                      marginTop: 8,
                                      padding: '8px 10px',
                                      borderRadius: 6,
                                      background: 'var(--bg)',
                                      fontSize: 12.5,
                                      color: 'var(--text-secondary)'
                                    }}
                                  >
                                    <strong>答案解析：</strong>
                                    <div
                                      className="rich-html"
                                      style={{ fontSize: 12.5, marginTop: 4 }}
                                      dangerouslySetInnerHTML={{ __html: q.explanationHtml }}
                                    />
                                  </div>
                                )}

                                {q.teacherComment && (
                                  <div
                                    style={{
                                      marginTop: 8,
                                      padding: '8px 10px',
                                      borderRadius: 6,
                                      background: 'var(--success-soft)',
                                      color: 'var(--success-text)',
                                      fontSize: 12.5
                                    }}
                                  >
                                    <strong>教师评语：</strong>
                                    {q.teacherComment}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </>
                      )}
                    </div>
                  )}
                </>
              )}

              {/* Chaoxing Unsubmitted Homework Interactive Form */}
              {detail.submissionMode === 'chaoxing_work' && (
                <div className="detail-section">
                  <h4 className="detail-section-title">
                    <Send size={15} /> 学习通在线作答与提交（共 {detail.questions?.length || 0} 题）
                  </h4>
                  <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 0 }}>
                    可以直接在本页选择客观题/填写填空与简答题并暂存或提交；如含复杂富文本或附件题，也可点击下方按钮在学习通原页面完成。
                  </p>

                  {(detail.questions || []).map((q, idx) => {
                    const selectedStr = String(cxAnswers[q.qid] || '');
                    const isMulti = q.qtype === '1' || /多选/.test(q.typeName || '');
                    return (
                      <div key={q.qid || idx} className="question-card">
                        <div className="question-head">
                          <span>第 {idx + 1} 题</span>
                          <span className="course-pill">{q.typeName}</span>
                        </div>
                        <div
                          className="rich-html"
                          style={{ marginBottom: 10 }}
                          dangerouslySetInnerHTML={{ __html: q.stemHtml || '' }}
                        />

                        {q.options?.length > 0 ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            {q.options.map((opt) => {
                              const active = isMulti
                                ? selectedStr.includes(opt.letter)
                                : selectedStr === opt.letter;
                              return (
                                <button
                                  key={opt.letter}
                                  type="button"
                                  onClick={() => toggleChaoxingChoice(q, opt.letter)}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'flex-start',
                                    gap: 10,
                                    textAlign: 'left',
                                    padding: '9px 12px',
                                    borderRadius: 8,
                                    border: active ? '1.5px solid var(--primary)' : '1px solid var(--border)',
                                    background: active ? 'var(--primary-soft)' : 'var(--bg)',
                                    cursor: 'pointer'
                                  }}
                                >
                                  <strong style={{ color: active ? 'var(--primary)' : 'var(--text-secondary)' }}>
                                    {opt.letter}.
                                  </strong>
                                  <span
                                    className="rich-html"
                                    style={{ fontSize: 13.5 }}
                                    dangerouslySetInnerHTML={{ __html: opt.html }}
                                  />
                                </button>
                              );
                            })}
                          </div>
                        ) : q.blankCount > 0 ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {Array.from({ length: q.blankCount }).map((_, bIdx) => (
                              <input
                                key={bIdx}
                                type="text"
                                className="search-input"
                                style={{ paddingLeft: 12 }}
                                placeholder={`第 ${bIdx + 1} 空答案…`}
                                value={(cxBlanks[q.qid] || [])[bIdx] || ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setCxBlanks((prev) => {
                                    const arr = [...(prev[q.qid] || Array.from({ length: q.blankCount }, () => ''))];
                                    arr[bIdx] = val;
                                    return { ...prev, [q.qid]: arr };
                                  });
                                }}
                              />
                            ))}
                          </div>
                        ) : (
                          <textarea
                            className="textarea-input"
                            placeholder="输入本题答案…"
                            value={selectedStr}
                            onChange={(e) =>
                              setCxAnswers((prev) => ({ ...prev, [q.qid]: e.target.value }))
                            }
                          />
                        )}
                      </div>
                    );
                  })}

                  <div className="submit-actions">
                    <button className="btn" onClick={handleOpenInSyncedBrowser}>
                      <ExternalLink size={14} /> 在学习通原页面作答
                    </button>
                    {detail.formMeta && (
                      <>
                        <button
                          className="btn"
                          disabled={submitting}
                          onClick={() => handleChaoxingSubmit(true)}
                        >
                          {submitting ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
                          暂时保存
                        </button>
                        <button
                          className="btn btn-primary"
                          disabled={submitting}
                          onClick={() => handleChaoxingSubmit(false)}
                        >
                          {submitting ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
                          {submitting ? '正在提交…' : '提交学习通作业'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* AMS Question-Based View & Dynamic In-App Submission */}
              {detail.submissionMode === 'question_answers' && (
                <>
                  {detail.formMeta && (
                    <div className="detail-section">
                      <h4 className="detail-section-title">
                        <Send size={15} /> AMS 在线作答与提交
                      </h4>
                      <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 0 }}>
                        支持输入文字答案或直接上传手写照片（将自动按 AMS 学生端 300KB 限制压缩为 JPEG 内联图片）。
                      </p>

                      {detail.formMeta.answerFields.map((field, idx) => (
                        <div key={field.name} style={{ marginBottom: 14 }}>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              marginBottom: 6
                            }}
                          >
                            <label style={{ fontSize: 13, fontWeight: 600 }}>
                              第 {idx + 1} 题答案 ({field.name})
                            </label>
                            <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                              <ImagePlus size={13} /> 插入答案图片
                              <input
                                type="file"
                                accept="image/*"
                                style={{ display: 'none' }}
                                onChange={(e) => {
                                  handleAmsImageAttach(field.name, e.target.files?.[0]);
                                  e.target.value = '';
                                }}
                              />
                            </label>
                          </div>
                          <textarea
                            className="textarea-input"
                            value={amsAnswers[field.name] || ''}
                            onChange={(e) =>
                              setAmsAnswers((prev) => ({ ...prev, [field.name]: e.target.value }))
                            }
                            placeholder="输入文字答案，或点击右上角插入图片…"
                          />
                        </div>
                      ))}

                      <div className="submit-actions">
                        <button className="btn" onClick={handleOpenInSyncedBrowser}>
                          <ExternalLink size={14} /> 在原页面作答（含电路绘图）
                        </button>
                        <button
                          className="btn btn-primary"
                          disabled={submitting}
                          onClick={handleAmsSubmit}
                        >
                          {submitting ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
                          {submitting ? '正在提交…' : '提交 AMS 作业'}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="detail-section">
                    <h4 className="detail-section-title">
                      <FileText size={15} /> 题目与作答详情（共 {detail.questions?.length || 0} 题）
                    </h4>

                    {!detail.questions?.length ? (
                      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                        未解析到题目内容，可点击右上角“原页面”查看。
                      </div>
                    ) : (
                      detail.questions.map((q) => (
                        <div key={q.index} className="question-card">
                          <div className="question-head">
                            <span>题号：{q.number}</span>
                            <span className="course-pill">{q.status}</span>
                          </div>

                          <div className="question-sublabel">题目内容</div>
                          <div
                            className="rich-html"
                            dangerouslySetInnerHTML={{ __html: q.stemHtml || '<em>无内容</em>' }}
                          />

                          {q.hasCircuitDiagram && (
                            <div
                              style={{
                                marginTop: 8,
                                padding: '8px 10px',
                                borderRadius: 6,
                                background: 'var(--info-soft)',
                                color: 'var(--info)',
                                fontSize: 12
                              }}
                            >
                              本题包含 AMS 交互式电路图，如需查看或绘制动态电路请点击右上角「原页面」。
                            </div>
                          )}

                          <div className="question-sublabel">已提交答案</div>
                          <div
                            className="rich-html"
                            dangerouslySetInnerHTML={{
                              __html: q.answerHtml || '<span style="color:var(--text-muted)">暂无答案</span>'
                            }}
                          />
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

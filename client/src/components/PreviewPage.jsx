import React, { useEffect, useMemo, useState, useRef } from 'react';
import {
  FileText,
  Video,
  Music,
  Image as ImageIcon,
  Download,
  ExternalLink,
  X,
  BookOpen,
  CheckCircle2,
  Clock,
  Loader2,
  ClipboardCheck,
  AlertCircle
} from 'lucide-react';
import { useTheme } from '../theme.js';

function getPreviewKind(filename) {
  const ext = (String(filename || '').split('.').pop() || '').toLowerCase();
  if (['mp4', 'webm', 'mov', 'm4v', 'ogg'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'm4a', 'aac', 'flac'].includes(ext)) return 'audio';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'].includes(ext)) return 'image';
  if (['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx'].includes(ext)) return 'document';
  return 'document';
}

function SpeedControls({ rate, onChange }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
      <span style={{ fontSize: 12, color: '#94a3b8' }}>倍速：</span>
      {[0.75, 1, 1.25, 1.5, 2].map((r) => (
        <button
          key={r}
          type="button"
          onClick={() => onChange(r)}
          style={{
            border: 'none',
            borderRadius: 6,
            padding: '4px 8px',
            fontSize: 12,
            cursor: 'pointer',
            fontWeight: rate === r ? 700 : 500,
            background: rate === r ? '#63065f' : 'rgba(255,255,255,0.12)',
            color: '#fff'
          }}
        >
          {r}x
        </button>
      ))}
    </div>
  );
}

function ChapterReaderPage({ params }) {
  useTheme();
  const platform = params.get('platform') || 'chaoxing';
  const courseId = params.get('courseId') || '';
  const clazzId = params.get('clazzId') || '';
  const chapterId = params.get('chapterId') || '';
  const cpi = params.get('cpi') || '';
  const title = params.get('title') || '章节内容';
  const courseName = params.get('courseName') || '';
  const originUrl = params.get('originUrl') || '';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [content, setContent] = useState(null);
  const [activeCardIdx, setActiveCardIdx] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const mediaRefs = useRef({});

  document.title = `${title} · 章节阅读与任务点`;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError('');
      try {
        const qs = new URLSearchParams({ courseId, clazzId, chapterId, cpi, studyUrl: originUrl });
        const res = await fetch(`/api/courseware/${encodeURIComponent(platform)}/chapter?${qs.toString()}`);
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || `加载失败 (HTTP ${res.status})`);
        if (!cancelled) {
          setContent(data.content);
          setActiveCardIdx(0);
        }
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [platform, courseId, clazzId, chapterId, cpi, originUrl]);

  const applyRate = (r) => {
    setPlaybackRate(r);
    Object.values(mediaRefs.current).forEach((el) => {
      if (el) el.playbackRate = r;
    });
  };

  const activeCard = content?.cards?.[activeCardIdx] || null;
  const hasUnfinishedTasks =
    content && content.totalTaskPoints > 0 && content.completedTaskPoints < content.totalTaskPoints;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', background: 'var(--bg)', color: 'var(--text)' }}>
      {/* Top Bar */}
      <div
        style={{
          minHeight: 54,
          padding: '8px 18px',
          background: '#161b26',
          color: '#f8fafc',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          flexShrink: 0
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
          <BookOpen size={18} color="#34d399" style={{ flexShrink: 0 }} />
          <span
            title={title}
            style={{
              fontSize: 14.5,
              fontWeight: 700,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}
          >
            {title}
          </span>
          {courseName && (
            <span
              style={{
                fontSize: 11.5,
                padding: '2px 8px',
                borderRadius: 999,
                background: 'rgba(255,255,255,0.12)',
                color: '#cbd5e1',
                flexShrink: 0
              }}
            >
              {courseName}
            </span>
          )}
          {content && content.totalTaskPoints > 0 && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 11.5,
                fontWeight: 700,
                padding: '2px 9px',
                borderRadius: 999,
                background: hasUnfinishedTasks ? '#fef3c7' : '#d1fae5',
                color: hasUnfinishedTasks ? '#92400e' : '#065f46',
                flexShrink: 0
              }}
            >
              {hasUnfinishedTasks ? <Clock size={12} /> : <CheckCircle2 size={12} />}
              任务点 {content.completedTaskPoints}/{content.totalTaskPoints}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          {originUrl && (
            <button
              type="button"
              onClick={() => window.open(originUrl, '_blank')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                height: 30,
                padding: '0 11px',
                borderRadius: 7,
                border: '1px solid rgba(255,255,255,0.2)',
                background: hasUnfinishedTasks ? '#059669' : 'rgba(255,255,255,0.1)',
                color: '#fff',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <ExternalLink size={13} />
              {hasUnfinishedTasks ? '在学习通原页完成任务点' : '打开学习通原页'}
            </button>
          )}
          <button
            type="button"
            onClick={() => window.close()}
            title="关闭窗口"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 30,
              height: 30,
              borderRadius: 7,
              border: 'none',
              background: 'rgba(255,255,255,0.1)',
              color: '#e2e8f0',
              cursor: 'pointer'
            }}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Multi-card Tabs Bar */}
      {content && content.cards?.length > 1 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '10px 20px',
            background: 'var(--surface)',
            borderBottom: '1px solid var(--border)',
            overflowX: 'auto',
            flexShrink: 0
          }}
        >
          {content.cards.map((card) => {
            const active = card.index === activeCardIdx;
            const pendingCnt = card.attachments.filter((a) => a.isTaskPoint && !a.isPassed).length;
            const doneCnt = card.attachments.filter((a) => a.isTaskPoint && a.isPassed).length;
            return (
              <button
                key={card.index}
                type="button"
                onClick={() => setActiveCardIdx(card.index)}
                className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
              >
                <span>{card.title}</span>
                {pendingCnt > 0 && (
                  <span className="status-pill urgent" style={{ marginLeft: 4, fontSize: 10.5 }}>
                    {pendingCnt} 待完成
                  </span>
                )}
                {pendingCnt === 0 && doneCnt > 0 && (
                  <CheckCircle2 size={13} color={active ? '#fff' : '#059669'} />
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Main Reader Body */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '22px 24px 48px' }}>
        <div style={{ maxWidth: 940, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
          {loading ? (
            <div style={{ textAlign: 'center', padding: '64px 0', color: 'var(--text-secondary)' }}>
              <Loader2 size={26} className="spin" style={{ marginBottom: 10 }} />
              <div>正在加载学习通章节内容与任务点…</div>
            </div>
          ) : error ? (
            <div className="alert-banner warning">
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertCircle size={16} /> 加载章节失败：{error}
              </span>
              {originUrl && (
                <button className="btn btn-sm btn-primary" onClick={() => window.open(originUrl, '_blank')}>
                  打开学习通原页
                </button>
              )}
            </div>
          ) : !activeCard ? (
            <div className="empty-state">本章节暂无可展示内容。</div>
          ) : (
            <>
              {/* Task Points & Embedded Media */}
              {activeCard.attachments?.map((att) => (
                <div
                  key={att.index}
                  style={{
                    background: 'var(--surface)',
                    border: '1px solid var(--border)',
                    borderRadius: 12,
                    overflow: 'hidden',
                    boxShadow: 'var(--shadow-sm)'
                  }}
                >
                  <div
                    style={{
                      padding: '12px 16px',
                      background: 'var(--surface-subtle)',
                      borderBottom: '1px solid var(--border)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      flexWrap: 'wrap'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      {att.kind === 'video' ? (
                        <Video size={16} color="#7c3aed" />
                      ) : att.kind === 'document' ? (
                        <FileText size={16} color="#2563eb" />
                      ) : att.kind === 'audio' ? (
                        <Music size={16} color="#0284c7" />
                      ) : att.kind === 'quiz' ? (
                        <ClipboardCheck size={16} color="#d97706" />
                      ) : (
                        <FileText size={16} color="#64748b" />
                      )}
                      <strong style={{ fontSize: 14 }}>{att.name}</strong>
                      <span className="course-pill">{att.kindLabel}</span>
                      {att.hsize && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{att.hsize}</span>}
                      {att.isTaskPoint && (
                        <span className={`status-pill ${att.isPassed ? 'graded' : 'urgent'}`}>
                          {att.isPassed ? '✓ 任务点已完成' : '● 待完成任务点'}
                        </span>
                      )}
                    </div>

                    {(att.kind === 'video' || att.kind === 'audio') && (
                      <div style={{ background: '#1e293b', padding: '4px 10px', borderRadius: 8 }}>
                        <SpeedControls rate={playbackRate} onChange={applyRate} />
                      </div>
                    )}
                  </div>

                  {att.kind === 'video' && att.streamUrl && (
                    <div style={{ background: '#000', textAlign: 'center' }}>
                      <video
                        ref={(el) => {
                          mediaRefs.current[att.index] = el;
                        }}
                        src={att.streamUrl}
                        controls
                        playsInline
                        style={{ width: '100%', maxHeight: 540, display: 'block', margin: '0 auto' }}
                      />
                      {att.isTaskPoint && !att.isPassed && (
                        <div
                          style={{
                            padding: '8px 14px',
                            background: 'var(--warning-soft)',
                            color: 'var(--warning-text)',
                            fontSize: 12,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10
                          }}
                        >
                          <span>提示：此处可直接流畅倍速观看学习；如需让学习通服务器记录观看进度并点亮任务点，请前往学习通原页播放。</span>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => window.open(originUrl, '_blank')}
                          >
                            原页打卡观看
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {att.kind === 'document' && att.streamUrl && (
                    <iframe
                      src={att.streamUrl}
                      title={att.name}
                      style={{ width: '100%', height: 680, border: 'none', display: 'block' }}
                    />
                  )}

                  {att.kind === 'audio' && att.streamUrl && (
                    <div style={{ padding: 18 }}>
                      <audio
                        ref={(el) => {
                          mediaRefs.current[att.index] = el;
                        }}
                        src={att.streamUrl}
                        controls
                        style={{ width: '100%' }}
                      />
                    </div>
                  )}

                  {att.kind === 'quiz' && (
                    <div
                      style={{
                        padding: 16,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        flexWrap: 'wrap'
                      }}
                    >
                      <span style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>
                        {att.isPassed
                          ? '该章节测验任务点已完成，可打开查看测验详情。'
                          : '该章节测验尚未完成，点击右侧按钮直接进入作答并计入任务点进度。'}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => window.open(att.externalUrl || originUrl, '_blank')}
                      >
                        <ExternalLink size={13} /> {att.isPassed ? '查看章节测验' : '进入章节测验'}
                      </button>
                    </div>
                  )}

                  {!att.streamUrl && att.kind !== 'quiz' && (
                    <div
                      style={{
                        padding: 14,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between'
                      }}
                    >
                      <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>该类型资源需在学习通原页面查看。</span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => window.open(att.externalUrl || originUrl, '_blank')}
                      >
                        <ExternalLink size={13} /> 打开原页
                      </button>
                    </div>
                  )}
                </div>
              ))}

              {/* Rich Text Reading Content */}
              {activeCard.hasText && (
                <article
                  style={{
                    background: 'var(--surface)',
                    border: '1px solid var(--border)',
                    borderRadius: 12,
                    padding: '26px 32px',
                    boxShadow: 'var(--shadow-sm)'
                  }}
                >
                  <div
                    className="rich-html"
                    style={{ fontSize: 15.5, lineHeight: 1.85 }}
                    dangerouslySetInnerHTML={{ __html: activeCard.html }}
                  />
                </article>
              )}

              {!activeCard.hasText && (!activeCard.attachments || activeCard.attachments.length === 0) && (
                <div className="empty-state">
                  <h3>该标签页暂无可解析的文本或媒体</h3>
                  <p>可能为特殊交互插件或未开放章节，可点击右上角打开学习通原页查看。</p>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function PreviewPage() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  if (params.get('mode') === 'chapter') {
    return <ChapterReaderPage params={params} />;
  }

  const platform = params.get('platform') || 'lms';
  const uploadId = params.get('uploadId') || '0';
  const refId = params.get('refId') || '';
  const name = params.get('name') || '资源预览';
  const allowDownload = params.get('allowDownload') === '1';
  const downloadUrl = params.get('downloadUrl') || '';
  const originUrl = params.get('originUrl') || '';
  const criterion = params.get('criterion') || '';
  const statusText = params.get('statusText') || '';

  const ext = (name.split('.').pop() || '').toLowerCase();
  const kind = getPreviewKind(name);
  const isConvertedOffice = ['doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx'].includes(ext);

  const streamUrl = useMemo(() => {
    const qs = new URLSearchParams();
    if (refId) qs.set('refId', refId);
    qs.set('name', name);
    return `/api/preview/${encodeURIComponent(platform)}/${encodeURIComponent(uploadId)}?${qs.toString()}`;
  }, [platform, uploadId, refId, name]);

  const [playbackRate, setPlaybackRate] = useState(1);
  const mediaRef = useRef(null);

  const changeRate = (rate) => {
    setPlaybackRate(rate);
    if (mediaRef.current) {
      mediaRef.current.playbackRate = rate;
    }
  };

  document.title = `${name} · 资源预览`;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        background: kind === 'document' ? '#2c2f36' : '#0f172a',
        color: '#f8fafc'
      }}
    >
      <div
        style={{
          height: 52,
          padding: '0 18px',
          background: '#161b26',
          borderBottom: '1px solid rgba(255,255,255,0.1)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexShrink: 0
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
          {kind === 'video' ? (
            <Video size={18} color="#a78bfa" />
          ) : kind === 'audio' ? (
            <Music size={18} color="#38bdf8" />
          ) : kind === 'image' ? (
            <ImageIcon size={18} color="#34d399" />
          ) : (
            <FileText size={18} color="#60a5fa" />
          )}
          <span
            title={name}
            style={{
              fontSize: 14,
              fontWeight: 600,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}
          >
            {name}
          </span>
          <span
            style={{
              fontSize: 11,
              padding: '2px 8px',
              borderRadius: 999,
              background: 'rgba(255,255,255,0.12)',
              color: '#e2e8f0',
              flexShrink: 0
            }}
          >
            {isConvertedOffice ? `${ext.toUpperCase()} · PDF 在线预览` : ext ? ext.toUpperCase() : '预览'}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          {(kind === 'video' || kind === 'audio') && (
            <SpeedControls rate={playbackRate} onChange={changeRate} />
          )}

          {allowDownload && downloadUrl && (
            <a
              href={downloadUrl}
              download={name}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                height: 30,
                padding: '0 11px',
                borderRadius: 7,
                background: 'rgba(255,255,255,0.1)',
                color: '#f8fafc',
                fontSize: 12.5,
                fontWeight: 600,
                textDecoration: 'none'
              }}
            >
              <Download size={13} /> 下载原文件
            </a>
          )}

          {originUrl && (
            <button
              type="button"
              onClick={() => window.open(originUrl, '_blank')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                height: 30,
                padding: '0 10px',
                borderRadius: 7,
                border: '1px solid rgba(255,255,255,0.16)',
                background: 'transparent',
                color: '#cbd5e1',
                fontSize: 12,
                cursor: 'pointer'
              }}
            >
              <ExternalLink size={13} /> 原页面
            </button>
          )}

          <button
            type="button"
            onClick={() => window.close()}
            title="关闭预览窗口"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 30,
              height: 30,
              borderRadius: 7,
              border: 'none',
              background: 'rgba(255,255,255,0.08)',
              color: '#e2e8f0',
              cursor: 'pointer'
            }}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {kind === 'video' && criterion && !statusText.includes('已完成') && (
        <div
          style={{
            padding: '7px 18px',
            background: '#451a03',
            color: '#fde68a',
            fontSize: 12.5,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10
          }}
        >
          <span>该视频有完成要求（{criterion}）：此处可流畅倍速观看；如需让智汇南雍记录观看百分比进度，请点右上角「原页面」播放。</span>
        </div>
      )}

      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'auto'
        }}
      >
        {kind === 'document' && (
          <iframe
            src={streamUrl}
            title={name}
            style={{ width: '100%', height: '100%', border: 'none', background: '#fff' }}
          />
        )}

        {kind === 'video' && (
          <video
            ref={mediaRef}
            src={streamUrl}
            controls
            autoPlay
            playsInline
            style={{
              maxWidth: '96%',
              maxHeight: '94%',
              borderRadius: 10,
              boxShadow: '0 16px 48px rgba(0,0,0,0.55)',
              background: '#000'
            }}
          />
        )}

        {kind === 'audio' && (
          <div
            style={{
              width: 'min(560px, 92vw)',
              padding: 28,
              borderRadius: 16,
              background: '#1e293b',
              border: '1px solid rgba(255,255,255,0.1)',
              boxShadow: '0 16px 40px rgba(0,0,0,0.4)',
              textAlign: 'center'
            }}
          >
            <div
              style={{
                width: 60,
                height: 60,
                borderRadius: 16,
                margin: '0 auto 14px',
                background: 'linear-gradient(135deg, #0284c7, #63065f)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <Music size={28} color="#fff" />
            </div>
            <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 18, wordBreak: 'break-word' }}>
              {name}
            </div>
            <audio ref={mediaRef} src={streamUrl} controls autoPlay style={{ width: '100%' }} />
          </div>
        )}

        {kind === 'image' && (
          <img
            src={streamUrl}
            alt={name}
            style={{
              maxWidth: '95%',
              maxHeight: '94%',
              objectFit: 'contain',
              borderRadius: 8,
              boxShadow: '0 12px 36px rgba(0,0,0,0.45)'
            }}
          />
        )}
      </div>
    </div>
  );
}

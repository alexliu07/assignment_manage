import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { EditorState, Compartment } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  rectangularSelection
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  defaultHighlightStyle,
  syntaxHighlighting,
  indentOnInput,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentUnit
} from '@codemirror/language';
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { cpp } from '@codemirror/lang-cpp';
import { oneDark } from '@codemirror/theme-one-dark';
import {
  Play,
  CheckCheck,
  Send,
  Monitor,
  Sun,
  Moon,
  Upload,
  Download,
  RotateCcw,
  ExternalLink,
  Copy,
  Clock,
  CheckCircle2,
  XCircle,
  Loader2,
  Code2,
  FileText,
  History,
  Terminal,
  Cpu
} from 'lucide-react';
import { api } from '../api.js';
import { formatDateTime } from './AssignmentCard.jsx';
import { MarkdownMath } from './MarkdownMath.jsx';
import { cLanguageCompletionSource } from '../ide/cCompletions.js';
import { useTheme } from '../theme.js';

const DEFAULT_C_TEMPLATE = `#include <stdio.h>

int main(void) {
    
    return 0;
}
`;

const lightEditorTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '14px',
    backgroundColor: '#ffffff',
    color: '#15192c'
  },
  '.cm-scroller': {
    fontFamily: 'Consolas, "Fira Code", "Cascadia Code", Monaco, monospace',
    lineHeight: '1.6'
  },
  '.cm-gutters': {
    backgroundColor: '#f8f9fc',
    color: '#8892aa',
    borderRight: '1px solid #e4e7ef'
  },
  '.cm-activeLineGutter': {
    backgroundColor: '#f1eaf1',
    color: '#63065f',
    fontWeight: '600'
  },
  '.cm-activeLine': {
    backgroundColor: '#faf6fa'
  },
  '.cm-tooltip-autocomplete': {
    border: '1px solid #d0d5e2',
    borderRadius: '8px',
    boxShadow: '0 8px 24px rgba(15,23,42,0.12)',
    overflow: 'hidden'
  },
  '.cm-tooltip-autocomplete ul li[aria-selected]': {
    backgroundColor: '#63065f',
    color: '#ffffff'
  }
});

const darkBaseTheme = EditorView.theme({
  '&': { height: '100%', fontSize: '14px' },
  '.cm-scroller': {
    fontFamily: 'Consolas, "Fira Code", "Cascadia Code", Monaco, monospace',
    lineHeight: '1.6'
  }
});

export function IdePage() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const platform = params.get('platform') || 'dotoj-c';
  const contestId = params.get('contestId') || '';
  const problemId = params.get('problemId') || '';
  const problemLabel = params.get('label') || '';
  const platformName = params.get('platformName') || platform;
  const accentColor = params.get('accentColor') || '#63065f';

  const draftKey = `nju-ide-draft:${platform}:${problemId}`;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [problem, setProblem] = useState(null);
  const [languages, setLanguages] = useState([]);
  const [languageId, setLanguageId] = useState(1);
  const [compilerInfo, setCompilerInfo] = useState({ available: false });

  const { mode: themeMode, isDark: darkMode, cycleMode: cycleThemeMode } = useTheme();
  const themeLabel =
    themeMode === 'system'
      ? `外观：跟随系统（当前${darkMode ? '深色' : '浅色'}），点击切换`
      : themeMode === 'dark'
        ? '外观：深色模式，点击切换为跟随系统'
        : '外观：浅色模式，点击切换为深色';
  const [leftTab, setLeftTab] = useState('statement'); // 'statement' | 'history'
  const [bottomTab, setBottomTab] = useState('run'); // 'run' | 'samples' | 'judge'
  const [leftWidthPct, setLeftWidthPct] = useState(41);
  const [bottomHeightPx, setBottomHeightPx] = useState(250);

  const [customInput, setCustomInput] = useState('');
  const [localRunBusy, setLocalRunBusy] = useState(false);
  const [localRunResult, setLocalRunResult] = useState(null);

  const [samplesBusy, setSamplesBusy] = useState(false);
  const [samplesResult, setSamplesResult] = useState(null);

  const [submitting, setSubmitting] = useState(false);
  const [judgeResult, setJudgeResult] = useState(null);
  const [viewingSub, setViewingSub] = useState(null);
  const [loadingSubId, setLoadingSubId] = useState(null);
  const [toast, setToast] = useState(null);

  const editorHostRef = useRef(null);
  const editorViewRef = useRef(null);
  const themeCompartmentRef = useRef(new Compartment());
  const codeRef = useRef(localStorage.getItem(draftKey) || DEFAULT_C_TEMPLATE);
  const pollTimerRef = useRef(null);
  const fileInputRef = useRef(null);

  // Refs for latest keyboard shortcut handlers
  const runLocalRef = useRef(null);
  const runSamplesRef = useRef(null);

  const showToast = useCallback((message, type = 'info') => {
    setToast({ message, type, id: Date.now() });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // Load problem, contest languages, and local GCC availability
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError('');
      try {
        const [probRes, contestRes, compRes] = await Promise.all([
          api.getOjProblemDetail(platform, contestId, problemId),
          api.getAssignmentDetail(platform, contestId).catch(() => null),
          api.getIdeCompiler().catch(() => ({ compiler: { available: false } }))
        ]);
        if (cancelled) return;

        const prob = probRes.problem;
        setProblem(prob);
        if (prob?.samples?.[0]?.input) {
          setCustomInput((prev) => prev || prob.samples[0].input);
        }

        const langs = contestRes?.detail?.languages || [{ id: 1, name: 'C (gcc)', isScoring: true }];
        setLanguages(langs);
        const preferred = langs.find((l) => l.isScoring) || langs[0];
        if (preferred) setLanguageId(preferred.id);

        setCompilerInfo(compRes?.compiler || { available: false });
        document.title = `${problemLabel ? `${problemLabel}. ` : ''}${prob.title} · 在线 C IDE`;
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, [platform, contestId, problemId, problemLabel]);

  // Initialize CodeMirror 6 editor with C/C++ syntax highlighting + smart C autocomplete
  useEffect(() => {
    if (!editorHostRef.current || editorViewRef.current) return;

    const shortcutKeymap = keymap.of([
      {
        key: 'Mod-s',
        run: () => {
          localStorage.setItem(draftKey, codeRef.current);
          showToast('代码草稿已保存到本地', 'info');
          return true;
        }
      },
      {
        key: 'Mod-Enter',
        run: () => {
          runLocalRef.current?.();
          return true;
        }
      },
      {
        key: 'Mod-Shift-Enter',
        run: () => {
          runSamplesRef.current?.();
          return true;
        }
      }
    ]);

    const state = EditorState.create({
      doc: codeRef.current,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        foldGutter(),
        drawSelection(),
        rectangularSelection(),
        indentOnInput(),
        indentUnit.of('    '),
        bracketMatching(),
        closeBrackets(),
        highlightSelectionMatches(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        cpp(),
        autocompletion({
          override: [cLanguageCompletionSource],
          activateOnTyping: true,
          maxRenderedOptions: 14,
          icons: true
        }),
        themeCompartmentRef.current.of(darkMode ? [oneDark, darkBaseTheme] : [lightEditorTheme]),
        shortcutKeymap,
        keymap.of([
          ...closeBracketsKeymap,
          ...completionKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...foldKeymap,
          indentWithTab
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const val = update.state.doc.toString();
            codeRef.current = val;
            localStorage.setItem(draftKey, val);
          }
        })
      ]
    });

    const view = new EditorView({
      state,
      parent: editorHostRef.current
    });
    editorViewRef.current = view;

    return () => {
      view.destroy();
      editorViewRef.current = null;
    };
  }, [draftKey]);

  // Dynamically toggle Light / Dark theme on existing CodeMirror instance
  useEffect(() => {
    const view = editorViewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartmentRef.current.reconfigure(
        darkMode ? [oneDark, darkBaseTheme] : [lightEditorTheme]
      )
    });
  }, [darkMode]);

  const setEditorCode = useCallback(
    (nextCode) => {
      codeRef.current = nextCode;
      localStorage.setItem(draftKey, nextCode);
      const view = editorViewRef.current;
      if (view) {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: nextCode }
        });
      }
    },
    [draftKey]
  );

  const selectedLangObj = useMemo(
    () => languages.find((l) => l.id === Number(languageId)) || { id: languageId, name: 'C17' },
    [languages, languageId]
  );

  const handleLocalRun = useCallback(async () => {
    const code = codeRef.current;
    if (!code.trim()) {
      showToast('请先编写代码再运行', 'error');
      return;
    }
    setBottomTab('run');
    setLocalRunBusy(true);
    setLocalRunResult(null);
    try {
      const res = await api.runIdeLocal({
        code,
        languageName: `${selectedLangObj.name} ${selectedLangObj.compiler || ''}`,
        stdin: customInput,
        timeoutMs: 3000
      });
      setLocalRunResult(res.result);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLocalRunBusy(false);
    }
  }, [selectedLangObj, customInput, showToast]);

  const handleRunAllSamples = useCallback(async () => {
    const code = codeRef.current;
    if (!code.trim()) {
      showToast('请先编写代码再运行样例对拍', 'error');
      return;
    }
    const samples = problem?.samples || [];
    if (!samples.length) {
      showToast('本题没有公开样例，请使用自定义输入运行', 'info');
      return;
    }
    setBottomTab('samples');
    setSamplesBusy(true);
    setSamplesResult(null);
    try {
      const res = await api.runIdeSamples({
        code,
        languageName: `${selectedLangObj.name} ${selectedLangObj.compiler || ''}`,
        samples,
        timeoutMs: 3000
      });
      setSamplesResult(res.result);
      if (res.result.compiled) {
        const allOk = res.result.passedCount === res.result.totalCount;
        showToast(
          allOk
            ? `全部 ${res.result.totalCount} 个公开样例通过！`
            : `通过 ${res.result.passedCount}/${res.result.totalCount} 个样例`,
          allOk ? 'success' : 'info'
        );
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSamplesBusy(false);
    }
  }, [problem, selectedLangObj, showToast]);

  useEffect(() => {
    runLocalRef.current = handleLocalRun;
    runSamplesRef.current = handleRunAllSamples;
  }, [handleLocalRun, handleRunAllSamples]);

  const pollOjSubmission = useCallback(
    (subId) => {
      if (!subId) return;
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);

      let attempts = 0;
      const check = async () => {
        attempts++;
        try {
          const res = await api.getOjSubmissionDetail(platform, subId);
          const sub = res.submission;
          setJudgeResult(sub);
          if (!sub.isPending || attempts >= 25) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
            const pRes = await api.getOjProblemDetail(platform, contestId, problemId).catch(() => null);
            if (pRes?.problem) setProblem(pRes.problem);
            if (sub.verdictCode === 3) {
              showToast('Accepted！题目已通过评测！', 'success');
              try {
                window.opener?.postMessage({ type: 'nju-oj-submitted', platform, contestId }, '*');
              } catch {
                // ignore cross-window
              }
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
    },
    [platform, contestId, problemId, showToast]
  );

  const handleSubmitToOj = async (asCustomTest = false) => {
    const code = codeRef.current;
    if (!code.trim()) {
      showToast('代码不能为空', 'error');
      return;
    }
    setBottomTab('judge');
    setSubmitting(true);
    setJudgeResult(null);
    try {
      const res = await api.submitJsonAssignment(platform, contestId, {
        problemId: Number(problemId),
        problemType: 0,
        language: Number(languageId),
        code,
        customInput: asCustomTest ? customInput : ''
      });
      showToast(asCustomTest ? '已提交到 OJ 远端自定测试…' : '已提交到 OJ，正在实时判题…', 'info');
      if (res.result?.submissionId) {
        pollOjSubmission(res.result.submissionId);
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleInspectSubmission = async (subId) => {
    setLoadingSubId(subId);
    try {
      const res = await api.getOjSubmissionDetail(platform, subId);
      setViewingSub(res.submission);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoadingSubId(null);
    }
  };

  const handleExportFile = () => {
    const isCpp = /c\+\+|cpp/i.test(selectedLangObj.name || '');
    const filename = `${problemLabel || `problem_${problemId}`}.${isCpp ? 'cpp' : 'c'}`;
    const blob = new Blob([codeRef.current], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setEditorCode(String(reader.result || ''));
      showToast(`已导入源码：${file.name}`, 'info');
    };
    reader.readAsText(file, 'utf-8');
  };

  // Drag horizontal split (left / right)
  const startHorizontalDrag = (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startPct = leftWidthPct;
    const onMove = (ev) => {
      const deltaPct = ((ev.clientX - startX) / window.innerWidth) * 100;
      setLeftWidthPct(Math.min(64, Math.max(24, startPct + deltaPct)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Drag vertical split (editor / console)
  const startVerticalDrag = (e) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = bottomHeightPx;
    const onMove = (ev) => {
      const deltaY = startY - ev.clientY;
      setBottomHeightPx(Math.min(520, Math.max(150, startH + deltaY)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div className="ide-shell">
      {/* Top IDE Toolbar (follows main site light aesthetic!) */}
      <header className="ide-topbar">
        <div className="ide-topbar-left">
          <span className="platform-badge" style={{ background: accentColor }}>
            {platformName}
          </span>
          <strong className="ide-problem-heading" title={problem?.title || ''}>
            {problemLabel ? `${problemLabel}. ` : ''}
            {problem?.title || `题目 #${problemId}`}
          </strong>
          {compilerInfo.available && (
            <span className="status-pill graded" title={compilerInfo.gcc || compilerInfo.gpp || ''}>
              <Cpu size={12} /> 本机 GCC 就绪
            </span>
          )}
        </div>

        <div className="ide-topbar-right">
          <select
            className="select-input"
            style={{ height: 32, fontSize: 12.5 }}
            value={languageId}
            onChange={(e) => setLanguageId(Number(e.target.value))}
          >
            {(languages.length ? languages : [{ id: 1, name: 'C17' }]).map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
                {l.compiler ? ` (${l.compiler})` : ''}
                {l.isScoring ? ' ★ 计分' : ''}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="btn btn-sm"
            disabled={localRunBusy || !compilerInfo.available}
            onClick={handleLocalRun}
            title="本机 GCC 编译运行当前输入 (Ctrl+Enter)"
          >
            {localRunBusy ? <Loader2 size={13} className="spin" /> : <Play size={13} />}
            本地运行
          </button>

          <button
            type="button"
            className="btn btn-sm"
            disabled={samplesBusy || !compilerInfo.available || !problem?.samples?.length}
            onClick={handleRunAllSamples}
            title="本机 GCC 一次性跑完所有公开样例并自动对拍 (Ctrl+Shift+Enter)"
          >
            {samplesBusy ? <Loader2 size={13} className="spin" /> : <CheckCheck size={13} />}
            全样例对拍
          </button>

          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={submitting}
            onClick={() => handleSubmitToOj(false)}
          >
            {submitting ? <Loader2 size={13} className="spin" /> : <Send size={13} />}
            提交到 OJ
          </button>

          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={cycleThemeMode}
            title={themeLabel}
            aria-label={themeLabel}
          >
            {themeMode === 'system' ? (
              <Monitor size={15} />
            ) : darkMode ? (
              <Moon size={15} />
            ) : (
              <Sun size={15} />
            )}
          </button>

          {problem?.url && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => window.open(problem.url, '_blank')}
              title="在 OJ 原站打开此题"
            >
              <ExternalLink size={14} />
            </button>
          )}
        </div>
      </header>

      {/* Main Split Body */}
      <div className="ide-main">
        {/* Left Pane: Problem Statement & Submission History */}
        <section className="ide-left" style={{ width: `${leftWidthPct}%` }}>
          <div className="ide-pane-tabs">
            <button
              type="button"
              className={`ide-pane-tab ${leftTab === 'statement' ? 'active' : ''}`}
              onClick={() => setLeftTab('statement')}
            >
              <FileText size={13} /> 题面与样例
            </button>
            <button
              type="button"
              className={`ide-pane-tab ${leftTab === 'history' ? 'active' : ''}`}
              onClick={() => setLeftTab('history')}
            >
              <History size={13} /> 提交记录 ({problem?.submissions?.length || 0})
            </button>
          </div>

          <div className="ide-left-scroll">
            {loading ? (
              <div style={{ textAlign: 'center', padding: '56px 0', color: 'var(--text-secondary)' }}>
                <Loader2 size={24} className="spin" style={{ marginBottom: 8 }} />
                <div>正在加载题目详情…</div>
              </div>
            ) : error ? (
              <div className="alert-banner warning">{error}</div>
            ) : leftTab === 'statement' ? (
              <>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
                  {problem.timeLimit != null && (
                    <span className="course-pill">
                      <Clock size={11} style={{ marginRight: 3 }} />
                      时间限制：{problem.timeLimit} ms
                    </span>
                  )}
                  {problem.memoryLimit != null && (
                    <span className="course-pill">
                      内存限制：{Math.round(problem.memoryLimit / 1024) || problem.memoryLimit} MB
                    </span>
                  )}
                  {problem.hasSpecialJudge && <span className="course-pill">Special Judge</span>}
                </div>

                {problem.description && (
                  <div className="ide-stmt-block">
                    <h4>题目描述</h4>
                    <MarkdownMath content={problem.description} />
                  </div>
                )}

                {problem.inputFormat && (
                  <div className="ide-stmt-block">
                    <h4>输入格式</h4>
                    <MarkdownMath content={problem.inputFormat} />
                  </div>
                )}

                {problem.outputFormat && (
                  <div className="ide-stmt-block">
                    <h4>输出格式</h4>
                    <MarkdownMath content={problem.outputFormat} />
                  </div>
                )}

                {problem.samples?.length > 0 && (
                  <div className="ide-stmt-block">
                    <h4>公开样例（{problem.samples.length}）</h4>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {problem.samples.map((s) => (
                        <div key={s.number} className="ide-sample-card">
                          <div className="ide-sample-col">
                            <div className="ide-sample-head">
                              <span>样例输入 #{s.number}</span>
                              <div style={{ display: 'flex', gap: 6 }}>
                                <button
                                  type="button"
                                  className="ide-mini-link"
                                  onClick={() => {
                                    navigator.clipboard?.writeText(s.input || '');
                                    showToast(`已复制样例 #${s.number} 输入`, 'info');
                                  }}
                                >
                                  <Copy size={11} /> 复制
                                </button>
                                <button
                                  type="button"
                                  className="ide-mini-link"
                                  onClick={() => {
                                    setCustomInput(s.input || '');
                                    setBottomTab('run');
                                    showToast(`已将样例 #${s.number} 填入测试输入`, 'info');
                                  }}
                                >
                                  填入输入
                                </button>
                              </div>
                            </div>
                            <pre className="ide-pre">{s.input || '(空)'}</pre>
                          </div>
                          <div className="ide-sample-col">
                            <div className="ide-sample-head">
                              <span>样例输出 #{s.number}</span>
                            </div>
                            <pre className="ide-pre">{s.output || '(空)'}</pre>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {problem.footNote && (
                  <div className="ide-stmt-block">
                    <h4>提示 / 数据范围</h4>
                    <MarkdownMath content={problem.footNote} className="md-muted" />
                  </div>
                )}
              </>
            ) : (
              <div>
                {!problem?.submissions?.length ? (
                  <div style={{ fontSize: 13, color: 'var(--text-muted)', padding: '24px 0', textAlign: 'center' }}>
                    本题暂无提交记录。
                  </div>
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
                          {loadingSubId === s.id ? '加载中…' : viewingSub?.id === s.id ? '收起' : '查看代码'}
                        </button>
                      </div>

                      {viewingSub?.id === s.id && (
                        <div>
                          {viewingSub.message && (
                            <pre className="ide-pre" style={{ background: 'var(--danger-soft)', color: 'var(--danger-text)', marginBottom: 8 }}>
                              {viewingSub.message}
                            </pre>
                          )}
                          {viewingSub.code && (
                            <>
                              <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  onClick={() => {
                                    setEditorCode(viewingSub.code);
                                    showToast('已将该次提交代码载入编辑器', 'success');
                                  }}
                                >
                                  <Code2 size={12} /> 载入到编辑器
                                </button>
                              </div>
                              <pre className="ide-pre" style={{ maxHeight: 280 }}>
                                {viewingSub.code}
                              </pre>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </section>

        {/* Horizontal Resizer */}
        <div className="ide-resizer-h" onMouseDown={startHorizontalDrag} title="拖动调整左右分栏宽度" />

        {/* Right Pane: CodeMirror 6 Editor + Bottom Console */}
        <section className="ide-right">
          {/* Mini Editor Sub-Toolbar */}
          <div className="ide-editor-bar">
            <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--text-secondary)' }}>
              <Code2 size={14} color="var(--primary)" />
              <strong>main.c</strong>
              <span style={{ color: 'var(--text-muted)' }}>
                · 支持 C/C++ 代码补全 (Ctrl+Space) · 自动保存草稿 · Ctrl+Enter 本地运行
              </span>
            </span>

            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                style={{ height: 26, fontSize: 11.5 }}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={12} /> 导入
              </button>
              <button
                type="button"
                className="btn btn-sm"
                style={{ height: 26, fontSize: 11.5 }}
                onClick={handleExportFile}
              >
                <Download size={12} /> 导出
              </button>
              <button
                type="button"
                className="btn btn-sm"
                style={{ height: 26, fontSize: 11.5 }}
                onClick={() => {
                  if (window.confirm('确定将编辑器重置为默认 C 语言模板吗？')) {
                    setEditorCode(DEFAULT_C_TEMPLATE);
                  }
                }}
              >
                <RotateCcw size={12} /> 模板
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".c,.cpp,.cc,.h,.hpp,.txt"
                style={{ display: 'none' }}
                onChange={(e) => {
                  handleImportFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          {/* CodeMirror 6 Mount Point */}
          <div className="ide-editor-host" ref={editorHostRef} />

          {/* Vertical Resizer */}
          <div className="ide-resizer-v" onMouseDown={startVerticalDrag} title="拖动调整终端面板高度" />

          {/* Bottom Console: Local Run / Sample Diff / OJ Judge */}
          <div className="ide-bottom" style={{ height: `${bottomHeightPx}px` }}>
            <div className="ide-pane-tabs" style={{ justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', gap: 2 }}>
                <button
                  type="button"
                  className={`ide-pane-tab ${bottomTab === 'run' ? 'active' : ''}`}
                  onClick={() => setBottomTab('run')}
                >
                  <Terminal size={13} /> 本地运行 & 自定输入
                </button>
                <button
                  type="button"
                  className={`ide-pane-tab ${bottomTab === 'samples' ? 'active' : ''}`}
                  onClick={() => setBottomTab('samples')}
                >
                  <CheckCheck size={13} /> 样例对拍
                  {samplesResult?.compiled && (
                    <span
                      className={`status-pill ${
                        samplesResult.passedCount === samplesResult.totalCount ? 'graded' : 'urgent'
                      }`}
                      style={{ marginLeft: 5, fontSize: 10.5 }}
                    >
                      {samplesResult.passedCount}/{samplesResult.totalCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className={`ide-pane-tab ${bottomTab === 'judge' ? 'active' : ''}`}
                  onClick={() => setBottomTab('judge')}
                >
                  <Send size={13} /> OJ 评测结果
                  {judgeResult && (
                    <span className={`status-pill ${judgeResult.verdictTone}`} style={{ marginLeft: 5, fontSize: 10.5 }}>
                      {judgeResult.verdictLabel}
                    </span>
                  )}
                </button>
              </div>

              {bottomTab === 'run' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 24, fontSize: 11.5, marginRight: 8 }}
                  disabled={submitting}
                  onClick={() => handleSubmitToOj(true)}
                  title="用 OJ 远端服务器 GCC 运行当前自定输入"
                >
                  OJ 远端自定测试
                </button>
              )}
            </div>

            <div className="ide-bottom-scroll">
              {bottomTab === 'run' && (
                <div className="ide-io-grid">
                  <div className="ide-io-col">
                    <div className="ide-io-label">标准输入 (stdin)</div>
                    <textarea
                      className="ide-io-textarea"
                      value={customInput}
                      onChange={(e) => setCustomInput(e.target.value)}
                      placeholder="输入测试数据，按 Ctrl+Enter 在本机 GCC 编译运行…"
                    />
                  </div>

                  <div className="ide-io-col">
                    <div className="ide-io-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>标准输出 / 编译信息</span>
                      {localRunResult && (
                        <span style={{ fontWeight: 500 }}>
                          {!localRunResult.compiled ? (
                            <span style={{ color: 'var(--danger)' }}>编译错误</span>
                          ) : localRunResult.timedOut ? (
                            <span style={{ color: 'var(--danger)' }}>运行超时 (&gt;3000ms)</span>
                          ) : (
                            <span style={{ color: localRunResult.exitCode === 0 ? 'var(--success)' : 'var(--danger)' }}>
                              退出码 {localRunResult.exitCode} · 耗时 {localRunResult.durationMs} ms
                            </span>
                          )}
                        </span>
                      )}
                    </div>

                    <div className="ide-output-box">
                      {localRunBusy ? (
                        <div style={{ color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                          <Loader2 size={14} className="spin" /> 正在本机编译运行…
                        </div>
                      ) : !localRunResult ? (
                        <span style={{ color: 'var(--text-muted)' }}>点击顶部「本地运行」或按 Ctrl+Enter 查看输出。</span>
                      ) : (
                        <>
                          {localRunResult.compilerStderr && (
                            <pre
                              className="ide-pre"
                              style={{
                                marginBottom: 8,
                                background: localRunResult.compiled ? 'var(--warning-soft)' : 'var(--danger-soft)',
                                color: localRunResult.compiled ? 'var(--warning-text)' : 'var(--danger-text)'
                              }}
                            >
                              {localRunResult.compilerStderr}
                            </pre>
                          )}
                          {localRunResult.compiled && (
                            <pre className="ide-pre" style={{ background: 'var(--surface)' }}>
                              {localRunResult.stdout || '(无标准输出)'}
                            </pre>
                          )}
                          {localRunResult.stderr && (
                            <pre className="ide-pre" style={{ marginTop: 6, background: 'var(--danger-soft)', color: 'var(--danger-text)' }}>
                              [stderr] {localRunResult.stderr}
                            </pre>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {bottomTab === 'samples' && (
                <div>
                  {samplesBusy ? (
                    <div style={{ padding: 18, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Loader2 size={15} className="spin" /> 正在编译并依次测试全部公开样例…
                    </div>
                  ) : !samplesResult ? (
                    <div style={{ padding: 18, fontSize: 13, color: 'var(--text-muted)' }}>
                      点击顶部「全样例对拍」或按 Ctrl+Shift+Enter 自动测试本题所有公开样例。
                    </div>
                  ) : !samplesResult.compiled ? (
                    <pre className="ide-pre" style={{ background: 'var(--danger-soft)', color: 'var(--danger-text)' }}>
                      {samplesResult.compilerStderr}
                    </pre>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {samplesResult.compilerStderr && (
                        <pre className="ide-pre" style={{ background: 'var(--warning-soft)', color: 'var(--warning-text)' }}>
                          [编译警告] {samplesResult.compilerStderr}
                        </pre>
                      )}
                      {samplesResult.results.map((r) => (
                        <div
                          key={r.number}
                          style={{
                            border: `1px solid ${r.passed ? 'var(--success-border)' : 'var(--danger-border)'}`,
                            borderRadius: 8,
                            padding: 10,
                            background: r.passed ? 'var(--success-soft)' : 'var(--danger-soft)'
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: r.passed ? 0 : 8 }}>
                            <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 13, color: r.passed ? 'var(--success-text)' : 'var(--danger-text)' }}>
                              {r.passed ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                              样例 #{r.number}：{r.passed ? '通过' : r.timedOut ? '运行超时' : r.exitCode !== 0 ? `运行错误 (exit ${r.exitCode})` : '输出不一致'}
                            </span>
                            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{r.durationMs} ms</span>
                          </div>
                          {!r.passed && (
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                              <div>
                                <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 3 }}>期望输出</div>
                                <pre className="ide-pre" style={{ background: 'var(--surface)' }}>{r.expected || '(空)'}</pre>
                              </div>
                              <div>
                                <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--danger-text)', marginBottom: 3 }}>你的输出</div>
                                <pre className="ide-pre" style={{ background: 'var(--surface)' }}>{r.actual || '(空)'}</pre>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {bottomTab === 'judge' && (
                <div>
                  {submitting && !judgeResult ? (
                    <div style={{ padding: 18, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Loader2 size={15} className="spin" /> 正在提交到 OJ 服务器…
                    </div>
                  ) : !judgeResult ? (
                    <div style={{ padding: 18, fontSize: 13, color: 'var(--text-muted)' }}>
                      本地样例通过后，点击顶部「提交到 OJ」即可实时查看官方评判结果。
                    </div>
                  ) : (
                    <div
                      style={{
                        border: '1px solid var(--border)',
                        borderRadius: 10,
                        padding: 14,
                        background: 'var(--surface)'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          {judgeResult.isPending && <Loader2 size={15} className="spin" color="var(--primary)" />}
                          <strong>提交记录 #{judgeResult.id}</strong>
                          <span className={`status-pill ${judgeResult.verdictTone}`}>{judgeResult.verdictLabel}</span>
                          {judgeResult.score != null && <span className="course-pill">{judgeResult.score} 分</span>}
                        </span>
                        <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                          {judgeResult.time != null ? `耗时 ${judgeResult.time} ms` : ''}
                          {judgeResult.memory != null ? ` · 内存 ${Math.round(judgeResult.memory / 1024)} KB` : ''}
                        </span>
                      </div>
                      {judgeResult.message && (
                        <pre className="ide-pre" style={{ marginTop: 10, background: 'var(--code-block-bg)' }}>
                          {judgeResult.message}
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {toast && <div className={`toast ${toast.type}`}>{toast.message}</div>}
    </div>
  );
}

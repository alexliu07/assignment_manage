import express from 'express';
import { Readable } from 'node:stream';
import multer from 'multer';
import { getAllAdapters, getAdapter, getSsoAdapters } from '../adapters/registry.js';
import { sessionStore } from '../services/sessionStore.js';
import { ssoLoginManager } from '../services/ssoLogin.js';
import { AuthExpiredError } from '../services/httpClient.js';
import {
  getCompilerStatus,
  compileAndRun,
  compileAndRunSamples
} from '../services/localRunner.js';

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 100 * 1024 * 1024, // 100 MB per file
    files: 10
  }
});

// Helper to normalize Multer filename encoding (UTF-8 filenames in multipart headers)
function normalizeUploadedFiles(files = []) {
  return files.map((f) => {
    let originalname = f.originalname;
    try {
      const decoded = Buffer.from(f.originalname, 'latin1').toString('utf8');
      if (decoded && !decoded.includes('\ufffd')) {
        originalname = decoded;
      }
    } catch {
      // keep original
    }
    return { ...f, originalname };
  });
}

// 1. Platform list + auth status
router.get('/platforms', async (req, res) => {
  const verify = req.query.verify === '1' || req.query.verify === 'true';
  const adapters = getAllAdapters();

  const statuses = await Promise.all(
    adapters.map(async (adapter) => {
      const sess = sessionStore.getPlatformSession(adapter.id);
      let authenticated = sessionStore.hasAuth(adapter.id);
      let user = sess.user || null;
      let error = null;

      if (verify && authenticated) {
        try {
          const check = await adapter.checkAuth();
          authenticated = Boolean(check.authenticated);
          user = check.user || user;
        } catch (err) {
          authenticated = false;
          error = err.message;
        }
      }

      return {
        ...adapter.getMetadata(),
        authenticated,
        user,
        hasSavedCredentials: sessionStore.hasSavedCredentials(adapter.id),
        savedUsername: sess.savedUsername || null,
        sessionUpdatedAt: sess.updatedAt,
        error
      };
    })
  );

  res.json({
    platforms: statuses,
    loginState: ssoLoginManager.getStatus()
  });
});

// 2. In-page QR Code NJU SSO login
router.post('/auth/qr-login', async (_req, res) => {
  try {
    const ssoAdapters = getSsoAdapters();
    const state = await ssoLoginManager.startQrLogin(ssoAdapters);
    res.json({ ok: true, loginState: state });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 2a. In-page QR Code login for any independent platform (e.g. Chaoxing)
router.post('/auth/qr-login/:platformId', async (req, res) => {
  const adapter = getAdapter(req.params.platformId);
  if (!adapter) return res.status(404).json({ ok: false, error: '未知平台' });
  if (!adapter.qrConfig) {
    return res.status(400).json({ ok: false, error: `${adapter.name} 暂不支持页面内扫码登录` });
  }
  try {
    const state = await ssoLoginManager.startQrLogin([adapter]);
    res.json({ ok: true, loginState: state });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/auth/login-status', (_req, res) => {
  res.json({ loginState: ssoLoginManager.getStatus() });
});

router.post('/auth/login-cancel', async (_req, res) => {
  await ssoLoginManager.cancel();
  res.json({ ok: true, loginState: ssoLoginManager.getStatus() });
});

// 3. Direct username/password login for token-based platforms (e.g. DotOJ)
router.post('/auth/password-login/:platformId', async (req, res) => {
  const adapter = getAdapter(req.params.platformId);
  if (!adapter || typeof adapter.loginWithPassword !== 'function') {
    return res.status(404).json({ ok: false, error: '该平台不支持直接账号密码登录' });
  }
  try {
    const { username, password, remember = true } = req.body || {};
    const result = await adapter.loginWithPassword(username, password, {
      remember: Boolean(remember)
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(401).json({ ok: false, error: err.message });
  }
});

// 3a. Forget locally encrypted credentials for a platform
router.post('/auth/forget-credentials/:platformId', (req, res) => {
  sessionStore.clearSavedCredentials(req.params.platformId);
  res.json({ ok: true });
});

// 3b. Manual cookie import fallback
router.post('/auth/cookie/:platformId', async (req, res) => {
  const adapter = getAdapter(req.params.platformId);
  if (!adapter) return res.status(404).json({ ok: false, error: '未知平台' });

  try {
    const { cookie } = req.body || {};
    const defaultDomain = new URL(adapter.baseUrl).hostname;
    sessionStore.setCookiesFromHeaderString(adapter.id, cookie, defaultDomain);
    const check = await adapter.checkAuth();
    if (!check.authenticated) {
      return res.status(401).json({
        ok: false,
        error: 'Cookie 已保存，但校验登录态未通过，请确认 Cookie 未过期且包含完整会话字段'
      });
    }
    res.json({ ok: true, authenticated: true, user: check.user });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// 4. Logout / clear session
router.post('/auth/logout', (req, res) => {
  const { platformId } = req.body || {};
  if (platformId) {
    sessionStore.clearPlatformSession(platformId);
  } else {
    sessionStore.clearAllSessions();
  }
  res.json({ ok: true });
});

// 7. Unified assignments list (cached or live refresh across all authenticated platforms)
router.get('/assignments', async (req, res) => {
  const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
  const targetPlatform = req.query.platform || null;

  if (!refresh && !targetPlatform) {
    const cached = sessionStore.getCache();
    if (cached.updatedAt && cached.assignments?.length > 0) {
      return res.json({
        fromCache: true,
        updatedAt: cached.updatedAt,
        courses: cached.courses || [],
        assignments: cached.assignments || [],
        platformErrors: cached.platformErrors || {}
      });
    }
  }

  const adapters = targetPlatform
    ? [getAdapter(targetPlatform)].filter(Boolean)
    : getAllAdapters();

  const allCourses = [];
  const allAssignments = [];
  const platformErrors = {};

  await Promise.all(
    adapters.map(async (adapter) => {
      if (!sessionStore.hasAuth(adapter.id)) {
        platformErrors[adapter.id] = { code: 'NOT_LOGGED_IN', message: '尚未登录该平台' };
        return;
      }
      try {
        const { courses, assignments } = await adapter.fetchAllAssignments();
        allCourses.push(...courses);
        allAssignments.push(...assignments);
      } catch (err) {
        if (err instanceof AuthExpiredError) {
          platformErrors[adapter.id] = { code: 'AUTH_EXPIRED', message: '登录态已过期，请重新登录' };
        } else {
          platformErrors[adapter.id] = { code: 'FETCH_ERROR', message: err.message };
        }
      }
    })
  );

  // If refreshing a single platform, merge with existing cache for other platforms
  let finalCourses = allCourses;
  let finalAssignments = allAssignments;
  let finalErrors = platformErrors;

  if (targetPlatform) {
    const existing = sessionStore.getCache();
    finalCourses = [
      ...(existing.courses || []).filter((c) => c.platform !== targetPlatform),
      ...allCourses
    ];
    finalAssignments = [
      ...(existing.assignments || []).filter((a) => a.platform !== targetPlatform),
      ...allAssignments
    ];
    finalErrors = { ...(existing.platformErrors || {}) };
    delete finalErrors[targetPlatform];
    if (platformErrors[targetPlatform]) {
      finalErrors[targetPlatform] = platformErrors[targetPlatform];
    }
  }

  sessionStore.saveCache({
    courses: finalCourses,
    assignments: finalAssignments,
    platformErrors: finalErrors
  });

  res.json({
    fromCache: false,
    updatedAt: sessionStore.getCache().updatedAt,
    courses: finalCourses,
    assignments: finalAssignments,
    platformErrors: finalErrors
  });
});

// 8. Courseware & chapters list (kept strictly separate from assignments & tests)
router.get('/courseware', async (req, res) => {
  const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
  const targetPlatform = req.query.platform || null;

  if (!refresh && !targetPlatform) {
    const cached = sessionStore.getCoursewareCache();
    if (cached.updatedAt && cached.items?.length > 0) {
      return res.json({
        fromCache: true,
        updatedAt: cached.updatedAt,
        courses: cached.courses || [],
        items: cached.items || [],
        platformErrors: cached.platformErrors || {}
      });
    }
  }

  const adapters = (targetPlatform ? [getAdapter(targetPlatform)] : getAllAdapters()).filter(
    (a) => a && a.capabilities?.listCourseware
  );

  const allCourses = [];
  const allItems = [];
  const platformErrors = {};

  await Promise.all(
    adapters.map(async (adapter) => {
      if (!sessionStore.hasAuth(adapter.id)) {
        platformErrors[adapter.id] = { code: 'NOT_LOGGED_IN', message: '尚未登录该平台' };
        return;
      }
      try {
        const { courses, items } = await adapter.fetchAllCourseware();
        allCourses.push(...courses);
        allItems.push(...items);
      } catch (err) {
        if (err instanceof AuthExpiredError) {
          platformErrors[adapter.id] = { code: 'AUTH_EXPIRED', message: '登录态已过期，请重新登录' };
        } else {
          platformErrors[adapter.id] = { code: 'FETCH_ERROR', message: err.message };
        }
      }
    })
  );

  let finalCourses = allCourses;
  let finalItems = allItems;
  let finalErrors = platformErrors;

  if (targetPlatform) {
    const existing = sessionStore.getCoursewareCache();
    finalCourses = [
      ...(existing.courses || []).filter((c) => c.platform !== targetPlatform),
      ...allCourses
    ];
    finalItems = [
      ...(existing.items || []).filter((i) => i.platform !== targetPlatform),
      ...allItems
    ];
    finalErrors = { ...(existing.platformErrors || {}) };
    delete finalErrors[targetPlatform];
    if (platformErrors[targetPlatform]) {
      finalErrors[targetPlatform] = platformErrors[targetPlatform];
    }
  }

  sessionStore.saveCoursewareCache({
    courses: finalCourses,
    items: finalItems,
    platformErrors: finalErrors
  });

  res.json({
    fromCache: false,
    updatedAt: sessionStore.getCoursewareCache().updatedAt,
    courses: finalCourses,
    items: finalItems,
    platformErrors: finalErrors
  });
});

// 8b. Chaoxing chapter content & task points reader API
router.get('/courseware/:platformId/chapter', async (req, res) => {
  const adapter = getAdapter(req.params.platformId);
  if (!adapter || typeof adapter.fetchChapterContent !== 'function') {
    return res.status(404).json({ ok: false, error: '该平台不支持章节内容读取' });
  }
  try {
    const content = await adapter.fetchChapterContent({
      courseId: req.query.courseId,
      clazzId: req.query.clazzId,
      chapterId: req.query.chapterId,
      cpi: req.query.cpi,
      studyUrl: req.query.studyUrl || ''
    });
    res.json({ ok: true, content });
  } catch (err) {
    if (err instanceof AuthExpiredError) {
      return res.status(401).json({ ok: false, code: 'AUTH_EXPIRED', error: err.message });
    }
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 8c. Mark LMS courseware/material activity as read
router.post('/courseware/:platformId/:activityId/read', async (req, res) => {
  const { platformId, activityId } = req.params;
  const adapter = getAdapter(platformId);
  if (!adapter || typeof adapter.markActivityRead !== 'function') {
    return res.status(404).json({ ok: false, error: '该平台不支持标记已读' });
  }
  try {
    const uploadId = req.body?.uploadId || null;
    const result = await adapter.markActivityRead(activityId, uploadId);

    // Update cached courseware item immediately so reloads reflect the read state
    const cached = sessionStore.getCoursewareCache();
    if (Array.isArray(cached.items)) {
      const uid = `${platformId}:cw:${activityId}`;
      let changed = false;
      const updatedItems = cached.items.map((item) => {
        if (item.uid !== uid) return item;
        changed = true;
        const isFull = result.completeness === 'full' || !item.hasRequirement;
        return {
          ...item,
          readState: isFull ? 'completed' : 'pending',
          statusText: isFull
            ? item.hasRequirement
              ? '已完成'
              : '已读'
            : '进行中（待完成）',
          lastVisitedAt: new Date().toISOString()
        };
      });
      if (changed) {
        sessionStore.saveCoursewareCache({ ...cached, items: updatedItems });
      }
    }

    res.json({ ok: true, result });
  } catch (err) {
    if (err instanceof AuthExpiredError) {
      return res.status(401).json({ ok: false, code: 'AUTH_EXPIRED', error: err.message });
    }
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 8. Assignment detail
router.get('/assignments/:platformId/:assignmentId', async (req, res) => {
  const { platformId, assignmentId } = req.params;
  const adapter = getAdapter(platformId);
  if (!adapter) return res.status(404).json({ ok: false, error: '未知平台' });

  try {
    const cached = sessionStore.getCache();
    const cachedItem = (cached.assignments || []).find(
      (a) => a.platform === platformId && String(a.assignmentId) === String(assignmentId)
    );
    const meta = {
      ...(cachedItem?.meta || {}),
      courseId: cachedItem?.courseId,
      courseName: cachedItem?.courseName,
      title: cachedItem?.title,
      deadline: cachedItem?.deadline,
      createdAt: cachedItem?.createdAt,
      status: cachedItem?.status,
      isClosed: cachedItem?.isClosed
    };

    const detail = await adapter.fetchAssignmentDetail(assignmentId, meta);
    res.json({ ok: true, detail });
  } catch (err) {
    if (err instanceof AuthExpiredError) {
      return res.status(401).json({ ok: false, code: 'AUTH_EXPIRED', error: err.message });
    }
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 8b. Specific exam submission result (for viewing any attempt's detailed paper & answers)
router.get('/assignments/:platformId/:assignmentId/submissions/:submissionId', async (req, res) => {
  const { platformId, assignmentId, submissionId } = req.params;
  const adapter = getAdapter(platformId);
  if (!adapter || typeof adapter.fetchExamSubmissionResult !== 'function') {
    return res.status(404).json({ ok: false, error: '该平台不支持按交卷记录查看答卷详情' });
  }
  const examMatch = String(assignmentId).match(/^exam-(\d+)$/);
  if (!examMatch) {
    return res.status(400).json({ ok: false, error: '无效的测试 ID' });
  }
  try {
    const result = await adapter.fetchExamSubmissionResult(examMatch[1], submissionId);
    res.json({ ok: true, result });
  } catch (err) {
    if (err instanceof AuthExpiredError) {
      return res.status(401).json({ ok: false, code: 'AUTH_EXPIRED', error: err.message });
    }
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 8d. OJ Problem detail (description, samples, user submissions)
router.get('/assignments/:platformId/:assignmentId/problems/:problemId', async (req, res) => {
  const { platformId, assignmentId, problemId } = req.params;
  const adapter = getAdapter(platformId);
  if (!adapter || typeof adapter.fetchProblemDetail !== 'function') {
    return res.status(404).json({ ok: false, error: '该平台不支持题目详情读取' });
  }
  try {
    const problem = await adapter.fetchProblemDetail(assignmentId, problemId);
    res.json({ ok: true, problem });
  } catch (err) {
    if (err instanceof AuthExpiredError) {
      return res.status(401).json({ ok: false, code: 'AUTH_EXPIRED', error: err.message });
    }
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 8e. OJ Submission detail (verdict, score, compiler output, source code — used for live polling & code review)
router.get('/assignments/:platformId/oj-submissions/:submissionId', async (req, res) => {
  const { platformId, submissionId } = req.params;
  const adapter = getAdapter(platformId);
  if (!adapter || typeof adapter.fetchSubmissionDetail !== 'function') {
    return res.status(404).json({ ok: false, error: '该平台不支持评测记录详情' });
  }
  try {
    const submission = await adapter.fetchSubmissionDetail(submissionId);
    res.json({ ok: true, submission });
  } catch (err) {
    if (err instanceof AuthExpiredError) {
      return res.status(401).json({ ok: false, code: 'AUTH_EXPIRED', error: err.message });
    }
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 9. Submit assignment (supports multipart file uploads + text comment / JSON question answers)
router.post('/assignments/:platformId/:assignmentId/submit', upload.array('files', 10), async (req, res) => {
  const { platformId, assignmentId } = req.params;
  const adapter = getAdapter(platformId);
  if (!adapter) return res.status(404).json({ ok: false, error: '未知平台' });

  try {
    const files = normalizeUploadedFiles(req.files || []);
    let payload = {};

    if (req.is('multipart/form-data')) {
      const existingUploadIds = req.body.existingUploadIds
        ? JSON.parse(req.body.existingUploadIds)
        : [];
      payload = {
        comment: req.body.comment || '',
        files,
        existingUploadIds,
        isDraft: req.body.isDraft === 'true' || req.body.isDraft === true,
        draftId: req.body.draftId || null,
        mode: req.body.mode || 'normal',
        problemId: req.body.problemId || null,
        problemType: req.body.problemType || 0
      };
    } else {
      payload = req.body || {};
    }

    const result = await adapter.submitAssignment(assignmentId, payload);
    res.json({ ok: true, result });
  } catch (err) {
    if (err instanceof AuthExpiredError) {
      return res.status(401).json({ ok: false, code: 'AUTH_EXPIRED', error: err.message });
    }
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 10. Retract submission
router.post('/assignments/:platformId/submissions/:submissionId/retract', async (req, res) => {
  const { platformId, submissionId } = req.params;
  const adapter = getAdapter(platformId);
  if (!adapter) return res.status(404).json({ ok: false, error: '未知平台' });

  try {
    const result = await adapter.retractSubmission(submissionId);
    res.json({ ok: true, result });
  } catch (err) {
    if (err instanceof AuthExpiredError) {
      return res.status(401).json({ ok: false, code: 'AUTH_EXPIRED', error: err.message });
    }
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 11b. Inline streaming preview proxy (supports HTTP 206 Range for video/audio & converted PDF for Office docs)
router.get('/preview/:platformId/:uploadId', async (req, res) => {
  const { platformId, uploadId } = req.params;
  const adapter = getAdapter(platformId);
  if (!adapter || typeof adapter.streamPreview !== 'function') {
    return res.status(404).send('Preview not supported for this platform');
  }

  try {
    const rangeHeader = req.headers.range || null;
    const { upstreamRes, contentType, filename } = await adapter.streamPreview(
      uploadId,
      req.query,
      rangeHeader
    );

    res.status(upstreamRes.status);
    res.setHeader('Content-Type', contentType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(filename)}`
    );

    const contentLength = upstreamRes.headers.get('content-length');
    const contentRange = upstreamRes.headers.get('content-range');
    const acceptRanges = upstreamRes.headers.get('accept-ranges') || 'bytes';
    if (contentLength) res.setHeader('Content-Length', contentLength);
    if (contentRange) res.setHeader('Content-Range', contentRange);
    res.setHeader('Accept-Ranges', acceptRanges);
    res.setHeader('Cache-Control', 'private, max-age=300');

    if (upstreamRes.body) {
      const nodeStream = Readable.fromWeb(upstreamRes.body);
      req.on('close', () => {
        nodeStream.destroy();
      });
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (err) {
    if (!res.headersSent) {
      res.status(err instanceof AuthExpiredError ? 401 : 500).send(err.message);
    }
  }
});

// 11. Authenticated attachment download proxy
router.get('/attachments/:platformId/:attachmentId', async (req, res) => {
  const { platformId, attachmentId } = req.params;
  const adapter = getAdapter(platformId);
  if (!adapter) return res.status(404).send('Unknown platform');

  try {
    const { buffer, contentType, filename } = await adapter.downloadAttachment(attachmentId, req.query);
    res.setHeader('Content-Type', contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`
    );
    res.send(buffer);
  } catch (err) {
    res.status(err instanceof AuthExpiredError ? 401 : 500).json({ ok: false, error: err.message });
  }
});

// 12. Built-in C/C++ IDE local compiler & sample runner endpoints
router.get('/ide/compiler', (_req, res) => {
  res.json({ ok: true, compiler: getCompilerStatus() });
});

router.post('/ide/run', async (req, res) => {
  try {
    const { code = '', languageName = 'C17', stdin = '', timeoutMs = 3000 } = req.body || {};
    if (!String(code).trim()) {
      return res.status(400).json({ ok: false, error: '代码不能为空' });
    }
    const result = await compileAndRun({ code, languageName, stdin, timeoutMs });
    res.json({ ok: true, result });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/ide/run-samples', async (req, res) => {
  try {
    const { code = '', languageName = 'C17', samples = [], timeoutMs = 3000 } = req.body || {};
    if (!String(code).trim()) {
      return res.status(400).json({ ok: false, error: '代码不能为空' });
    }
    const result = await compileAndRunSamples({ code, languageName, samples, timeoutMs });
    res.json({ ok: true, result });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

export default router;

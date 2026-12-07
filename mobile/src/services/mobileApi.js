import { getAdapter, getAllAdapters } from '../../../server/adapters/registry.js';
import { sessionStore } from './mobileStore.js';
import { AuthExpiredError } from './mobileHttp.js';
import {
  nativeWebViewLogin,
  downloadAndOpenAttachment,
  openExternalUrl
} from './nativeBridge.js';
import { syncRemindersForAssignments, mergeBackgroundSyncReport } from './reminderEngine.js';

function statusOrder(status) {
  const map = { pending: 0, submitted: 1, graded: 2, overdue: 3 };
  return map[status] ?? 4;
}

function isPlatformAuthenticated(adapter) {
  return adapter.authType === 'password'
    ? sessionStore.hasToken(adapter.id) || sessionStore.hasSavedCredentials(adapter.id)
    : sessionStore.hasCookies(adapter.id);
}

async function browserFileToAdapterFile(file) {
  const ab = await file.arrayBuffer();
  return {
    originalname: file.name || 'upload.bin',
    size: file.size || ab.byteLength,
    mimetype: file.type || 'application/octet-stream',
    buffer: new Uint8Array(ab)
  };
}

export const mobileApi = {
  async getPlatforms(verify = false) {
    const adapters = getAllAdapters();
    const list = await Promise.all(
      adapters.map(async (adapter) => {
        const meta = adapter.getMetadata();
        const sess = sessionStore.getPlatformSession(adapter.id);
        let authenticated = isPlatformAuthenticated(adapter);
        let user = sess.user || null;

        if (verify && authenticated) {
          try {
            const check = await adapter.checkAuth();
            authenticated = check.authenticated;
            user = check.user || user;
          } catch {
            authenticated = false;
          }
        }

        const credMeta =
          adapter.authType === 'password' ? sessionStore.getSavedCredentialMeta(adapter.id) : null;

        return {
          ...meta,
          authenticated,
          user,
          updatedAt: sess.updatedAt,
          hasSavedCredentials: Boolean(credMeta),
          savedUsername: credMeta?.username || null
        };
      })
    );

    return { ok: true, platforms: list };
  },

  async loginWithWebView(mode) {
    const isSso = mode === 'nju-sso';
    const res = await nativeWebViewLogin({
      mode,
      entryUrl: isSso
        ? 'https://lms.nju.edu.cn/user/index'
        : 'https://passport2.chaoxing.com/login?fid=&newversion=true&refer=https%3A%2F%2Fi.chaoxing.com',
      title: isSso ? '南大统一身份认证 (LMS & AMS)' : '学习通账号登录'
    });

    if (!res || res.cancelled) {
      return { ok: false, cancelled: true };
    }

    const cookiesByPlatform = res.cookiesByPlatform || {};
    const synced = [];

    for (const [pid, cookieStr] of Object.entries(cookiesByPlatform)) {
      if (!cookieStr) continue;
      const adapter = getAdapter(pid);
      if (!adapter) continue;
      try {
        sessionStore.importCookieString(pid, cookieStr, adapter.cookieDomains?.[0] || '');
        const check = await adapter.checkAuth().catch(() => ({ authenticated: true, user: null }));
        if (check.authenticated) {
          synced.push(adapter.shortName);
        }
      } catch (err) {
        console.warn(`[MobileApi] Failed syncing cookies for ${pid}:`, err);
      }
    }

    if (synced.length === 0) {
      throw new Error('未能获取到有效登录 Cookie，请确认已在页面中完成登录');
    }

    return { ok: true, synced };
  },

  async importCookie(platformId, cookie) {
    const adapter = getAdapter(platformId);
    if (!adapter) throw new Error(`未知平台: ${platformId}`);
    const count = sessionStore.importCookieString(
      platformId,
      cookie,
      adapter.cookieDomains?.[0] || ''
    );
    const check = await adapter.checkAuth();
    if (!check.authenticated) {
      sessionStore.clearPlatform(platformId);
      throw new Error(`Cookie 无效或已过期（解析 ${count} 项，校验未通过）`);
    }
    return { ok: true, count, user: check.user };
  },

  async loginWithPassword(platformId, { username, password, remember = true }) {
    const adapter = getAdapter(platformId);
    if (!adapter || typeof adapter.loginWithPassword !== 'function') {
      throw new Error('该平台不支持账号密码登录');
    }
    const result = await adapter.loginWithPassword(username, password, { remember });
    return { ok: true, ...result };
  },

  async logoutPlatform(platformId, { forgetCredentials = false } = {}) {
    sessionStore.clearPlatform(platformId, { keepCredentials: !forgetCredentials });
    return { ok: true };
  },

  async getAssignments({ refresh = false } = {}) {
    await mergeBackgroundSyncReport();
    const cached = sessionStore.getCache();
    if (!refresh && cached.updatedAt && cached.assignments?.length > 0) {
      return { ok: true, fromCache: true, ...cached };
    }

    const adapters = getAllAdapters();
    const allCourses = [];
    const allAssignments = [];
    const platformErrors = {};

    await Promise.all(
      adapters.map(async (adapter) => {
        if (!isPlatformAuthenticated(adapter)) {
          platformErrors[adapter.id] = { code: 'NOT_LOGGED_IN', message: '尚未登录' };
          return;
        }
        try {
          const { courses, assignments } = await adapter.fetchAllAssignments();
          allCourses.push(...courses);
          allAssignments.push(...assignments);
        } catch (err) {
          if (err instanceof AuthExpiredError) {
            platformErrors[adapter.id] = { code: 'AUTH_EXPIRED', message: err.message };
          } else {
            platformErrors[adapter.id] = { code: 'FETCH_ERROR', message: err.message };
          }
        }
      })
    );

    allAssignments.sort((a, b) => {
      const sa = statusOrder(a.status);
      const sb = statusOrder(b.status);
      if (sa !== sb) return sa - sb;
      const ta = a.deadline ? Date.parse(a.deadline) : Number.MAX_SAFE_INTEGER;
      const tb = b.deadline ? Date.parse(b.deadline) : Number.MAX_SAFE_INTEGER;
      if (a.status === 'pending') return ta - tb;
      return tb - ta;
    });

    sessionStore.saveCache({
      courses: allCourses,
      assignments: allAssignments,
      platformErrors
    });

    const reminderSummary = await syncRemindersForAssignments(allAssignments);

    return {
      ok: true,
      fromCache: false,
      updatedAt: sessionStore.getCache().updatedAt,
      courses: allCourses,
      assignments: allAssignments,
      platformErrors,
      reminderSummary
    };
  },

  async getAssignmentDetail(platformId, assignmentId) {
    const adapter = getAdapter(platformId);
    if (!adapter) throw new Error(`未知平台: ${platformId}`);
    const cached = sessionStore.getCache();
    const cachedItem =
      cached.assignments.find(
        (a) => a.platform === platformId && String(a.assignmentId) === String(assignmentId)
      ) || {};
    const meta = {
      ...(cachedItem.meta || {}),
      courseId: cachedItem.courseId,
      courseName: cachedItem.courseName,
      title: cachedItem.title,
      deadline: cachedItem.deadline,
      createdAt: cachedItem.createdAt,
      status: cachedItem.status,
      rawStatus: cachedItem.rawStatus,
      isClosed: cachedItem.isClosed,
      itemType: cachedItem.itemType,
      url: cachedItem.url
    };
    const detail = await adapter.fetchAssignmentDetail(assignmentId, meta);
    return { ok: true, detail };
  },

  async getExamSubmissionResult(platformId, rawExamId, submissionId) {
    const adapter = getAdapter(platformId);
    if (!adapter || typeof adapter.fetchExamSubmissionResult !== 'function') {
      throw new Error('该平台暂不支持查看测试答卷');
    }
    const result = await adapter.fetchExamSubmissionResult(rawExamId, submissionId);
    return { ok: true, result };
  },

  async getOjProblemDetail(platformId, contestId, problemId) {
    const adapter = getAdapter(platformId);
    if (!adapter || typeof adapter.fetchProblemDetail !== 'function') {
      throw new Error('该平台不支持题目详情');
    }
    const problem = await adapter.fetchProblemDetail(contestId, problemId);
    return { ok: true, problem };
  },

  async getOjSubmissionDetail(platformId, submissionId) {
    const adapter = getAdapter(platformId);
    if (!adapter || typeof adapter.fetchSubmissionDetail !== 'function') {
      throw new Error('该平台不支持评测详情');
    }
    const submission = await adapter.fetchSubmissionDetail(submissionId);
    return { ok: true, submission };
  },

  async submitAssignment(platformId, assignmentId, payload = {}) {
    const adapter = getAdapter(platformId);
    if (!adapter) throw new Error(`未知平台: ${platformId}`);

    let preparedFiles = [];
    if (Array.isArray(payload.files) && payload.files.length > 0) {
      preparedFiles = await Promise.all(
        payload.files.map((f) =>
          f && typeof f.arrayBuffer === 'function' ? browserFileToAdapterFile(f) : f
        )
      );
    }

    const result = await adapter.submitAssignment(assignmentId, {
      ...payload,
      files: preparedFiles
    });
    return { ok: true, result };
  },

  async retractSubmission(platformId, submissionId) {
    const adapter = getAdapter(platformId);
    if (!adapter || typeof adapter.retractSubmission !== 'function') {
      throw new Error('该平台不支持撤回提交');
    }
    const result = await adapter.retractSubmission(submissionId);
    return { ok: true, result };
  },

  async getCourseware({ refresh = false } = {}) {
    const cached = sessionStore.getCoursewareCache();
    if (!refresh && cached.updatedAt && cached.items?.length > 0) {
      return { ok: true, fromCache: true, ...cached };
    }

    const adapters = getAllAdapters().filter((a) => typeof a.fetchAllCourseware === 'function');
    const allCourses = [];
    const allItems = [];
    const platformErrors = {};

    await Promise.all(
      adapters.map(async (adapter) => {
        if (!isPlatformAuthenticated(adapter)) {
          platformErrors[adapter.id] = { code: 'NOT_LOGGED_IN', message: '尚未登录' };
          return;
        }
        try {
          const { courses, items } = await adapter.fetchAllCourseware();
          allCourses.push(...(courses || []));
          allItems.push(...(items || []));
        } catch (err) {
          platformErrors[adapter.id] = {
            code: err instanceof AuthExpiredError ? 'AUTH_EXPIRED' : 'FETCH_ERROR',
            message: err.message
          };
        }
      })
    );

    sessionStore.saveCoursewareCache({
      courses: allCourses,
      items: allItems,
      platformErrors
    });

    return {
      ok: true,
      fromCache: false,
      updatedAt: sessionStore.getCoursewareCache().updatedAt,
      courses: allCourses,
      items: allItems,
      platformErrors
    };
  },

  async markLmsActivityRead(activityId, uploadId = null) {
    const adapter = getAdapter('lms');
    if (!adapter || typeof adapter.markActivityRead !== 'function') {
      throw new Error('LMS 适配器不可用');
    }
    const result = await adapter.markActivityRead(activityId, uploadId);
    const cached = sessionStore.getCoursewareCache();
    if (Array.isArray(cached.items) && cached.items.length > 0) {
      const uid = `lms:cw:${activityId}`;
      const updated = cached.items.map((it) => {
        if (it.uid !== uid) return it;
        const isFull = result.completeness === 'full' || !it.hasRequirement;
        return {
          ...it,
          readState: isFull ? 'completed' : 'pending',
          statusText: isFull ? (it.hasRequirement ? '已完成' : '已读') : '进行中（待完成）',
          lastVisitedAt: new Date().toISOString()
        };
      });
      sessionStore.saveCoursewareCache({ ...cached, items: updated });
    }
    return { ok: true, result };
  },

  async openAttachment(platformId, file) {
    if (platformId === 'lms') {
      const refId = file.referenceId;
      const fileId = refId || file.id;
      const targetUrl = refId
        ? `https://lms.nju.edu.cn/api/uploads/reference/${refId}/blob`
        : `https://lms.nju.edu.cn/api/uploads/${fileId}/blob`;
      const cookieHeader = sessionStore.getCookieHeader('lms', targetUrl);
      await downloadAndOpenAttachment({
        url: targetUrl,
        filename: file.name || `attachment_${fileId}`,
        cookieHeader,
        referer: 'https://lms.nju.edu.cn/user/index'
      });
      return;
    }
    if (file.url) {
      await openExternalUrl(file.url);
    }
  }
};

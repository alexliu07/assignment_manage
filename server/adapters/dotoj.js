import { BasePlatformAdapter, parseChinaDateTime } from './base.js';
import { AuthExpiredError } from '../services/httpClient.js';
import { sessionStore } from '../services/sessionStore.js';

export const DOTOJ_VERDICTS = {
  '-1': { code: 'FAILED', label: '评测失败', tone: 'overdue' },
  0: { code: 'PENDING', label: '等待评测', tone: 'pending' },
  2: { code: 'RUNNING', label: '评测中', tone: 'pending' },
  3: { code: 'AC', label: 'Accepted', tone: 'graded' },
  4: { code: 'WA', label: 'Wrong Answer', tone: 'urgent' },
  5: { code: 'TLE', label: 'Time Limit Exceeded', tone: 'urgent' },
  6: { code: 'MLE', label: 'Memory Limit Exceeded', tone: 'urgent' },
  7: { code: 'CE', label: 'Compile Error', tone: 'urgent' },
  8: { code: 'RE', label: 'Runtime Error', tone: 'urgent' },
  9: { code: 'CUSTOM_OK', label: '自定测试完成', tone: 'submitted' },
  10: { code: 'PA', label: 'Partial Accepted', tone: 'submitted' },
  11: { code: 'INVALID_IN', label: 'Invalid Input', tone: 'urgent' },
  12: { code: 'INVALID_OUT', label: 'Invalid Output', tone: 'urgent' },
  21: { code: 'NOT_AC', label: 'Not Accepted', tone: 'urgent' }
};

function getVerdictInfo(code) {
  return DOTOJ_VERDICTS[String(code)] || { code: String(code), label: `状态 ${code}`, tone: 'overdue' };
}

function decodeBase64Utf8(b64) {
  if (!b64) return '';
  try {
    return Buffer.from(String(b64), 'base64').toString('utf8');
  } catch {
    return String(b64);
  }
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;

  async function runner() {
    while (nextIdx < items.length) {
      const i = nextIdx++;
      results[i] = await worker(items[i], i);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runner());
  await Promise.all(workers);
  return results;
}

/**
 * Reusable adapter for NJU DotOJ instances (supports both v2.5.6 and v2.7.3+ schemas).
 */
export class DotOjAdapter extends BasePlatformAdapter {
  constructor(config) {
    super({
      ...config,
      authType: 'password',
      authEntryUrl: `${config.baseUrl.replace(/\/$/, '')}/auth/login`,
      capabilities: {
        listCourses: true,
        listAssignments: true,
        listCourseware: false,
        getDetail: true,
        submitFile: true,
        submitText: true,
        submitDraft: false,
        retract: false,
        downloadAttachment: false,
        questionAnswers: false,
        ojProblems: true
      }
    });
    this.baseUrl = config.baseUrl.replace(/\/$/, '');
    this.apiBase = `${this.baseUrl}/api/v2`;
    this.courseDisplayName = config.courseDisplayName || config.name;
    this.usernameHint = config.usernameHint || '请输入账号 / 学工号';
    this._reloginPromise = null;
  }

  getMetadata() {
    return {
      ...super.getMetadata(),
      usernameHint: this.usernameHint
    };
  }

  isLoggedInUrl(url) {
    return String(url).startsWith(this.baseUrl) && !/\/auth\/login/i.test(String(url));
  }

  _getTokenData() {
    return sessionStore.getPlatformSession(this.id).tokenData || null;
  }

  _isTokenExpiredSoon(tokenData) {
    if (!tokenData?.token) return true;
    if (!tokenData.expires) return false;
    const expMs = Date.parse(tokenData.expires);
    if (Number.isNaN(expMs)) return false;
    return expMs - Date.now() < 60 * 1000; // within 1 minute of expiry
  }

  async _autoReloginWithSavedCredentials() {
    if (this._reloginPromise) return this._reloginPromise;
    const saved = sessionStore.getSavedCredentials(this.id);
    if (!saved?.username || !saved?.password) return false;

    this._reloginPromise = (async () => {
      try {
        console.log(`[DotOJ:${this.id}] Token expired, silently re-logging in with saved credentials...`);
        await this.loginWithPassword(saved.username, saved.password, { remember: true });
        return true;
      } catch (err) {
        console.warn(`[DotOJ:${this.id}] Auto re-login failed:`, err.message);
        return false;
      } finally {
        this._reloginPromise = null;
      }
    })();

    return this._reloginPromise;
  }

  async _apiRequest(endpoint, options = {}, _retried = false) {
    let tokenData = this._getTokenData();

    // Proactively re-login if token is missing/expired and saved credentials exist
    if (!options.skipAuth && this._isTokenExpiredSoon(tokenData)) {
      const ok = await this._autoReloginWithSavedCredentials();
      if (ok) {
        tokenData = this._getTokenData();
      }
    }

    if (!options.skipAuth && !tokenData?.token) {
      throw new AuthExpiredError(this.id, `尚未登录 ${this.name}`);
    }

    const url = endpoint.startsWith('http') ? endpoint : `${this.apiBase}${endpoint}`;
    const headers = new Headers(options.headers || {});
    if (!headers.has('Accept')) headers.set('Accept', 'application/json');
    if (options.skipAuth) {
      headers.set('X-Skip-Inject-Token', 'true');
    } else if (tokenData?.token) {
      headers.set('Authorization', `Bearer ${tokenData.token}`);
    }

    const res = await fetch(url, {
      method: options.method || 'GET',
      headers,
      body: options.body
    });

    if (res.status === 401 && !options.skipAuth) {
      if (!_retried && sessionStore.hasSavedCredentials(this.id)) {
        const relogged = await this._autoReloginWithSavedCredentials();
        if (relogged) {
          return this._apiRequest(endpoint, options, true);
        }
      }
      throw new AuthExpiredError(this.id, `${this.name} 登录态已过期，请重新登录`);
    }

    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }

    if (!res.ok) {
      const msg =
        (typeof data === 'object' && (data?.message || data?.title || data?.detail || data?.error)) ||
        (typeof data === 'string' && data.slice(0, 200)) ||
        `HTTP ${res.status}`;
      throw new Error(`${this.name} 请求失败: ${msg}`);
    }
    return data;
  }

  async loginWithPassword(username, password, { remember = false } = {}) {
    if (!username || !password) {
      throw new Error('请输入账号和密码');
    }

    const data = await this._apiRequest('/auth/login', {
      method: 'POST',
      skipAuth: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: String(username).trim(),
        password: String(password)
      })
    });

    if (data?.mustChangePassword) {
      throw new Error('该账号需要修改初始密码，请先点击「打开官网」修改密码后再登录');
    }
    if (!data?.token) {
      throw new Error('登录未返回有效 Token，请检查账号密码是否正确');
    }

    const user = {
      id: data.id || null,
      name: data.fullName || data.username || username,
      studentId: data.username || username
    };

    sessionStore.setPlatformToken(
      this.id,
      {
        token: data.token,
        issued: data.issued || new Date().toISOString(),
        expires: data.expires || null,
        userId: data.id || null,
        username: data.username || username,
        fullName: data.fullName || username
      },
      user
    );

    if (remember) {
      sessionStore.setSavedCredentials(this.id, {
        username: String(username).trim(),
        password: String(password)
      });
    } else {
      sessionStore.clearSavedCredentials(this.id);
    }

    return { authenticated: true, user, remembered: Boolean(remember) };
  }

  async checkAuth() {
    let tokenData = this._getTokenData();
    if (!tokenData?.token) {
      if (sessionStore.hasSavedCredentials(this.id)) {
        const ok = await this._autoReloginWithSavedCredentials();
        if (ok) {
          return { authenticated: true, user: sessionStore.getPlatformSession(this.id).user };
        }
      }
      return { authenticated: false, user: null };
    }

    try {
      // Refresh JWT token cleanly via POST /api/v2/auth/refresh
      const refreshed = await this._apiRequest('/auth/refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Skip-Error-Redirect': 'true'
        },
        body: JSON.stringify({})
      });

      const nextToken = refreshed?.token || tokenData.token;
      const user = {
        id: refreshed?.id || tokenData.userId || null,
        name: refreshed?.fullName || tokenData.fullName || tokenData.username || '同学',
        studentId: refreshed?.username || tokenData.username || null
      };

      sessionStore.setPlatformToken(
        this.id,
        {
          token: nextToken,
          issued: refreshed?.issued || new Date().toISOString(),
          expires: refreshed?.expires || tokenData.expires || null,
          userId: user.id,
          username: user.studentId,
          fullName: user.name
        },
        user
      );

      return { authenticated: true, user };
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        return { authenticated: false, user: null };
      }
      // Fallback: try fetching /contest/current if refresh failed due to version quirk
      try {
        await this._apiRequest('/contest/current');
        const user = sessionStore.getPlatformSession(this.id).user || {
          id: tokenData.userId,
          name: tokenData.fullName || tokenData.username,
          studentId: tokenData.username
        };
        return { authenticated: true, user };
      } catch (err2) {
        if (err2 instanceof AuthExpiredError) return { authenticated: false, user: null };
        throw err2;
      }
    }
  }

  async fetchCourses() {
    return [
      {
        uid: `${this.id}:main`,
        platform: this.id,
        platformName: this.name,
        courseId: 'main',
        name: this.courseDisplayName,
        code: '',
        instructors: [],
        url: `${this.baseUrl}/contests`
      }
    ];
  }

  async fetchAllAssignments() {
    const courses = await this.fetchCourses();

    // Refresh token opportunistically before batch queries
    await this.checkAuth().catch(() => {});

    // Fetch all contests paginated (pageSize is typically 30)
    const contestMap = new Map();
    let pageIndex = 1;
    let totalPages = 1;

    while (pageIndex <= totalPages && pageIndex <= 10) {
      const pageData = await this._apiRequest(`/contest?pageIndex=${pageIndex}`);
      const items = Array.isArray(pageData?.items)
        ? pageData.items
        : Array.isArray(pageData)
          ? pageData
          : [];
      for (const c of items) {
        if (c?.id != null) contestMap.set(Number(c.id), c);
      }
      totalPages = Number(pageData?.totalPages || 1);
      if (items.length === 0) break;
      pageIndex++;
    }

    // Also merge /contest/current in case any active contest wasn't in page 1
    const currentList = await this._apiRequest('/contest/current').catch(() => []);
    if (Array.isArray(currentList)) {
      for (const c of currentList) {
        if (c?.id != null && !contestMap.has(Number(c.id))) {
          contestMap.set(Number(c.id), c);
        }
      }
    }

    const contests = Array.from(contestMap.values());

    // Fetch contest detail (concurrency 5) to compute accurate AC progress & status per assignment
    const enriched = await runWithConcurrency(contests, 5, async (contest) => {
      const detail = await this._apiRequest(`/contest/${contest.id}`).catch(() => null);
      const problems = Array.isArray(detail?.problems) ? detail.problems : [];

      const totalProblems = problems.length;
      const solvedCount = problems.filter((p) => Boolean(p.solved)).length;
      const attemptedCount = problems.filter((p) => Boolean(p.attempted || p.solved)).length;

      const scoredProblems = problems.filter((p) => p.scored !== false);
      const scoredTotal = scoredProblems.length;
      const scoredSolved = scoredProblems.filter((p) => Boolean(p.solved)).length;

      const beginTime = parseChinaDateTime(detail?.beginTime || contest.beginTime);
      const endTime = parseChinaDateTime(detail?.endTime || contest.endTime);
      const endMs = endTime ? Date.parse(endTime) : NaN;
      const isClosed = !Number.isNaN(endMs) && endMs < Date.now();

      const isExam =
        Boolean(detail?.problems?.some((p) => p.isExam)) ||
        /考试|exam|期中|期末|测验/i.test(contest.title || '') ||
        contest.mode === 1;

      const allRequiredDone =
        totalProblems > 0 &&
        (scoredTotal > 0 ? scoredSolved >= scoredTotal : solvedCount >= totalProblems);

      let status = 'pending';
      if (allRequiredDone) {
        status = 'graded';
      } else if (isClosed) {
        status = solvedCount > 0 ? 'submitted' : 'overdue';
      } else {
        status = 'pending';
      }

      const progressStr = totalProblems > 0 ? `${solvedCount}/${totalProblems} AC` : '';
      const score = totalProblems > 0 ? progressStr : null;
      const rawStatus = allRequiredDone
        ? `全部通过 (${progressStr})`
        : isClosed
          ? solvedCount > 0
            ? `已截止 (${progressStr})`
            : '已截止'
          : attemptedCount > 0
            ? `进行中 (${progressStr})`
            : totalProblems > 0
              ? `未开始 (0/${totalProblems})`
              : '进行中';

      return {
        uid: `${this.id}:${contest.id}`,
        platform: this.id,
        platformName: this.name,
        platformShortName: this.shortName,
        accentColor: this.accentColor,
        itemType: isExam ? 'exam' : 'homework',
        itemTypeLabel: isExam ? '测试' : '作业',
        assignmentId: String(contest.id),
        courseId: 'main',
        courseName: this.courseDisplayName,
        title: detail?.title || contest.title || `作业 #${contest.id}`,
        deadline: endTime,
        createdAt: beginTime,
        status,
        rawStatus,
        submitted: solvedCount > 0,
        submitCount: attemptedCount,
        score,
        isClosed,
        canSubmit: !isClosed,
        canRetract: false,
        url: `${this.baseUrl}/contest/${contest.id}`,
        meta: {
          mode: contest.mode,
          beginTime,
          totalProblems,
          solvedCount,
          attemptedCount
        }
      };
    });

    return {
      courses,
      assignments: enriched
    };
  }

  async _getEnabledLanguages(contestId) {
    const [allLangs, enabled] = await Promise.all([
      this._apiRequest('/application/languages').catch(() => []),
      this._apiRequest(`/application/languages/enabled${contestId ? `?contestId=${contestId}` : ''}`).catch(() => null)
    ]);

    const langs = Array.isArray(allLangs) ? allLangs : [];
    let enabledSet = null;
    let scoringSet = new Set();

    if (enabled?.frontendProfileIds && Array.isArray(enabled.frontendProfileIds)) {
      // DotOJ 2.7.3+
      enabledSet = new Set(enabled.frontendProfileIds.map(Number));
      scoringSet = new Set((enabled.scoringProfileIds || []).map(Number));
    } else if (typeof enabled?.frontendEnableBitmask === 'number') {
      // DotOJ 2.5.6 bitmask
      enabledSet = new Set();
      for (const l of langs) {
        const bit = 1 << Number(l.id);
        if ((enabled.frontendEnableBitmask & bit) !== 0) {
          enabledSet.add(Number(l.id));
        }
      }
    }

    const filtered = langs
      .filter((l) => !enabledSet || enabledSet.size === 0 || enabledSet.has(Number(l.id)))
      .map((l) => ({
        id: Number(l.id),
        name: l.name || l.displayName || `Lang ${l.id}`,
        compiler: l.compiler || l.profileKey || '',
        extension: l.extension || '',
        isScoring: scoringSet.size > 0 ? scoringSet.has(Number(l.id)) : Number(l.id) === 1
      }));

    // Put C / scoring languages at the top so C students don't have to hunt
    filtered.sort((a, b) => Number(b.isScoring) - Number(a.isScoring) || a.id - b.id);
    return filtered;
  }

  async fetchAssignmentDetail(contestId, meta = {}) {
    const [detail, languages] = await Promise.all([
      this._apiRequest(`/contest/${contestId}`),
      this._getEnabledLanguages(contestId)
    ]);

    const sections = Array.isArray(detail?.sections) ? detail.sections : [];
    const sectionById = new Map();
    sections.forEach((s, idx) => {
      if (s?.id) sectionById.set(String(s.id), { name: s.name || `分区 ${idx + 1}`, scored: s.scored, order: idx });
      if (s?.name) sectionById.set(String(s.name), { name: s.name, scored: s.scored, order: idx });
    });

    const isV27 = Boolean(detail?.scoringProfileKeys || sections.some((s) => s?.id));
    const rawProblems = Array.isArray(detail?.problems) ? detail.problems : [];

    const problems = rawProblems.map((p, idx) => {
      const secKey = p.sectionId ? String(p.sectionId) : p.section ? String(p.section) : '';
      const sec = sectionById.get(secKey);
      const label = isV27
        ? `T${idx + 1}`
        : idx < 26
          ? String.fromCharCode(65 + idx)
          : `P${idx + 1}`;

      return {
        id: p.id,
        label,
        title: p.title || `题目 #${p.id}`,
        type: p.type ?? 0, // 0 = standard code OJ, 1 = lab file submission
        solved: Boolean(p.solved),
        attempted: Boolean(p.attempted),
        scored: p.scored !== false,
        bestScore: p.bestScore ?? null,
        bestPublicPassed: p.bestPublicPassed ?? null,
        publicTotal: p.publicTotal ?? null,
        acceptedContestants: p.acceptedContestants ?? null,
        totalContestants: p.totalContestants ?? null,
        sectionName: sec?.name || (p.scored === false ? '练习题' : '题目列表'),
        sectionOrder: sec?.order ?? 99,
        url: `${this.baseUrl}/contest/${contestId}/problem/${p.id}`
      };
    });

    const solvedCount = problems.filter((p) => p.solved).length;
    const deadline = parseChinaDateTime(detail?.endTime || meta.deadline);
    const beginTime = parseChinaDateTime(detail?.beginTime || meta.createdAt);
    const isClosed = deadline ? Date.parse(deadline) < Date.now() : false;

    return {
      uid: `${this.id}:${contestId}`,
      platform: this.id,
      platformName: this.name,
      platformShortName: this.shortName,
      accentColor: this.accentColor,
      assignmentId: String(contestId),
      courseId: 'main',
      courseName: this.courseDisplayName,
      title: detail?.title || meta.title || `作业 #${contestId}`,
      startTime: beginTime,
      deadline,
      status:
        problems.length > 0 && solvedCount >= problems.length
          ? 'graded'
          : isClosed
            ? solvedCount > 0
              ? 'submitted'
              : 'overdue'
            : 'pending',
      score: problems.length > 0 ? `${solvedCount}/${problems.length} AC` : null,
      isClosed,
      canSubmit: !isClosed,
      allowRetract: false,
      submissionMode: 'oj_contest',
      descriptionHtml: detail?.description || '',
      problems,
      languages,
      attachments: [],
      submissions: [],
      url: `${this.baseUrl}/contest/${contestId}`,
      openPortalUrl: `${this.baseUrl}/contest/${contestId}`
    };
  }

  async fetchProblemDetail(contestId, problemId) {
    const tokenData = this._getTokenData();
    const userId = tokenData?.userId || sessionStore.getPlatformSession(this.id).user?.id || '';

    const [prob, subsPage] = await Promise.all([
      this._apiRequest(`/problem/${problemId}`),
      this._apiRequest(
        `/submission?problemId=${encodeURIComponent(problemId)}${userId ? `&userId=${encodeURIComponent(userId)}` : ''}&pageIndex=1&pageSize=12`
      ).catch(() => ({ items: [] }))
    ]);

    // Extract sample cases cleanly for BOTH 2.5.6 (base64 sampleCases) AND 2.7.3 (publicTestSet lazy endpoints)
    let samples = [];
    if (Array.isArray(prob?.sampleCases) && prob.sampleCases.length > 0) {
      samples = prob.sampleCases.map((sc, idx) => ({
        number: idx + 1,
        input: decodeBase64Utf8(sc.input),
        output: decodeBase64Utf8(sc.output)
      }));
    } else if (prob?.publicTestSet?.caseCount > 0) {
      const count = Math.min(Number(prob.publicTestSet.caseCount), 5);
      const rev = prob.publicTestSet.revision ?? '';
      const fetched = await Promise.all(
        Array.from({ length: count }, (_, idx) =>
          this._apiRequest(
            `/problem/${problemId}/public-cases/${idx + 1}${rev !== '' ? `?revision=${encodeURIComponent(rev)}` : ''}`
          ).catch(() => null)
        )
      );
      samples = fetched
        .filter(Boolean)
        .map((c, idx) => ({
          number: c.number || idx + 1,
          input: c.input?.content ?? '',
          output: c.output?.content ?? '',
          truncated: Boolean(c.input?.truncated || c.output?.truncated)
        }));
    }

    const submissions = (subsPage?.items || []).map((s) => {
      const v = getVerdictInfo(s.verdict);
      return {
        id: s.id,
        verdictCode: s.verdict,
        verdictLabel: v.label,
        verdictTone: v.tone,
        score: s.score ?? null,
        language: s.language,
        time: s.time ?? null,
        memory: s.memory ?? null,
        publicPassed: s.publicPassed ?? null,
        publicTotal: s.publicTotal ?? null,
        hasInput: Boolean(s.hasInput),
        createdAt: parseChinaDateTime(s.createdAt)
      };
    });

    return {
      id: prob.id,
      contestId: prob.contestId || contestId,
      type: prob.type ?? 0,
      title: prob.title || `题目 #${problemId}`,
      description: prob.description || '',
      inputFormat: prob.inputFormat || '',
      outputFormat: prob.outputFormat || '',
      footNote: prob.footNote || '',
      timeLimit: prob.timeLimit ?? null,
      memoryLimit: prob.memoryLimit ?? null,
      hasSpecialJudge: Boolean(prob.hasSpecialJudge),
      isInteractive: Boolean(prob.isInteractive),
      samples,
      submissions,
      url: `${this.baseUrl}/contest/${prob.contestId || contestId}/problem/${prob.id}`
    };
  }

  async fetchSubmissionDetail(submissionId) {
    const data = await this._apiRequest(`/submission/${submissionId}/detail`, {
      headers: { 'X-Skip-Error-Redirect': 'true' }
    });
    const v = getVerdictInfo(data?.verdict);
    return {
      id: data.id,
      problemId: data.problemId,
      verdictCode: data.verdict,
      verdictLabel: v.label,
      verdictTone: v.tone,
      score: data.score ?? null,
      time: data.time ?? null,
      memory: data.memory ?? null,
      language: data.program?.language ?? null,
      code: decodeBase64Utf8(data.program?.code || ''),
      input: decodeBase64Utf8(data.program?.input || ''),
      message: data.message || '',
      comments: data.comments || '',
      isPending: data.verdict === 0 || data.verdict === 2,
      createdAt: parseChinaDateTime(data.createdAt),
      judgedAt: parseChinaDateTime(data.judgedAt)
    };
  }

  async submitAssignment(_contestId, payload = {}) {
    const { problemId, problemType = 0, language, code, customInput = '', files = [] } = payload;
    if (!problemId) {
      throw new Error('请选择要提交的具体题目');
    }

    // Lab archive submission (problem.type === 1)
    if (Number(problemType) === 1 && files.length > 0) {
      const tokenRes = await this._apiRequest(`/submission/lab/token?problemId=${encodeURIComponent(problemId)}`);
      const labToken = typeof tokenRes === 'string' ? tokenRes : tokenRes?.token;
      if (!labToken) throw new Error('未能获取 Lab 题目上传凭证');

      const form = new FormData();
      form.append('TOKEN', labToken);
      const file = files[0];
      form.append('FILE', new Blob([file.buffer], { type: file.mimetype || 'application/octet-stream' }), file.originalname);

      const labRes = await this._apiRequest('/submission/lab', {
        method: 'POST',
        body: form
      });
      return {
        success: true,
        submissionId: labRes?.id || labRes?.submissionId || null,
        raw: labRes
      };
    }

    if (!code || !String(code).trim()) {
      throw new Error('代码内容不能为空');
    }

    const program = {
      language: Number(language || 1),
      code: Buffer.from(String(code), 'utf8').toString('base64')
    };
    if (customInput && String(customInput).length > 0) {
      program.input = Buffer.from(String(customInput), 'utf8').toString('base64');
    }

    const result = await this._apiRequest('/submission', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        problemId: Number(problemId),
        program
      })
    });

    const subId = typeof result === 'number' || typeof result === 'string' ? result : result?.id;
    return {
      success: true,
      submissionId: subId || null,
      raw: result
    };
  }
}

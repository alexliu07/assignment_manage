import { BasePlatformAdapter, normalizeAssignmentStatus, parseChinaDateTime } from './base.js';
import { platformFetch, AuthExpiredError } from '../services/httpClient.js';
import { sessionStore } from '../services/sessionStore.js';

const LMS_BASE = 'https://lms.nju.edu.cn';

function parseGlobalUserFromHtml(html) {
  if (!html) return null;

  const idMatch =
    html.match(/globalData[\s\S]{0,1200}?user\s*:\s*\{[\s\S]{0,600}?id\s*:\s*['"]?(\d+)['"]?/) ||
    html.match(/id="userId"[^>]*value="(\d+)"/) ||
    html.match(/data-user-id="(\d+)"/) ||
    html.match(/"user"\s*:\s*\{[^}]*"id"\s*:\s*(\d+)/);

  const nameMatch =
    html.match(/globalData[\s\S]{0,1200}?user\s*:\s*\{[\s\S]{0,600}?name\s*:\s*['"]([^'"]+)['"]/) ||
    html.match(/id="userName"[^>]*value="([^"]+)"/) ||
    html.match(/"user"\s*:\s*\{[^}]*"name"\s*:\s*"([^"]+)"/);

  const userNoMatch =
    html.match(/globalData[\s\S]{0,1200}?user\s*:\s*\{[\s\S]{0,600}?userNo\s*:\s*['"]([^'"]+)['"]/) ||
    html.match(/id="userNo"[^>]*value="([^"]+)"/) ||
    html.match(/"userNo"\s*:\s*"([^"]+)"/);

  if (!idMatch && !nameMatch) return null;
  return {
    id: idMatch ? Number(idMatch[1]) : null,
    name: nameMatch ? nameMatch[1] : null,
    studentId: userNoMatch ? userNoMatch[1] : null
  };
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

const EXAM_SUBJECT_TYPE_LABELS = {
  single_selection: '单选题',
  multiple_selection: '多选题',
  true_or_false: '判断题',
  fill_in_blank: '填空题',
  short_answer: '简答题',
  cloze: '完形填空',
  analysis: '综合题',
  matching: '匹配题',
  random: '随机题'
};

function formatExamSubmissionDetail(rawData, announceAnswerStatus = '') {
  if (!rawData) return null;

  const subjects = rawData.subjects_data?.subjects || [];
  const subSubjects = rawData.submission_data?.subjects || [];
  const correctAnswers = rawData.correct_answers_data?.correct_answers || [];
  const correctData = rawData.correct_data || {};
  const scoreData = rawData.submission_score_data || {};
  const commentData = rawData.submission_comment_data || {};

  const studentMap = new Map();
  for (const s of subSubjects) {
    if (s?.subject_id != null) studentMap.set(Number(s.subject_id), s);
  }

  const correctMap = new Map();
  for (const c of correctAnswers) {
    if (c?.subject_id != null) correctMap.set(Number(c.subject_id), c);
  }

  const paperHidden = subjects.length === 0;
  const answersAnnounced =
    correctAnswers.length > 0 ||
    Object.keys(correctData).length > 0 ||
    subjects.some((s) => (s.options || []).some((o) => o.is_answer === true));

  const parsedQuestions = subjects.map((subj, idx) => {
    const sid = Number(subj.id);
    const sidStr = String(sid);
    const stu = studentMap.get(sid) || {};
    const corr = correctMap.get(sid) || {};

    const selectedOptionIds = new Set((stu.answer_option_ids || []).map(Number));
    const correctOptionIds = new Set((corr.answer_option_ids || []).map(Number));
    for (const opt of subj.options || []) {
      if (opt.is_answer === true && opt.id != null) {
        correctOptionIds.add(Number(opt.id));
      }
    }

    const sortedOptions = [...(subj.options || [])].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
    const options = sortedOptions.map((opt, optIdx) => {
      const oid = Number(opt.id);
      const letter = String.fromCharCode(65 + optIdx);
      return {
        id: oid,
        letter,
        contentHtml: opt.content || '',
        selected: selectedOptionIds.has(oid),
        isCorrect: answersAnnounced ? correctOptionIds.has(oid) : null
      };
    });

    const earnedRaw = scoreData[sidStr];
    const earnedScore = earnedRaw !== undefined && earnedRaw !== null ? String(earnedRaw) : null;
    const maxPoint = subj.point !== undefined && subj.point !== null ? String(subj.point) : null;

    let isCorrect = null;
    if (typeof correctData[sidStr] === 'boolean') {
      isCorrect = correctData[sidStr];
    } else if (earnedScore !== null && maxPoint !== null && Number(maxPoint) > 0) {
      if (Number(earnedScore) >= Number(maxPoint)) isCorrect = true;
      else if (Number(earnedScore) === 0) isCorrect = false;
    }

    // Build readable text answer for fill-in-blank / short-answer questions
    let studentAnswerHtml = '';
    if (typeof stu.answer === 'string' && stu.answer.trim()) {
      studentAnswerHtml = stu.answer;
    } else if (Array.isArray(stu.answers) && stu.answers.length) {
      studentAnswerHtml = stu.answers.map((a) => (typeof a === 'string' ? a : a?.content || '')).join(' ； ');
    }

    let correctAnswerHtml = '';
    if (answersAnnounced && options.length === 0) {
      if (typeof corr.content === 'string' && corr.content.trim()) {
        correctAnswerHtml = corr.content;
      } else if (Array.isArray(subj.correct_answers) && subj.correct_answers.length) {
        correctAnswerHtml = subj.correct_answers
          .map((a) => (typeof a === 'string' ? a : a?.content || ''))
          .filter(Boolean)
          .join(' ； ');
      }
    }

    return {
      index: idx + 1,
      id: sid,
      type: subj.type || 'unknown',
      typeLabel: EXAM_SUBJECT_TYPE_LABELS[subj.type] || subj.type || '题目',
      descriptionHtml: subj.description || '',
      point: maxPoint,
      earnedScore,
      isCorrect,
      options,
      studentAnswerHtml,
      correctAnswerHtml,
      explanationHtml: subj.answer_explanation || '',
      teacherComment: commentData[sidStr] || ''
    };
  });

  const scoreBreakdown = Object.entries(scoreData).map(([subjectId, earned], idx) => ({
    index: idx + 1,
    subjectId,
    earnedScore: String(earned)
  }));

  return {
    score: rawData.score !== undefined && rawData.score !== null ? String(rawData.score) : null,
    submittedAt: parseChinaDateTime(rawData.submitted_at),
    submitMethod: rawData.submit_method_text || rawData.submit_method || '',
    announceAnswerStatus,
    paperHidden,
    answersAnnounced,
    questions: parsedQuestions,
    scoreBreakdown
  };
}

export class LmsAdapter extends BasePlatformAdapter {
  constructor() {
    super({
      id: 'lms',
      name: '智汇南雍 (LMS)',
      shortName: 'LMS',
      baseUrl: LMS_BASE,
      authType: 'nju-sso',
      authEntryUrl: `${LMS_BASE}/user/index`,
      cookieDomains: ['lms.nju.edu.cn', 'lms-identity.nju.edu.cn'],
      accentColor: '#6d28d9',
      description: '南京大学智汇南雍教学平台（涵盖全部课程作业与测试，支持文件上传、草稿保存与撤回）',
      qrConfig: {
        tabSelector: '.qrcode_title',
        imgSelector: '#qr_img',
        hint: '请使用微信或南大 APP 扫描下方二维码并在手机上确认登录…'
      },
      capabilities: {
        listCourses: true,
        listAssignments: true,
        listCourseware: true,
        getDetail: true,
        submitFile: true,
        submitText: true,
        submitDraft: true,
        retract: true,
        downloadAttachment: true,
        questionAnswers: false
      }
    });
  }

  isLoggedInUrl(url) {
    try {
      const u = new URL(url);
      return (
        u.hostname === 'lms.nju.edu.cn' &&
        !/^\/(?:login|logout|auth)/i.test(u.pathname) &&
        (u.pathname.startsWith('/user/') || u.pathname.startsWith('/course/') || u.pathname === '/')
      );
    } catch {
      return false;
    }
  }

  async checkAuth() {
    if (!sessionStore.hasCookies(this.id)) {
      return { authenticated: false, user: null };
    }
    try {
      const [indexRes, todosRes] = await Promise.all([
        platformFetch(this.id, `${LMS_BASE}/user/index`, {
          headers: { Accept: 'text/html' }
        }),
        platformFetch(this.id, `${LMS_BASE}/api/todos`, {
          headers: { Accept: 'application/json' }
        })
      ]);

      if (!todosRes.ok) {
        return { authenticated: false, user: null };
      }

      const html = await indexRes.text();
      const parsedUser = parseGlobalUserFromHtml(html);
      const cachedUser = sessionStore.getPlatformSession(this.id).user;
      const user = parsedUser || cachedUser || { id: null, name: '南大同学', studentId: null };
      sessionStore.setPlatformUser(this.id, user);
      return { authenticated: true, user };
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        return { authenticated: false, user: null };
      }
      throw err;
    }
  }

  async _ensureUserId() {
    const existing = sessionStore.getPlatformSession(this.id).user;
    if (existing?.id) return existing.id;
    const auth = await this.checkAuth();
    if (!auth.authenticated) throw new AuthExpiredError(this.id);
    return auth.user?.id || null;
  }

  async fetchCourses() {
    const allCourses = [];
    const seenIds = new Set();
    let page = 1;
    const pageSize = 50;

    while (page <= 10) {
      // GET /api/my-courses returns all enrolled courses without overly restrictive dashboard filters
      let res = await platformFetch(this.id, `${LMS_BASE}/api/my-courses?page=${page}&page_size=${pageSize}`, {
        headers: {
          Accept: 'application/json',
          Referer: `${LMS_BASE}/user/index`
        }
      });

      if (!res.ok) {
        res = await platformFetch(this.id, `${LMS_BASE}/api/my-courses`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Referer: `${LMS_BASE}/user/index`
          },
          body: JSON.stringify({ page, page_size: pageSize, conditions: {} })
        });
      }

      if (!res.ok) {
        throw new Error(`LMS 获取课程列表失败 (HTTP ${res.status})`);
      }

      const data = await res.json();
      const batch = data.courses || [];
      for (const c of batch) {
        if (!c?.id || seenIds.has(c.id)) continue;
        seenIds.add(c.id);
        allCourses.push(c);
      }

      const totalPages = Number(data.pages || Math.ceil((data.total || batch.length) / pageSize) || 1);
      if (page >= totalPages || batch.length < pageSize) break;
      page++;
    }

    return allCourses.map((c) => ({
      uid: `${this.id}:${c.id}`,
      platform: this.id,
      platformName: this.name,
      courseId: String(c.id),
      name: c.name || `课程 #${c.id}`,
      code: c.course_code || '',
      instructors: (c.instructors || []).map((i) => i.name).filter(Boolean),
      url: c.url || `${LMS_BASE}/course/${c.id}/index`
    }));
  }

  async _fetchCourseHomeworks(course) {
    const list = [];
    let page = 1;
    const pageSize = 50;
    const conditions = encodeURIComponent(
      JSON.stringify({ itemsSortBy: { predicate: 'module', reverse: false } })
    );

    while (page <= 10) {
      const url = `${LMS_BASE}/api/courses/${course.courseId}/homework-activities?conditions=${conditions}&page=${page}&page_size=${pageSize}&reloadPage=false`;
      const res = await platformFetch(this.id, url, {
        headers: {
          Accept: 'application/json',
          Referer: `${LMS_BASE}/course/${course.courseId}/homework`
        }
      });

      if (!res.ok) break;
      const data = await res.json();
      const activities = data.homework_activities || [];
      list.push(...activities);

      const totalPages = Number(data.pages || 1);
      if (page >= totalPages || activities.length < pageSize) break;
      page++;
    }

    return list.map((hw) => {
      const deadline = parseChinaDateTime(hw.deadline || hw.end_time);
      const createdAt = parseChinaDateTime(hw.created_at);
      const submitted = Boolean(hw.submitted || Number(hw.user_submit_count || 0) > 0);
      const score =
        hw.score !== undefined && hw.score !== null && String(hw.score).trim() !== ''
          ? String(hw.score)
          : null;
      const isClosed = Boolean(hw.is_closed);
      const canMakeUp = Boolean(hw.can_make_up_homework);

      const status = normalizeAssignmentStatus({
        submitted,
        score,
        isClosed,
        deadline,
        canMakeUp
      });

      const rawStatus = score
        ? `已批改 (${score}分)`
        : submitted
          ? '已提交'
          : isClosed && !canMakeUp
            ? '已截止'
            : '未提交';

      return {
        uid: `${this.id}:${hw.id}`,
        platform: this.id,
        platformName: this.name,
        platformShortName: this.shortName,
        accentColor: this.accentColor,
        itemType: 'homework',
        itemTypeLabel: '作业',
        assignmentId: String(hw.id),
        courseId: course.courseId,
        courseName: course.name,
        title: hw.title || `作业 #${hw.id}`,
        deadline,
        createdAt,
        status,
        rawStatus,
        submitted,
        submitCount: Number(hw.user_submit_count || 0),
        score,
        isClosed,
        canSubmit: !isClosed || canMakeUp,
        canRetract: Boolean(hw.data?.allow_retract),
        url: `${LMS_BASE}/course/${course.courseId}/learning-activity#/${hw.id}`,
        meta: {
          itemType: 'homework',
          mode: hw.data?.mode || 'normal',
          homeworkType: hw.data?.homework_type || 'file_upload',
          attachmentCount: Array.isArray(hw.uploads) ? hw.uploads.length : 0
        }
      };
    });
  }

  async _fetchCourseExams(course) {
    const [examsRes, examListRes, scoresRes] = await Promise.all([
      platformFetch(this.id, `${LMS_BASE}/api/courses/${course.courseId}/exams`, {
        headers: { Accept: 'application/json', Referer: `${LMS_BASE}/course/${course.courseId}/exam` }
      }).catch(() => null),
      platformFetch(this.id, `${LMS_BASE}/api/courses/${course.courseId}/exam-list?page=1&page_size=100`, {
        headers: { Accept: 'application/json', Referer: `${LMS_BASE}/course/${course.courseId}/exam` }
      }).catch(() => null),
      platformFetch(this.id, `${LMS_BASE}/api/courses/${course.courseId}/exam-scores`, {
        headers: { Accept: 'application/json', Referer: `${LMS_BASE}/course/${course.courseId}/exam` }
      }).catch(() => null)
    ]);

    const examMap = new Map();
    if (examsRes && examsRes.ok) {
      const data = await examsRes.json().catch(() => ({}));
      for (const ex of data.exams || []) {
        if (ex?.id) examMap.set(ex.id, ex);
      }
    }
    if (examListRes && examListRes.ok) {
      const data = await examListRes.json().catch(() => ({}));
      for (const ex of data.exams || []) {
        if (ex?.id && !examMap.has(ex.id)) {
          examMap.set(ex.id, ex);
        }
      }
    }

    if (examMap.size === 0) return [];

    const scoreMap = new Map();
    if (scoresRes && scoresRes.ok) {
      const data = await scoresRes.json().catch(() => ({}));
      for (const item of data.exam_scores || []) {
        if (item?.activity_id != null) {
          scoreMap.set(Number(item.activity_id), item);
        }
      }
    }

    const items = [];
    for (const ex of examMap.values()) {
      if (ex.published === false) continue;

      const scoreInfo = scoreMap.get(Number(ex.id));
      const submissionCount = Array.isArray(ex.exam_submissions)
        ? ex.exam_submissions.length
        : Array.isArray(scoreInfo?.submission_scores)
          ? scoreInfo.submission_scores.length
          : 0;
      const submitted = submissionCount > 0 || Boolean(scoreInfo);
      const rawScore = scoreInfo?.score;
      const score =
        rawScore !== undefined && rawScore !== null && String(rawScore).trim() !== ''
          ? String(rawScore)
          : null;

      const deadline = parseChinaDateTime(ex.end_time);
      const startTime = parseChinaDateTime(ex.start_time);
      const createdAt = parseChinaDateTime(ex.created_at);
      const isClosed = Boolean(ex.is_closed);

      const status = normalizeAssignmentStatus({
        submitted,
        score,
        isClosed,
        deadline,
        canMakeUp: false
      });

      const rawStatus = score
        ? `已出分 (${score}分)`
        : submitted
          ? '已交卷'
          : isClosed
            ? '已截止'
            : '待测试';

      items.push({
        uid: `${this.id}:exam-${ex.id}`,
        platform: this.id,
        platformName: this.name,
        platformShortName: this.shortName,
        accentColor: this.accentColor,
        itemType: 'exam',
        itemTypeLabel: '测试',
        assignmentId: `exam-${ex.id}`,
        courseId: course.courseId,
        courseName: course.name,
        title: ex.title || `测试 #${ex.id}`,
        deadline,
        createdAt,
        status,
        rawStatus,
        submitted,
        submitCount: submissionCount,
        score,
        isClosed,
        canSubmit: !isClosed && ex.is_started !== false,
        canRetract: false,
        url: `${LMS_BASE}/course/${course.courseId}/learning-activity#/exam/${ex.id}`,
        meta: {
          itemType: 'exam',
          rawId: ex.id,
          startTime,
          limitTime: ex.limit_time ?? null,
          submitTimes: ex.submit_times ?? null,
          completionCriterion: ex.completion_criterion || '提交测试'
        }
      });
    }

    return items;
  }

  async fetchAllAssignments() {
    const [courses, todosRes] = await Promise.all([
      this.fetchCourses(),
      platformFetch(this.id, `${LMS_BASE}/api/todos`, {
        headers: { Accept: 'application/json' }
      }).catch(() => null)
    ]);

    const perCourseResults = await runWithConcurrency(courses, 5, async (course) => {
      const [hws, exams] = await Promise.all([
        this._fetchCourseHomeworks(course).catch(() => []),
        this._fetchCourseExams(course).catch(() => [])
      ]);
      return [...hws, ...exams];
    });

    const assignmentMap = new Map();
    for (const items of perCourseResults) {
      for (const item of items) {
        assignmentMap.set(item.uid, item);
      }
    }

    // Merge any homework or exam items from /api/todos that might not be in current courses
    if (todosRes && todosRes.ok) {
      const todosData = await todosRes.json().catch(() => ({}));
      const todoList = todosData.todo_list || [];
      for (const todo of todoList) {
        const isExam = todo.type === 'exam';
        if (todo.type && todo.type !== 'homework' && !isExam) continue;

        const assignmentId = isExam ? `exam-${todo.id}` : String(todo.id);
        const uid = `${this.id}:${assignmentId}`;
        if (!assignmentMap.has(uid)) {
          const deadline = parseChinaDateTime(todo.end_time);
          assignmentMap.set(uid, {
            uid,
            platform: this.id,
            platformName: this.name,
            platformShortName: this.shortName,
            accentColor: this.accentColor,
            itemType: isExam ? 'exam' : 'homework',
            itemTypeLabel: isExam ? '测试' : '作业',
            assignmentId,
            courseId: String(todo.course_id || ''),
            courseName: todo.course_name || '未知课程',
            title: todo.title || `${isExam ? '测试' : '作业'} #${todo.id}`,
            deadline,
            createdAt: null,
            status: normalizeAssignmentStatus({ submitted: false, score: null, isClosed: false, deadline }),
            rawStatus: isExam ? '待测试' : '待提交',
            submitted: false,
            submitCount: 0,
            score: null,
            isClosed: false,
            canSubmit: !todo.is_locked,
            canRetract: false,
            url: isExam
              ? `${LMS_BASE}/course/${todo.course_id}/learning-activity#/exam/${todo.id}`
              : `${LMS_BASE}/course/${todo.course_id}/learning-activity#/${todo.id}`,
            meta: {
              fromTodo: true,
              itemType: isExam ? 'exam' : 'homework',
              rawId: todo.id
            }
          });
        }
      }
    }

    return {
      courses,
      assignments: Array.from(assignmentMap.values())
    };
  }

  async _fetchCourseCourseware(course) {
    const [modsRes, cwRes, actsRes, readsRes, compRes] = await Promise.all([
      platformFetch(this.id, `${LMS_BASE}/api/courses/${course.courseId}/modules`, {
        headers: { Accept: 'application/json' }
      }).catch(() => null),
      platformFetch(this.id, `${LMS_BASE}/api/course/${course.courseId}/coursewares?page=1&page_size=200`, {
        headers: { Accept: 'application/json' }
      }).catch(() => null),
      platformFetch(this.id, `${LMS_BASE}/api/courses/${course.courseId}/activities`, {
        headers: { Accept: 'application/json' }
      }).catch(() => null),
      platformFetch(this.id, `${LMS_BASE}/api/course/${course.courseId}/activity-reads-for-user`, {
        headers: { Accept: 'application/json' }
      }).catch(() => null),
      platformFetch(this.id, `${LMS_BASE}/api/course/${course.courseId}/my-completeness`, {
        headers: { Accept: 'application/json' }
      }).catch(() => null)
    ]);

    const moduleMap = new Map();
    if (modsRes && modsRes.ok) {
      const modData = await modsRes.json().catch(() => ({}));
      (modData.modules || []).forEach((m, idx) => {
        if (m?.id != null) {
          moduleMap.set(Number(m.id), { name: m.name || `第 ${idx + 1} 章`, sort: m.sort ?? idx });
        }
      });
    }

    const readMap = new Map();
    if (readsRes && readsRes.ok) {
      const readsData = await readsRes.json().catch(() => ({}));
      for (const r of readsData.activity_reads || []) {
        if (r?.activity_id != null && r.activity_type === 'learning_activity') {
          readMap.set(Number(r.activity_id), r);
        }
      }
    }

    const completedSet = new Set();
    if (compRes && compRes.ok) {
      const compData = await compRes.json().catch(() => ({}));
      for (const id of compData.completed_result?.completed?.learning_activity || []) {
        completedSet.add(Number(id));
      }
    }

    const COURSEWARE_TYPES = new Set(['material', 'online_video', 'page', 'web_link', 'slide', 'lesson']);
    const actMap = new Map();

    if (cwRes && cwRes.ok) {
      const cwData = await cwRes.json().catch(() => ({}));
      for (const a of cwData.activities || []) {
        if (a?.id) actMap.set(a.id, a);
      }
    }
    if (actsRes && actsRes.ok) {
      const actsData = await actsRes.json().catch(() => ({}));
      for (const a of actsData.activities || []) {
        if (a?.id && COURSEWARE_TYPES.has(a.type) && !actMap.has(a.id)) {
          actMap.set(a.id, a);
        }
      }
    }

    const items = [];
    for (const act of actMap.values()) {
      const mod = moduleMap.get(Number(act.module_id));
      const isVideo = act.type === 'online_video';
      const isLink = act.type === 'web_link';
      const category = isVideo ? 'video' : isLink ? 'link' : 'material';
      const categoryLabel = isVideo ? '视频' : isLink ? '链接' : '课件';

      const readInfo = readMap.get(Number(act.id));
      const hasRequirement =
        Boolean(act.completion_criterion_key) && act.completion_criterion_key !== 'none';
      const isCompleted = completedSet.has(Number(act.id)) || readInfo?.completeness === 'full';
      const isVisited = Boolean(readInfo) && !isCompleted;

      let readState = 'unread';
      let statusText = '未读';
      if (isCompleted) {
        readState = 'completed';
        statusText = hasRequirement ? '已完成' : '已读';
      } else if (hasRequirement) {
        readState = 'pending';
        statusText = isVisited ? '进行中（待完成）' : '未读（待完成）';
      } else if (isVisited) {
        readState = 'read';
        statusText = '已读';
      }

      const files = (act.uploads || []).map((u) => ({
        id: u.id,
        referenceId: u.reference_id || null,
        name: u.name || `${act.title || '课件'}_${u.id}`,
        size: u.size || 0,
        type: u.type || 'document',
        allowDownload: u.allow_download !== false,
        downloadUrl: `/api/attachments/lms/${u.reference_id || u.id}?kind=${u.reference_id ? 'reference' : 'upload'}&name=${encodeURIComponent(u.name || `file_${u.id}`)}`
      }));

      items.push({
        uid: `${this.id}:cw:${act.id}`,
        activityId: String(act.id),
        platform: this.id,
        platformName: this.name,
        platformShortName: this.shortName,
        accentColor: this.accentColor,
        courseId: course.courseId,
        courseName: course.name,
        sectionName: mod?.name || '课程课件',
        sectionOrder: mod?.sort ?? 999,
        itemOrder: act.sort ?? 0,
        category,
        categoryLabel,
        title: act.title || files[0]?.name || `课件 #${act.id}`,
        statusText,
        readState,
        hasRequirement,
        completionCriterion: act.completion_criterion || '',
        lastVisitedAt: parseChinaDateTime(readInfo?.last_visited_at),
        createdAt: parseChinaDateTime(act.created_at),
        url: `${LMS_BASE}/course/${course.courseId}/learning-activity#/${act.id}`,
        files
      });
    }

    items.sort((a, b) => a.sectionOrder - b.sectionOrder || a.itemOrder - b.itemOrder);
    return items;
  }

  async markActivityRead(activityId, uploadId = null) {
    const body = uploadId && Number(uploadId) > 0 ? { upload_id: Number(uploadId) } : {};
    const res = await platformFetch(this.id, `${LMS_BASE}/api/course/activities-read/${activityId}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        Origin: LMS_BASE,
        Referer: `${LMS_BASE}/user/index`
      },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`标记 LMS 已读失败 (HTTP ${res.status}): ${txt.slice(0, 150)}`);
    }
    const data = await res.json().catch(() => ({}));
    return {
      ok: true,
      activityId: String(activityId),
      completeness: data.completeness || 'full',
      raw: data
    };
  }

  async fetchAllCourseware() {
    const courses = await this.fetchCourses();
    const perCourse = await runWithConcurrency(courses, 5, (course) =>
      this._fetchCourseCourseware(course).catch(() => [])
    );
    return {
      courses,
      items: perCourse.flat()
    };
  }

  async fetchExamSubmissionResult(rawExamId, submissionId, announceAnswerStatus = '') {
    const res = await platformFetch(
      this.id,
      `${LMS_BASE}/api/exams/${rawExamId}/submissions/${submissionId}`,
      { headers: { Accept: 'application/json' } }
    );
    if (!res.ok) {
      throw new Error(`获取测试答卷详情失败 (HTTP ${res.status})`);
    }
    const rawData = await res.json();
    return {
      submissionId: String(submissionId),
      ...formatExamSubmissionDetail(rawData, announceAnswerStatus)
    };
  }

  async _fetchExamDetail(rawExamId, meta = {}) {
    const [examRes, subsRes] = await Promise.all([
      platformFetch(this.id, `${LMS_BASE}/api/exams/${rawExamId}`, {
        headers: { Accept: 'application/json' }
      }),
      platformFetch(this.id, `${LMS_BASE}/api/exams/${rawExamId}/submissions`, {
        headers: { Accept: 'application/json' }
      }).catch(() => null)
    ]);

    if (!examRes.ok) {
      throw new Error(`LMS 获取测试详情失败 (HTTP ${examRes.status})`);
    }
    const exam = await examRes.json();

    let examScore = null;
    let submissions = [];
    if (subsRes && subsRes.ok) {
      const subData = await subsRes.json().catch(() => ({}));
      examScore = subData.exam_final_score ?? subData.exam_score ?? null;
      submissions = (subData.submissions || []).map((s) => ({
        id: s.id,
        createdAt: parseChinaDateTime(s.submitted_at || s.created_at),
        startedAt: parseChinaDateTime(s.created_at),
        score: s.score ?? null,
        submitMethod: s.submit_method_text || s.submit_method || '已交卷',
        examTypeText: s.exam_type_text || '测试',
        files: [],
        comment: '',
        isDraft: false,
        canRetract: false
      }));
    }

    // Auto-load the latest submission's detailed test result (questions, my answers, correct answers, scores)
    let latestExamResult = null;
    if (submissions.length > 0) {
      const latestSub = submissions[submissions.length - 1];
      latestExamResult = await this.fetchExamSubmissionResult(
        rawExamId,
        latestSub.id,
        exam.announce_answer_status || ''
      ).catch(() => null);
    }

    const submitted = Number(exam.submitted_times || 0) > 0 || submissions.length > 0;
    const deadline = parseChinaDateTime(exam.end_time || meta.deadline);
    const startTime = parseChinaDateTime(exam.start_time || meta.startTime);
    const isClosed = Boolean(exam.is_closed || exam.is_closed_for_examinee);
    const courseId = String(meta.courseId || exam.course_id || '');

    const antiCheatHints = [];
    if (exam.is_fullscreen_mode) antiCheatHints.push('需全屏作答');
    if (exam.is_leaving_window_constrained) {
      antiCheatHints.push(`限制切屏${exam.leaving_window_limit ? `（最多 ${exam.leaving_window_limit} 次）` : ''}`);
    }
    if (exam.disable_copy_paste) antiCheatHints.push('禁止复制粘贴');
    if (exam.enable_invigilation) antiCheatHints.push('开启在线监考');

    const status = normalizeAssignmentStatus({
      submitted,
      score: examScore,
      isClosed,
      deadline,
      canMakeUp: false
    });

    return {
      uid: `${this.id}:exam-${rawExamId}`,
      platform: this.id,
      platformName: this.name,
      platformShortName: this.shortName,
      accentColor: this.accentColor,
      itemType: 'exam',
      itemTypeLabel: '测试',
      assignmentId: `exam-${rawExamId}`,
      rawExamId: String(rawExamId),
      courseId,
      courseName: meta.courseName || '',
      title: exam.title || meta.title || `测试 #${rawExamId}`,
      startTime,
      deadline,
      createdAt: parseChinaDateTime(exam.created_at),
      status,
      score: examScore !== null && examScore !== undefined ? String(examScore) : null,
      isClosed,
      canSubmit: !isClosed && exam.is_started !== false,
      allowRetract: false,
      submissionMode: 'exam_portal',
      descriptionHtml: exam.description || exam.data?.description || '',
      examMeta: {
        subjectsCount: exam.subjects_count ?? null,
        totalPoints: exam.total_points ?? null,
        limitTime: exam.limit_time ?? null,
        submitTimes: exam.submit_times ?? null,
        submittedTimes: exam.submitted_times ?? submissions.length,
        scoreRule: exam.score_rule || '',
        announceScoreStatus: exam.announce_score_status || '',
        announceAnswerStatus: exam.announce_answer_status || '',
        antiCheatHints
      },
      examResult: latestExamResult,
      attachments: [],
      submissions,
      url: courseId
        ? `${LMS_BASE}/course/${courseId}/learning-activity#/exam/${rawExamId}`
        : `${LMS_BASE}/user/index`
    };
  }

  async fetchAssignmentDetail(assignmentId, meta = {}) {
    const examPrefixMatch = String(assignmentId).match(/^exam-(\d+)$/);
    if (examPrefixMatch) {
      return this._fetchExamDetail(examPrefixMatch[1], meta);
    }

    const userId = await this._ensureUserId();

    const actRes = await platformFetch(this.id, `${LMS_BASE}/api/activities/${assignmentId}?sub_course_id=0`, {
      headers: { Accept: 'application/json' }
    });
    if (!actRes.ok) {
      throw new Error(`LMS 获取作业详情失败 (HTTP ${actRes.status})`);
    }
    const activity = await actRes.json();

    let submissionList = [];
    let scoreDetail = null;

    if (userId) {
      const [subRes, scoreRes] = await Promise.all([
        platformFetch(
          this.id,
          `${LMS_BASE}/api/activities/${assignmentId}/students/${userId}/submission_list`,
          { headers: { Accept: 'application/json' } }
        ).catch(() => null),
        platformFetch(
          this.id,
          `${LMS_BASE}/api/activities/${assignmentId}/students/${userId}/homework-score`,
          { headers: { Accept: 'application/json' } }
        ).catch(() => null)
      ]);

      if (subRes && subRes.ok) {
        const subData = await subRes.json().catch(() => ({}));
        submissionList = subData.list || [];
      }
      if (scoreRes && scoreRes.ok) {
        const scoreData = await scoreRes.json().catch(() => ({}));
        scoreDetail = scoreData.homework_score || null;
      }
    }

    const attachments = (activity.uploads || []).map((u) => ({
      id: u.id,
      referenceId: u.reference_id || null,
      name: u.name || `附件_${u.id}`,
      size: u.size || 0,
      allowDownload: u.allow_download !== false,
      downloadUrl: `/api/attachments/lms/${u.reference_id || u.id}?kind=${u.reference_id ? 'reference' : 'upload'}&name=${encodeURIComponent(u.name || `attachment_${u.id}`)}`
    }));

    const submissions = submissionList.map((s) => {
      const rawFiles = [
        ...(s.uploads || []),
        ...(s.submission_correct?.uploads || [])
      ];
      const seenFileIds = new Set();
      const files = [];
      for (const f of rawFiles) {
        if (!f?.id || seenFileIds.has(f.id)) continue;
        seenFileIds.add(f.id);
        files.push({
          id: f.id,
          referenceId: f.reference_id || null,
          name: f.name || `文件_${f.id}`,
          size: f.size || 0,
          downloadUrl: `/api/attachments/lms/${f.reference_id || f.id}?kind=${f.reference_id ? 'reference' : 'upload'}&name=${encodeURIComponent(f.name || `file_${f.id}`)}`
        });
      }

      return {
        id: s.id,
        createdAt: parseChinaDateTime(s.created_at),
        comment: s.comment || '',
        score: s.final_score ?? s.score ?? s.submission_correct?.instructor_score ?? null,
        instructorComment: s.instructor_comment || s.submission_correct?.comment || '',
        isDraft: Boolean(s.is_draft),
        isLatest: Boolean(s.is_latest_version),
        canRetract: Boolean(s.can_retract),
        files
      };
    });

    const latestDraft = submissions.find((s) => s.isDraft) || null;
    const submittedNonDraft = submissions.some((s) => !s.isDraft);
    const deadline = parseChinaDateTime(activity.end_time || activity.deadline || meta.deadline);
    const isClosed = Boolean(activity.is_closed);
    const canMakeUp = Boolean(activity.can_make_up_homework);
    const finalScore =
      scoreDetail?.final_score ??
      scoreDetail?.score ??
      scoreDetail?.instructor_score ??
      submissions.find((s) => s.score !== null)?.score ??
      null;

    const status = normalizeAssignmentStatus({
      submitted: submittedNonDraft,
      score: finalScore,
      isClosed,
      deadline,
      canMakeUp
    });

    return {
      uid: `${this.id}:${assignmentId}`,
      platform: this.id,
      platformName: this.name,
      platformShortName: this.shortName,
      accentColor: this.accentColor,
      itemType: 'homework',
      itemTypeLabel: '作业',
      assignmentId: String(assignmentId),
      courseId: String(activity.course_id || meta.courseId || ''),
      courseName: meta.courseName || activity.course_name || '',
      title: activity.title || meta.title || `作业 #${assignmentId}`,
      deadline,
      createdAt: parseChinaDateTime(activity.created_at),
      status,
      score: finalScore !== null ? String(finalScore) : null,
      instructorComment: scoreDetail?.instructor_comment || submissions[0]?.instructorComment || '',
      isClosed,
      canSubmit: !isClosed || canMakeUp,
      allowRetract: Boolean(activity.data?.allow_retract),
      mode: activity.data?.mode || 'normal',
      submissionMode: 'file_and_text',
      descriptionHtml: activity.data?.description || '',
      attachments,
      submissions,
      latestDraft,
      url: `${LMS_BASE}/course/${activity.course_id || meta.courseId || ''}/learning-activity#/${assignmentId}`
    };
  }

  async uploadFile(file) {
    const createRes = await platformFetch(this.id, `${LMS_BASE}/api/uploads`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Origin: LMS_BASE,
        Referer: `${LMS_BASE}/user/index`
      },
      body: JSON.stringify({
        name: file.originalname,
        size: file.size,
        parent_type: null,
        parent_id: 0,
        is_scorm: false,
        is_wmpkg: false,
        source: '',
        is_marked_attachment: false,
        embed_material_type: ''
      })
    });

    if (!createRes.ok) {
      const errText = await createRes.text().catch(() => '');
      throw new Error(`LMS 创建上传任务失败 (HTTP ${createRes.status}): ${errText.slice(0, 200)}`);
    }

    const meta = await createRes.json();
    const uploadId = meta.id;
    const uploadUrl = meta.upload_url;
    const storageType = String(meta.storage_type || '').toUpperCase();
    const transcoder = String(meta.transcoder || '').toUpperCase();

    if (!uploadId || !uploadUrl) {
      throw new Error('LMS 上传接口返回缺少 upload_url 或 id');
    }

    if (storageType === 'QINIU') {
      const tokenRes = await platformFetch(this.id, `${LMS_BASE}/api/uptoken?id=${uploadId}`, {
        headers: { Accept: 'application/json' }
      });
      if (!tokenRes.ok) throw new Error(`获取七牛上传凭证失败 (HTTP ${tokenRes.status})`);
      const { uptoken } = await tokenRes.json();

      const CHUNK_SIZE = 4 * 1024 * 1024;
      const ctxList = [];
      const buf = file.buffer;

      for (let offset = 0; offset < buf.length; offset += CHUNK_SIZE) {
        const chunk = buf.subarray(offset, Math.min(offset + CHUNK_SIZE, buf.length));
        const blkRes = await fetch(`${uploadUrl.replace(/\/$/, '')}/mkblk/${chunk.length}`, {
          method: 'POST',
          headers: {
            Authorization: `UpToken ${uptoken}`,
            'Content-Type': 'application/octet-stream'
          },
          body: chunk
        });
        if (!blkRes.ok) throw new Error(`七牛分片上传失败 (HTTP ${blkRes.status})`);
        const blkData = await blkRes.json();
        ctxList.push(blkData.ctx);
      }

      const mkfileRes = await fetch(`${uploadUrl.replace(/\/$/, '')}/mkfile/${buf.length}`, {
        method: 'POST',
        headers: {
          Authorization: `UpToken ${uptoken}`,
          'Content-Type': 'text/plain;charset=UTF-8'
        },
        body: ctxList.join(',')
      });
      if (!mkfileRes.ok) throw new Error(`七牛合并文件失败 (HTTP ${mkfileRes.status})`);
    } else if (storageType === 'S3' && transcoder === 'WRPC') {
      const putRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': file.mimetype || 'application/octet-stream'
        },
        body: file.buffer
      });
      if (!putRes.ok) {
        throw new Error(`LMS S3(WRPC) 文件上传失败 (HTTP ${putRes.status})`);
      }

      const cbRes = await platformFetch(this.id, `${LMS_BASE}/internal-api/upload/callback/${uploadId}`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ file_key: uploadId })
      });
      if (!cbRes.ok) {
        throw new Error(`LMS 上传回调确认失败 (HTTP ${cbRes.status})`);
      }
    } else {
      const form = new FormData();
      const blob = new Blob([file.buffer], { type: file.mimetype || 'application/octet-stream' });
      form.append('file', blob, file.originalname);

      const isSameOrigin = uploadUrl.startsWith(LMS_BASE) || uploadUrl.startsWith('/');
      const targetUrl = uploadUrl.startsWith('/') ? `${LMS_BASE}${uploadUrl}` : uploadUrl;

      const putRes = isSameOrigin
        ? await platformFetch(this.id, targetUrl, { method: 'PUT', body: form })
        : await fetch(targetUrl, { method: 'PUT', body: form });

      if (!putRes.ok) {
        const errText = await putRes.text().catch(() => '');
        throw new Error(`LMS 文件二进制上传失败 (HTTP ${putRes.status}): ${errText.slice(0, 200)}`);
      }
    }

    return {
      id: uploadId,
      name: meta.name || file.originalname,
      size: file.size,
      storageType
    };
  }

  async submitAssignment(assignmentId, payload = {}) {
    if (String(assignmentId).startsWith('exam-')) {
      throw new Error('在线测试需在智汇南雍测试页面完成作答与交卷，请点击“进入测试页面”按钮。');
    }

    const {
      comment = '',
      files = [],
      existingUploadIds = [],
      isDraft = false,
      draftId = null,
      mode = 'normal'
    } = payload;

    const uploaded = [];
    for (const file of files) {
      const result = await this.uploadFile(file);
      uploaded.push(result);
    }

    const uploadIds = Array.from(
      new Set([
        ...existingUploadIds.map((id) => Number(id)).filter((n) => !Number.isNaN(n) && n > 0),
        ...uploaded.map((u) => Number(u.id)).filter((n) => !Number.isNaN(n) && n > 0)
      ])
    );

    const body = {
      comment: String(comment || '').trim(),
      uploads: uploadIds,
      slides: [],
      is_draft: Boolean(isDraft),
      mode: mode || 'normal',
      other_resources: [],
      uploads_in_rich_text: []
    };

    const method = draftId ? 'PUT' : 'POST';
    if (draftId) {
      body.submission_id = Number(draftId);
    }

    const res = await platformFetch(this.id, `${LMS_BASE}/api/course/activities/${assignmentId}/submissions`, {
      method,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Origin: LMS_BASE,
        Referer: `${LMS_BASE}/user/index`
      },
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`LMS 提交作业失败 (HTTP ${res.status}): ${errText.slice(0, 300)}`);
    }

    const data = await res.json().catch(() => ({}));
    return {
      success: true,
      isDraft: Boolean(isDraft),
      submissionId: data.id || draftId || null,
      uploadedFiles: uploaded,
      raw: data
    };
  }

  async retractSubmission(submissionId) {
    const res = await platformFetch(this.id, `${LMS_BASE}/api/submissions/${submissionId}/retract`, {
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Origin: LMS_BASE
      },
      body: JSON.stringify({})
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`撤回提交失败 (HTTP ${res.status}): ${errText.slice(0, 200)}`);
    }
    const data = await res.json().catch(() => ({}));
    return { success: true, raw: data };
  }

  async downloadAttachment(attachmentId, query = {}) {
    const kind = query.kind === 'reference' ? 'reference' : 'upload';
    const url =
      kind === 'reference'
        ? `${LMS_BASE}/api/uploads/reference/${attachmentId}/blob`
        : `${LMS_BASE}/api/uploads/${attachmentId}/blob`;

    const res = await platformFetch(this.id, url);
    if (!res.ok) {
      throw new Error(`下载 LMS 附件失败 (HTTP ${res.status})`);
    }
    const arrayBuffer = await res.arrayBuffer();
    return {
      buffer: Buffer.from(arrayBuffer),
      contentType: res.headers.get('content-type') || 'application/octet-stream',
      filename: query.name || `lms_attachment_${attachmentId}`
    };
  }

  /**
   * Resolves a streamable preview response (with Range support) for PDF, Office docs (auto-converted to PDF
   * by LMS /preview), MP4 videos, MP3 audio, and images — even when allow_download is false.
   */
  async streamPreview(uploadId, query = {}, rangeHeader = null) {
    const fileName = String(query.name || `file_${uploadId}`);
    const ext = (fileName.split('.').pop() || '').toLowerCase();
    const isOfficeDoc = ['doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx'].includes(ext);
    const refId = query.refId || null;

    const rangeHeaders = rangeHeader ? { Range: rangeHeader } : {};

    // Helper: try LMS official /api/uploads/{id}/preview (returns converted PDF for Office docs & signed media URLs)
    const tryPreviewApi = async () => {
      if (!uploadId || uploadId === '0') return null;
      const metaRes = await platformFetch(this.id, `${LMS_BASE}/api/uploads/${uploadId}/preview`, {
        headers: { Accept: 'application/json' }
      }).catch(() => null);
      if (!metaRes || !metaRes.ok) return null;
      const meta = await metaRes.json().catch(() => null);
      const signedUrl = meta?.url;
      if (!signedUrl) return null;

      const mediaRes = await fetch(signedUrl, {
        headers: {
          ...rangeHeaders,
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36'
        }
      });
      if (!mediaRes.ok && mediaRes.status !== 206) return null;

      let contentType = mediaRes.headers.get('content-type') || '';
      if (/\.pdf(?:\?|$)/i.test(signedUrl)) contentType = 'application/pdf';
      else if (ext === 'mp4') contentType = 'video/mp4';
      else if (ext === 'mp3') contentType = 'audio/mpeg';
      else if (!contentType || contentType === 'application/octet-stream') {
        if (ext === 'pdf') contentType = 'application/pdf';
        else if (ext === 'webm') contentType = 'video/webm';
        else if (ext === 'wav') contentType = 'audio/wav';
        else if (ext === 'm4a') contentType = 'audio/mp4';
      }

      return { upstreamRes: mediaRes, contentType, filename: fileName };
    };

    // Helper: try direct LMS blob endpoint (fast & supports 206 Range for PDF/MP4/images)
    const tryBlobApi = async () => {
      const blobUrl = refId
        ? `${LMS_BASE}/api/uploads/reference/${refId}/blob`
        : `${LMS_BASE}/api/uploads/${uploadId}/blob`;
      const blobRes = await platformFetch(this.id, blobUrl, { headers: rangeHeaders }).catch(() => null);
      if (!blobRes || (!blobRes.ok && blobRes.status !== 206)) return null;

      let contentType = blobRes.headers.get('content-type') || '';
      if (!contentType || contentType === 'application/octet-stream') {
        if (ext === 'pdf') contentType = 'application/pdf';
        else if (ext === 'mp4') contentType = 'video/mp4';
        else if (ext === 'mp3') contentType = 'audio/mpeg';
        else if (ext === 'png') contentType = 'image/png';
        else if (ext === 'jpg' || ext === 'jpeg') contentType = 'image/jpeg';
      }
      return { upstreamRes: blobRes, contentType, filename: fileName };
    };

    // Office docs MUST use /preview first to get LMS's server-converted PDF;
    // MP3/media with allow_download=false also fall back cleanly to /preview!
    let result = null;
    if (isOfficeDoc) {
      result = (await tryPreviewApi()) || (await tryBlobApi());
    } else {
      result = (await tryBlobApi()) || (await tryPreviewApi());
    }

    if (!result) {
      throw new Error(`无法获取「${fileName}」的在线预览流，请尝试打开原页面查看`);
    }
    return result;
  }
}

import * as cheerio from 'cheerio';
import { BasePlatformAdapter, normalizeAssignmentStatus, parseChinaDateTime } from './base.js';
import { platformFetch, AuthExpiredError } from '../services/httpClient.js';
import { sessionStore } from '../services/sessionStore.js';

const AMS_BASE = 'https://ams.nju.edu.cn';
const AMS_ROOT = `${AMS_BASE}/work1`;

function upgradeAmsUrl(href) {
  if (!href) return '';
  const trimmed = String(href).trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/^http:\/\/ams\.nju\.edu\.cn(?::80)?\//i, `${AMS_BASE}/`);
  }
  if (trimmed.startsWith('/work1/')) return `${AMS_BASE}${trimmed}`;
  if (trimmed.startsWith('/')) return `${AMS_BASE}${trimmed}`;
  return `${AMS_ROOT}/${trimmed.replace(/^\.?\//, '')}`;
}

/**
 * Inspects inline <script> blocks on an AMS JSP page to map JS function names
 * (e.g. viewHomework(id), doHomework(id), editHomework(id)) to their target URL templates.
 */
function extractScriptUrlMap($) {
  const map = {};
  $('script').each((_, el) => {
    const code = $(el).html() || '';
    if (!code) return;

    const fnRegex = /function\s+([a-zA-Z0-9_$]+)\s*\(([^)]*)\)\s*\{([\s\S]*?)\}/g;
    let m;
    while ((m = fnRegex.exec(code)) !== null) {
      const fnName = m[1];
      const body = m[3];
      // Look for URL strings like ".../something.htm?homeworkId=" or window.location = "..."
      const urlMatch = body.match(/['"]([^'"]*?\.htm[^'"]*)['"]/i);
      if (urlMatch) {
        map[fnName] = urlMatch[1];
      }
    }
  });
  return map;
}

function resolveActionUrl(fnName, argVal, scriptMap) {
  const tpl = scriptMap[fnName];
  if (!tpl) return null;
  let resolved = tpl;
  if (resolved.endsWith('=')) {
    resolved += encodeURIComponent(argVal);
  } else if (resolved.includes('?')) {
    resolved += `&homeworkId=${encodeURIComponent(argVal)}`;
  } else {
    resolved += `?homeworkId=${encodeURIComponent(argVal)}`;
  }
  return upgradeAmsUrl(resolved);
}

function flattenZTreeCourses(nodes, out = []) {
  if (!Array.isArray(nodes)) return out;
  for (const node of nodes) {
    const click = String(node.click || '');
    const classIdMatch = click.match(/classId=(\d+)/i);
    if (classIdMatch) {
      out.push({
        uid: `ams:${classIdMatch[1]}`,
        platform: 'ams',
        platformName: '作业提交系统 (AMS)',
        courseId: classIdMatch[1],
        name: String(node.name || '').trim() || `课程 #${classIdMatch[1]}`,
        code: '',
        instructors: [],
        url: `${AMS_ROOT}/tc_homework/my_homework_list.htm?classId=${classIdMatch[1]}`
      });
    }
    if (Array.isArray(node.children) && node.children.length) {
      flattenZTreeCourses(node.children, out);
    }
  }
  return out;
}

function rewriteRelativeAmsMedia(html) {
  if (!html) return '';
  return html
    .replace(/(src|href)=(['"])\/work1\//gi, `$1=$2${AMS_ROOT}/`)
    .replace(/http:\/\/ams\.nju\.edu\.cn(?::80)?\//gi, `${AMS_BASE}/`);
}

export class AmsAdapter extends BasePlatformAdapter {
  constructor() {
    super({
      id: 'ams',
      name: '作业提交系统 (AMS)',
      shortName: 'AMS',
      baseUrl: AMS_BASE,
      authType: 'nju-sso',
      authEntryUrl: `${AMS_ROOT}/cas.htm`,
      cookieDomains: ['ams.nju.edu.cn'],
      accentColor: '#0284c7',
      description: '南京大学作业提交系统（按科目自动归集题目、状态与评分，支持在线图文作答与原页面快捷打开）',
      capabilities: {
        listCourses: true,
        listAssignments: true,
        getDetail: true,
        submitFile: false,
        submitText: true,
        submitDraft: false,
        retract: false,
        downloadAttachment: false,
        questionAnswers: true
      }
    });
  }

  isLoggedInUrl(url) {
    try {
      const u = new URL(url);
      return (
        u.hostname === 'ams.nju.edu.cn' &&
        u.pathname.startsWith('/work1/') &&
        !/login/i.test(u.pathname)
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
      const res = await platformFetch(this.id, `${AMS_ROOT}/eclp_user/view_eclp_user.htm`, {
        headers: { Accept: 'text/html' }
      });
      if (!res.ok) return { authenticated: false, user: null };
      const html = await res.text();
      if (/统一身份认证|authserver\.nju\.edu\.cn/i.test(html)) {
        return { authenticated: false, user: null };
      }

      const $ = cheerio.load(html);
      const kv = {};
      $('tr').each((_, tr) => {
        const cells = $(tr).find('th, td');
        if (cells.length >= 2) {
          const label = $(cells[0]).text().replace(/[：:\s]/g, '');
          const valInput = $(cells[1]).find('input[type="text"], input[type="email"]').val();
          const val = (valInput ? String(valInput) : $(cells[1]).text()).trim();
          if (label) kv[label] = val;
        }
      });

      const studentId = kv['学号'] || null;
      const name = kv['姓名'] || null;
      const email = kv['邮箱'] || null;

      if (!studentId && !name && !html.includes('eclp_user')) {
        return { authenticated: false, user: null };
      }

      const user = {
        id: $('input#id').val() || studentId || null,
        name: name || '南大同学',
        studentId,
        email
      };
      sessionStore.setPlatformUser(this.id, user);
      return { authenticated: true, user };
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        return { authenticated: false, user: null };
      }
      throw err;
    }
  }

  async fetchCourses() {
    const res = await platformFetch(this.id, `${AMS_ROOT}/studentHomeworkList.htm`, {
      method: 'POST',
      headers: {
        Accept: 'application/json, text/javascript, */*; q=0.01',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: `${AMS_ROOT}/left_menu.htm`
      }
    });

    if (!res.ok) {
      throw new Error(`AMS 获取科目菜单失败 (HTTP ${res.status})`);
    }
    const text = await res.text();
    let tree = [];
    try {
      tree = JSON.parse(text);
    } catch {
      if (/统一身份认证|authserver/i.test(text)) {
        throw new AuthExpiredError(this.id);
      }
      throw new Error('AMS 科目菜单返回的不是有效 JSON');
    }

    return flattenZTreeCourses(tree);
  }

  async _fetchHomeworkPage(classId = null, currentPage = 1, pageSize = 50) {
    const params = new URLSearchParams();
    params.set('currentPage', String(currentPage));
    params.set('pageSize', String(pageSize));
    if (classId) params.set('classId', String(classId));

    const url = classId
      ? `${AMS_ROOT}/tc_homework/my_homework_list.htm?classId=${encodeURIComponent(classId)}`
      : `${AMS_ROOT}/tc_homework/my_homework_list.htm`;

    const res = await platformFetch(this.id, url, {
      method: 'POST',
      headers: {
        Accept: 'text/html',
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: `${AMS_ROOT}/left_menu.htm`
      },
      body: params.toString()
    });

    if (!res.ok) {
      throw new Error(`AMS 获取作业列表失败 (HTTP ${res.status})`);
    }
    const html = await res.text();
    if (/统一身份认证|authserver\.nju\.edu\.cn/i.test(html)) {
      throw new AuthExpiredError(this.id);
    }
    return html;
  }

  _parseHomeworkListHtml(html, fallbackCourse = null) {
    const $ = cheerio.load(html);
    const scriptMap = extractScriptUrlMap($);

    // Locate the homework table by header text ("作业标题" & "截止时间")
    let hwTable = null;
    $('table').each((_, tbl) => {
      const headerText = $(tbl).find('tr').first().text();
      if (headerText.includes('作业标题') && headerText.includes('截止时间')) {
        hwTable = $(tbl);
        return false;
      }
    });

    if (!hwTable) {
      return { items: [], totalPages: 1 };
    }

    const headers = [];
    hwTable
      .find('tr')
      .first()
      .find('th, td')
      .each((_, cell) => {
        headers.push($(cell).text().trim());
      });

    const idxOf = (keyword, fallbackIdx) => {
      const i = headers.findIndex((h) => h.includes(keyword));
      return i >= 0 ? i : fallbackIdx;
    };

    const titleIdx = idxOf('作业标题', 0);
    const classIdx = idxOf('班级', 1);
    const courseIdx = idxOf('课程', 2);
    const deadlineIdx = idxOf('截止时间', 3);
    const statusIdx = idxOf('作业状态', 4);
    const createdIdx = idxOf('创建时间', 5);
    const actionIdx = idxOf('操作', headers.length - 1);

    const items = [];
    hwTable
      .find('tr')
      .slice(1)
      .each((_, tr) => {
        const cells = $(tr).find('td');
        if (cells.length < 5) return;

        const title = $(cells[titleIdx]).text().trim();
        if (!title) return;

        const className = $(cells[classIdx]).text().trim();
        const courseName = $(cells[courseIdx]).text().trim() || fallbackCourse?.name || className || '未分类课程';
        const deadlineRaw = $(cells[deadlineIdx]).text().trim();
        const rawStatus = $(cells[statusIdx]).text().trim();
        const createdRaw = $(cells[createdIdx]).text().trim();
        const actionCell = $(cells[actionIdx]);

        let homeworkId = null;
        let viewUrl = null;
        let submitPageUrl = null;
        const actions = [];

        actionCell.find('a, button, input[type="button"]').each((__, el) => {
          const label = ($(el).text() || $(el).val() || '').trim();
          const onclick = $(el).attr('onclick') || '';
          const href = $(el).attr('href') || '';

          const fnCall = onclick.match(/([a-zA-Z0-9_$]+)\s*\(\s*['"]?(\d+)['"]?/);
          if (fnCall) {
            const [, fnName, idArg] = fnCall;
            if (!homeworkId) homeworkId = idArg;
            const resolved = resolveActionUrl(fnName, idArg, scriptMap);
            actions.push({ label, fnName, url: resolved });

            if (/view/i.test(fnName) || label.includes('查看')) {
              viewUrl = resolved || `${AMS_ROOT}/tc_questions/view_homework.htm?homeworkId=${idArg}`;
            } else {
              submitPageUrl = resolved || submitPageUrl;
            }
          } else if (href && !/^javascript:/i.test(href)) {
            const fullHref = upgradeAmsUrl(href);
            const idMatch = fullHref.match(/homeworkId=(\d+)/i);
            if (idMatch && !homeworkId) homeworkId = idMatch[1];
            actions.push({ label, url: fullHref });
            if (label.includes('查看')) viewUrl = fullHref;
            else submitPageUrl = fullHref;
          }
        });

        if (!homeworkId) return;

        const deadline = parseChinaDateTime(deadlineRaw);
        const createdAt = parseChinaDateTime(createdRaw);
        const isGraded = /批改|评分/.test(rawStatus);
        const isSubmitted = isGraded || /已提交/.test(rawStatus);
        const deadlineMs = deadline ? Date.parse(deadline) : NaN;
        const pastDeadline = !Number.isNaN(deadlineMs) && deadlineMs < Date.now();
        const isClosed = pastDeadline && !submitPageUrl;

        const status = isGraded
          ? 'graded'
          : isSubmitted
            ? 'submitted'
            : normalizeAssignmentStatus({
                submitted: false,
                score: null,
                isClosed,
                deadline,
                canMakeUp: Boolean(submitPageUrl)
              });

        items.push({
          uid: `${this.id}:${homeworkId}`,
          platform: this.id,
          platformName: this.name,
          platformShortName: this.shortName,
          accentColor: this.accentColor,
          itemType: 'homework',
          itemTypeLabel: '作业',
          assignmentId: String(homeworkId),
          courseId: fallbackCourse?.courseId || className || courseName,
          courseName,
          className,
          title,
          deadline,
          createdAt,
          status,
          rawStatus: rawStatus || '未知',
          submitted: isSubmitted,
          submitCount: isSubmitted ? 1 : 0,
          score: null,
          isClosed,
          canSubmit: Boolean(submitPageUrl) || (!isSubmitted && !pastDeadline),
          canRetract: false,
          url: viewUrl || `${AMS_ROOT}/tc_questions/view_homework.htm?homeworkId=${homeworkId}`,
          meta: {
            className,
            submitPageUrl,
            actions
          }
        });
      });

    // Detect total pages from pagination controls if present
    let totalPages = 1;
    const pageText = $.text();
    const totalPageMatch = pageText.match(/共\s*(\d+)\s*页/);
    if (totalPageMatch) {
      totalPages = Math.max(1, Number(totalPageMatch[1]));
    }

    return { items, totalPages };
  }

  async fetchAllAssignments() {
    const courses = await this.fetchCourses();
    const assignmentMap = new Map();

    // Fetch per-course lists so every assignment is accurately associated with its left-tree classId
    if (courses.length > 0) {
      for (const course of courses) {
        let page = 1;
        while (page <= 10) {
          const html = await this._fetchHomeworkPage(course.courseId, page, 50);
          const { items, totalPages } = this._parseHomeworkListHtml(html, course);
          for (const item of items) {
            assignmentMap.set(item.uid, item);
          }
          if (page >= totalPages || items.length === 0) break;
          page++;
        }
      }
    }

    // Fallback: also check global my_homework_list.htm in case there are assignments not under a subject node
    if (assignmentMap.size === 0) {
      let page = 1;
      while (page <= 10) {
        const html = await this._fetchHomeworkPage(null, page, 50);
        const { items, totalPages } = this._parseHomeworkListHtml(html, null);
        for (const item of items) {
          assignmentMap.set(item.uid, item);
        }
        if (page >= totalPages || items.length === 0) break;
        page++;
      }
    }

    return {
      courses,
      assignments: Array.from(assignmentMap.values())
    };
  }

  async _parseEditableForm(submitPageUrl) {
    if (!submitPageUrl) return null;
    try {
      const res = await platformFetch(this.id, submitPageUrl, {
        headers: { Accept: 'text/html' }
      });
      if (!res.ok) return null;
      const html = await res.text();
      const $ = cheerio.load(html);
      const form = $('form').first();
      if (!form.length) return null;

      const actionAttr = form.attr('action') || submitPageUrl;
      const actionUrl = upgradeAmsUrl(new URL(actionAttr, submitPageUrl).toString());
      const method = (form.attr('method') || 'POST').toUpperCase();
      const enctype = form.attr('enctype') || 'application/x-www-form-urlencoded';

      const hiddenFields = {};
      form.find('input[type="hidden"]').each((_, el) => {
        const name = $(el).attr('name');
        if (name) hiddenFields[name] = $(el).val() ?? '';
      });

      const answerFields = [];
      form.find('textarea, input[type="text"]').each((idx, el) => {
        const name = $(el).attr('name');
        if (!name) return;
        answerFields.push({
          index: idx,
          name,
          id: $(el).attr('id') || '',
          initialValue: $(el).val() ?? $(el).text() ?? ''
        });
      });

      return {
        submitPageUrl,
        actionUrl,
        method,
        enctype,
        hiddenFields,
        answerFields
      };
    } catch {
      return null;
    }
  }

  async fetchAssignmentDetail(assignmentId, meta = {}) {
    const viewUrl = `${AMS_ROOT}/tc_questions/view_homework.htm?homeworkId=${encodeURIComponent(assignmentId)}`;
    const res = await platformFetch(this.id, viewUrl, {
      headers: { Accept: 'text/html', Referer: `${AMS_ROOT}/tc_homework/my_homework_list.htm` }
    });
    if (!res.ok) {
      throw new Error(`AMS 获取作业详情失败 (HTTP ${res.status})`);
    }
    const html = await res.text();
    if (/统一身份认证|authserver\.nju\.edu\.cn/i.test(html)) {
      throw new AuthExpiredError(this.id);
    }

    const $ = cheerio.load(html);

    // Total score banner
    const scoreText = $('.score').first().text().trim();
    const scoreNumMatch = scoreText.match(/分数[：:]\s*([0-9]+(?:\.[0-9]+)?)/);
    const score = scoreNumMatch ? scoreNumMatch[1] : null;

    // Parse per-question blocks
    const questions = [];
    $('.formBox table.c3.w, .formBox table').each((idx, tbl) => {
      const rows = $(tbl).find('tr');
      if (rows.length < 2) return;

      let number = '';
      let stemHtml = '';
      let answerHtml = '';
      let questionStatus = '';
      let hasCircuitDiagram = false;

      rows.each((_, tr) => {
        const cells = $(tr).find('th, td');
        if (cells.length < 2) return;
        const label = $(cells[0]).text().replace(/[：:\s]/g, '');
        const valueCell = $(cells[1]);

        if (label.includes('题号')) {
          number = valueCell.text().trim();
        } else if (label.includes('题目')) {
          if (valueCell.find('canvas[data-circuitcode]').length > 0) {
            hasCircuitDiagram = true;
          }
          stemHtml = rewriteRelativeAmsMedia(valueCell.html() || '');
        } else if (label.includes('答案')) {
          if (valueCell.find('canvas[data-circuitcode]').length > 0) {
            hasCircuitDiagram = true;
          }
          answerHtml = rewriteRelativeAmsMedia(valueCell.html() || '');
        } else if (label.includes('状态') || label.includes('评价')) {
          questionStatus = valueCell.text().trim();
        }
      });

      if (number || stemHtml) {
        questions.push({
          index: idx,
          number: number || `第 ${idx + 1} 题`,
          stemHtml,
          answerHtml,
          status: questionStatus || '未知',
          hasCircuitDiagram
        });
      }
    });

    // If an active submit/edit page URL was discovered on the homework list, parse its form dynamically
    const formMeta = meta.submitPageUrl ? await this._parseEditableForm(meta.submitPageUrl) : null;

    const status = score
      ? 'graded'
      : meta.status || (questions.some((q) => q.answerHtml.trim()) ? 'submitted' : 'pending');

    return {
      uid: `${this.id}:${assignmentId}`,
      platform: this.id,
      platformName: this.name,
      platformShortName: this.shortName,
      accentColor: this.accentColor,
      assignmentId: String(assignmentId),
      courseId: meta.courseId || '',
      courseName: meta.courseName || '',
      title: meta.title || `AMS 作业 #${assignmentId}`,
      deadline: meta.deadline || null,
      createdAt: meta.createdAt || null,
      status,
      score,
      scoreBanner: scoreText || '',
      isClosed: !formMeta && Boolean(meta.isClosed),
      canSubmit: Boolean(formMeta),
      allowRetract: false,
      submissionMode: 'question_answers',
      descriptionHtml: '',
      questions,
      formMeta,
      attachments: [],
      submissions: [],
      url: meta.submitPageUrl || viewUrl,
      openPortalUrl: `${AMS_ROOT}/cas.htm`
    };
  }

  async submitAssignment(assignmentId, payload = {}) {
    const { formMeta, answers = {} } = payload;
    if (!formMeta?.actionUrl) {
      throw new Error(
        '该 AMS 作业当前处于只读/已截止状态，或尚未开放提交入口；如需使用电路绘图器，请点击“在原页面打开”。'
      );
    }

    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(formMeta.hiddenFields || {})) {
      params.set(k, String(v ?? ''));
    }
    for (const [fieldName, htmlVal] of Object.entries(answers)) {
      params.set(fieldName, String(htmlVal ?? ''));
    }

    const res = await platformFetch(this.id, formMeta.actionUrl, {
      method: formMeta.method || 'POST',
      headers: {
        Accept: 'text/html,application/json,*/*',
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: formMeta.submitPageUrl || `${AMS_ROOT}/tc_homework/my_homework_list.htm`
      },
      body: params.toString()
    });

    if (!res.ok) {
      throw new Error(`AMS 提交失败 (HTTP ${res.status})`);
    }

    return {
      success: true,
      assignmentId: String(assignmentId)
    };
  }
}

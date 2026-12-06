import * as cheerio from 'cheerio';
import { BasePlatformAdapter, parseChinaDateTime } from './base.js';
import { platformFetch, AuthExpiredError } from '../services/httpClient.js';
import { sessionStore } from '../services/sessionStore.js';

const CHAOXING_BASE = 'https://i.chaoxing.com';
const CHAOXING_LOGIN =
  'https://passport2.chaoxing.com/login?fid=&newversion=true&refer=https%3A%2F%2Fi.chaoxing.com';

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
 * Parses Chaoxing relative countdown text (e.g. "剩余106小时27分钟", "剩余2天5小时", "剩余35分钟")
 * or explicit date strings ("2026-12-10 23:59") into an ISO timestamp.
 */
function parseChaoxingDeadline(raw) {
  if (!raw) return null;
  const text = String(raw).replace(/\s+/g, ' ').trim();
  if (!text) return null;

  // Explicit datetime first
  const dtMatch = text.match(/(\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s+\d{1,2}:\d{1,2}(?::\d{1,2})?)?)/);
  if (dtMatch) {
    return parseChinaDateTime(dtMatch[1]);
  }

  // Relative remaining time: "剩余X天Y小时Z分钟"
  if (text.includes('剩余')) {
    const days = Number(text.match(/(\d+)\s*天/)?.[1] || 0);
    const hours = Number(text.match(/(\d+)\s*小时/)?.[1] || 0);
    const mins = Number(text.match(/(\d+)\s*分/)?.[1] || 0);
    const totalMs = ((days * 24 + hours) * 60 + mins) * 60 * 1000;
    if (totalMs > 0) {
      return new Date(Date.now() + totalMs).toISOString();
    }
  }

  return null;
}

function normalizeChaoxingStatus(rawStatus, deadline) {
  const s = String(rawStatus || '').trim();
  if (/已完成|已批阅/.test(s)) return 'graded';
  if (/待批阅|已提交|已交/.test(s)) return 'submitted';
  if (/已过期|已截止|已结束/.test(s)) return 'overdue';
  if (/未交|未提交|未完成|待完成|待考|进行中|已退回|重做/.test(s)) return 'pending';
  if (deadline && Date.parse(deadline) < Date.now()) return 'overdue';
  return 'pending';
}

function makeAbsoluteChaoxingUrl(href, baseOrigin = 'https://mooc1.chaoxing.com') {
  if (!href) return '';
  const trimmed = String(href).trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('/')) return `${baseOrigin}${trimmed}`;
  return `${baseOrigin}/${trimmed}`;
}

export class ChaoxingAdapter extends BasePlatformAdapter {
  constructor() {
    super({
      id: 'chaoxing',
      name: '学习通 (超星)',
      shortName: '学习通',
      baseUrl: CHAOXING_BASE,
      authType: 'independent',
      authEntryUrl: CHAOXING_LOGIN,
      cookieDomains: ['chaoxing.com'],
      accentColor: '#059669',
      description: '超星学习通独立账号接入（涵盖全部课程作业与考试，支持页面内扫码登录、客观/填空/简答提交与原页面快捷打开）',
      qrConfig: {
        imgSelector: '#quickCode',
        hint: '请使用「学习通 APP」扫描下方二维码登录…'
      },
      capabilities: {
        listCourses: true,
        listAssignments: true,
        listCourseware: true,
        getDetail: true,
        submitFile: false,
        submitText: true,
        submitDraft: true,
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
        (u.hostname === 'i.chaoxing.com' || u.hostname.endsWith('.chaoxing.com')) &&
        !u.hostname.includes('passport2') &&
        !/\/login/i.test(u.pathname)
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
      const res = await platformFetch(this.id, `${CHAOXING_BASE}/base`, {
        headers: { Accept: 'text/html' }
      });
      if (!res.ok) return { authenticated: false, user: null };
      const html = await res.text();
      if (/passport2\.chaoxing\.com|用户登录/.test(html) && !html.includes('个人空间')) {
        return { authenticated: false, user: null };
      }

      const $ = cheerio.load(html);
      const name =
        $('.header .user h3').first().text().trim() ||
        $('.con-left .user-block p.user-name').first().text().trim() ||
        '学习通用户';
      const school = $('#siteName').first().text().trim() || null;
      const avatarSrc = $('img.icon-head').first().attr('src') || '';
      const uidMatch = avatarSrc.match(/\/p\/(\d+)_/);

      const user = {
        id: uidMatch ? uidMatch[1] : null,
        name,
        studentId: school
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
    const courses = [];
    const seen = new Set();

    // Primary: v1 courselistdata HTML fragment
    const params = new URLSearchParams({
      courseType: '1',
      courseFolderId: '0',
      baseEducation: '0',
      superstarClass: '',
      courseFolderSize: '0'
    });

    const v1Res = await platformFetch(
      this.id,
      'https://mooc1-1.chaoxing.com/mooc-ans/visit/courselistdata',
      {
        method: 'POST',
        headers: {
          Accept: 'text/html, */*; q=0.01',
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          Referer: 'https://mooc1-1.chaoxing.com/visit/interaction'
        },
        body: params.toString()
      }
    ).catch(() => null);

    if (v1Res && v1Res.ok) {
      const html = await v1Res.text();
      if (/passport2\.chaoxing\.com|用户登录/.test(html)) {
        throw new AuthExpiredError(this.id);
      }
      const $ = cheerio.load(html);
      $('ul#courseList > li.course, li.course.clearfix').each((_, li) => {
        const el = $(li);
        const courseId = el.attr('courseid') || el.attr('courseId') || el.find('input.courseId').val();
        const clazzId = el.attr('clazzid') || el.attr('clazzId') || el.find('input.clazzId').val();
        const cpi = el.attr('personid') || el.attr('personId') || el.find('input.curPersonId').val() || '';
        const linkEl = el.find('a.color1').first();
        const name =
          linkEl.find('span.course-name').attr('title')?.trim() ||
          linkEl.find('span.course-name').text().trim() ||
          linkEl.text().trim();
        const teacher = el.find('.course-info p.line2').first().text().trim();
        const href = linkEl.attr('href') || '';

        if (!courseId || !clazzId) return;
        const key = `${courseId}_${clazzId}`;
        if (seen.has(key)) return;
        seen.add(key);

        courses.push({
          uid: `${this.id}:${courseId}_${clazzId}`,
          platform: this.id,
          platformName: this.name,
          courseId: String(courseId),
          clazzId: String(clazzId),
          cpi: String(cpi),
          name: name || `学习通课程 #${courseId}`,
          code: '',
          instructors: teacher ? [teacher] : [],
          url: href
            ? makeAbsoluteChaoxingUrl(href, 'https://mooc1-1.chaoxing.com')
            : `https://mooc1-1.chaoxing.com/mooc-ans/visit/stucoursemiddle?courseid=${courseId}&clazzid=${clazzId}&vc=1&cpi=${cpi}&ismooc2=1&v=2`
        });
      });
    }

    // Fallback: v2 mooc2-ans course list if v1 returned empty
    if (courses.length === 0) {
      const v2Res = await platformFetch(
        this.id,
        'https://mooc2-ans.chaoxing.com/mooc2-ans/visit/courses/list?v=1665564455128&rss=1&start=0&size=100&catalogId=0&searchname=',
        { headers: { Accept: 'text/html' } }
      ).catch(() => null);

      if (v2Res && v2Res.ok) {
        const html = await v2Res.text();
        const $ = cheerio.load(html);
        $('.course.learnCourse, #stuNormalCourseListDiv > div.course, #stuTopCourseListDiv > div.course').each((_, div) => {
          const el = $(div);
          const courseId = el.find('input.courseId').val() || (el.attr('id') || '').replace(/^c_/, '');
          const clazzId = el.find('input.clazzId').val();
          const cpi = el.find('input.curPersonId').val() || '';
          const linkEl = el.find('a.color1').first();
          const name =
            linkEl.find('span.course-name').attr('title')?.trim() ||
            linkEl.find('span.course-name').text().trim() ||
            linkEl.text().trim();
          const teacher = el.find('.course-info p.line2').first().text().trim();
          const href = linkEl.attr('href') || '';

          if (!courseId || !clazzId) return;
          const key = `${courseId}_${clazzId}`;
          if (seen.has(key)) return;
          seen.add(key);

          courses.push({
            uid: `${this.id}:${courseId}_${clazzId}`,
            platform: this.id,
            platformName: this.name,
            courseId: String(courseId),
            clazzId: String(clazzId),
            cpi: String(cpi),
            name: name || `学习通课程 #${courseId}`,
            code: '',
            instructors: teacher ? [teacher] : [],
            url: href
              ? makeAbsoluteChaoxingUrl(href, 'https://mooc1.chaoxing.com')
              : `https://mooc1.chaoxing.com/visit/stucoursemiddle?courseid=${courseId}&clazzid=${clazzId}&vc=1&cpi=${cpi}&ismooc2=1&v=2`
          });
        });
      }
    }

    return courses;
  }

  async _fetchCourseTokens(course) {
    const res = await platformFetch(this.id, course.url, {
      headers: {
        Accept: 'text/html',
        Referer: 'https://mooc1-1.chaoxing.com/visit/interaction'
      }
    });
    if (!res.ok) return null;
    const html = await res.text();
    const $ = cheerio.load(html);

    const val = (sel) => ($(sel).val() ? String($(sel).val()).trim() : '');

    return {
      courseId: val('#courseid') || course.courseId,
      clazzId: val('#clazzid') || course.clazzId,
      cpi: val('#cpi') || course.cpi,
      userId: val('#userId'),
      enc: val('#enc'),
      enc2: val('#enc2'),
      openc: val('#openc'),
      workEnc: val('#workEnc'),
      examEnc: val('#examEnc'),
      t: val('#t') || String(Date.now()),
      coursePageUrl: res.finalUrl || course.url
    };
  }

  async _fetchCourseWorks(course, tokens) {
    if (!tokens?.workEnc) return [];
    const items = [];
    const seenIds = new Set();

    let pageNum = 1;
    let maxPages = 1;

    while (pageNum <= maxPages && pageNum <= 10) {
      const url = `https://mooc1.chaoxing.com/mooc-ans/mooc2/work/list?courseId=${encodeURIComponent(tokens.courseId)}&classId=${encodeURIComponent(tokens.clazzId)}&cpi=${encodeURIComponent(tokens.cpi)}&ut=s&enc=${encodeURIComponent(tokens.workEnc)}&status=0&pageNum=${pageNum}&topicId=0`;
      const res = await platformFetch(this.id, url, {
        headers: {
          Accept: 'text/html',
          Referer: tokens.coursePageUrl
        }
      });
      if (!res.ok) break;
      const html = await res.text();
      const $ = cheerio.load(html);

      if (pageNum === 1) {
        $('#page ul li').each((_, li) => {
          const n = Number($(li).text().trim());
          if (!Number.isNaN(n) && n > maxPages) maxPages = n;
        });
      }

      const listEls = $('.bottomList ul li');
      if (listEls.length === 0) break;

      listEls.each((_, li) => {
        const el = $(li);
        const taskUrlRaw = el.attr('data') || '';
        const title = el.find('p.overHidden2').first().text().trim();
        if (!title) return;

        const rawStatus = el.find('p.status').first().text().trim();
        const timeText = el.find('div.time').first().text().trim();

        const taskUrl = makeAbsoluteChaoxingUrl(taskUrlRaw, 'https://mooc1.chaoxing.com');
        let workId = '';
        let answerId = '0';
        try {
          const u = new URL(taskUrl);
          workId = u.searchParams.get('workId') || '';
          answerId = u.searchParams.get('answerId') || '0';
        } catch {
          workId = `${tokens.courseId}_${items.length}`;
        }

        const assignmentId = `work-${tokens.courseId}-${workId}`;
        if (seenIds.has(assignmentId)) return;
        seenIds.add(assignmentId);

        const deadline = parseChaoxingDeadline(timeText);
        const status = normalizeChaoxingStatus(rawStatus, deadline);
        const submitted = status === 'submitted' || status === 'graded';

        items.push({
          uid: `${this.id}:${assignmentId}`,
          platform: this.id,
          platformName: this.name,
          platformShortName: this.shortName,
          accentColor: this.accentColor,
          itemType: 'homework',
          itemTypeLabel: '作业',
          assignmentId,
          courseId: tokens.courseId,
          courseName: course.name,
          title,
          deadline,
          createdAt: null,
          status,
          rawStatus: rawStatus || '未知',
          submitted,
          submitCount: submitted ? 1 : 0,
          score: null,
          isClosed: status === 'overdue',
          canSubmit: status === 'pending',
          canRetract: false,
          url: taskUrl || tokens.coursePageUrl,
          meta: {
            itemType: 'homework',
            workId,
            answerId,
            clazzId: tokens.clazzId,
            cpi: tokens.cpi,
            taskUrl,
            timeText,
            coursePageUrl: tokens.coursePageUrl
          }
        });
      });

      pageNum++;
    }

    return items;
  }

  async _fetchCourseExams(course, tokens) {
    if (!tokens?.examEnc) return [];
    const url = `https://mooc1.chaoxing.com/exam-ans/mooc2/exam/exam-list?courseid=${encodeURIComponent(tokens.courseId)}&clazzid=${encodeURIComponent(tokens.clazzId)}&cpi=${encodeURIComponent(tokens.cpi)}&ut=s&t=${encodeURIComponent(tokens.t)}&userId=${encodeURIComponent(tokens.userId)}&enc2=${encodeURIComponent(tokens.enc2)}&stuenc=${encodeURIComponent(tokens.enc)}&enc=${encodeURIComponent(tokens.examEnc)}&openc=${encodeURIComponent(tokens.openc)}`;

    const res = await platformFetch(this.id, url, {
      headers: {
        Accept: 'text/html',
        Referer: tokens.coursePageUrl
      }
    }).catch(() => null);

    if (!res || !res.ok) return [];
    const html = await res.text();
    const $ = cheerio.load(html);

    const items = [];
    const seen = new Set();

    $('.bottomList ul li').each((idx, li) => {
      const el = $(li);
      const title = el.find('p.overHidden2').first().text().trim();
      if (!title) return;

      const rawStatus = el.find('p.status').first().text().trim();
      const timeText = el.find('div.time').first().text().trim();
      const tipText = el.find('.span_tip span').first().text().trim();
      const clickDiv = el.find('div[onclick]').first();
      const onclick = clickDiv.attr('onclick') || '';

      let examId = '';
      let examAnswerId = '0';
      let viewUrl = tokens.coursePageUrl;

      const viewMatch = onclick.match(/viewExamAnswer\s*\(\s*['"]?(\d+)['"]?\s*,\s*['"]?(\d+)['"]?/);
      const lookMatch = onclick.match(/lookUpPaper\s*\(\s*['"]?(\d+)['"]?/);
      if (viewMatch) {
        examId = viewMatch[1];
        examAnswerId = viewMatch[2];
        if (examAnswerId && examAnswerId !== '0') {
          viewUrl = `https://mooc1.chaoxing.com/exam-ans/exam/test/look?courseId=${encodeURIComponent(tokens.courseId)}&classId=${encodeURIComponent(tokens.clazzId)}&examId=${encodeURIComponent(examId)}&examAnswerId=${encodeURIComponent(examAnswerId)}&cpi=${encodeURIComponent(tokens.cpi)}`;
        }
      } else if (lookMatch) {
        examId = lookMatch[1];
      } else {
        examId = `${tokens.courseId}_${idx}`;
      }

      const assignmentId = `exam-${tokens.courseId}-${examId}`;
      if (seen.has(assignmentId)) return;
      seen.add(assignmentId);

      const deadline = parseChaoxingDeadline(timeText);
      const status = normalizeChaoxingStatus(rawStatus, deadline);
      const submitted = status === 'submitted' || status === 'graded';

      items.push({
        uid: `${this.id}:${assignmentId}`,
        platform: this.id,
        platformName: this.name,
        platformShortName: this.shortName,
        accentColor: this.accentColor,
        itemType: 'exam',
        itemTypeLabel: '测试',
        assignmentId,
        courseId: tokens.courseId,
        courseName: course.name,
        title,
        deadline,
        createdAt: null,
        status,
        rawStatus: rawStatus || '未知',
        submitted,
        submitCount: submitted ? 1 : 0,
        score: null,
        isClosed: status === 'overdue',
        canSubmit: status === 'pending',
        canRetract: false,
        url: viewUrl,
        meta: {
          itemType: 'exam',
          examId,
          examAnswerId,
          clazzId: tokens.clazzId,
          cpi: tokens.cpi,
          tipText,
          timeText,
          viewUrl,
          coursePageUrl: tokens.coursePageUrl
        }
      });
    });

    return items;
  }

  async fetchAllAssignments() {
    const courses = await this.fetchCourses();

    const perCourseResults = await runWithConcurrency(courses, 4, async (course) => {
      try {
        const tokens = await this._fetchCourseTokens(course);
        if (!tokens) return [];
        const [works, exams] = await Promise.all([
          this._fetchCourseWorks(course, tokens).catch(() => []),
          this._fetchCourseExams(course, tokens).catch(() => [])
        ]);
        return [...works, ...exams];
      } catch {
        return [];
      }
    });

    const assignmentMap = new Map();
    for (const batch of perCourseResults) {
      for (const item of batch) {
        assignmentMap.set(item.uid, item);
      }
    }

    return {
      courses,
      assignments: Array.from(assignmentMap.values())
    };
  }

  async _fetchCourseChaptersAndMaterials(course, tokens) {
    const items = [];

    // 1. 章节 (studentcourse)
    const chapUrl = `https://mooc2-ans.chaoxing.com/mooc2-ans/mycourse/studentcourse?courseid=${encodeURIComponent(tokens.courseId)}&clazzid=${encodeURIComponent(tokens.clazzId)}&cpi=${encodeURIComponent(tokens.cpi)}&ut=s&t=${Date.now()}`;
    const chapRes = await platformFetch(this.id, chapUrl, {
      headers: { Accept: 'text/html', Referer: tokens.coursePageUrl }
    }).catch(() => null);

    if (chapRes && chapRes.ok) {
      const html = await chapRes.text();
      const encMatch = html.match(/var\s+enc\s*=\s*['"]([0-9a-fA-F]+)['"]/);
      const studyEnc = encMatch ? encMatch[1] : tokens.enc || '';
      const $ = cheerio.load(html);

      let unitIdx = 0;
      $('.chapter_unit').each((_, unitEl) => {
        const unit = $(unitEl);
        const unitTitle =
          unit.find('.catalog_title').first().text().replace(/\s+/g, ' ').trim() ||
          `第 ${unitIdx + 1} 章`;

        let secIdx = 0;
        unit.find('.chapter_item[onclick*="toOld"]').each((__, itemEl) => {
          const el = $(itemEl);
          const onclick = el.attr('onclick') || '';
          const m = onclick.match(/toOld\s*\(\s*['"]?(\d+)['"]?\s*,\s*['"]?(\d+)['"]?\s*,\s*['"]?(\d+)['"]?\s*(?:,\s*['"]?(\d+)['"]?)?/);
          if (!m) return;
          const [, cid, knowledgeId, clid, hidetype = '0'] = m;

          const statusEl = el.find('.catalog_points_yi, .catalog_points_sa, .catalog_task, .bntHoverTips, .icon_Completed').first();
          let statusText = '';
          const rawText = el.text().replace(/\s+/g, ' ').trim();
          const statusMatch = rawText.match(/(已完成|已关闭|\d+个待完成任务点|未开放|待完成)/);
          if (statusMatch) statusText = statusMatch[1];
          else if (statusEl.length) statusText = statusEl.text().replace(/\s+/g, ' ').trim();

          const numText = el.find('.catalog_sbar, .chapter_index').first().text().replace(/\s+/g, ' ').trim();
          const nameElText = el.find('.catalog_name, .clicktitle').first().text().replace(/\s+/g, ' ').trim();
          let title = nameElText
            ? numText && !nameElText.startsWith(numText)
              ? `${numText} ${nameElText}`
              : nameElText
            : rawText.replace(/(已完成|已关闭|\d+个待完成任务点|未开放|待完成)/g, '').trim();

          if (!title) title = `章节 #${knowledgeId}`;

          const studyUrl = `https://mooc1.chaoxing.com/mycourse/studentstudy?chapterId=${encodeURIComponent(knowledgeId)}&courseId=${encodeURIComponent(cid)}&clazzid=${encodeURIComponent(clid)}&cpi=${encodeURIComponent(tokens.cpi)}&enc=${encodeURIComponent(studyEnc)}&mooc2=1&hidetype=${encodeURIComponent(hidetype)}&fanyaVersion=0`;

          items.push({
            uid: `${this.id}:chap:${cid}:${knowledgeId}`,
            platform: this.id,
            platformName: this.name,
            platformShortName: this.shortName,
            accentColor: this.accentColor,
            courseId: tokens.courseId,
            courseName: course.name,
            sectionName: unitTitle,
            sectionOrder: unitIdx,
            itemOrder: secIdx++,
            category: 'chapter',
            categoryLabel: '章节',
            title,
            statusText,
            createdAt: null,
            url: studyUrl,
            files: []
          });
        });

        unitIdx++;
      });
    }

    // 2. 资料 (stu-datalist)
    const dataUrl = `https://mooc2-ans.chaoxing.com/mooc2-ans/coursedata/stu-datalist?courseid=${encodeURIComponent(tokens.courseId)}&clazzid=${encodeURIComponent(tokens.clazzId)}&cpi=${encodeURIComponent(tokens.cpi)}&ut=s&enc=${encodeURIComponent(tokens.enc)}&openc=${encodeURIComponent(tokens.openc)}`;
    const dataRes = await platformFetch(this.id, dataUrl, {
      headers: { Accept: 'text/html', Referer: tokens.coursePageUrl }
    }).catch(() => null);

    if (dataRes && dataRes.ok) {
      const html = await dataRes.text();
      const $ = cheerio.load(html);
      let dIdx = 0;

      $('ul.dataBody_td').each((_, el) => {
        const u = $(el);
        const dataId = u.attr('dataid') || u.attr('id') || String(dIdx);
        const itemType = u.attr('type') || '';
        const isFolder = itemType === 'afolder';
        const rawText = u.text().replace(/\s+/g, ' ').trim();
        const fileName =
          u.find('.dataBody_file a, .fileName, .dataBody_file').first().text().replace(/\s+/g, ' ').trim() ||
          rawText.split(/\s+(?:下载|保存到云盘|-)\s+/)[0]?.trim();

        if (!fileName || fileName.length < 2) return;

        const targetUrl = isFolder
          ? `${dataUrl}&dataId=${encodeURIComponent(dataId)}`
          : dataUrl;

        items.push({
          uid: `${this.id}:data:${tokens.courseId}:${dataId}`,
          platform: this.id,
          platformName: this.name,
          platformShortName: this.shortName,
          accentColor: this.accentColor,
          courseId: tokens.courseId,
          courseName: course.name,
          sectionName: '课程资料',
          sectionOrder: -1,
          itemOrder: dIdx++,
          category: isFolder ? 'folder' : 'material',
          categoryLabel: isFolder ? '资料夹' : '资料',
          title: fileName,
          statusText: '',
          createdAt: null,
          url: targetUrl,
          files: []
        });
      });
    }

    return items;
  }

  async fetchAllCourseware() {
    const courses = await this.fetchCourses();
    const perCourse = await runWithConcurrency(courses, 4, async (course) => {
      try {
        const tokens = await this._fetchCourseTokens(course);
        if (!tokens) return [];
        return await this._fetchCourseChaptersAndMaterials(course, tokens);
      } catch {
        return [];
      }
    });

    return {
      courses,
      items: perCourse.flat()
    };
  }

  /**
   * Fetches full chapter content (all card tabs, rich HTML text, embedded media, and task points)
   * so Chaoxing chapters can be read & inspected directly inside our built-in preview reader.
   */
  async fetchChapterContent({ courseId, clazzId, chapterId, cpi, studyUrl = '' }) {
    if (!courseId || !clazzId || !chapterId) {
      throw new Error('缺少章节必要参数 (courseId / clazzId / chapterId)');
    }

    // 1. Discover card tabs for this chapter via studentstudyAjax
    const ajaxParams = new URLSearchParams({
      courseId: String(courseId),
      clazzid: String(clazzId),
      chapterId: String(chapterId),
      cpi: String(cpi || ''),
      verificationcode: '',
      mooc2: '1',
      microTopicId: '0',
      editorPreview: '0'
    });

    const ajaxRes = await platformFetch(
      this.id,
      'https://mooc1.chaoxing.com/mycourse/studentstudyAjax',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'text/html',
          Referer: studyUrl || CHAOXING_BASE
        },
        body: ajaxParams.toString()
      }
    ).catch(() => null);

    const tabs = [];
    if (ajaxRes && ajaxRes.ok) {
      const ajaxHtml = await ajaxRes.text();
      const $a = cheerio.load(ajaxHtml);
      $a('.prev_ul li[id^="dct"], span[id^="dct"]').each((idx, el) => {
        const title = ($a(el).attr('title') || $a(el).text() || '').replace(/\s+/g, ' ').trim();
        tabs.push({ index: idx, title: title || `标签 ${idx + 1}` });
      });
    }
    if (tabs.length === 0) {
      tabs.push({ index: 0, title: '章节内容' });
    }

    // 2. Fetch each card's HTML & mArg attachments/task points
    const cards = [];
    let totalTaskPoints = 0;
    let completedTaskPoints = 0;

    for (const tab of tabs) {
      const cardUrl = `https://mooc1.chaoxing.com/knowledge/cards?clazzid=${encodeURIComponent(clazzId)}&courseid=${encodeURIComponent(courseId)}&knowledgeid=${encodeURIComponent(chapterId)}&num=${tab.index}&ut=s&cpi=${encodeURIComponent(cpi || '')}&v=20160407-3&mooc2=1`;
      const cardRes = await platformFetch(this.id, cardUrl, {
        headers: { Accept: 'text/html', Referer: studyUrl || CHAOXING_BASE }
      }).catch(() => null);
      if (!cardRes || !cardRes.ok) continue;

      const cardHtml = await cardRes.text();
      const $c = cheerio.load(cardHtml);

      let mArg = null;
      const mArgMatch = cardHtml.match(/mArg\s*=\s*(\{[\s\S]*?\});\s*\r?\n/);
      if (mArgMatch) {
        try {
          mArg = JSON.parse(mArgMatch[1]);
        } catch {
          mArg = null;
        }
      }

      // Extract clean readable HTML from .ans-cc (remove raw attachment iframes since we render them cleanly)
      const ansCc = $c('.ans-cc').first().clone();
      ansCc.find('iframe, script, style').remove();
      ansCc.find('img').each((_, img) => {
        const src = $c(img).attr('src') || $c(img).attr('data-original') || '';
        if (src && src.startsWith('/')) {
          $c(img).attr('src', `https://mooc1.chaoxing.com${src}`);
        } else if (src && src.startsWith('//')) {
          $c(img).attr('src', `https:${src}`);
        }
      });
      const textHtml = (ansCc.html() || '').trim();
      const plainTextLen = ansCc.text().replace(/\s+/g, '').length;

      const defaults = mArg?.defaults || {};
      const rawAtts = Array.isArray(mArg?.attachments) ? mArg.attachments : [];

      const attachments = rawAtts.map((att, attIdx) => {
        const prop = att.property || {};
        const isTaskPoint = Boolean(att.job || att.jobid);
        const isPassed = Boolean(att.isPassed);
        if (isTaskPoint) {
          totalTaskPoints += 1;
          if (isPassed) completedTaskPoints += 1;
        }

        const rawType = String(att.type || prop.module || '').toLowerCase();
        let kind = 'other';
        let kindLabel = '资源';
        if (rawType.includes('video')) {
          kind = 'video';
          kindLabel = '视频';
        } else if (rawType.includes('doc') || rawType.includes('ppt') || rawType.includes('pdf')) {
          kind = 'document';
          kindLabel = '文档课件';
        } else if (rawType.includes('audio')) {
          kind = 'audio';
          kindLabel = '音频';
        } else if (rawType.includes('work') || prop.workid) {
          kind = 'quiz';
          kindLabel = '章节测验';
        } else if (rawType.includes('read') || rawType.includes('book')) {
          kind = 'read';
          kindLabel = '阅读';
        } else if (rawType.includes('link') || prop.url) {
          kind = 'link';
          kindLabel = '链接';
        }

        const objectId = att.objectId || prop.objectid || null;
        const name = prop.name || prop.title || prop.bookname || `${kindLabel} ${attIdx + 1}`;
        const streamUrl =
          objectId && ['video', 'document', 'audio'].includes(kind)
            ? `/api/preview/chaoxing/${encodeURIComponent(objectId)}?name=${encodeURIComponent(name)}&kind=${kind}`
            : null;

        let externalUrl = prop.url || studyUrl || CHAOXING_BASE;
        if (kind === 'quiz' && prop.workid) {
          externalUrl = `https://mooc1.chaoxing.com/mooc-ans/api/work?api=1&workId=${encodeURIComponent(prop.workid)}&jobid=${encodeURIComponent(att.jobid || '')}&needRedirect=true&knowledgeid=${encodeURIComponent(chapterId)}&ut=s&clazzId=${encodeURIComponent(clazzId)}&courseid=${encodeURIComponent(courseId)}&cpi=${encodeURIComponent(cpi || defaults.cpi || '')}&enc=${encodeURIComponent(att.enc || '')}&ktoken=${encodeURIComponent(defaults.ktoken || '')}&mooc2=1`;
        }

        return {
          index: attIdx,
          kind,
          kindLabel,
          name,
          objectId,
          size: prop.size || 0,
          hsize: prop.hsize || '',
          jobid: att.jobid || null,
          isTaskPoint,
          isPassed,
          streamUrl,
          externalUrl
        };
      });

      cards.push({
        index: tab.index,
        title: tab.title,
        hasText: plainTextLen > 0,
        html: plainTextLen > 0 ? textHtml : '',
        attachments
      });
    }

    return {
      courseId: String(courseId),
      clazzId: String(clazzId),
      chapterId: String(chapterId),
      cpi: String(cpi || ''),
      studyUrl,
      totalTaskPoints,
      completedTaskPoints,
      cards
    };
  }

  /**
   * Streams Chaoxing ananas media/documents (MP4, MP3, converted PDF) with Range support.
   */
  async streamPreview(objectId, query = {}, rangeHeader = null) {
    const statusUrl = `https://mooc1.chaoxing.com/ananas/status/${encodeURIComponent(objectId)}?k=&flag=normal`;
    const statusRes = await platformFetch(this.id, statusUrl, {
      headers: {
        Accept: 'application/json',
        Referer: 'https://mooc1.chaoxing.com/ananas/modules/video/index.html'
      }
    });
    if (!statusRes.ok) {
      throw new Error(`学习通获取资源元数据失败 (HTTP ${statusRes.status})`);
    }
    const meta = await statusRes.json();
    const kind = String(query.kind || '');
    const fileName = String(query.name || meta.filename || `chaoxing_${objectId}`);
    const ext = (fileName.split('.').pop() || '').toLowerCase();

    const mediaUrl =
      kind === 'document'
        ? meta.pdf || meta.http || meta.download
        : kind === 'audio'
          ? meta.http || meta.mp3 || meta.download
          : meta.http || meta.httphd || meta.pdf || meta.download;

    if (!mediaUrl) {
      throw new Error('该学习通资源暂未提供可在线播放/预览的流地址');
    }

    const upstreamRes = await fetch(mediaUrl, {
      headers: {
        ...(rangeHeader ? { Range: rangeHeader } : {}),
        Referer: 'https://mooc1.chaoxing.com/',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36'
      }
    });

    if (!upstreamRes.ok && upstreamRes.status !== 206) {
      throw new Error(`拉取学习通媒体流失败 (HTTP ${upstreamRes.status})`);
    }

    let contentType = upstreamRes.headers.get('content-type') || '';
    if (kind === 'document' || /\.pdf(?:\?|$)/i.test(mediaUrl)) contentType = 'application/pdf';
    else if (kind === 'video' || ext === 'mp4') contentType = 'video/mp4';
    else if (kind === 'audio' || ext === 'mp3') contentType = 'audio/mpeg';

    return { upstreamRes, contentType, filename: fileName };
  }

  async _fetchExamDetail(assignmentId, meta = {}) {
    let score = null;
    let submittedAt = null;
    let startedAt = null;
    let durationText = '';
    let submitMethod = '';
    let descriptionHtml = '';

    if (meta.examAnswerId && meta.examAnswerId !== '0' && meta.viewUrl) {
      const res = await platformFetch(this.id, meta.viewUrl, {
        headers: { Accept: 'text/html', Referer: meta.coursePageUrl || CHAOXING_BASE }
      }).catch(() => null);

      if (res && res.ok) {
        const html = await res.text();
        const $ = cheerio.load(html);
        const resultText = $('.result_Main').text().replace(/\s+/g, ' ');
        const scoreMatch = resultText.match(/(?:最终成绩|本次成绩|成绩)[：:\s]*([0-9]+(?:\.[0-9]+)?)/);
        if (scoreMatch) score = scoreMatch[1];

        const startMatch = resultText.match(/领取时间[：:\s]*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?)/);
        if (startMatch) startedAt = parseChinaDateTime(startMatch[1]);

        const subMatch = resultText.match(/提交时间[：:\s]*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?)/);
        if (subMatch) submittedAt = parseChinaDateTime(subMatch[1]);

        const durMatch = resultText.match(/考试用时[：:\s]*([^\s，。]+)/);
        if (durMatch) durationText = durMatch[1];

        const methodMatch = resultText.match(/提交方式[：:\s]*([^\s，。]+)/);
        if (methodMatch) submitMethod = methodMatch[1];

        if (resultText.includes('不允许查看')) {
          descriptionHtml = '<p>本试卷考后不允许查看试题详情。</p>';
        }
      }
    }

    const antiCheatHints = [];
    if (meta.tipText) antiCheatHints.push(meta.tipText);
    if (durationText) antiCheatHints.push(`考试用时：${durationText}`);

    return {
      uid: `${this.id}:${assignmentId}`,
      platform: this.id,
      platformName: this.name,
      platformShortName: this.shortName,
      accentColor: this.accentColor,
      itemType: 'exam',
      itemTypeLabel: '测试',
      assignmentId,
      courseId: meta.courseId || '',
      courseName: meta.courseName || '',
      title: meta.title || '学习通考试',
      startTime: startedAt,
      deadline: meta.deadline || null,
      status: meta.status || (score ? 'graded' : 'pending'),
      score,
      isClosed: Boolean(meta.isClosed),
      canSubmit: !meta.isClosed && meta.status === 'pending',
      allowRetract: false,
      submissionMode: 'exam_portal',
      descriptionHtml,
      examMeta: {
        subjectsCount: null,
        totalPoints: null,
        limitTime: null,
        submitTimes: null,
        submittedTimes: submittedAt ? 1 : meta.status === 'graded' || meta.status === 'submitted' ? 1 : 0,
        antiCheatHints
      },
      attachments: [],
      submissions: submittedAt
        ? [
            {
              id: meta.examAnswerId || '1',
              createdAt: submittedAt,
              score,
              submitMethod: submitMethod || '已交卷',
              files: []
            }
          ]
        : [],
      url: meta.viewUrl || meta.coursePageUrl || CHAOXING_BASE,
      openPortalUrl: meta.viewUrl || meta.coursePageUrl || CHAOXING_BASE
    };
  }

  async fetchAssignmentDetail(assignmentId, meta = {}) {
    if (String(assignmentId).startsWith('exam-') || meta.itemType === 'exam') {
      return this._fetchExamDetail(assignmentId, meta);
    }

    if (!meta.taskUrl) {
      throw new Error('缺少学习通作业访问链接，请先点击“刷新作业”重新同步列表。');
    }

    const res = await platformFetch(this.id, meta.taskUrl, {
      headers: { Accept: 'text/html', Referer: meta.coursePageUrl || CHAOXING_BASE }
    });
    if (!res.ok) {
      throw new Error(`学习通获取作业详情失败 (HTTP ${res.status})`);
    }
    const html = await res.text();
    const finalUrl = res.finalUrl || meta.taskUrl;
    const $ = cheerio.load(html);

    const title = $('h2.mark_title').first().text().trim() || meta.title || '学习通作业';
    const infoHeadText = $('.infoHead').first().text().replace(/\s+/g, ' ').trim();
    const scoreText = $('.detailsHead span.resultNum i, .mark_score_total i').first().text().trim();
    const score = /^[0-9]+(?:\.[0-9]+)?$/.test(scoreText) ? scoreText : null;

    const isDoWorkPage =
      finalUrl.includes('/work/dowork') || $('form#submitForm').length > 0;

    if (isDoWorkPage) {
      const form = $('form#submitForm').first();
      const actionAttr = form.attr('action') || '';
      const actionUrl = actionAttr
        ? makeAbsoluteChaoxingUrl(actionAttr, 'https://mooc1.chaoxing.com')
        : '';

      const hiddenFields = {};
      form.find('input[type="hidden"]').each((_, el) => {
        const name = $(el).attr('name');
        if (name) hiddenFields[name] = $(el).val() ?? '';
      });

      const questions = [];
      $('.questionLi').each((idx, qEl) => {
        const el = $(qEl);
        const qid = el.attr('data') || (el.attr('id') || '').replace(/^question/, '');
        const typeName = el.attr('typename') || el.find('.colorShallow').first().text().trim() || '题目';
        const qtype = el.find(`input[name="answertype${qid}"]`).val() || el.find('div.answerBg').first().attr('qtype') || '';
        const stemHtml =
          el.find('h3.mark_name .qtContent, h3.mark_name').first().html() ||
          el.find('.mark_name').first().html() ||
          '';

        const options = [];
        el.find('div.answerBg, ul.mark_letter li').each((__, optEl) => {
          const o = $(optEl);
          const letter =
            o.find('span.num_option, span.num_option_dx').first().attr('data') ||
            o.find('span.num_option, span.num_option_dx').first().text().trim() ||
            '';
          const textHtml = o.find('.answer_p').first().html() || o.html() || '';
          const checked = o.find('.check_answer, .check_answer_dx').length > 0;
          if (letter || textHtml) {
            options.push({
              letter: letter.replace(/[.、\s]/g, ''),
              html: textHtml,
              checked
            });
          }
        });

        const blankCount = Number(el.find(`input[name="tiankongsize${qid}"]`).val() || 0);
        const initialAnswer = el.find(`input[name="answer${qid}"], textarea[name="answer${qid}"]`).val() || '';

        questions.push({
          index: idx,
          qid,
          typeName,
          qtype: String(qtype),
          stemHtml,
          options,
          blankCount,
          initialAnswer: String(initialAnswer)
        });
      });

      return {
        uid: `${this.id}:${assignmentId}`,
        platform: this.id,
        platformName: this.name,
        platformShortName: this.shortName,
        accentColor: this.accentColor,
        itemType: 'homework',
        itemTypeLabel: '作业',
        assignmentId,
        courseId: meta.courseId || '',
        courseName: meta.courseName || '',
        title,
        deadline: meta.deadline || null,
        status: 'pending',
        score: null,
        scoreBanner: infoHeadText,
        isClosed: false,
        canSubmit: Boolean(actionUrl && questions.length > 0),
        allowRetract: false,
        submissionMode: 'chaoxing_work',
        questions,
        formMeta: actionUrl
          ? {
              actionUrl,
              referer: finalUrl,
              hiddenFields
            }
          : null,
        attachments: [],
        submissions: [],
        url: finalUrl,
        openPortalUrl: finalUrl
      };
    }

    // Completed homework view (/mooc2/work/view)
    const questions = [];
    $('.mark_item .questionLi, .questionLi').each((idx, qEl) => {
      const el = $(qEl);
      const qid = el.attr('data') || String(idx + 1);
      const stemHtml = el.find('h3.mark_name').first().html() || '';
      const optionItems = [];
      el.find('ul.mark_letter li').each((__, li) => {
        optionItems.push($(li).html() || '');
      });
      const optionsHtml = optionItems.length
        ? `<ul style="margin:8px 0 0;padding-left:18px">${optionItems.map((h) => `<li>${h}</li>`).join('')}</ul>`
        : '';

      const stuAnsParts = [];
      el.find('.mark_answer .stuAnswerContent').each((__, s) => {
        stuAnsParts.push($(s).html() || $(s).text());
      });
      const rightAnsParts = [];
      el.find('.mark_answer .rightAnswerContent').each((__, r) => {
        rightAnsParts.push($(r).html() || $(r).text());
      });
      const qScore = el.find('.mark_score .totalScore i').first().text().trim();
      const analysis = el.find('.analysis .qtAnalysis').first().html() || '';

      let answerHtml = stuAnsParts.length
        ? `<div><strong>我的答案：</strong>${stuAnsParts.join(' ； ')}</div>`
        : '';
      if (rightAnsParts.length) {
        answerHtml += `<div style="margin-top:6px;color:#059669"><strong>正确答案：</strong>${rightAnsParts.join(' ； ')}</div>`;
      }
      if (analysis) {
        answerHtml += `<div style="margin-top:6px;color:#56607a"><strong>答案解析：</strong>${analysis}</div>`;
      }

      questions.push({
        index: idx,
        number: `第 ${idx + 1} 题`,
        qid,
        stemHtml: stemHtml + optionsHtml,
        answerHtml,
        status: qScore ? `得分：${qScore}` : meta.rawStatus || '已完成',
        hasCircuitDiagram: false
      });
    });

    return {
      uid: `${this.id}:${assignmentId}`,
      platform: this.id,
      platformName: this.name,
      platformShortName: this.shortName,
      accentColor: this.accentColor,
      itemType: 'homework',
      itemTypeLabel: '作业',
      assignmentId,
      courseId: meta.courseId || '',
      courseName: meta.courseName || '',
      title,
      deadline: meta.deadline || null,
      status: score ? 'graded' : meta.status || 'submitted',
      score,
      scoreBanner: infoHeadText,
      isClosed: true,
      canSubmit: false,
      allowRetract: false,
      submissionMode: 'question_answers',
      questions,
      formMeta: null,
      attachments: [],
      submissions: [],
      url: finalUrl,
      openPortalUrl: finalUrl
    };
  }

  async submitAssignment(assignmentId, payload = {}) {
    const { formMeta, answers = {}, blankAnswers = {}, isDraft = false } = payload;
    if (!formMeta?.actionUrl) {
      throw new Error('缺少学习通提交表单参数，请点击“原页面”在学习通中直接提交。');
    }

    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(formMeta.hiddenFields || {})) {
      params.set(k, String(v ?? ''));
    }

    // Chaoxing uses pyFlag='1' for temporary save (暂时保存) and pyFlag='' for final submit
    params.set('pyFlag', isDraft ? '1' : '');

    for (const [qid, val] of Object.entries(answers)) {
      params.set(`answer${qid}`, String(val ?? ''));
    }

    // Fill-in-the-blank answers use answerEditor<qid><1-based-index>
    for (const [qid, blanks] of Object.entries(blankAnswers)) {
      if (Array.isArray(blanks)) {
        blanks.forEach((bVal, i) => {
          params.set(`answerEditor${qid}${i + 1}`, String(bVal ?? ''));
        });
      }
    }

    const res = await platformFetch(this.id, formMeta.actionUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json, text/javascript, */*; q=0.01',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: formMeta.referer || CHAOXING_BASE
      },
      body: params.toString()
    });

    const text = await res.text();
    if (!res.ok) {
      throw new Error(`学习通提交失败 (HTTP ${res.status}): ${text.slice(0, 200)}`);
    }

    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text.slice(0, 300) };
    }

    if (parsed && parsed.status === false) {
      throw new Error(parsed.msg || '学习通返回提交失败，请检查作答内容或在原页面提交');
    }

    return {
      success: true,
      isDraft: Boolean(isDraft),
      assignmentId,
      raw: parsed
    };
  }
}

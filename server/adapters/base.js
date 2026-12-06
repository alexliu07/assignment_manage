/**
 * Base contract for every assignment platform adapter.
 * To add a new platform in the future:
 *   1. Create `server/adapters/<platformId>.js` extending `BasePlatformAdapter`
 *   2. Register an instance in `server/adapters/registry.js`
 * The frontend UI, unified sorting/filtering, SSO/browser login, and submission drawer
 * automatically adapt to the registered platform's metadata and capabilities.
 */
export class BasePlatformAdapter {
  constructor(config) {
    this.id = config.id;
    this.name = config.name;
    this.shortName = config.shortName;
    this.baseUrl = config.baseUrl;
    this.authType = config.authType || 'nju-sso'; // 'nju-sso' | 'browser' | 'cookie'
    this.authEntryUrl = config.authEntryUrl || config.baseUrl;
    this.cookieDomains = config.cookieDomains || [new URL(config.baseUrl).hostname];
    this.accentColor = config.accentColor || '#4f46e5';
    this.description = config.description || '';
    this.qrConfig = config.qrConfig || null; // { imgSelector, tabSelector?, hint? }
    this.capabilities = {
      listCourses: true,
      listAssignments: true,
      listCourseware: false,
      getDetail: true,
      submitFile: false,
      submitText: false,
      submitDraft: false,
      retract: false,
      downloadAttachment: false,
      questionAnswers: false,
      ...(config.capabilities || {})
    };
  }

  getMetadata() {
    return {
      id: this.id,
      name: this.name,
      shortName: this.shortName,
      baseUrl: this.baseUrl,
      authType: this.authType,
      authEntryUrl: this.authEntryUrl,
      accentColor: this.accentColor,
      description: this.description,
      supportsQr: Boolean(this.qrConfig),
      capabilities: this.capabilities
    };
  }

  /**
   * Returns true once the browser URL indicates the user has completed login.
   */
  isLoggedInUrl(_url) {
    throw new Error(`${this.id}: isLoggedInUrl() not implemented`);
  }

  /**
   * Verifies current saved session cookies and returns { authenticated, user? }.
   */
  async checkAuth() {
    throw new Error(`${this.id}: checkAuth() not implemented`);
  }

  /**
   * Returns normalized courses: [{ uid, platform, courseId, name, code, instructors, url }]
   */
  async fetchCourses() {
    throw new Error(`${this.id}: fetchCourses() not implemented`);
  }

  /**
   * Returns { courses, assignments } in unified format.
   */
  async fetchAllAssignments() {
    throw new Error(`${this.id}: fetchAllAssignments() not implemented`);
  }

  /**
   * Optional: Returns { courses, items } for courseware / chapters (kept separate from assignments).
   */
  async fetchAllCourseware() {
    return { courses: [], items: [] };
  }

  /**
   * Returns detailed assignment view, attachments, submission history, and submission metadata.
   */
  async fetchAssignmentDetail(_assignmentId, _meta) {
    throw new Error(`${this.id}: fetchAssignmentDetail() not implemented`);
  }

  /**
   * Submits an assignment (files, text comment, draft flag, or per-question answers).
   */
  async submitAssignment(_assignmentId, _payload) {
    throw new Error(`${this.id}: 该平台暂未实现提交功能`);
  }

  /**
   * Retracts a previous submission if supported.
   */
  async retractSubmission(_submissionId) {
    throw new Error(`${this.id}: 该平台不支持撤回提交`);
  }

  /**
   * Streams or buffers an attachment for download through the local backend.
   */
  async downloadAttachment(_attachmentId, _query) {
    throw new Error(`${this.id}: 该平台暂不支持附件下载`);
  }
}

export function normalizeAssignmentStatus({ submitted, score, isClosed, deadline, canMakeUp }) {
  const hasScore = score !== null && score !== undefined && String(score).trim() !== '';
  if (hasScore) return 'graded';
  if (submitted) return 'submitted';
  const deadlineMs = deadline ? Date.parse(deadline) : NaN;
  const pastDeadline = !Number.isNaN(deadlineMs) && deadlineMs < Date.now();
  if ((isClosed || pastDeadline) && !canMakeUp) return 'overdue';
  return 'pending';
}

export function parseChinaDateTime(raw) {
  if (!raw) return null;
  const str = String(raw).trim();
  if (!str) return null;
  // Already ISO with timezone
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) {
    const d = new Date(str);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  // Format like "2026-11-19 23:59:59" (Asia/Shanghai UTC+8)
  const m = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (m) {
    const [, y, mo, da, h = '23', mi = '59', s = '59'] = m;
    const iso = `${y}-${mo.padStart(2, '0')}-${da.padStart(2, '0')}T${h.padStart(2, '0')}:${mi.padStart(2, '0')}:${s.padStart(2, '0')}+08:00`;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const fallback = new Date(str);
  return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
}

/**
 * Example template for adding a new assignment platform.
 *
 * Steps to add a 3rd platform (e.g. Gradescope, NJU Table, GitLab, Chaoxing):
 *   1. Copy this file to `server/adapters/<yourPlatform>.js`
 *   2. Implement `isLoggedInUrl`, `checkAuth`, `fetchCourses`, `fetchAllAssignments`,
 *      `fetchAssignmentDetail`, and optionally `submitAssignment` / `downloadAttachment`
 *   3. Import and add `new YourPlatformAdapter()` in `server/adapters/registry.js`
 *
 * The backend routes, login flow, and frontend dashboard will automatically pick it up!
 */
import { BasePlatformAdapter } from './base.js';

export class ExamplePlatformAdapter extends BasePlatformAdapter {
  constructor() {
    super({
      id: 'example',
      name: '示例平台',
      shortName: 'EXP',
      baseUrl: 'https://example.nju.edu.cn',
      authType: 'nju-sso', // 'nju-sso' shares one-click SSO login; 'browser' uses standalone browser login
      authEntryUrl: 'https://example.nju.edu.cn/login',
      cookieDomains: ['example.nju.edu.cn'],
      accentColor: '#059669',
      description: '后续新增作业平台时的标准适配器模板',
      capabilities: {
        listCourses: true,
        listAssignments: true,
        getDetail: true,
        submitFile: true,
        submitText: true,
        submitDraft: false,
        retract: false,
        downloadAttachment: true
      }
    });
  }

  isLoggedInUrl(url) {
    return url.startsWith(this.baseUrl) && !url.includes('login');
  }

  async checkAuth() {
    return { authenticated: false, user: null };
  }

  async fetchCourses() {
    return [];
  }

  async fetchAllAssignments() {
    return { courses: [], assignments: [] };
  }

  async fetchAssignmentDetail(assignmentId) {
    return {
      uid: `${this.id}:${assignmentId}`,
      platform: this.id,
      assignmentId,
      title: '示例作业',
      descriptionHtml: '',
      attachments: [],
      submissions: []
    };
  }
}

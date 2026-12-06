async function request(url, options = {}) {
  const res = await fetch(url, options);
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const err = new Error(data?.error || data?.message || `请求失败 (HTTP ${res.status})`);
    err.status = res.status;
    err.code = data?.code;
    throw err;
  }
  return data;
}

export const api = {
  getPlatforms: (verify = false) => request(`/api/platforms${verify ? '?verify=1' : ''}`),
  startQrLogin: () => request('/api/auth/qr-login', { method: 'POST' }),
  startPlatformQrLogin: (platformId) => request(`/api/auth/qr-login/${platformId}`, { method: 'POST' }),
  getLoginStatus: () => request('/api/auth/login-status'),
  cancelLogin: () => request('/api/auth/login-cancel', { method: 'POST' }),
  importCookie: (platformId, cookie) =>
    request(`/api/auth/cookie/${platformId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cookie })
    }),
  passwordLogin: (platformId, username, password, remember = true) =>
    request(`/api/auth/password-login/${platformId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, remember })
    }),
  forgetCredentials: (platformId) =>
    request(`/api/auth/forget-credentials/${platformId}`, { method: 'POST' }),
  logout: (platformId = null) =>
    request('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(platformId ? { platformId } : {})
    }),
  getAssignments: ({ refresh = false, platform = null } = {}) => {
    const params = new URLSearchParams();
    if (refresh) params.set('refresh', '1');
    if (platform) params.set('platform', platform);
    const qs = params.toString();
    return request(`/api/assignments${qs ? `?${qs}` : ''}`);
  },
  getCourseware: ({ refresh = false, platform = null } = {}) => {
    const params = new URLSearchParams();
    if (refresh) params.set('refresh', '1');
    if (platform) params.set('platform', platform);
    const qs = params.toString();
    return request(`/api/courseware${qs ? `?${qs}` : ''}`);
  },
  markCoursewareRead: (platformId, activityId, uploadId = null) =>
    request(`/api/courseware/${platformId}/${encodeURIComponent(activityId)}/read`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(uploadId ? { uploadId } : {})
    }),
  getAssignmentDetail: (platformId, assignmentId) =>
    request(`/api/assignments/${platformId}/${encodeURIComponent(assignmentId)}`),
  getExamSubmissionResult: (platformId, assignmentId, submissionId) =>
    request(
      `/api/assignments/${platformId}/${encodeURIComponent(assignmentId)}/submissions/${encodeURIComponent(submissionId)}`
    ),
  getOjProblemDetail: (platformId, assignmentId, problemId) =>
    request(
      `/api/assignments/${platformId}/${encodeURIComponent(assignmentId)}/problems/${encodeURIComponent(problemId)}`
    ),
  getOjSubmissionDetail: (platformId, submissionId) =>
    request(`/api/assignments/${platformId}/oj-submissions/${encodeURIComponent(submissionId)}`),
  submitOjLabFile: (platformId, assignmentId, problemId, file) => {
    const form = new FormData();
    form.append('problemId', String(problemId));
    form.append('problemType', '1');
    form.append('files', file);
    return request(`/api/assignments/${platformId}/${encodeURIComponent(assignmentId)}/submit`, {
      method: 'POST',
      body: form
    });
  },
  submitLmsAssignment: (platformId, assignmentId, { comment, files, existingUploadIds, isDraft, draftId, mode }) => {
    const form = new FormData();
    form.append('comment', comment || '');
    form.append('isDraft', String(Boolean(isDraft)));
    form.append('mode', mode || 'normal');
    if (draftId) form.append('draftId', String(draftId));
    form.append('existingUploadIds', JSON.stringify(existingUploadIds || []));
    for (const file of files || []) {
      form.append('files', file);
    }
    return request(`/api/assignments/${platformId}/${encodeURIComponent(assignmentId)}/submit`, {
      method: 'POST',
      body: form
    });
  },
  submitJsonAssignment: (platformId, assignmentId, payload) =>
    request(`/api/assignments/${platformId}/${encodeURIComponent(assignmentId)}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
  retractSubmission: (platformId, submissionId) =>
    request(`/api/assignments/${platformId}/submissions/${encodeURIComponent(submissionId)}/retract`, {
      method: 'POST'
    }),
  getIdeCompiler: () => request('/api/ide/compiler'),
  runIdeLocal: ({ code, languageName, stdin, timeoutMs = 3000 }) =>
    request('/api/ide/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, languageName, stdin, timeoutMs })
    }),
  runIdeSamples: ({ code, languageName, samples, timeoutMs = 3000 }) =>
    request('/api/ide/run-samples', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, languageName, samples, timeoutMs })
    })
};

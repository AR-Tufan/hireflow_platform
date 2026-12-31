// Optional helper for wiring the static React pages to the HireFlow API.
// Set VITE_API_URL in the frontend .env (see .env.example).

const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
const API_ORIGIN = BASE_URL.replace(/\/api\/?$/, '');
const TOKEN_KEY = 'hireflow_token';
const USER_KEY = 'hireflow_user';

export const setToken = (token) => {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
};

export const getToken = () => localStorage.getItem(TOKEN_KEY);

export const setUser = (user) => {
  if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  else localStorage.removeItem(USER_KEY);
};

export const getUser = () => {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || 'null');
  } catch {
    return null;
  }
};

export const saveSession = ({ token, user }) => {
  setToken(token);
  setUser(user);
};

export const clearSession = () => {
  setToken(null);
  setUser(null);
};

export const getSession = () => ({ token: getToken(), user: getUser() });

export const dashboardPathForRole = (role) => {
  if (role === 'admin') return '/admin-dashboard';
  if (role === 'employer') return '/employer-dashboard';
  return '/seeker-dashboard';
};

export async function api(path, { method = 'GET', body, headers = {}, ...options } = {}) {
  const token = getToken();
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: isFormData ? body : JSON.stringify(body) } : {}),
    ...options,
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.message || `Request failed (${response.status})`);
    error.status = response.status;
    error.details = payload.details;
    throw error;
  }
  return payload;
}

export function apiFileUrl(path) {
  if (!path) return "";
  const token = getToken();
  const base = `${BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
  if (!token) return base;
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}token=${encodeURIComponent(token)}`;
}

// Fetch a private file with the Authorization header and return a temporary
// object URL. This keeps the session token out of browser history and logs.
export async function privateFileObjectUrl(path) {
  const token = getToken();
  const response = await fetch(`${BASE_URL}${path.startsWith("/") ? path : `/${path}`}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const error = new Error(payload.message || `Request failed (${response.status})`);
    error.status = response.status;
    error.details = payload.details;
    throw error;
  }

  return URL.createObjectURL(await response.blob());
}

export function triggerBrowserDownload(url, fileName) {
  if (!url) return;
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName || "download";
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export function resumeFileUrl(url) {
  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  // Legacy public uploads are no longer served statically; callers should prefer secure endpoint helpers.
  if (url.startsWith("/uploads/")) return "";
  return `${API_ORIGIN}${url.startsWith("/") ? url : `/${url}`}`;
}

export function companyLogoUrl(logo) {
  if (!logo) return "";
  const value = String(logo).trim();
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("/uploads/logos/")) {
    const fileName = value.split("/").filter(Boolean).pop();
    const base = BASE_URL.replace(/\/$/, "");
    return fileName ? `${base}/companies/logo/${encodeURIComponent(fileName)}` : "";
  }
  // Data URLs are not stored by the API, and unknown paths must not become links.
  return "";
}

export function getErrorMessage(error) {
  const details = Array.isArray(error.details)
    ? error.details.map((item) => (typeof item === 'string' ? item : item?.msg || item?.message)).filter(Boolean)
    : [];
  return details.length ? details.join(' ') : error.message || 'Something went wrong';
}

export const apiEndpoints = {
  register: (data) => api('/auth/register', { method: 'POST', body: data }),
  registerSeeker: (data) => api('/auth/register/seeker', { method: 'POST', body: data }),
  registerEmployer: (data) => api('/auth/register/employer', { method: 'POST', body: data }),
  login: (data) => api('/auth/login', { method: 'POST', body: data }),
  logout: () => api('/auth/logout', { method: 'POST' }),
  me: () => api('/auth/me'),
  updateMe: (data) => api('/users/me', { method: 'PATCH', body: data }),
  changePassword: (data) => api('/users/me/password', { method: 'PATCH', body: data }),
  resume: () => api('/users/me/resume'),
  updateResume: (data) => api('/users/me/resume', { method: 'PUT', body: data }),
  uploadResume: (formData) => api('/users/me/resume/upload', { method: 'POST', body: formData }),
  deleteResume: () => api('/users/me/resume', { method: 'DELETE' }),
  myResumeFile: (download = false) => apiFileUrl(`/users/me/resume/file${download ? "?download=true" : ""}`),
  myResumeFilePath: (download = false) =>
    `/users/me/resume/file${download ? "?download=true" : ""}`,
  applicationResumeFile: (id, download = false) =>
    apiFileUrl(`/users/applications/${id}/resume${download ? "?download=true" : ""}`),
  applicationResumeFilePath: (id, download = false) =>
    `/users/applications/${id}/resume${download ? "?download=true" : ""}`,
  jobs: (query = '') => api(`/jobs${query}`),
  job: (id) => api(`/jobs/${id}`),
  jobRanking: (id, options = {}) => api(`/jobs/${id}/ranking${options.force ? "?force=true" : ""}`),
  jobRankingCandidate: (id, candidateId) => api(`/jobs/${id}/ranking/${candidateId}`),
  refreshJobRanking: (id, options = {}) =>
    api(`/jobs/${id}/ranking/refresh`, { method: 'POST', body: { ai: Boolean(options.ai) } }),
  apply: (jobId, data) => api(`/applications/apply/${jobId}`, { method: 'POST', body: data }),
  application: (id) => api(`/applications/${id}`),
  shortlistApplication: (id) => api(`/applications/${id}/shortlist`, { method: 'PATCH' }),
  rejectApplication: (id) => api(`/applications/${id}/reject`, { method: 'PATCH' }),
  myApplications: () => api('/applications/me'),
  myJobs: () => api('/jobs?mine=true&limit=50'),
  createJob: (data) => api('/jobs', { method: 'POST', body: data }),
  updateJob: (id, data) => api(`/jobs/${id}`, { method: 'PUT', body: data }),
  jobApplicants: (jobId, query = '') => api(`/jobs/${jobId}/applicants${query}`),
  seekerStats: () => api('/users/me/stats'),
  seekerAnalytics: () => api('/users/me/seeker-analytics'),
  employerStats: () => api('/users/me/employer-stats'),
  employerAnalytics: () => api('/users/me/employer-analytics'),
  myCompany: () => api('/companies/me'),
  createCompany: (data) => api('/companies', { method: 'POST', body: data }),
  updateMyCompany: (data) => api('/companies/me', { method: 'PUT', body: data }),
  uploadCompanyLogo: (formData) => api('/companies/me/logo', { method: 'POST', body: formData }),
  uploadVerificationDocument: (formData) =>
    api('/companies/me/verification-documents', { method: 'POST', body: formData }),
  deleteVerificationDocument: (id) =>
    api(`/companies/me/verification-documents/${id}`, { method: 'DELETE' }),
  myVerificationDocumentFile: (id) =>
    `/companies/me/verification-documents/${id}/file`,
  savedJobs: () => api('/saved-jobs'),
  saveJob: (jobId) => api('/saved-jobs', { method: 'POST', body: { job: jobId } }),
  unsaveJob: (jobId) => api(`/saved-jobs/${jobId}`, { method: 'DELETE' }),
  notifications: () => api('/notifications'),
  markNotificationRead: (id) => api(`/notifications/${id}/read`, { method: 'PATCH' }),
  markAllNotificationsRead: () => api('/notifications/read-all', { method: 'PATCH' }),
  interviews: (query = '') => api(`/interviews${query}`),
  scheduleInterview: (data) => api('/interviews', { method: 'POST', body: data }),
  updateInterview: (id, data) => api(`/interviews/${id}`, { method: 'PUT', body: data }),
  deleteInterview: (id) => api(`/interviews/${id}`, { method: 'DELETE' }),
  meta: () => api('/meta'),
  paymentStatus: () => api('/payments/status'),
  checkout: (planId) => api('/payments/checkout', { method: 'POST', body: { planId } }),
  subscriptionPlans: (targetRole) =>
    api(`/subscriptions/plans${targetRole ? `?targetRole=${encodeURIComponent(targetRole)}` : ""}`),
  subscriptionMe: () => api('/subscriptions/me'),
  subscriptionAccess: () => api('/subscriptions/access'),
  subscriptionHistory: () => api('/subscriptions/history'),
  subscriptionCredits: () => api('/subscriptions/credits'),
  subscriptionCreditTransactions: () => api('/subscriptions/credits/transactions'),
  cancelSubscription: (id) => api(`/subscriptions/${id}/cancel`, { method: 'POST' }),
  adminStats: () => api('/admin/stats'),
  adminRegistrations: (limit = 5) => api(`/admin/registrations?limit=${encodeURIComponent(limit)}`),
  adminUsers: (query = '') => api(`/admin/users${query}`),
  adminSetUserStatus: (id, isActive) =>
    api(`/admin/users/${id}/status`, { method: 'PATCH', body: { isActive } }),
  adminEmployers: (query = '') => api(`/admin/employers${query}`),
  adminVerifyEmployer: (id, status, reason = '') =>
    api(`/admin/employers/${id}/verify`, {
      method: 'PATCH',
      body: { status, ...(reason ? { reason } : {}) },
    }),
  adminEmployerDocuments: (id) => api(`/admin/employers/${id}/documents`),
  adminEmployerDocumentFile: (id, documentId) =>
    `/admin/employers/${id}/documents/${documentId}/file`,
  adminJobs: (query = '') => api(`/admin/jobs${query}`),
  adminReviewJob: (id, status, reason = '') =>
    api(`/admin/jobs/${id}/verify`, {
      method: 'PATCH',
      body: { status, ...(reason ? { reason } : {}) },
    }),
  adminRemoveJob: (id) => api(`/admin/jobs/${id}`, { method: 'DELETE' }),
  adminReports: (options = '30d') => api(`/admin/reports${adminReportQuery(options)}`),
  adminPlatformUsageReport: (options = '30d') =>
    api(`/admin/reports/platform-usage${adminReportQuery(options)}`),
  adminPremiumSubscriptionReport: (options = '30d') =>
    api(`/admin/reports/premium-subscriptions${adminReportQuery(options)}`),
  adminPremiumFeatureUsageReport: (options = '30d') =>
    api(`/admin/reports/premium-feature-usage${adminReportQuery(options)}`),
  adminReportExportPath: ({ format = 'pdf', report = 'both', ...query } = {}) =>
    `/admin/reports/export${adminReportQuery({ ...query, format, report })}`,
};

export function adminReportQuery(options = '30d') {
  const params = typeof options === 'string' ? { range: options } : (options || {});
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value));
    }
  }
  const query = search.toString();
  return query ? `?${query}` : '';
}

export async function downloadAdminReport({ format = 'pdf', report = 'both', ...query } = {}) {
  const token = getToken();
  const path = apiEndpoints.adminReportExportPath({ ...query, format, report });
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const payload = await response.json();
      message = payload.message || message;
    } catch {
      // ignore non-JSON error bodies
    }
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  const disposition = response.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/i);
  const fallback = `HireFlow-${report}-${query.range || "30d"}.${format}`;
  const fileName = match?.[1] || fallback;
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  triggerBrowserDownload(url, fileName);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return fileName;
}

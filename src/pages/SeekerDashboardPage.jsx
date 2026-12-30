import { Link } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import StatusBadge from "../components/StatusBadge";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints } from "../lib/api";
import { companyNameOf, formatDate } from "../lib/format";

const statCardClass =
  "stat-card rounded-2xl border border-[#E2E8F0] border-l-4 border-l-[#4F46E5] bg-white p-6 shadow-sm [&_h2]:text-[28px] [&_h2]:text-[#0F172A] [&_h4]:mb-[5px] [&_h4]:text-sm [&_h4]:text-[#64748B]";

function MiniBars({ data }) {
  const max = Math.max(1, ...data.map((d) => d.applications || 0));
  return (
    <div className="mt-4 flex items-end gap-2">
      {data.map((item) => (
        <div className="flex-1" key={item.label}>
          <div className="flex h-28 items-end rounded-lg bg-slate-100 p-1">
            <div
              className="w-full rounded-md bg-[#7C3AED]"
              style={{ height: `${Math.max(6, ((item.applications || 0) / max) * 100)}%` }}
              title={`${item.applications} applications`}
            />
          </div>
          <p className="mt-2 text-[11px] text-slate-500">{item.label}</p>
          <p className="text-xs font-semibold text-slate-700">{item.applications}</p>
        </div>
      ))}
    </div>
  );
}

export default function SeekerDashboardPage() {
  const statsState = useApiData(() => apiEndpoints.seekerStats(), []);
  const applicationsState = useApiData(() => apiEndpoints.myApplications(), []);
  const accessState = useApiData(() => apiEndpoints.subscriptionAccess(), []);

  const stats = statsState.data?.data || {};
  const applications = applicationsState.data?.data || [];
  const access = accessState.data?.data;
  const hasPremiumAnalytics =
    access?.isAdmin || access?.premiumFeatures?.includes("application_analytics");
  const analyticsState = useApiData(
    () => (hasPremiumAnalytics ? apiEndpoints.seekerAnalytics() : Promise.resolve(null)),
    [hasPremiumAnalytics]
  );
  const analytics = analyticsState.data?.data;

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="seeker" active="/seeker-dashboard" />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="flex items-center justify-between">
            <div>
              <h2>Dashboard Overview</h2>
              <p className="mt-1 text-sm text-slate-500">Track your applications and improve your job search.</p>
            </div>
            <Link className="text-sm font-semibold text-[#4F46E5] no-underline" to="/browse-jobs">Find new jobs {'->'}</Link>
          </div>

          {statsState.loading && <LoadingState label="Loading stats..." />}
          {statsState.error && <ErrorState message={statsState.error} />}
          {!statsState.loading && !statsState.error && (
            <div className="stat-grid grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-[15px]">
              <div className={statCardClass}><h4>Total Applications</h4><h2>{stats.totalApplications ?? 0}</h2></div>
              <div className={`${statCardClass} !border-l-[#10B981]`}><h4>Shortlisted</h4><h2>{stats.shortlisted ?? 0}</h2></div>
              <div className={`${statCardClass} !border-l-[#f59e0b]`}><h4>Interviews</h4><h2>{stats.interviews ?? 0}</h2></div>
              <div className={`${statCardClass} !border-l-[#7C3AED]`}><h4>Saved Jobs</h4><h2>{stats.savedJobs ?? 0}</h2></div>
            </div>
          )}

          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#4F46E5]">Premium feature</p>
                <h3 className="mt-1">Application Analytics</h3>
                <p className="mt-1 text-sm text-slate-500">
                  See response rates, match-score trends, and how your applications move through hiring stages.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full px-3 py-1 text-xs font-semibold ${hasPremiumAnalytics ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                  {hasPremiumAnalytics ? "Premium active" : "Premium locked"}
                </span>
                {hasPremiumAnalytics && (
                  <button
                    className="rounded-xl border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                    onClick={analyticsState.reload}
                    type="button"
                  >
                    Refresh analytics
                  </button>
                )}
                <Link className="text-sm font-semibold text-[#4F46E5]" to="/subscription">Manage plan</Link>
              </div>
            </div>

            {accessState.loading && <LoadingState label="Checking subscription access..." />}
            {!accessState.loading && accessState.error && <ErrorState message={accessState.error} />}

            {!accessState.loading && !accessState.error && !hasPremiumAnalytics && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-5">
                <p className="font-semibold text-indigo-900">Unlock Application Analytics with Job Seeker Premium</p>
                <p className="mt-2 text-sm text-indigo-800">
                  Track response rate, shortlist rate, and your average match score so you know where to focus your next applications.
                </p>
                <Link className="mt-4 inline-flex rounded-xl bg-[#4F46E5] px-4 py-2.5 text-sm font-semibold text-white no-underline" to="/pricing">
                  Upgrade to Premium
                </Link>
              </div>
            )}

            {!accessState.loading && !accessState.error && hasPremiumAnalytics && analyticsState.loading && (
              <LoadingState label="Loading application analytics..." />
            )}
            {!accessState.loading && !accessState.error && hasPremiumAnalytics && !analyticsState.loading && analyticsState.error && (
              <ErrorState message={analyticsState.error} />
            )}
            {!accessState.loading && !accessState.error && hasPremiumAnalytics && !analyticsState.loading && !analyticsState.error && analytics && (
              <div className="space-y-5">
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <div className="rounded-xl bg-slate-50 p-4">
                    <p className="text-xs font-semibold uppercase text-slate-500">Avg. match score</p>
                    <p className="mt-2 text-2xl font-bold text-slate-900">{analytics.summary?.averageMatchScore ?? 0}%</p>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-4">
                    <p className="text-xs font-semibold uppercase text-slate-500">Best match score</p>
                    <p className="mt-2 text-2xl font-bold text-[#4F46E5]">{analytics.summary?.bestMatchScore ?? 0}%</p>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-4">
                    <p className="text-xs font-semibold uppercase text-slate-500">Response rate</p>
                    <p className="mt-2 text-2xl font-bold text-emerald-700">{analytics.summary?.responseRate ?? 0}%</p>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-4">
                    <p className="text-xs font-semibold uppercase text-slate-500">Shortlist rate</p>
                    <p className="mt-2 text-2xl font-bold text-amber-700">{analytics.outcomes?.shortlistRate ?? 0}%</p>
                  </div>
                </div>

                <div className="grid gap-5 lg:grid-cols-2">
                  <div className="rounded-xl border border-slate-200 p-4">
                    <h4 className="font-semibold text-slate-900">Application pipeline</h4>
                    <div className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                      {[
                        ["Pending", analytics.pipeline?.pending],
                        ["Under Review", analytics.pipeline?.underReview],
                        ["Shortlisted", analytics.pipeline?.shortlisted],
                        ["Interview", analytics.pipeline?.interview],
                        ["Hired", analytics.pipeline?.hired],
                        ["Rejected", analytics.pipeline?.rejected],
                      ].map(([label, value]) => (
                        <div className="rounded-lg bg-slate-50 p-3" key={label}>
                          <p className="text-slate-500">{label}</p>
                          <p className="mt-1 text-lg font-bold text-slate-900">{value ?? 0}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 p-4">
                    <h4 className="font-semibold text-slate-900">Applications (last 6 weeks)</h4>
                    <MiniBars data={analytics.weeklyTrend || []} />
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 p-4">
                  <h4 className="font-semibold text-slate-900">Recent application performance</h4>
                  {(analytics.recentApplications || []).length === 0 ? (
                    <p className="mt-3 text-sm text-slate-500">No applications yet. Apply to jobs to see analytics.</p>
                  ) : (
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="py-2">Job</th>
                            <th className="py-2">Company</th>
                            <th className="py-2">Match</th>
                            <th className="py-2">Status</th>
                            <th className="py-2">Applied</th>
                          </tr>
                        </thead>
                        <tbody>
                          {analytics.recentApplications.map((app) => (
                            <tr className="border-b border-slate-100" key={String(app.id)}>
                              <td className="py-2 font-medium text-slate-800">
                                {app.jobId ? <Link className="text-[#4F46E5] no-underline" to={`/job-details?id=${app.jobId}`}>{app.jobTitle}</Link> : app.jobTitle}
                              </td>
                              <td className="py-2 text-slate-600">{app.company}</td>
                              <td className="py-2 font-semibold text-[#4F46E5]">{app.matchScore}%</td>
                              <td className="py-2 text-slate-600">{app.status}</td>
                              <td className="py-2 text-slate-500">{formatDate(app.createdAt)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div className="mb-4 flex items-center justify-between">
              <h3>Recent Applications</h3>
              <Link className="text-sm font-semibold text-[#4F46E5] no-underline" to="/seeker-applications">View all</Link>
            </div>

            {applicationsState.loading && <LoadingState label="Loading applications..." />}
            {!applicationsState.loading && applicationsState.error && <ErrorState message={applicationsState.error} />}
            {!applicationsState.loading && !applicationsState.error && applications.length === 0 && (
              <EmptyState message="You have not applied to any jobs yet." />
            )}
            {!applicationsState.loading && !applicationsState.error && applications.length > 0 && (
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b-2 border-[#E2E8F0]">
                    <th className="py-[10px]">Job Title</th>
                    <th className="py-[10px]">Company</th>
                    <th className="py-[10px]">Applied</th>
                    <th className="py-[10px]">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {applications.slice(0, 5).map((application) => (
                    <tr className="border-b border-[#E2E8F0]" key={application._id}>
                      <td className="py-[15px]">
                        <Link
                          className="font-medium text-[#4F46E5] no-underline"
                          to={`/job-details?id=${application.job?._id}`}
                        >
                          {application.job?.title || "Job"}
                        </Link>
                      </td>
                      <td className="py-[15px]">{companyNameOf(application.job)}</td>
                      <td className="py-[15px] text-sm text-slate-500">{formatDate(application.createdAt)}</td>
                      <td className="py-[15px]"><StatusBadge status={application.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

import { Link } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import StatusBadge from "../components/StatusBadge";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints } from "../lib/api";
import { formatDate } from "../lib/format";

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
              className="w-full rounded-md bg-[#4F46E5]"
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

export default function EmployerDashboardPage() {
  const statsState = useApiData(() => apiEndpoints.employerStats(), []);
  const jobsState = useApiData(() => apiEndpoints.myJobs(), []);
  const accessState = useApiData(() => apiEndpoints.subscriptionAccess(), []);

  const stats = statsState.data?.data || {};
  const jobs = jobsState.data?.data || [];
  const access = accessState.data?.data;
  const hasPremiumAnalytics =
    access?.isAdmin || access?.premiumFeatures?.includes("hiring_analytics");
  const analyticsState = useApiData(
    () => (hasPremiumAnalytics ? apiEndpoints.employerAnalytics() : Promise.resolve(null)),
    [hasPremiumAnalytics]
  );
  const analytics = analyticsState.data?.data;

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="employer" active="/employer-dashboard" />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2>Employer Overview</h2>
              <p className="mt-1 text-sm text-slate-500">
                Track hiring performance and manage your recruitment pipeline.
              </p>
            </div>
            <Link className="rounded-xl bg-[#4F46E5] px-4 py-2.5 text-sm font-semibold text-white no-underline" to="/employer-create-job">
              + Post a job
            </Link>
          </div>

          {statsState.loading && <LoadingState label="Loading stats..." />}
          {statsState.error && <ErrorState message={statsState.error} />}
          {!statsState.loading && !statsState.error && (
            <div className="stat-grid grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-[15px]">
              <div className={statCardClass}><h4>Active Jobs</h4><h2>{stats.activeJobs ?? 0}</h2></div>
              <div className={`${statCardClass} !border-l-[#10B981]`}><h4>Total Applicants</h4><h2>{stats.totalApplicants ?? 0}</h2></div>
              <div className={`${statCardClass} !border-l-[#f59e0b]`}><h4>Interviews Scheduled</h4><h2>{stats.interviewsScheduled ?? 0}</h2></div>
            </div>
          )}

          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#4F46E5]">Premium feature</p>
                <h3 className="mt-1">Hiring Analytics</h3>
                <p className="mt-1 text-sm text-slate-500">
                  Conversion rates, pipeline status, weekly application trends, and top-performing jobs.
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
                <p className="font-semibold text-indigo-900">Unlock Hiring Analytics with Employer Premium</p>
                <p className="mt-2 text-sm text-indigo-800">
                  See where candidates drop off, which jobs attract the most applicants, and how your hiring funnel is performing.
                </p>
                <Link className="mt-4 inline-flex rounded-xl bg-[#4F46E5] px-4 py-2.5 text-sm font-semibold text-white no-underline" to="/pricing">
                  Upgrade to Premium
                </Link>
              </div>
            )}

            {!accessState.loading && !accessState.error && hasPremiumAnalytics && analyticsState.loading && (
              <LoadingState label="Loading hiring analytics..." />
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
                    <p className="text-xs font-semibold uppercase text-slate-500">Shortlist rate</p>
                    <p className="mt-2 text-2xl font-bold text-emerald-700">{analytics.conversion?.shortlistRate ?? 0}%</p>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-4">
                    <p className="text-xs font-semibold uppercase text-slate-500">Interview rate</p>
                    <p className="mt-2 text-2xl font-bold text-amber-700">{analytics.conversion?.interviewRate ?? 0}%</p>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-4">
                    <p className="text-xs font-semibold uppercase text-slate-500">Hire rate</p>
                    <p className="mt-2 text-2xl font-bold text-[#4F46E5]">{analytics.conversion?.hireRate ?? 0}%</p>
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

                <div className="grid gap-5 lg:grid-cols-2">
                  <div className="rounded-xl border border-slate-200 p-4">
                    <h4 className="font-semibold text-slate-900">Top jobs by applicants</h4>
                    {(analytics.topJobs || []).length === 0 ? (
                      <p className="mt-3 text-sm text-slate-500">No job application data yet.</p>
                    ) : (
                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead>
                            <tr className="border-b border-slate-200 text-slate-500">
                              <th className="py-2">Job</th>
                              <th className="py-2">Apps</th>
                              <th className="py-2">Shortlisted</th>
                              <th className="py-2">Avg score</th>
                            </tr>
                          </thead>
                          <tbody>
                            {analytics.topJobs.map((job) => (
                              <tr className="border-b border-slate-100" key={String(job.jobId)}>
                                <td className="py-2 font-medium text-slate-800">{job.title}</td>
                                <td className="py-2">{job.totalApplications}</td>
                                <td className="py-2">{job.shortlisted}</td>
                                <td className="py-2">{job.avgMatchScore}%</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-slate-200 p-4">
                    <h4 className="font-semibold text-slate-900">Recent applications</h4>
                    {(analytics.recentApplications || []).length === 0 ? (
                      <p className="mt-3 text-sm text-slate-500">No applications yet.</p>
                    ) : (
                      <div className="mt-3 space-y-3">
                        {analytics.recentApplications.map((app) => (
                          <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2" key={String(app.id)}>
                            <div>
                              <p className="text-sm font-medium text-slate-800">{app.jobTitle}</p>
                              <p className="text-xs text-slate-500">{formatDate(app.createdAt)}</p>
                            </div>
                            <div className="text-right">
                              <p className="text-sm font-semibold text-[#4F46E5]">{app.matchScore}%</p>
                              <p className="text-xs text-slate-500">{app.status}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div className="mb-4 flex items-center justify-between">
              <h3>My Posted Jobs</h3>
              <Link className="text-sm font-semibold text-[#4F46E5] no-underline" to="/employer-jobs">View all</Link>
            </div>

            {jobsState.loading && <LoadingState label="Loading jobs..." />}
            {!jobsState.loading && jobsState.error && <ErrorState message={jobsState.error} />}
            {!jobsState.loading && !jobsState.error && jobs.length === 0 && (
              <EmptyState message="You have not posted any jobs yet." />
            )}
            {!jobsState.loading && !jobsState.error && jobs.length > 0 && (
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b-2 border-[#E2E8F0]">
                    <th className="py-[10px]">Job Title</th>
                    <th className="py-[10px]">Posted</th>
                    <th className="py-[10px]">Applicants</th>
                    <th className="py-[10px]">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.slice(0, 5).map((job) => (
                    <tr className="border-b border-[#E2E8F0]" key={job._id}>
                      <td className="py-[15px] font-medium">{job.title}</td>
                      <td className="py-[15px] text-sm text-slate-500">{formatDate(job.createdAt)}</td>
                      <td className="py-[15px]">{job.applicantsCount ?? 0}</td>
                      <td className="py-[15px]"><StatusBadge status={job.status} /></td>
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

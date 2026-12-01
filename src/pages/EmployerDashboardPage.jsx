import { Link } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import StatusBadge from "../components/StatusBadge";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints } from "../lib/api";
import { formatDate } from "../lib/format";

const statCardClass =
  "stat-card rounded-2xl border border-[#E2E8F0] border-l-4 border-l-[#4F46E5] bg-white p-6 shadow-sm [&_h2]:text-[28px] [&_h2]:text-[#0F172A] [&_h4]:mb-[5px] [&_h4]:text-sm [&_h4]:text-[#64748B]";

export default function EmployerDashboardPage() {
  const statsState = useApiData(() => apiEndpoints.employerStats(), []);
  const jobsState = useApiData(() => apiEndpoints.myJobs(), []);

  const stats = statsState.data?.data || {};
  const jobs = jobsState.data?.data || [];

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="employer" active="/employer-dashboard" />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="flex items-center justify-between">
            <h2>Employer Overview</h2>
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

import { Link } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import StatusBadge from "../components/StatusBadge";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints } from "../lib/api";
import { companyNameOf, formatDate } from "../lib/format";

const statCardClass =
  "stat-card rounded-2xl border border-[#E2E8F0] border-l-4 border-l-[#4F46E5] bg-white p-6 shadow-sm [&_h2]:text-[28px] [&_h2]:text-[#0F172A] [&_h4]:mb-[5px] [&_h4]:text-sm [&_h4]:text-[#64748B]";

export default function SeekerDashboardPage() {
  const statsState = useApiData(() => apiEndpoints.seekerStats(), []);
  const applicationsState = useApiData(() => apiEndpoints.myApplications(), []);

  const stats = statsState.data?.data || {};
  const applications = applicationsState.data?.data || [];

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="seeker" active="/seeker-dashboard" />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="flex items-center justify-between">
            <h2>Dashboard Overview</h2>
            <Link className="text-sm font-semibold text-[#4F46E5] no-underline" to="/browse-jobs">Find new jobs →</Link>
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

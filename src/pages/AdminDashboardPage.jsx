import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import StatusBadge from "../components/StatusBadge";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints } from "../lib/api";
import { formatDate } from "../lib/format";

const statCardClass =
  "stat-card rounded-2xl border border-[#E2E8F0] border-l-4 border-l-[#4F46E5] bg-white p-6 shadow-sm [&_h2]:text-[28px] [&_h2]:text-[#0F172A] [&_h4]:mb-[5px] [&_h4]:text-sm [&_h4]:text-[#64748B]";

const roleLabels = {
  seeker: "Job Seeker",
  employer: "Employer",
  admin: "Admin",
};

function formatCount(value) {
  return typeof value === "number" ? value.toLocaleString("en-US") : "—";
}

function registrationStatus(user) {
  if (user.isActive === false) return "Suspended";
  if (user.role === "employer" && user.verificationStatus === "pending") return "Pending Verification";
  if (user.verificationStatus === "rejected") return "Verification Rejected";
  return "Active";
}

export default function AdminDashboardPage() {
  const statsState = useApiData(() => apiEndpoints.adminStats(), []);
  const registrationsState = useApiData(() => apiEndpoints.adminRegistrations(5), []);

  const stats = statsState.data?.data || {};
  const registrations = registrationsState.data?.data || [];

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="admin" active="/admin-dashboard" />

        <main className="dashboard-content flex flex-col gap-6">
          <h2>Platform Overview</h2>

          {statsState.loading && <LoadingState label="Loading statistics..." />}
          {statsState.error && <ErrorState message={statsState.error} />}
          {!statsState.loading && !statsState.error && (
            <div className="stat-grid grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-[15px]">
              <div className={statCardClass}>
                <h4>Total Users</h4>
                <h2>{formatCount(stats.totalUsers)}</h2>
              </div>
              <div className={`${statCardClass} !border-l-[#10B981]`}>
                <h4>Job Seekers</h4>
                <h2>{formatCount(stats.jobSeekers)}</h2>
              </div>
              <div className={`${statCardClass} !border-l-[#f59e0b]`}>
                <h4>Employers</h4>
                <h2>{formatCount(stats.employers)}</h2>
              </div>
              <div className={`${statCardClass} !border-l-[#8b5cf6]`}>
                <h4>Active Jobs</h4>
                <h2>{formatCount(stats.activeJobs)}</h2>
              </div>
              <div className={`${statCardClass} !border-l-[#f59e0b]`}>
                <h4>Pending Job Reviews</h4>
                <h2>{formatCount(stats.pendingJobs)}</h2>
              </div>
              <div className={`${statCardClass} !border-l-[#0EA5E9]`}>
                <h4>Total Applications</h4>
                <h2>{formatCount(stats.totalApplications)}</h2>
              </div>
              <div className={`${statCardClass} !border-l-[#f59e0b]`}>
                <h4>Pending Employers</h4>
                <h2>{formatCount(stats.pendingEmployers)}</h2>
              </div>
              <div className={`${statCardClass} !border-l-[#EF4444]`}>
                <h4>Suspended Users</h4>
                <h2>{formatCount(stats.suspendedUsers)}</h2>
              </div>
              <div className={`${statCardClass} !border-l-[#EF4444]`}>
                <h4>Flagged Jobs</h4>
                <h2>{formatCount(stats.flaggedJobs)}</h2>
              </div>
            </div>
          )}

          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <h3 className="!mb-[15px]">Recent Registrations</h3>

            {registrationsState.loading && <LoadingState label="Loading registrations..." />}
            {registrationsState.error && <ErrorState message={registrationsState.error} />}
            {!registrationsState.loading && !registrationsState.error && registrations.length === 0 && (
              <EmptyState message="No recent registrations yet." />
            )}
            {!registrationsState.loading && !registrationsState.error && registrations.length > 0 && (
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b-2 border-[#E2E8F0]">
                    <th className="py-[10px]">Name</th>
                    <th className="py-[10px]">Role</th>
                    <th className="py-[10px]">Date</th>
                    <th className="py-[10px]">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {registrations.map((user) => (
                    <tr className="border-b border-[#E2E8F0]" key={user._id}>
                      <td className="py-[15px] font-medium">{user.name || "—"}</td>
                      <td className="py-[15px]">{roleLabels[user.role] || user.role || "—"}</td>
                      <td className="py-[15px] text-sm text-slate-500">{formatDate(user.createdAt)}</td>
                      <td className="py-[15px]"><StatusBadge status={registrationStatus(user)} /></td>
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

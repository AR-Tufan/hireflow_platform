import { Link } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import StatusBadge from "../components/StatusBadge";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints } from "../lib/api";
import { companyNameOf, formatDate } from "../lib/format";

export default function SeekerApplicationsPage() {
  const { data, loading, error } = useApiData(() => apiEndpoints.myApplications(), []);
  const applications = data?.data || [];

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="seeker" active="/seeker-applications" />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <h2 className="mb-5">My Applications</h2>

            {loading && <LoadingState label="Loading applications..." />}
            {!loading && error && <ErrorState message={error} />}
            {!loading && !error && applications.length === 0 && (
              <EmptyState message="You have not applied to any jobs yet." />
            )}
            {!loading && !error && applications.length > 0 && (
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b-2 border-[#E2E8F0]">
                    <th className="py-[10px]">Job Title</th>
                    <th className="py-[10px]">Company</th>
                    <th className="py-[10px]">Applied Date</th>
                    <th className="py-[10px]">Status</th>
                    <th className="py-[10px]">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {applications.map((application) => (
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
                      <td className="py-[15px]">
                        <Link
                          className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] bg-transparent px-3 py-1.5 text-xs font-semibold text-[#4F46E5] no-underline transition hover:bg-[#4F46E5] hover:text-white"
                          to={`/seeker-application-detail?id=${application._id}`}
                        >
                          View details
                        </Link>
                      </td>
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

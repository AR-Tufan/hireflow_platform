import { Link, useLocation } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import StatusBadge from "../components/StatusBadge";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints } from "../lib/api";
import { formatDate } from "../lib/format";

export default function EmployerJobsPage() {
  const location = useLocation();
  const notice = location.state?.notice;
  const { data, loading, error } = useApiData(() => apiEndpoints.myJobs(), []);
  const jobs = data?.data || [];

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="employer" active="/employer-jobs" />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="dashboard-box flex items-center justify-between rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div>
              <h2>My Posted Jobs</h2>
              {notice && <p className="mt-1 text-sm text-emerald-600">{notice}</p>}
            </div>
            <Link className="btn btn-primary inline-flex cursor-pointer items-center justify-center rounded-xl bg-[#4F46E5] px-5 py-3 text-center font-semibold text-white shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-[#4338CA] hover:shadow-md" to="/employer-create-job">
              + Post New Job
            </Link>
          </div>

          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            {loading && <LoadingState label="Loading jobs..." />}
            {!loading && error && <ErrorState message={error} />}
            {!loading && !error && jobs.length === 0 && (
              <EmptyState message="You have not posted any jobs yet." />
            )}
            {!loading && !error && jobs.length > 0 && (
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b-2 border-[#E2E8F0]">
                    <th className="py-[10px]">Job Title</th>
                    <th className="py-[10px]">Posted Date</th>
                    <th className="py-[10px]">Applicants</th>
                    <th className="py-[10px]">Status</th>
                    <th className="py-[10px]">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((job) => (
                    <tr className="border-b border-[#E2E8F0]" key={job._id}>
                      <td className="py-[15px] font-medium">{job.title}</td>
                      <td className="py-[15px] text-sm text-slate-500">{formatDate(job.createdAt)}</td>
                      <td className="py-[15px]">{job.applicantsCount ?? 0}</td>
                      <td className="py-[15px]">
                        <StatusBadge status={job.status} />
                        {job.status === "Pending Review" && (
                          <div className="mt-1 text-xs text-amber-600">Awaiting admin verification</div>
                        )}
                      </td>
                      <td className="py-[15px]">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            className="btn btn-outline inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] bg-transparent px-3 py-1.5 text-xs font-semibold text-[#4F46E5] no-underline transition hover:bg-[#4F46E5] hover:text-white"
                            to={`/employer-create-job?id=${job._id}`}
                          >
                            Edit
                          </Link>
                          <Link
                            className="btn btn-outline inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] bg-transparent px-3 py-1.5 text-xs font-semibold text-[#4F46E5] no-underline transition hover:bg-[#4F46E5] hover:text-white"
                            to={`/employer-applicants?job=${job._id}`}
                          >
                            View Applicants
                          </Link>
                        </div>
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

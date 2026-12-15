import { useState } from "react";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { FormMessage } from "../components/AuthUi";
import StatusBadge from "../components/StatusBadge";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints, getErrorMessage } from "../lib/api";
import { formatDate } from "../lib/format";

export default function AdminJobsPage() {
  const { data, loading, error, reload, setData } = useApiData(() => apiEndpoints.adminJobs("?limit=100"), []);
  const [busyId, setBusyId] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");

  const jobs = data?.data || [];

  async function handleRemove(job) {
    const ok = window.confirm(`Remove "${job.title}"? This will also remove its applications.`);
    if (!ok) return;
    setBusyId(job._id);
    setActionError("");
    setActionSuccess("");
    try {
      await apiEndpoints.adminRemoveJob(job._id);
      setData({ ...(data || {}), data: jobs.filter((item) => item._id !== job._id) });
      setActionSuccess(`Removed "${job.title}".`);
    } catch (err) {
      setActionError(getErrorMessage(err));
    } finally {
      setBusyId("");
    }
  }

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="admin" active="/admin-jobs" />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="!mb-2">Job Post Moderation</h2>
                <p className="text-sm text-slate-500">Review job posts and remove inappropriate or spam content.</p>
              </div>
              <button
                className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] bg-transparent px-4 py-2 text-sm font-semibold text-[#4F46E5] transition hover:bg-[#4F46E5] hover:text-white"
                onClick={reload}
                type="button"
              >
                Refresh
              </button>
            </div>

            <div className="mt-4">
              <FormMessage error={actionError} success={actionSuccess} />
            </div>

            {loading && <LoadingState label="Loading jobs..." />}
            {!loading && error && <ErrorState message={error} />}
            {!loading && !error && jobs.length === 0 && <EmptyState message="No jobs found." />}

            {!loading && !error && jobs.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b-2 border-[#E2E8F0]">
                      <th className="py-[10px]">Job Title</th>
                      <th className="py-[10px]">Company</th>
                      <th className="py-[10px]">Posted By</th>
                      <th className="py-[10px]">Date Posted</th>
                      <th className="py-[10px]">Status</th>
                      <th className="py-[10px]">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {jobs.map((job) => (
                      <tr className="border-b border-[#E2E8F0]" key={job._id}>
                        <td className="py-[15px] font-medium">{job.title}</td>
                        <td className="py-[15px]">{job.company?.name || job.companyName || "—"}</td>
                        <td className="py-[15px] text-sm text-slate-500">{job.postedBy?.email || job.postedBy?.name || "—"}</td>
                        <td className="py-[15px] text-sm text-slate-500">{formatDate(job.createdAt)}</td>
                        <td className="py-[15px]"><StatusBadge status={job.status} /></td>
                        <td className="py-[15px]">
                          <button
                            className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-red-300 bg-transparent px-3 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
                            disabled={busyId === job._id}
                            onClick={() => handleRemove(job)}
                            type="button"
                          >
                            {busyId === job._id ? "Removing..." : "Remove"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

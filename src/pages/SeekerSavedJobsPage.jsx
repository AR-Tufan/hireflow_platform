import { useState } from "react";
import { Link } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { useApiData } from "../hooks/useApiData";
import { useAuth } from "../context/AuthContext";
import { apiEndpoints, getErrorMessage } from "../lib/api";
import { companyNameOf, formatSalary } from "../lib/format";

export default function SeekerSavedJobsPage() {
  const { refreshUser } = useAuth();
  const { data, loading, error, setData } = useApiData(() => apiEndpoints.savedJobs(), []);
  const [removing, setRemoving] = useState("");
  const [message, setMessage] = useState("");
  const jobs = data?.data || [];

  async function remove(jobId) {
    setRemoving(jobId);
    setMessage("");
    try {
      await apiEndpoints.unsaveJob(jobId);
      setData({ ...data, data: jobs.filter((job) => String(job._id) !== String(jobId)) });
      await refreshUser();
      setMessage("Job removed from saved jobs.");
    } catch (err) {
      setMessage(getErrorMessage(err));
    } finally {
      setRemoving("");
    }
  }

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="seeker" active="/seeker-saved-jobs" />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]" data-api-area>
            <h2 className="mb-5">Saved Jobs</h2>
            {message && <p className="mb-4 text-sm text-slate-500">{message}</p>}

            {loading && <LoadingState label="Loading saved jobs..." />}
            {!loading && error && <ErrorState message={error} />}
            {!loading && !error && jobs.length === 0 && (
              <EmptyState message="You have not saved any jobs yet." />
            )}
            {!loading && !error && jobs.length > 0 && (
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
                {jobs.map((job) => (
                  <article className="job-card rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-sm" key={job._id}>
                    <h3 className="mb-1 text-lg font-bold">{job.title}</h3>
                    <p className="mb-4 text-sm text-slate-500">{companyNameOf(job)}</p>
                    <div className="mb-5 flex flex-wrap gap-2 text-xs">
                      <span className="rounded bg-slate-100 px-2 py-1">{job.location}</span>
                      <span className="rounded bg-slate-100 px-2 py-1">{job.jobType}</span>
                    </div>
                    <p className="mb-4 font-semibold text-emerald-600">{formatSalary(job)}</p>
                    <div className="flex gap-2">
                      <Link className="btn btn-outline flex-1 rounded-xl border border-[#4F46E5] px-3 py-2 text-center text-sm font-semibold text-[#4F46E5] no-underline hover:bg-[#4F46E5] hover:text-white" to={`/job-details?id=${job._id}`}>
                        View
                      </Link>
                      <button
                        className="btn btn-primary flex-1 rounded-xl bg-red-500 px-3 py-2 text-sm font-semibold text-white hover:bg-red-600 disabled:opacity-60"
                        disabled={removing === job._id}
                        onClick={() => remove(job._id)}
                        type="button"
                      >
                        {removing === job._id ? "Removing..." : "Remove"}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

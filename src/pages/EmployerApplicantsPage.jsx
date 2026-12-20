import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import StatusBadge from "../components/StatusBadge";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints } from "../lib/api";
import { formatDate } from "../lib/format";

export default function EmployerApplicantsPage() {
  const [params] = useSearchParams();
  const [sort, setSort] = useState("recent");
  const jobId = params.get("job");

  const jobState = useApiData(() => (jobId ? apiEndpoints.job(jobId) : Promise.resolve(null)), [jobId]);
  const applicantsState = useApiData(
    () => (jobId ? apiEndpoints.jobApplicants(jobId, `?sort=${sort}`) : Promise.resolve(null)),
    [jobId, sort]
  );

  const jobTitle = jobState.data?.data?.title;
  const applicants = applicantsState.data?.data || [];

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="employer" active="/employer-applicants" />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2>
                Applicants for: <span className="text-[#4F46E5]">{jobTitle || "selected job"}</span>
              </h2>
              <label className="text-sm text-slate-600">
                Sort by
                <select
                  className="mt-2 rounded-lg border border-[#E2E8F0] p-2 text-sm outline-none focus:border-[#4F46E5]"
                  onChange={(event) => setSort(event.target.value)}
                  value={sort}
                >
                  <option value="recent">Most recent</option>
                  <option value="score">Matching score</option>
                </select>
              </label>
            </div>
          </div>

          {!jobId && (
            <EmptyState message="Choose a job from My Posted Jobs to see its applicants." />
          )}

          {jobId && applicantsState.loading && <LoadingState label="Loading applicants..." />}
          {jobId && !applicantsState.loading && applicantsState.error && (
            <ErrorState message={applicantsState.error} />
          )}
          {jobId && !applicantsState.loading && !applicantsState.error && applicants.length === 0 && (
            <EmptyState message="No applications for this job yet." />
          )}

          {jobId && !applicantsState.loading && !applicantsState.error && applicants.length > 0 && (
            <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b-2 border-[#E2E8F0]">
                    <th className="py-[10px]">Candidate Name</th>
                    <th className="py-[10px]">Applied Date</th>
                    <th className="py-[10px]">Match Score</th>
                    <th className="py-[10px]">Status</th>
                    <th className="py-[10px]">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {applicants.map((application) => (
                    <tr className="border-b border-[#E2E8F0]" key={application._id}>
                      <td className="py-[15px]">
                        <strong>{application.applicant?.name || "Candidate"}</strong>
                        <br />
                        <span className="text-xs text-slate-500">{application.applicant?.email}</span>
                      </td>
                      <td className="py-[15px] text-sm text-slate-500">{formatDate(application.createdAt)}</td>
                      <td className="py-[15px]">
                        <span className="rounded-md bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-700">
                          {application.matchScore ?? 0}% Match
                        </span>
                        {application.ranking?.skillMatch !== undefined && (
                          <div className="mt-1 text-xs text-slate-500">
                            {application.ranking.skillMatch}% skills · {application.ranking.matchedCount ?? 0}/{application.ranking.requiredCount ?? 0} required
                          </div>
                        )}
                      </td>
                      <td className="py-[15px]"><StatusBadge status={application.status} /></td>
                      <td className="py-[15px]">
                        <Link
                          className="btn btn-primary inline-flex cursor-pointer items-center justify-center rounded-xl bg-[#4F46E5] px-3 py-1.5 text-xs font-semibold text-white no-underline shadow-sm transition hover:bg-[#4338CA]"
                          to={`/employer-applicant-detail?id=${application._id}`}
                        >
                          View Profile
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

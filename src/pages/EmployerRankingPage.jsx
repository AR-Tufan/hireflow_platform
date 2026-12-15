import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints } from "../lib/api";

function scoreColor(score) {
  if (score >= 80) return "#10B981";
  if (score >= 50) return "#f59e0b";
  return "#ef4444";
}

export default function EmployerRankingPage() {
  const [params, setParams] = useSearchParams();
  const jobsState = useApiData(() => apiEndpoints.myJobs(), []);
  const jobs = jobsState.data?.data || [];
  const selectedJobId = params.get("job") || jobs[0]?._id || "";

  useEffect(() => {
    if (!params.get("job") && jobs[0]?._id) {
      setParams({ job: jobs[0]._id }, { replace: true });
    }
  }, [jobs, params, setParams]);

  const rankingState = useApiData(
    () => (selectedJobId ? apiEndpoints.jobRanking(selectedJobId) : Promise.resolve(null)),
    [selectedJobId]
  );
  const ranked = rankingState.data?.data || [];
  const selectedJob = jobs.find((j) => j._id === selectedJobId);

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="employer" active="/employer-ranking" />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <h2>Smart Candidate Ranking</h2>
            <p className="mt-1 text-sm text-slate-500">
              Select a job to see candidates ranked by match score (computed from job skills vs. candidate resume skills).
            </p>

            {jobsState.loading && <div className="mt-4"><LoadingState label="Loading your jobs..." /></div>}
            {jobsState.error && <div className="mt-4"><ErrorState message={jobsState.error} /></div>}
            {!jobsState.loading && !jobsState.error && jobs.length === 0 && (
              <div className="mt-4"><EmptyState message="You have no jobs yet. Post a job to see candidate rankings." /></div>
            )}
            {!jobsState.loading && jobs.length > 0 && (
              <select
                className="mt-4 w-full max-w-[420px] rounded-lg border border-[#E2E8F0] p-3 text-sm outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100"
                onChange={(e) => setParams({ job: e.target.value })}
                value={selectedJobId}
              >
                {jobs.map((job) => (
                  <option key={job._id} value={job._id}>
                    {job.title} ({job.applicantsCount ?? 0} applicants)
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="text-base font-semibold text-slate-900">
                {selectedJob ? `Ranking for: ${selectedJob.title}` : "Candidate ranking"}
              </h3>
              {selectedJob && (
                <span className="text-xs text-slate-500">{selectedJob.applicantsCount ?? 0} total applicants</span>
              )}
            </div>

            {selectedJobId && rankingState.loading && <LoadingState label="Loading ranking..." />}
            {selectedJobId && !rankingState.loading && rankingState.error && <ErrorState message={rankingState.error} />}
            {selectedJobId && !rankingState.loading && !rankingState.error && ranked.length === 0 && (
              <EmptyState message="No applicants for this job yet. Once candidates apply, their match scores will appear here." />
            )}

            {!rankingState.loading && !rankingState.error && ranked.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b-2 border-[#E2E8F0]">
                      <th className="py-[10px]">Rank</th>
                      <th className="py-[10px]">Candidate</th>
                      <th className="py-[10px]">Experience</th>
                      <th className="py-[10px]">Match Score</th>
                      <th className="py-[10px]">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ranked.map((row) => {
                      const color = scoreColor(row.matchScore || 0);
                      return (
                        <tr className="border-b border-[#E2E8F0]" key={row.applicationId}>
                          <td className="py-[15px] text-lg font-bold" style={{ color: row.rank === 1 ? "#4F46E5" : "#64748B" }}>
                            {row.rank}
                          </td>
                          <td className="py-[15px]">
                            <strong>{row.candidate || "Candidate"}</strong>
                            <div className="text-xs text-slate-500">{row.email || ""}</div>
                          </td>
                          <td className="py-[15px] text-sm text-slate-600">
                            {row.yearsExperience ? `${row.yearsExperience} role(s)` : "—"}
                          </td>
                          <td className="py-[15px]">
                            <div className="flex items-center gap-3">
                              <div className="h-2 w-[120px] rounded bg-slate-200">
                                <div className="h-2 rounded" style={{ width: `${Math.min(100, row.matchScore || 0)}%`, background: color }} />
                              </div>
                              <strong style={{ color }}>{row.matchScore ?? 0}%</strong>
                            </div>
                          </td>
                          <td className="py-[15px]">
                            <Link
                              className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] bg-transparent px-3 py-1.5 text-xs font-semibold text-[#4F46E5] no-underline transition hover:bg-[#4F46E5] hover:text-white"
                              to={`/employer-applicant-detail?id=${row.applicationId}`}
                            >
                              View Profile
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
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

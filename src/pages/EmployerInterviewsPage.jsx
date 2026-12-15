import { Link } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import StatusBadge from "../components/StatusBadge";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints } from "../lib/api";

function formatDateTime(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export default function EmployerInterviewsPage() {
  const { data, loading, error, reload } = useApiData(() => apiEndpoints.interviews(), []);
  const interviews = data?.data || [];

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="employer" active="/employer-interviews" />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="dashboard-box flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div>
              <h2>Scheduled Interviews</h2>
              <p className="mt-1 text-sm text-slate-500">
                To schedule a new interview, open a candidate and use “Schedule Interview”.
              </p>
            </div>
            <div className="flex gap-2">
              <Link
                className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] bg-transparent px-4 py-2 text-sm font-semibold text-[#4F46E5] no-underline transition hover:bg-[#4F46E5] hover:text-white"
                to="/employer-jobs"
              >
                Go to My Jobs
              </Link>
              <button
                className="inline-flex cursor-pointer items-center justify-center rounded-xl bg-[#4F46E5] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#4338CA]"
                onClick={reload}
                type="button"
              >
                Refresh
              </button>
            </div>
          </div>

          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            {loading && <LoadingState label="Loading interviews..." />}
            {!loading && error && <ErrorState message={error} />}
            {!loading && !error && interviews.length === 0 && (
              <EmptyState message="No interviews scheduled yet. Pick a candidate from an applicants list to schedule one." />
            )}

            {!loading && !error && interviews.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b-2 border-[#E2E8F0]">
                      <th className="py-[10px]">Candidate</th>
                      <th className="py-[10px]">Job Position</th>
                      <th className="py-[10px]">Date &amp; Time</th>
                      <th className="py-[10px]">Platform</th>
                      <th className="py-[10px]">Status</th>
                      <th className="py-[10px]">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {interviews.map((interview) => (
                      <tr className="border-b border-[#E2E8F0]" key={interview._id}>
                        <td className="py-[15px] font-medium">
                          {interview.applicant?.name || "Candidate"}
                          <div className="text-xs text-slate-500">{interview.applicant?.email || ""}</div>
                        </td>
                        <td className="py-[15px]">{interview.job?.title || "—"}</td>
                        <td className="py-[15px] text-sm text-slate-600">{formatDateTime(interview.dateTime)}</td>
                        <td className="py-[15px]">
                          {interview.meetingLink ? (
                            <a className="text-[#4F46E5] underline" href={interview.meetingLink} rel="noreferrer" target="_blank">
                              {interview.platform || "Link"}
                            </a>
                          ) : (
                            interview.platform || "—"
                          )}
                        </td>
                        <td className="py-[15px]"><StatusBadge status={interview.status} /></td>
                        <td className="py-[15px]">
                          {interview.application?._id ? (
                            <Link
                              className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] bg-transparent px-3 py-1.5 text-xs font-semibold text-[#4F46E5] no-underline transition hover:bg-[#4F46E5] hover:text-white"
                              to={`/employer-applicant-detail?id=${interview.application._id}`}
                            >
                              View candidate
                            </Link>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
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

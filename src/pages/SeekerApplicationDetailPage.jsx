import { Link, useSearchParams } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import StatusBadge from "../components/StatusBadge";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints } from "../lib/api";
import { formatDate } from "../lib/format";

function formatDateTime(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

const STAGE_ORDER = ["Application Submitted", "Under Review", "Shortlisted", "Interview", "Hired", "Rejected"];

export default function SeekerApplicationDetailPage() {
  const [params] = useSearchParams();
  const id = params.get("id");

  const appState = useApiData(() => (id ? apiEndpoints.application(id) : Promise.resolve(null)), [id]);
  const interviewState = useApiData(
    () => (id ? apiEndpoints.interviews(`?application=${encodeURIComponent(id)}&limit=10`) : Promise.resolve(null)),
    [id]
  );

  const application = appState.data?.data;
  const job = application?.job || {};
  const company = application?.company || {};
  const interviews = interviewState.data?.data || [];
  const interview = interviews[0];

  const timeline = Array.isArray(application?.timeline) ? application.timeline : [];
  const reached = new Set(timeline.map((t) => t.stage));
  // Always show at least submitted; include reached stages in a sensible order.
  const stages = STAGE_ORDER.filter((s) => s === "Application Submitted" || reached.has(s) || s === application?.status);
  const currentStage = application?.status === "Pending" ? "Application Submitted" : application?.status;

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="seeker" active="/seeker-application-detail" />

        <main className="dashboard-content flex flex-col gap-6">
          {!id && <EmptyState message="Select an application to view its details." />}
          {id && appState.loading && <LoadingState label="Loading application..." />}
          {id && !appState.loading && appState.error && <ErrorState message={appState.error} />}

          {id && !appState.loading && !appState.error && application && (
            <>
              <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2>{job.title || "Job application"}</h2>
                    <p className="mt-1 text-sm text-slate-500">
                      {company.name || job.companyName || "Company"} &bull; Applied on {formatDate(application.createdAt)}
                    </p>
                  </div>
                  <StatusBadge status={application.status} />
                </div>

                <div className="relative mt-6 pl-[30px] before:absolute before:bottom-0 before:left-2 before:top-0 before:w-0.5 before:bg-[#E2E8F0] before:content-['']">
                  {stages.map((stage) => {
                    const entry = timeline.find((t) => t.stage === stage);
                    const isCurrent = stage === currentStage || (currentStage === "Under Review" && stage === "Under Review");
                    const isDone = reached.has(stage) && !isCurrent;
                    const dotClass = isCurrent ? "bg-[#4F46E5]" : isDone ? "bg-[#10B981]" : "bg-[#E2E8F0]";
                    const description =
                      entry?.description ||
                      (stage === "Application Submitted" ? "Your application was successfully submitted." : "Pending.");
                    return (
                      <div className="relative mb-[25px]" key={stage}>
                        <div className={`absolute left-[-30px] top-[2px] h-[18px] w-[18px] rounded-full border-[3px] border-white ${dotClass}`} />
                        <div>
                          <h4 className="font-semibold text-slate-900">
                            {stage}
                            {isCurrent ? " (Current stage)" : ""}
                          </h4>
                          <p className="text-sm text-slate-600">{description}</p>
                          {entry?.at && <p className="mt-1 text-xs text-slate-400">{formatDateTime(entry.at)}</p>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
                <h3>Interview details</h3>
                {interviewState.loading && <div className="mt-3"><LoadingState label="Loading interview details..." /></div>}
                {!interviewState.loading && interviewState.error && <div className="mt-3"><ErrorState message={interviewState.error} /></div>}
                {!interviewState.loading && !interviewState.error && !interview && (
                  <p className="mt-2 text-sm text-slate-500">
                    {application.status === "Interview" || application.status === "Shortlisted"
                      ? "No interview has been scheduled yet. You'll see the time and location here once the employer schedules it."
                      : "No interview scheduled for this application."}
                  </p>
                )}
                {!interviewState.loading && !interviewState.error && interview && (
                  <div className="mt-4 grid gap-3 text-sm text-slate-700 sm:grid-cols-2">
                    <p><span className="font-medium text-slate-900">When:</span> {formatDateTime(interview.dateTime)}</p>
                    <p><span className="font-medium text-slate-900">Platform:</span> {interview.platform || "—"}</p>
                    <p className="sm:col-span-2">
                      <span className="font-medium text-slate-900">Where / link:</span>{" "}
                      {interview.meetingLink ? (
                        <a className="text-[#4F46E5] underline break-all" href={interview.meetingLink} rel="noreferrer" target="_blank">
                          {interview.meetingLink}
                        </a>
                      ) : interview.location ? (
                        interview.location
                      ) : (
                        "—"
                      )}
                    </p>
                    {interview.notes ? (
                      <p className="sm:col-span-2">
                        <span className="font-medium text-slate-900">Notes from employer:</span> {interview.notes}
                      </p>
                    ) : null}
                    <p><span className="font-medium text-slate-900">Status:</span> {interview.status || "—"}</p>
                  </div>
                )}
              </div>

              <div className="flex gap-3">
                <Link className="text-sm font-semibold text-[#4F46E5] no-underline" to="/seeker-applications">← Back to applications</Link>
                {job._id && <Link className="text-sm font-semibold text-slate-600 no-underline hover:text-[#4F46E5]" to={`/job-details?id=${job._id}`}>View job</Link>}
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

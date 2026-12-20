import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { FormMessage } from "../components/AuthUi";
import StatusBadge from "../components/StatusBadge";
import SecureFileLink from "../components/SecureFileLink";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints, getErrorMessage } from "../lib/api";
import { formatDate } from "../lib/format";

function matchLabel(score) {
  if (score >= 80) return { text: "Excellent Match", color: "#10B981", desc: "The candidate has most of the required skills for this position." };
  if (score >= 60) return { text: "Good Match", color: "#4F46E5", desc: "The candidate meets many of the required skills for this position." };
  if (score >= 40) return { text: "Fair Match", color: "#f59e0b", desc: "The candidate has some of the required skills, but gaps remain." };
  return { text: "Low Match", color: "#ef4444", desc: "The candidate is missing many of the required skills for this position." };
}

function experienceText(item) {
  const role = [item?.role, item?.company].filter(Boolean).join(" at ");
  const dates = [item?.startDate, item?.endDate].filter(Boolean).join(" - ");
  return [role || "Experience", dates].filter(Boolean).join(" | ");
}

function educationText(item) {
  const degree = [item?.degree, item?.field].filter(Boolean).join(" in ");
  const years = [item?.startYear, item?.endYear].filter(Boolean).join(" - ");
  return [degree || "Education", item?.school, years ? `(${years})` : ""].filter(Boolean).join(" — ");
}

export default function EmployerApplicantDetailPage() {
  const [params] = useSearchParams();
  const id = params.get("id");
  const { data, loading, error, setData } = useApiData(
    () => (id ? apiEndpoints.application(id) : Promise.resolve(null)),
    [id]
  );
  const [action, setAction] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");
  const [interviewForm, setInterviewForm] = useState({
    dateTime: "",
    platform: "Google Meet",
    meetingLink: "",
    notes: "",
  });
  const [scheduling, setScheduling] = useState(false);
  const [interviewError, setInterviewError] = useState("");
  const [interviewSuccess, setInterviewSuccess] = useState("");

  const application = data?.data;
  const applicant = application?.applicant || {};
  const resume = applicant?.resume || {};
  const job = application?.job || {};
  const score = Math.max(0, Math.min(100, Number(application?.matchScore) || 0));
  const match = matchLabel(score);
  const hasCv = Boolean(application?.resumeUrl || resume?.resumeUrl);
  const cvViewPath = hasCv ? apiEndpoints.applicationResumeFilePath(id) : "";
  const cvDownloadPath = hasCv ? apiEndpoints.applicationResumeFilePath(id, true) : "";
  const cvName = resume?.resumeFileName || "Candidate CV";

  async function handleStatus(nextAction) {
    if (!id) return;
    setAction(nextAction);
    setActionError("");
    setActionSuccess("");
    try {
      const response =
        nextAction === "shortlist"
          ? await apiEndpoints.shortlistApplication(id)
          : await apiEndpoints.rejectApplication(id);
      setData({ ...data, data: response.data });
      setActionSuccess(response.message || "Application updated.");
    } catch (err) {
      setActionError(getErrorMessage(err));
    } finally {
      setAction("");
    }
  }

  async function handleScheduleInterview(event) {
    event.preventDefault();
    if (!id) return;
    if (!interviewForm.dateTime) {
      setInterviewError("Please choose an interview date and time.");
      return;
    }
    setScheduling(true);
    setInterviewError("");
    setInterviewSuccess("");
    try {
      const response = await apiEndpoints.scheduleInterview({
        application: id,
        dateTime: new Date(interviewForm.dateTime).toISOString(),
        platform: interviewForm.platform,
        meetingLink: interviewForm.meetingLink.trim(),
        notes: interviewForm.notes.trim(),
      });
      // reflect status change locally
      setData({ ...data, data: { ...application, status: "Interview" } });
      setInterviewSuccess(response.message || "Interview scheduled.");
      setInterviewForm((current) => ({ ...current, meetingLink: "", notes: "" }));
    } catch (err) {
      setInterviewError(getErrorMessage(err));
    } finally {
      setScheduling(false);
    }
  }

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="employer" active="/employer-applicant-detail" />

        <main className="dashboard-content flex flex-col gap-6">
          {!id && <EmptyState message="Select an applicant from the applicants list to view details." />}
          {id && loading && <LoadingState label="Loading applicant details..." />}
          {id && !loading && error && <ErrorState message={error} />}

          {id && !loading && !error && application && (
            <>
              <div className="dashboard-box ![display:flex] ![justify-content:space-between] ![align-items:center] ![gap:16px] ![flex-wrap:wrap] rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
                <div>
                  <div className="flex flex-wrap items-center gap-3">
                    <h2 className="!mb-0">{applicant.name || "Candidate"}</h2>
                    <StatusBadge status={application.status} />
                  </div>
                  <p className="![color:#64748B] ![margin-top:6px]">
                    {[applicant.email, applicant.phone, applicant.location].filter(Boolean).join(" | ") || "No contact details available"}
                  </p>
                  <p className="![color:#64748B] ![font-size:14px] ![margin-top:4px]">
                    Applied for <strong>{job.title || "Job"}</strong>
                    {job.companyName ? ` at ${job.companyName}` : ""}
                    {application.createdAt ? ` • ${formatDate(application.createdAt)}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-3">
                  <button
                    className="btn btn-primary inline-flex cursor-pointer items-center justify-center rounded-xl bg-[#4F46E5] px-5 py-3 text-center font-semibold text-white shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-[#4338CA] hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60"
                    disabled={action === "reject" || application.status === "Shortlisted"}
                    onClick={() => handleStatus("shortlist")}
                    type="button"
                  >
                    {action === "shortlist" ? "Shortlisting..." : application.status === "Shortlisted" ? "Shortlisted" : "Shortlist"}
                  </button>
                  <button
                    className="btn btn-outline ![color:red] ![border-color:red] inline-flex cursor-pointer items-center justify-center rounded-xl border bg-transparent px-5 py-3 text-center font-semibold text-red-600 shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-red-50 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60"
                    disabled={action === "shortlist" || application.status === "Rejected"}
                    onClick={() => handleStatus("reject")}
                    type="button"
                  >
                    {action === "reject" ? "Rejecting..." : application.status === "Rejected" ? "Rejected" : "Reject"}
                  </button>
                </div>
              </div>

              <FormMessage error={actionError} success={actionSuccess} />

              <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
                <h3>Job Match Analysis</h3>
                <p className="![font-size:14px] ![color:#64748B] ![margin-bottom:15px]">
                  Comparing candidate profile with: <strong>{job.title || "Selected job"}</strong>
                </p>

                <div className="match-container mb-5 flex items-center gap-6 rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] p-5">
                  <div
                    className="match-circle flex h-20 w-20 shrink-0 items-center justify-center rounded-full text-xl font-bold text-[#0F172A]"
                    style={{ background: `conic-gradient(${match.color} ${score}%, #E2E8F0 0)` }}
                  >
                    <div className="match-circle-inner flex h-[65px] w-[65px] items-center justify-center rounded-full bg-[#EEF2FF]">
                      {score}%
                    </div>
                  </div>
                  <div>
                    <h3 style={{ color: match.color }}>{match.text}</h3>
                    <p className="![font-size:14px]">{match.desc}</p>
                  </div>
                </div>

                <div className="grid gap-5 md:grid-cols-2">
                  <div>
                    <strong className="![color:#166534]">✅ Matched Skills</strong>
                    <div className="skill-list mt-[10px] flex flex-wrap gap-2">
                      {(application.matchedSkills || []).length ? (
                        application.matchedSkills.map((skill) => (
                          <span className="skill-tag skill-match rounded-full border border-[#bbf7d0] bg-[#dcfce7] px-3 py-[5px] text-[13px] font-medium text-[#166534]" key={`m-${skill}`}>
                            {skill}
                          </span>
                        ))
                      ) : (
                        <span className="text-sm text-[#64748B]">No matched skills recorded.</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <strong className="![color:#991b1b]">❌ Missing Skills</strong>
                    <div className="skill-list mt-[10px] flex flex-wrap gap-2">
                      {(application.missingSkills || []).length ? (
                        application.missingSkills.map((skill) => (
                          <span className="skill-tag skill-missing rounded-full border border-[#fecaca] bg-[#fee2e2] px-3 py-[5px] text-[13px] font-medium text-[#991b1b]" key={`x-${skill}`}>
                            {skill}
                          </span>
                        ))
                      ) : (
                        <span className="text-sm text-[#64748B]">No missing skills recorded.</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="mt-5 rounded-xl border border-[#E2E8F0] bg-slate-50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-sm text-slate-800">Score breakdown</strong>
                    <span className="text-xs font-semibold text-[#4F46E5]">
                      Skill match: {application.ranking?.skillMatch ?? 0}%
                    </span>
                  </div>
                  {(application.ranking?.breakdown || []).length ? (
                    <div className="mt-3 grid gap-2 md:grid-cols-2">
                      {application.ranking.breakdown.map((component) => (
                        <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs" key={component.key}>
                          <div className="flex justify-between font-semibold text-slate-700">
                            <span>{component.label}</span>
                            <span>{component.score}% × {component.effectiveWeight}% = {component.contribution}%</span>
                          </div>
                          <p className="mt-1 text-slate-500">{component.reason}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500">No breakdown recorded for this application.</p>
                  )}
                  <p className="mt-3 text-xs text-slate-500">{application.ranking?.explanation || ""}</p>
                  {application.ranking?.extraction?.status && application.ranking.extraction.status !== "ok" && (
                    <p className="mt-1 text-xs text-amber-700">
                      CV note: {application.ranking.extraction.message}
                    </p>
                  )}
                  {(application.ranking?.relevantExperience?.available || application.ranking?.relevantProjects?.available) && (
                    <p className="mt-1 text-xs text-slate-500">
                      Relevant experience: {application.ranking.relevantExperience?.available ? `${application.ranking.relevantExperience.relevantCount}/${application.ranking.relevantExperience.total}` : "n/a"} ·
                      Relevant projects: {application.ranking.relevantProjects?.available ? `${application.ranking.relevantProjects.relevantCount}/${application.ranking.relevantProjects.total}` : "n/a"}
                    </p>
                  )}
                </div>
              </div>

              <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
                <h3>Schedule Interview</h3>
                <p className="mt-1 text-sm text-slate-500">
                  Pick this candidate for an interview. Scheduling will notify the candidate and mark the application as Interview.
                </p>
                <form className="mt-4 grid gap-4 md:grid-cols-2" onSubmit={handleScheduleInterview}>
                  <label className="block text-sm font-medium text-slate-700">
                    Date &amp; time
                    <input
                      className="mt-2 w-full rounded-lg border border-[#E2E8F0] p-3 text-sm outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100"
                      type="datetime-local"
                      value={interviewForm.dateTime}
                      onChange={(e) => setInterviewForm((c) => ({ ...c, dateTime: e.target.value }))}
                      required
                    />
                  </label>
                  <label className="block text-sm font-medium text-slate-700">
                    Platform
                    <select
                      className="mt-2 w-full rounded-lg border border-[#E2E8F0] p-3 text-sm outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100"
                      value={interviewForm.platform}
                      onChange={(e) => setInterviewForm((c) => ({ ...c, platform: e.target.value }))}
                    >
                      <option>Google Meet</option>
                      <option>Zoom</option>
                      <option>Microsoft Teams</option>
                      <option>Phone</option>
                      <option>Onsite</option>
                    </select>
                  </label>
                  <label className="block text-sm font-medium text-slate-700 md:col-span-2">
                    Meeting link / location (optional)
                    <input
                      className="mt-2 w-full rounded-lg border border-[#E2E8F0] p-3 text-sm outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100"
                      type="text"
                      placeholder="https://meet.google.com/... or office address"
                      value={interviewForm.meetingLink}
                      onChange={(e) => setInterviewForm((c) => ({ ...c, meetingLink: e.target.value }))}
                    />
                  </label>
                  <label className="block text-sm font-medium text-slate-700 md:col-span-2">
                    Notes (optional)
                    <textarea
                      className="mt-2 w-full rounded-lg border border-[#E2E8F0] p-3 text-sm outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100"
                      rows={3}
                      placeholder="Anything the candidate should know..."
                      value={interviewForm.notes}
                      onChange={(e) => setInterviewForm((c) => ({ ...c, notes: e.target.value }))}
                    />
                  </label>
                  <div className="md:col-span-2 flex flex-wrap items-center gap-3">
                    <button
                      className="btn btn-primary inline-flex cursor-pointer items-center justify-center rounded-xl bg-[#4F46E5] px-5 py-3 text-center font-semibold text-white shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-[#4338CA] hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60"
                      disabled={scheduling}
                      type="submit"
                    >
                      {scheduling ? "Scheduling..." : "Schedule Interview"}
                    </button>
                    <span className="text-xs text-slate-500">Current status: {application.status || "—"}</span>
                  </div>
                  <div className="md:col-span-2">
                    <FormMessage error={interviewError} success={interviewSuccess} />
                  </div>
                </form>
              </div>

              <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
                <h3>Candidate Profile</h3>

                <div className="![margin-top:10px]">
                  <strong>Skills:</strong>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {(resume.skills || []).length ? (
                      resume.skills.map((skill, index) => (
                        <span className="rounded-[5px] bg-[#F8FAFC] px-[10px] py-[5px] text-xs" key={`${skill}-${index}`}>
                          {skill}
                        </span>
                      ))
                    ) : (
                      <span className="text-sm text-[#64748B]">No skills provided.</span>
                    )}
                  </div>
                </div>

                <div className="![margin-top:16px]">
                  <strong>Experience:</strong>
                  {(resume.experience || []).length ? (
                    <ul className="mt-2 flex flex-col gap-2 text-sm">
                      {resume.experience.map((item, index) => (
                        <li key={item?._id || `exp-${index}`}>
                          {experienceText(item)}
                          {item?.description ? <div className="text-[#64748B]">{item.description}</div> : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-sm text-[#64748B]">No experience provided.</p>
                  )}
                </div>

                <div className="![margin-top:16px]">
                  <strong>Education:</strong>
                  {(resume.education || []).length ? (
                    <ul className="mt-2 flex flex-col gap-2 text-sm">
                      {resume.education.map((item, index) => (
                        <li key={item?._id || `edu-${index}`}>{educationText(item)}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-sm text-[#64748B]">No education provided.</p>
                  )}
                </div>

                {resume.summary ? (
                  <div className="![margin-top:16px]">
                    <strong>Summary:</strong>
                    <p className="mt-1 text-sm text-[#475569]">{resume.summary}</p>
                  </div>
                ) : null}

                <div className="![margin-top:20px] flex flex-wrap gap-3">
                  {hasCv ? (
                    <>
                      <SecureFileLink
                        className="btn btn-primary inline-flex cursor-pointer items-center justify-center rounded-xl bg-[#4F46E5] px-5 py-3 text-center font-semibold text-white no-underline shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-[#4338CA] hover:shadow-md disabled:opacity-60"
                        path={cvViewPath}
                      >
                        View CV
                      </SecureFileLink>
                      <SecureFileLink
                        className="btn btn-outline inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] bg-transparent px-5 py-3 text-center font-semibold text-[#4F46E5] no-underline shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-[#4F46E5] hover:text-white hover:shadow-md disabled:opacity-60"
                        download={cvName}
                        path={cvDownloadPath}
                      >
                        Download CV
                      </SecureFileLink>
                    </>
                  ) : (
                    <span className="text-sm text-[#64748B]">No CV uploaded for this application.</span>
                  )}
                </div>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import SecureFileLink from "../components/SecureFileLink";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints, getErrorMessage } from "../lib/api";

function scoreColor(score) {
  if (score >= 80) return "#10B981";
  if (score >= 50) return "#f59e0b";
  return "#ef4444";
}

function ScoreBar({ label, score, suffix = "%" }) {
  const value = Math.max(0, Math.min(100, Number(score) || 0));
  return (
    <div className="min-w-[160px]">
      <div className="mb-1 flex items-center justify-between text-xs text-slate-500">
        <span>{label}</span>
        <strong style={{ color: scoreColor(value) }}>{value}{suffix}</strong>
      </div>
      <div className="h-2 w-full rounded bg-slate-200">
        <div className="h-2 rounded" style={{ width: `${value}%`, background: scoreColor(value) }} />
      </div>
    </div>
  );
}

function SkillTags({ title, skills, tone }) {
  const tones = {
    match: "border-emerald-200 bg-emerald-50 text-emerald-700",
    missing: "border-red-200 bg-red-50 text-red-700",
    preferred: "border-indigo-200 bg-indigo-50 text-indigo-700",
  };
  return (
    <div>
      <div className="mb-2 text-xs font-semibold text-slate-600">{title}</div>
      <div className="flex flex-wrap gap-2">
        {(skills || []).length ? (
          skills.map((skill, index) => (
            <span
              className={`rounded-full border px-3 py-1 text-xs font-medium ${tones[tone] || tones.match}`}
              key={`${skill}-${index}`}
            >
              {skill}
            </span>
          ))
        ) : (
          <span className="text-xs text-slate-400">None</span>
        )}
      </div>
    </div>
  );
}

function BulletList({ title, items, tone = "slate" }) {
  if (!items || items.length === 0) return null;
  const styles = {
    slate: "border-slate-200 bg-slate-50 text-slate-700",
    green: "border-emerald-200 bg-emerald-50 text-emerald-800",
    amber: "border-amber-200 bg-amber-50 text-amber-800",
  };
  return (
    <div className={`rounded-xl border p-3 ${styles[tone] || styles.slate}`}>
      <div className="mb-1 text-xs font-semibold">{title}</div>
      <ul className="m-0 list-disc space-y-1 pl-4 text-xs">
        {items.map((item, index) => (
          <li key={`${item}-${index}`}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function relevanceLabel(value) {
  if (!value || !value.available) return "Not available";
  return `${value.relevantCount}/${value.total} relevant`;
}

export default function EmployerRankingPage() {
  const [params, setParams] = useSearchParams();
  const [sort, setSort] = useState("score-desc");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");

  const jobsState = useApiData(() => apiEndpoints.myJobs(), []);
  const accessState = useApiData(() => apiEndpoints.subscriptionAccess(), []);
  const jobs = jobsState.data?.data || [];
  const access = accessState.data?.data;
  const aiRankingAvailable =
    access?.isAdmin || access?.premiumFeatures?.includes("advanced_insights");
  const aiCreditsAvailable =
    access?.isAdmin || Number(access?.aiCredits ?? 0) >= 2;
  const selectedJobId = params.get("job") || jobs[0]?._id || "";

  // Keep the URL in sync with the selected job without triggering extra API calls.
  if (!params.get("job") && jobs[0]?._id) {
    setParams({ job: jobs[0]._id }, { replace: true });
  }

  const rankingState = useApiData(
    () => (selectedJobId ? apiEndpoints.jobRanking(selectedJobId) : Promise.resolve(null)),
    [selectedJobId]
  );
  const ranked = rankingState.data?.data || [];
  const aiNotice = rankingState.data?.meta?.notice || "";
  const selectedJob = jobs.find((job) => job._id === selectedJobId);

  const displayed = [...ranked].sort((a, b) => {
    const diff = (Number(a.matchScore) || 0) - (Number(b.matchScore) || 0);
    return sort === "score-asc" ? diff : -diff;
  });

  async function handleRefresh(ai = false) {
    if (!selectedJobId) return;
    setRefreshing(true);
    setRefreshError("");
    try {
      // The refresh endpoint returns the updated ranking directly, so no extra GET is needed.
      const response = await apiEndpoints.refreshJobRanking(selectedJobId, { ai });
      rankingState.setData(response);
    } catch (error) {
      setRefreshError(getErrorMessage(error));
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="employer" active="/employer-ranking" />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <h2>AI-Powered Candidate Ranking</h2>
            <p className="mt-1 text-sm text-slate-500">
              CVs are analysed once with Google Gemini and cached. Each applicant&apos;s score is computed transparently from required skills (50%), relevant experience (20%), education (10%), projects (10%) and semantic relevance (10%). Scores are decision support, never automatic rejections.
            </p>

            {jobsState.loading && <div className="mt-4"><LoadingState label="Loading your jobs..." /></div>}
            {jobsState.error && <div className="mt-4"><ErrorState message={jobsState.error} /></div>}
            {!jobsState.loading && !jobsState.error && jobs.length === 0 && (
              <div className="mt-4"><EmptyState message="You have no jobs yet. Post a job to see candidate rankings." /></div>
            )}
            {!jobsState.loading && jobs.length > 0 && (
              <div className="mt-4 flex flex-wrap items-end gap-3">
                <label className="min-w-[240px] flex-1 text-sm text-slate-600">
                  Select job
                  <select
                    className="mt-2 w-full rounded-lg border border-[#E2E8F0] p-3 text-sm outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100"
                    onChange={(event) => setParams({ job: event.target.value })}
                    value={selectedJobId}
                  >
                    {jobs.map((job) => (
                      <option key={job._id} value={job._id}>
                        {job.title} ({job.applicantsCount ?? 0} applicants)
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm text-slate-600">
                  Sort by score
                  <select
                    className="mt-2 rounded-lg border border-[#E2E8F0] p-3 text-sm outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100"
                    onChange={(event) => setSort(event.target.value)}
                    value={sort}
                  >
                    <option value="score-desc">Highest first</option>
                    <option value="score-asc">Lowest first</option>
                  </select>
                </label>
                <button
                  className="rounded-xl border border-[#4F46E5] px-4 py-3 text-sm font-semibold text-[#4F46E5] transition hover:bg-[#4F46E5] hover:text-white disabled:opacity-60"
                  disabled={refreshing || rankingState.loading}
                  onClick={() => handleRefresh(false)}
                  type="button"
                >
                  {refreshing ? "Refreshing..." : "Recalculate"}
                </button>
                <button
                  className="rounded-xl bg-[#4F46E5] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#4338CA] disabled:opacity-60"
                  disabled={
                    refreshing ||
                    rankingState.loading ||
                    !aiRankingAvailable ||
                    !aiCreditsAvailable
                  }
                  onClick={() => handleRefresh(true)}
                  title="Regenerate Gemini semantic insights (uses API quota, cached when unavailable)"
                  type="button"
                >
                  Refresh AI Insights
                </button>
              </div>
            )}
            {aiNotice && (
              <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                {aiNotice}
              </div>
            )}
            {!accessState.loading && !accessState.error && (
              <div className="mt-3 text-sm text-slate-600">
                Current AI credits:{" "}
                <strong className="text-slate-900">
                  {access?.isAdmin ? "Admin exempt" : access?.aiCredits ?? 0}
                </strong>
              </div>
            )}
            {refreshError && <div className="mt-3"><ErrorState message={refreshError} /></div>}
            {!accessState.loading && !accessState.error && !aiRankingAvailable && (
              <div className="mt-3 rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-800">
                AI semantic ranking is a Premium feature.{" "}
                <Link className="font-semibold underline" to="/pricing">Upgrade your plan</Link>.
              </div>
            )}
            {!accessState.loading && !accessState.error && aiRankingAvailable && !aiCreditsAvailable && (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                Insufficient AI credits. Current balance: {access?.aiCredits ?? 0}. You need 2 credits
                for an AI semantic refresh.
              </div>
            )}
          </div>

          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-base font-semibold text-slate-900">
                {selectedJob ? `Ranking for: ${selectedJob.title}` : "Candidate ranking"}
              </h3>
              {selectedJob && (
                <span className="text-xs text-slate-500">{ranked.length} ranked applicant(s)</span>
              )}
            </div>

            {selectedJobId && rankingState.loading && <LoadingState label="Loading AI ranking..." />}
            {selectedJobId && !rankingState.loading && rankingState.error && <ErrorState message={rankingState.error} />}
            {selectedJobId && !rankingState.loading && !rankingState.error && ranked.length === 0 && (
              <EmptyState message="No applicants for this job yet. Once candidates apply, their match scores will appear here." />
            )}

            {!rankingState.loading && !rankingState.error && displayed.length > 0 && (
              <div className="flex flex-col gap-4">
                {displayed.map((row, index) => {
                  const color = scoreColor(row.matchScore || 0);
                  const profile = row.profile || {};
                  const semantic = row.semanticRelevance;
                  return (
                    <article className="rounded-2xl border border-[#E2E8F0] p-5" key={row.applicationId}>
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="flex items-start gap-4">
                          <div
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold"
                            style={{ background: `${color}1A`, color }}
                          >
                            #{index + 1}
                          </div>
                          <div>
                            <h4 className="m-0 text-lg font-semibold text-slate-900">{row.candidate || "Candidate"}</h4>
                            <p className="m-0 text-xs text-slate-500">
                              {[profile.headline, row.location, row.email, row.phone].filter(Boolean).join(" | ") || "No profile details"}
                            </p>
                            <p className="mt-1 text-xs text-slate-500">
                              Experience: {relevanceLabel(row.relevantExperience)} · Projects: {relevanceLabel(row.relevantProjects)}
                              {profile.yearsOfExperience != null && ` · ${profile.yearsOfExperience} yrs evidenced`}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-5">
                          <ScoreBar label="Overall match" score={row.matchScore} />
                          <ScoreBar label="Skill match" score={row.skillMatch} />
                          {semantic?.available && <ScoreBar label="AI semantic" score={semantic.score} />}
                          <div className="flex flex-wrap gap-2">
                            <Link
                              className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] px-3 py-2 text-xs font-semibold text-[#4F46E5] no-underline transition hover:bg-[#4F46E5] hover:text-white"
                              to={`/employer-applicant-detail?id=${row.applicationId}`}
                            >
                              View Profile
                            </Link>
                            {row.hasCv && (
                              <SecureFileLink
                                className="inline-flex cursor-pointer items-center justify-center rounded-xl bg-[#4F46E5] px-3 py-2 text-xs font-semibold text-white no-underline transition hover:bg-[#4338CA] disabled:opacity-60"
                                path={apiEndpoints.applicationResumeFilePath(row.applicationId)}
                              >
                                View CV
                              </SecureFileLink>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="mt-4 grid gap-4 lg:grid-cols-3">
                        <SkillTags title="Matched required skills" skills={row.matchedSkills} tone="match" />
                        <SkillTags title="Missing required skills" skills={row.missingSkills} tone="missing" />
                        <SkillTags title="Preferred skills matched" skills={row.preferredSkillsMatched} tone="preferred" />
                      </div>

                      {(row.aiSummary || row.strengths?.length || row.improvementAreas?.length) && (
                        <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/40 p-4">
                          <div className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
                            AI Candidate Insights
                          </div>
                          {row.aiSummary && <p className="mt-2 text-sm text-slate-700">{row.aiSummary}</p>}
                          {row.strengths?.length > 0 && <div className="mt-3"><BulletList title="Strengths" items={row.strengths} tone="green" /></div>}
                          {row.improvementAreas?.length > 0 && <div className="mt-3"><BulletList title="Improvement Areas" items={row.improvementAreas} tone="amber" /></div>}
                          {semantic?.rationale && (
                            <p className="mt-3 text-xs text-slate-500">Semantic relevance: {semantic.rationale}</p>
                          )}
                        </div>
                      )}

                      {row.aiNotice && (
                        <p className="mt-3 text-xs text-amber-700">AI note: {row.aiNotice}</p>
                      )}

                      <div className="mt-4 border-t border-slate-100 pt-3">
                        <div className="text-xs font-semibold text-slate-600">Ranking explanation</div>
                        <p className="mt-1 text-xs text-slate-500">
                          {row.explanation || "Score breakdown is not available for this application."}
                        </p>
                        {row.extraction?.status && row.extraction.status !== "ok" && (
                          <p className="mt-1 text-xs text-amber-700">CV note: {row.extraction.message}</p>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

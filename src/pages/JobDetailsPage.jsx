import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { useApiData } from "../hooks/useApiData";
import { useAuth } from "../context/AuthContext";
import { apiEndpoints, getErrorMessage } from "../lib/api";
import { companyNameOf, formatDate, formatSalary } from "../lib/format";

const primaryButton =
  "btn btn-primary btn-block mb-[10px] inline-flex w-full cursor-pointer items-center justify-center rounded-xl bg-[#4F46E5] px-5 py-3 text-center text-base font-semibold text-white shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-[#4338CA] hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0";
const outlineButton =
  "btn btn-outline btn-block inline-flex w-full cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] bg-transparent px-5 py-3 text-center text-base font-semibold text-[#4F46E5] shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-[#4F46E5] hover:text-white hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60";

function ListItems({ title, items }) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return (
    <>
      <h3>{title}</h3>
      <ul className="list-disc pl-5">
        {items.map((item, index) => (
          <li key={`${title}-${index}`}>{item}</li>
        ))}
      </ul>
    </>
  );
}

export default function JobDetailsPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user, isAuthenticated, refreshUser } = useAuth();
  const jobId = params.get("id");
  const [coverLetter, setCoverLetter] = useState("");
  const [applied, setApplied] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState("");
  const [applySuccess, setApplySuccess] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");

  const jobState = useApiData(() => (jobId ? apiEndpoints.job(jobId) : Promise.resolve(null)), [jobId]);
  const job = jobState.data?.data;

  useEffect(() => {
    setApplied(Boolean(job?.alreadyApplied));
    setApplyError("");
    setApplySuccess("");
  }, [job?._id, job?.alreadyApplied]);

  const isSaved = Boolean(user?.savedJobs?.some((id) => String(id) === String(jobId)));

  async function handleApply(event) {
    event.preventDefault();
    if (!isAuthenticated) {
      navigate("/login", {
        state: { from: `/job-details?id=${jobId}`, notice: "Please log in to apply for this job." },
      });
      return;
    }
    if (user?.role !== "seeker") {
      setApplyError("Only job seekers can apply to jobs.");
      return;
    }

    setApplying(true);
    setApplyError("");
    setApplySuccess("");
    try {
      await apiEndpoints.apply(jobId, { coverLetter });
      setApplied(true);
      setApplySuccess("Application submitted successfully.");
    } catch (err) {
      setApplyError(getErrorMessage(err));
    } finally {
      setApplying(false);
    }
  }

  async function handleSave() {
    if (!isAuthenticated) {
      navigate("/login", {
        state: { from: `/job-details?id=${jobId}`, notice: "Please log in to save this job." },
      });
      return;
    }

    setSaving(true);
    setSaveMessage("");
    try {
      if (isSaved) await apiEndpoints.unsaveJob(jobId);
      else await apiEndpoints.saveJob(jobId);
      await refreshUser();
      setSaveMessage(isSaved ? "Removed from saved jobs." : "Job saved.");
    } catch (err) {
      setSaveMessage(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (!jobId) {
    return (
      <div className="container mx-auto max-w-[1280px] px-5 py-10">
        <EmptyState message="Select a job from the browse page to see its details." />
        <div className="mt-4 text-center">
          <Link className="font-semibold text-[#4F46E5] no-underline" to="/browse-jobs">Browse jobs</Link>
        </div>
      </div>
    );
  }

  if (jobState.loading) {
    return (
      <div className="container mx-auto max-w-[1280px] px-5 py-10">
        <LoadingState label="Loading job details..." />
      </div>
    );
  }

  if (jobState.error || !job) {
    return (
      <div className="container mx-auto max-w-[1280px] px-5 py-10">
        <ErrorState message={jobState.error || "Job not found."} />
      </div>
    );
  }

  const company = companyNameOf(job);
  const companyId = job.company?._id;

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="job-details-layout grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <main className="job-main-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-sm">
          <h2 className="text-2xl font-bold text-[#0F172A]">{job.title}</h2>
          <div className="job-meta mb-6 mt-2 text-sm text-slate-500">
            <strong className="text-[#4F46E5]">{company}</strong> &bull; {job.location} &bull; {job.jobType}
          </div>

          {job.skills?.length > 0 && (
            <div className="mb-6 flex flex-wrap gap-2">
              {job.skills.map((skill) => (
                <span className="rounded-[5px] bg-[#F8FAFC] px-[10px] py-[5px] text-xs" key={skill}>{skill}</span>
              ))}
            </div>
          )}

          <h3>Job Description</h3>
          <p className="whitespace-pre-line text-sm leading-7 text-slate-600">{job.description || "No description provided."}</p>

          <ListItems title="Responsibilities" items={job.responsibilities} />
          <ListItems title="Requirements" items={job.requirements} />
        </main>

        <aside className="job-side-box h-fit rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-sm" data-api-area>
          <div className="mb-5 text-center">
            <div className="company-logo mx-auto mb-[10px] flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-xl bg-[#F8FAFC] text-2xl font-bold text-[#4F46E5]">
              {company.charAt(0).toUpperCase()}
            </div>
            <h3>{company}</h3>
            {companyId && (
              <Link className="text-sm text-[#4F46E5] no-underline" to={`/company-profile?id=${companyId}`}>
                View Company Profile
              </Link>
            )}
          </div>

          <div className="mb-5 border-t border-[#E2E8F0] pt-4 text-sm">
            <p className="mb-2"><strong>Salary:</strong> {formatSalary(job)}</p>
            <p className="mb-2"><strong>Deadline:</strong> {formatDate(job.applicationDeadline)}</p>
            <p className="mb-2"><strong>Applicants:</strong> {job.applicantCount ?? job.applicantsCount ?? 0}</p>
            <p><strong>Status:</strong> {job.status}</p>
          </div>

          {applySuccess && (
            <p className="mb-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-700" role="status">{applySuccess}</p>
          )}
          {applyError && (
            <p className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">{applyError}</p>
          )}

          {user?.role === "seeker" && !applied && (
            <form className="mb-4" data-api-form onSubmit={handleApply}>
              <label className="mb-2 block text-sm font-medium" htmlFor="cover-letter">Cover letter (optional)</label>
              <textarea
                className="mb-3 w-full rounded-xl border border-[#E2E8F0] p-3 text-sm outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100"
                id="cover-letter"
                onChange={(event) => setCoverLetter(event.target.value)}
                placeholder="Tell the employer why you are a great fit..."
                rows={4}
                value={coverLetter}
              />
              <button className={primaryButton} disabled={applying} type="submit">
                {applying ? "Submitting..." : "Apply Now"}
              </button>
            </form>
          )}

          {applied && (
            <button className={primaryButton} disabled type="button">✓ Already Applied</button>
          )}

          {(!isAuthenticated || user?.role !== "seeker") && !applied && (
            <button className={primaryButton} onClick={handleApply} type="button">
              {isAuthenticated ? "Employers cannot apply" : "Login to Apply"}
            </button>
          )}

          <button className={outlineButton} disabled={saving} onClick={handleSave} type="button">
            {saving ? "Saving..." : isSaved ? "Saved ✓" : "Save Job"}
          </button>
          {saveMessage && <p className="mt-3 text-center text-xs text-slate-500">{saveMessage}</p>}
        </aside>
      </div>
    </div>
  );
}

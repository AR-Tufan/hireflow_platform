import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import { ErrorState, LoadingState } from "../components/AsyncState";
import { FormMessage, submitButtonClass } from "../components/AuthUi";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints, getErrorMessage } from "../lib/api";
import { normalizeSalary } from "../lib/format";

const fieldClass =
  "[&_label]:mb-2 [&_label]:block [&_label]:text-sm [&_label]:font-medium [&_input]:w-full [&_input]:rounded-lg [&_input]:border [&_input]:border-[#E2E8F0] [&_input]:p-3 [&_input]:outline-none [&_select]:w-full [&_select]:rounded-lg [&_select]:border [&_select]:border-[#E2E8F0] [&_select]:p-3 [&_select]:outline-none [&_textarea]:w-full [&_textarea]:rounded-lg [&_textarea]:border [&_textarea]:border-[#E2E8F0] [&_textarea]:p-3 [&_input:focus]:border-[#4F46E5] [&_input:focus]:ring-4 [&_input:focus]:ring-indigo-100 [&_select:focus]:border-[#4F46E5] [&_textarea:focus]:border-[#4F46E5]";

const emptyForm = {
  title: "",
  category: "IT & Software",
  jobType: "Full Time",
  location: "Dhaka, Bangladesh",
  salary: "৳ ",
  skills: "",
  preferredSkills: "",
  description: "",
  applicationDeadline: "",
};

function Field({ label, name, children }) {
  return (
    <div className={`form-group mb-5 ${fieldClass}`}>
      <label htmlFor={name}>{label}</label>
      {children}
    </div>
  );
}

export default function EmployerCreateJobPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const editId = params.get("id") || "";
  const isEditing = Boolean(editId);

  const metaState = useApiData(() => apiEndpoints.meta(), []);
  const jobState = useApiData(
    () => (isEditing ? apiEndpoints.job(editId) : Promise.resolve(null)),
    [editId]
  );

  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const categories = metaState.data?.data?.categories || ["IT & Software", "Engineering", "Marketing", "Finance", "Design", "Other"];
  const jobTypes = metaState.data?.data?.jobTypes || ["Full Time", "Part Time", "Remote", "Contract", "Internship"];

  useEffect(() => {
    const job = jobState.data?.data;
    if (!isEditing || !job) {
      if (!isEditing) setForm(emptyForm);
      return;
    }
    setForm({
      title: job.title || "",
      category: job.category || "IT & Software",
      jobType: job.jobType || "Full Time",
      location: job.location || "",
      salary: job.salary || "৳ ",
      skills: (job.skills || []).join(", "),
      preferredSkills: (job.preferredSkills || []).join(", "),
      description: job.description || "",
      applicationDeadline: job.applicationDeadline ? String(job.applicationDeadline).slice(0, 10) : "",
    });
  }, [isEditing, jobState.data]);

  function update(event) {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const payload = {
        ...form,
        salary: normalizeSalary(form.salary),
        skills: form.skills.split(",").map((item) => item.trim()).filter(Boolean),
        preferredSkills: form.preferredSkills.split(",").map((item) => item.trim()).filter(Boolean),
      };
      if (!payload.applicationDeadline) delete payload.applicationDeadline;

      if (isEditing) {
        await apiEndpoints.updateJob(editId, payload);
        navigate("/employer-jobs", {
          state: {
            notice: "Job updated and sent for admin verification. It is hidden from job seekers until approved.",
          },
        });
      } else {
        await apiEndpoints.createJob(payload);
        navigate("/employer-jobs", { state: { notice: "Job published successfully." } });
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  if (isEditing && jobState.loading) {
    return (
      <div className="container mx-auto max-w-[1280px] px-5">
        <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
          <Sidebar role="employer" active="/employer-jobs" />
          <main className="dashboard-content">
            <LoadingState label="Loading job details..." />
          </main>
        </div>
      </div>
    );
  }

  if (isEditing && (jobState.error || !jobState.data?.data)) {
    return (
      <div className="container mx-auto max-w-[1280px] px-5">
        <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
          <Sidebar role="employer" active="/employer-jobs" />
          <main className="dashboard-content">
            <ErrorState message={jobState.error || "Job not found."} />
            <Link className="text-sm font-semibold text-[#4F46E5] no-underline" to="/employer-jobs">
              ← Back to My Jobs
            </Link>
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="employer" active={isEditing ? "/employer-jobs" : "/employer-create-job"} />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <h2 className="mb-2">{isEditing ? "Edit Job Post" : "Create a New Job Post"}</h2>
            {isEditing && (
              <p className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                Saving changes sends this job for admin verification. It will be hidden from job listings until an admin approves it.
              </p>
            )}
            {metaState.loading && <LoadingState label="Loading options..." />}
            {metaState.error && <ErrorState message={metaState.error} />}

            <form data-api-form onSubmit={handleSubmit}>
              <FormMessage error={error} />
              <Field label="Job Title" name="title">
                <input id="title" name="title" onChange={update} placeholder="e.g. Senior Frontend Developer" required type="text" value={form.title} />
              </Field>

              <div className="grid gap-x-5 md:grid-cols-2">
                <Field label="Category" name="category">
                  <select id="category" name="category" onChange={update} value={form.category}>
                    {categories.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </Field>
                <Field label="Job Type" name="jobType">
                  <select id="jobType" name="jobType" onChange={update} value={form.jobType}>
                    {jobTypes.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </Field>
                <Field label="Location" name="location">
                  <input id="location" name="location" onChange={update} placeholder="e.g. Dhaka, Bangladesh" type="text" value={form.location} />
                </Field>
                <Field label="Salary Range (Optional)" name="salary">
                  <input id="salary" name="salary" onChange={update} placeholder="e.g. ৳ 50,000 - 80,000" type="text" value={form.salary} />
                </Field>
              </div>

              <Field label="Required Skills (Comma separated)" name="skills">
                <input id="skills" name="skills" onChange={update} placeholder="e.g. React.js, Node.js, MongoDB" type="text" value={form.skills} />
              </Field>
              <Field label="Preferred Skills (Optional, Comma separated)" name="preferredSkills">
                <input id="preferredSkills" name="preferredSkills" onChange={update} placeholder="e.g. TypeScript, Docker, AWS" type="text" value={form.preferredSkills} />
              </Field>
              <Field label="Job Description & Requirements" name="description">
                <textarea id="description" name="description" onChange={update} placeholder="Write job details here..." rows={6} value={form.description} />
              </Field>
              <Field label="Application Deadline" name="applicationDeadline">
                <input id="applicationDeadline" name="applicationDeadline" onChange={update} type="date" value={form.applicationDeadline} />
              </Field>

              <div className="flex flex-wrap gap-3">
                <button className={submitButtonClass} disabled={loading} type="submit">
                  {loading ? (isEditing ? "Saving..." : "Publishing...") : isEditing ? "Save Changes" : "Publish Job"}
                </button>
                <Link className="btn btn-outline inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] px-5 py-3 text-center font-semibold text-[#4F46E5] no-underline transition hover:bg-[#4F46E5] hover:text-white" to="/employer-jobs">
                  Cancel
                </Link>
              </div>
            </form>
          </div>
        </main>
      </div>
    </div>
  );
}

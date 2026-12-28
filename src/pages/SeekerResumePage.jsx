import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import { ErrorState, LoadingState } from "../components/AsyncState";
import { FormMessage } from "../components/AuthUi";
import { useAuth } from "../context/AuthContext";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints, getErrorMessage } from "../lib/api";
import { formatDate } from "../lib/format";

const MAX_CV_SIZE = 5 * 1024 * 1024;

const fieldClass =
  "[&_label]:mb-2 [&_label]:block [&_label]:text-sm [&_label]:font-medium [&_input]:w-full [&_input]:rounded-lg [&_input]:border [&_input]:border-[#E2E8F0] [&_input]:p-3 [&_input]:outline-none [&_textarea]:w-full [&_textarea]:rounded-lg [&_textarea]:border [&_textarea]:border-[#E2E8F0] [&_textarea]:p-3 [&_textarea]:outline-none [&_input:focus]:border-[#4F46E5] [&_input:focus]:ring-4 [&_input:focus]:ring-indigo-100 [&_textarea:focus]:border-[#4F46E5] [&_textarea:focus]:ring-4 [&_textarea:focus]:ring-indigo-100";

const primaryButtonClass =
  "inline-flex cursor-pointer items-center justify-center rounded-xl bg-[#4F46E5] px-5 py-3 text-center font-semibold text-white shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-[#4338CA] hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0";

const outlineButtonClass =
  "btn btn-outline inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] bg-transparent px-5 py-3 text-center font-semibold text-[#4F46E5] shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-[#4F46E5] hover:text-white hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0";

const educationFields = ["school", "degree", "field", "startYear", "endYear"];

function toEducationRows(education = []) {
  return education.map((item) =>
    Object.fromEntries(educationFields.map((key) => [key, item?.[key] || ""]).concat([["_id", item?._id]]))
  );
}

export default function SeekerResumePage() {
  const { refreshUser } = useAuth();
  const { data, loading, error, setData } = useApiData(() => apiEndpoints.resume(), []);
  const accessState = useApiData(() => apiEndpoints.subscriptionAccess(), []);
  const resume = data?.data || {};
  const access = accessState.data?.data;
  const aiReviewAvailable =
    access?.isAdmin || access?.premiumFeatures?.includes("ai_cv_review");
  const aiCreditsAvailable =
    access?.isAdmin || Number(access?.aiCredits ?? 0) >= 2;
  const fileInputRef = useRef(null);

  const [selectedFile, setSelectedFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [uploadSuccess, setUploadSuccess] = useState("");

  const [editing, setEditing] = useState(false);
  const [education, setEducation] = useState([]);
  const [skillsText, setSkillsText] = useState("");
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const [editSuccess, setEditSuccess] = useState("");

  useEffect(() => {
    setEducation(toEducationRows(data?.data?.education));
    setSkillsText((data?.data?.skills || []).join(", "));
  }, [data]);

  function chooseFile(file) {
    setUploadError("");
    setUploadSuccess("");
    if (!file) return;

    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
      setSelectedFile(null);
      setUploadError("Please choose a PDF file.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    if (file.size > MAX_CV_SIZE) {
      setSelectedFile(null);
      setUploadError("Your CV must be 5MB or smaller.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setSelectedFile(file);
  }

  async function handleUpload(event) {
    event.preventDefault();
    if (!selectedFile) {
      setUploadError("Please select your CV first.");
      return;
    }

    setUploading(true);
    setUploadError("");
    setUploadSuccess("");

    const formData = new FormData();
    formData.append("resume", selectedFile);

    try {
      const response = await apiEndpoints.uploadResume(formData);
      setData({ ...data, data: response.data });
      await refreshUser();
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setUploadSuccess(response.message || "CV uploaded and saved successfully.");
    } catch (err) {
      setUploadError(getErrorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete() {
    if (!resume.resumeUrl) return;
    if (!window.confirm("Delete your current CV? You can upload a new one afterward.")) return;

    setDeleting(true);
    setUploadError("");
    setUploadSuccess("");

    try {
      const response = await apiEndpoints.deleteResume();
      setData({ ...data, data: response.data });
      await refreshUser();
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setUploadSuccess(response.message || "CV deleted successfully.");
    } catch (err) {
      setUploadError(getErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  function updateEducation(index, key, value) {
    setEducation((rows) =>
      rows.map((row, rowIndex) => (rowIndex === index ? { ...row, [key]: value } : row))
    );
  }

  function addEducation() {
    setEducation((rows) => [...rows, Object.fromEntries(educationFields.map((key) => [key, ""]))]);
  }

  function removeEducation(index) {
    setEducation((rows) => rows.filter((_, rowIndex) => rowIndex !== index));
  }

  async function handleSaveInfo(event) {
    event.preventDefault();
    setEditError("");
    setEditSuccess("");

    const rows = education
      .map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([key, value]) => [key, typeof value === "string" ? value.trim() : value])
        )
      )
      .filter((row) => educationFields.some((key) => row[key]));

    if (rows.some((row) => !row.school || !row.degree)) {
      setEditError("Every education entry needs a school and a degree.");
      return;
    }

    const skills = [...new Set(skillsText.split(/[,\n]/).map((skill) => skill.trim()).filter(Boolean))];

    setSaving(true);
    try {
      const response = await apiEndpoints.updateResume({ skills, education: rows });
      setData({ ...data, data: response.data });
      await refreshUser();
      setEditing(false);
      setEditSuccess("Resume information saved successfully.");
    } catch (err) {
      setEditError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="seeker" active="/seeker-resume" />

        <main className="dashboard-content flex flex-col gap-6" data-api-area>
          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <h2 className="!mb-5">Upload Your CV</h2>

            {loading ? (
              <LoadingState label="Loading your CV..." />
            ) : error ? (
              <ErrorState message={error} />
            ) : (
              <>
                <FormMessage error={uploadError} success={uploadSuccess} />
                {!accessState.loading && !accessState.error && !aiReviewAvailable && (
                  <div className="mb-5 rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-800">
                    Premium AI CV review is locked.{" "}
                    <Link className="font-semibold underline" to="/pricing">Upgrade your plan</Link>.
                    Normal CV upload and profile editing remain available.
                  </div>
                )}
                {!accessState.loading && !accessState.error && aiReviewAvailable && !aiCreditsAvailable && (
                  <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                    Insufficient AI credits for premium CV review. Current balance: {access?.aiCredits ?? 0}.
                    Normal CV upload will continue without AI analysis.
                  </div>
                )}
                {!accessState.loading && !accessState.error && aiReviewAvailable && aiCreditsAvailable && (
                  <div className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
                    Premium AI CV review is enabled. Current AI credits:{" "}
                    <strong>{access?.isAdmin ? "Admin exempt" : access?.aiCredits ?? 0}</strong>.
                  </div>
                )}
                {resume.analysis?.status && resume.analysis.status !== "ok" && (
                  <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800" role="status">
                    CV analysis: {resume.analysis.message}
                  </div>
                )}
                {resume.analysis?.status === "ok" && (
                  <p className="mt-3 text-xs text-slate-500">
                    Detected {resume.analysis.skills?.length || 0} skill(s) from {resume.analysis.pageCount || 1} page(s).
                  </p>
                )}

                <div
                  className="cursor-pointer rounded-2xl border-2 border-dashed border-[#C7D2FE] bg-[#F5F7FF] px-6 py-10 text-center transition hover:border-[#4F46E5]"
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    chooseFile(event.dataTransfer.files?.[0]);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <div className="mb-2 text-[40px] text-[#4F46E5]">📄</div>
                  <h3 className="!mb-2">Drag &amp; Drop your PDF here</h3>
                  <p className="!mb-4 text-sm text-[#64748B]">or click to browse from your computer</p>
                  <button
                    className="btn btn-primary inline-flex cursor-pointer items-center justify-center rounded-xl bg-[#4F46E5] px-5 py-3 font-semibold text-white shadow-sm transition hover:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-60"
                    disabled={uploading}
                    onClick={(event) => {
                      event.stopPropagation();
                      fileInputRef.current?.click();
                    }}
                    type="button"
                  >
                    Select File
                  </button>
                  <p className="mt-3 text-xs text-[#64748B]">Supported format: PDF only (Max 5MB)</p>
                  <input
                    accept="application/pdf,.pdf"
                    className="hidden"
                    onChange={(event) => chooseFile(event.target.files?.[0])}
                    ref={fileInputRef}
                    type="file"
                  />
                </div>

                {selectedFile && (
                  <p className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm text-slate-600">
                    Selected: <strong>{selectedFile.name}</strong> ({(selectedFile.size / 1024 / 1024).toFixed(2)} MB)
                  </p>
                )}

                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <button
                    className={primaryButtonClass}
                    disabled={uploading || deleting || !selectedFile}
                    onClick={handleUpload}
                    type="button"
                  >
                    {uploading ? "Uploading..." : resume.resumeUrl ? "Replace CV" : "Upload CV"}
                  </button>
                  {resume.resumeUrl && (
                    <>
                      <a
                        className={outlineButtonClass}
                        href={apiEndpoints.myResumeFile()}
                        rel="noreferrer"
                        target="_blank"
                      >
                        View CV
                      </a>
                      <a className={outlineButtonClass} download={resume.resumeFileName || "resume.pdf"} href={apiEndpoints.myResumeFile(true)}>
                        Download CV
                      </a>
                      <button
                        className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-red-200 bg-red-50 px-5 py-3 text-center font-semibold text-red-600 shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-red-100 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0"
                        disabled={uploading || deleting}
                        onClick={handleDelete}
                        type="button"
                      >
                        {deleting ? "Deleting..." : "Delete CV"}
                      </button>
                    </>
                  )}
                </div>

                {resume.resumeUrl && (
                  <p className="mt-3 text-sm text-[#64748B]">
                    {resume.resumeFileName || "Your CV"} · Uploaded {formatDate(resume.resumeUploadedAt)}
                  </p>
                )}
              </>
            )}
          </div>

          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="!mb-0">Resume Information</h3>
              {!editing && !loading && !error && (
                <button
                  className={outlineButtonClass}
                  onClick={() => {
                    setEditing(true);
                    setEditError("");
                    setEditSuccess("");
                  }}
                  type="button"
                >
                  Edit Information
                </button>
              )}
            </div>

            {loading ? (
              <div className="mt-5">
                <LoadingState label="Loading your information..." />
              </div>
            ) : error ? (
              <div className="mt-5">
                <ErrorState message={error} />
              </div>
            ) : editing ? (
              <form className="mt-5" data-api-form onSubmit={handleSaveInfo}>
                <FormMessage error={editError} success={editSuccess} />

                <div className={`form-group mb-6 ${fieldClass}`}>
                  <label htmlFor="resume-skills">Skills (comma separated)</label>
                  <textarea
                    id="resume-skills"
                    onChange={(event) => setSkillsText(event.target.value)}
                    placeholder="React.js, Node.js, MongoDB"
                    rows={3}
                    value={skillsText}
                  />
                </div>

                <h4 className="!mb-3">Education</h4>
                <div className="flex flex-col gap-4">
                  {education.map((row, index) => (
                    <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4" key={row._id || `new-${index}`}>
                      <div className={`grid gap-4 md:grid-cols-2 ${fieldClass}`}>
                        <div className="form-group">
                          <label htmlFor={`school-${index}`}>School / University</label>
                          <input
                            id={`school-${index}`}
                            onChange={(event) => updateEducation(index, "school", event.target.value)}
                            placeholder="University of Dhaka"
                            type="text"
                            value={row.school}
                          />
                        </div>
                        <div className="form-group">
                          <label htmlFor={`degree-${index}`}>Degree</label>
                          <input
                            id={`degree-${index}`}
                            onChange={(event) => updateEducation(index, "degree", event.target.value)}
                            placeholder="B.Sc"
                            type="text"
                            value={row.degree}
                          />
                        </div>
                        <div className="form-group">
                          <label htmlFor={`field-${index}`}>Field of Study</label>
                          <input
                            id={`field-${index}`}
                            onChange={(event) => updateEducation(index, "field", event.target.value)}
                            placeholder="Computer Science"
                            type="text"
                            value={row.field}
                          />
                        </div>
                        <div className="form-group">
                          <label htmlFor={`years-${index}`}>Years</label>
                          <div className="flex gap-3">
                            <input
                              aria-label="Start year"
                              id={`years-${index}`}
                              onChange={(event) => updateEducation(index, "startYear", event.target.value)}
                              placeholder="2019"
                              type="text"
                              value={row.startYear}
                            />
                            <input
                              aria-label="End year"
                              onChange={(event) => updateEducation(index, "endYear", event.target.value)}
                              placeholder="2023"
                              type="text"
                              value={row.endYear}
                            />
                          </div>
                        </div>
                      </div>
                      <button
                        className="mt-3 text-sm font-semibold text-red-600 hover:underline"
                        onClick={() => removeEducation(index)}
                        type="button"
                      >
                        Remove this entry
                      </button>
                    </div>
                  ))}
                  {education.length === 0 && (
                    <p className="text-sm text-[#64748B]">No education added yet. Add your first entry below.</p>
                  )}
                </div>

                <button className={`${outlineButtonClass} mt-4`} onClick={addEducation} type="button">
                  + Add Education
                </button>

                <div className="mt-6 flex flex-wrap gap-3">
                  <button className={primaryButtonClass} disabled={saving} type="submit">
                    {saving ? "Saving..." : "Save Information"}
                  </button>
                  <button
                    className="inline-flex cursor-pointer items-center rounded-xl px-5 py-3 font-semibold text-slate-600 hover:bg-slate-100"
                    onClick={() => setEditing(false)}
                    type="button"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <>
                <FormMessage success={editSuccess} />
                <p className="!mb-4 text-sm text-[#64748B]">
                  Review the details saved with your resume. Use Edit Information to update them.
                </p>

                <div className="!mb-4">
                  <strong>Skills:</strong>
                  <br />
                  {(resume.skills || []).length ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {resume.skills.map((skill, index) => (
                        <span
                          className="rounded-[5px] bg-[#F8FAFC] px-[10px] py-[5px] text-xs"
                          key={`${skill}-${index}`}
                        >
                          {skill}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-sm text-[#64748B]">No skills saved yet.</span>
                  )}
                </div>

                <div>
                  <strong>Education:</strong>
                  <br />
                  {(resume.education || []).length ? (
                    <ul className="mt-2 flex flex-col gap-2">
                      {resume.education.map((item, index) => (
                        <li className="text-sm" key={item?._id || `education-${index}`}>
                          {[item.degree, item.field].filter(Boolean).join(" in ") || "Education"}
                          {item.school ? ` — ${item.school}` : ""}
                          {(item.startYear || item.endYear) && (
                            <span className="text-[#64748B]"> ({item.startYear || "?"} - {item.endYear || "Present"})</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-sm text-[#64748B]">No education saved yet.</span>
                  )}
                </div>
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

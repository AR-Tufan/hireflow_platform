import { useEffect, useRef, useState } from "react";
import Sidebar from "../components/Sidebar";
import { FormMessage, submitButtonClass } from "../components/AuthUi";
import { useAuth } from "../context/AuthContext";
import { apiEndpoints, getErrorMessage } from "../lib/api";

const fieldClass =
  "[&_label]:mb-2 [&_label]:block [&_label]:text-sm [&_label]:font-medium [&_input]:w-full [&_input]:rounded-lg [&_input]:border [&_input]:border-[#E2E8F0] [&_input]:p-3 [&_input]:outline-none [&_input]:font-[Manrope,sans-serif] [&_textarea]:w-full [&_textarea]:rounded-lg [&_textarea]:border [&_textarea]:border-[#E2E8F0] [&_textarea]:p-3 [&_textarea]:font-[Manrope,sans-serif] [&_input:focus]:border-[#4F46E5] [&_input:focus]:ring-4 [&_input:focus]:ring-indigo-100 [&_textarea:focus]:border-[#4F46E5] [&_textarea:focus]:ring-4 [&_textarea:focus]:ring-indigo-100";
const outlineButtonClass =
  "inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] bg-transparent px-5 py-3 text-center font-semibold text-[#4F46E5] shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-[#4F46E5] hover:text-white hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0";
const MAX_CV_SIZE = 5 * 1024 * 1024;

export default function SeekerProfilePage() {
  const { user, refreshUser } = useAuth();
  const fileInputRef = useRef(null);
  const [form, setForm] = useState({
    name: "",
    email: "",
    phone: "",
    location: "",
    summary: "",
  });
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [saving, setSaving] = useState(false);
  const [selectedCv, setSelectedCv] = useState(null);
  const [cvUploading, setCvUploading] = useState(false);
  const [cvDeleting, setCvDeleting] = useState(false);
  const [cvError, setCvError] = useState("");
  const [cvSuccess, setCvSuccess] = useState("");

  useEffect(() => {
    setForm({
      name: user?.name || "",
      email: user?.email || "",
      phone: user?.phone || "",
      location: user?.location || "",
      summary: user?.resume?.summary || "",
    });
  }, [
    user?._id,
    user?.name,
    user?.email,
    user?.phone,
    user?.location,
    user?.resume?.summary,
  ]);

  function update(event) {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSuccess("");
    setSaving(true);

    try {
      await apiEndpoints.updateMe({
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        location: form.location.trim(),
        resume: { summary: form.summary.trim() },
      });
      await refreshUser();
      setSuccess("Profile updated successfully.");
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  function chooseCv(file) {
    setCvError("");
    setCvSuccess("");
    if (!file) return;
    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
      setSelectedCv(null);
      setCvError("Please choose a PDF file.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    if (file.size > MAX_CV_SIZE) {
      setSelectedCv(null);
      setCvError("Your CV must be 5MB or smaller.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setSelectedCv(file);
  }

  async function handleCvUpload() {
    if (!selectedCv) {
      setCvError("Please select your CV first.");
      return;
    }
    setCvUploading(true);
    setCvError("");
    setCvSuccess("");
    const formData = new FormData();
    formData.append("resume", selectedCv);
    try {
      const response = await apiEndpoints.uploadResume(formData);
      await refreshUser();
      setSelectedCv(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setCvSuccess(response.message || "CV uploaded successfully.");
    } catch (err) {
      setCvError(getErrorMessage(err));
    } finally {
      setCvUploading(false);
    }
  }

  async function handleCvDelete() {
    if (!user?.resume?.resumeUrl) return;
    if (!window.confirm("Delete your current CV? You can upload a new one afterward.")) return;
    setCvDeleting(true);
    setCvError("");
    setCvSuccess("");
    try {
      const response = await apiEndpoints.deleteResume();
      await refreshUser();
      setSelectedCv(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setCvSuccess(response.message || "CV deleted successfully.");
    } catch (err) {
      setCvError(getErrorMessage(err));
    } finally {
      setCvDeleting(false);
    }
  }

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="seeker" active="/seeker-profile" />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <h2 className="!mb-5">Update Profile</h2>

            <form data-api-form onSubmit={handleSubmit}>
              <FormMessage error={error} success={success} />

              <div className="grid gap-x-5 gap-y-2 md:grid-cols-2">
                <div className={`form-group mb-5 ${fieldClass}`}>
                  <label htmlFor="name">Full Name</label>
                  <input
                    id="name"
                    name="name"
                    onChange={update}
                    placeholder="Enter your full name"
                    required
                    type="text"
                    value={form.name}
                  />
                </div>

                <div className={`form-group mb-5 ${fieldClass}`}>
                  <label htmlFor="email">Email Address</label>
                  <input
                    id="email"
                    name="email"
                    onChange={update}
                    placeholder="Enter email"
                    required
                    type="email"
                    value={form.email}
                  />
                </div>

                <div className={`form-group mb-5 ${fieldClass}`}>
                  <label htmlFor="phone">Phone Number</label>
                  <input
                    id="phone"
                    name="phone"
                    onChange={update}
                    placeholder="Enter phone"
                    type="text"
                    value={form.phone}
                  />
                </div>

                <div className={`form-group mb-5 ${fieldClass}`}>
                  <label htmlFor="location">Location</label>
                  <input
                    id="location"
                    name="location"
                    onChange={update}
                    placeholder="City, Country"
                    type="text"
                    value={form.location}
                  />
                </div>
              </div>

              <div className={`form-group mb-5 ${fieldClass}`}>
                <label htmlFor="summary">Professional Summary</label>
                <textarea
                  id="summary"
                  name="summary"
                  onChange={update}
                  placeholder="Write a short summary..."
                  rows={4}
                  value={form.summary}
                />
              </div>

              <button className={submitButtonClass} disabled={saving} type="submit">
                {saving ? "Saving..." : "Save Changes"}
              </button>
            </form>
          </div>

          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <h3 className="!mb-2">CV / Resume</h3>
            <p className="!mb-5 text-sm text-[#64748B]">
              Upload your CV as a PDF. After uploading, you can view, delete, or replace it.
            </p>
            <FormMessage error={cvError} success={cvSuccess} />

            <div className="flex flex-col gap-4">
              <input
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(event) => chooseCv(event.target.files?.[0])}
                ref={fileInputRef}
                type="file"
              />

              <div className="flex flex-wrap items-center gap-3">
                <button
                  className={outlineButtonClass}
                  disabled={cvUploading || cvDeleting}
                  onClick={() => fileInputRef.current?.click()}
                  type="button"
                >
                  {user?.resume?.resumeUrl ? "Choose New CV" : "Choose CV"}
                </button>
                <button
                  className={submitButtonClass}
                  disabled={cvUploading || cvDeleting || !selectedCv}
                  onClick={handleCvUpload}
                  type="button"
                >
                  {cvUploading ? "Uploading..." : user?.resume?.resumeUrl ? "Replace CV" : "Upload CV"}
                </button>
                {user?.resume?.resumeUrl && (
                  <>
                    <a
                      className={outlineButtonClass}
                      href={apiEndpoints.myResumeFile()}
                      rel="noreferrer"
                      target="_blank"
                    >
                      View CV
                    </a>
                    <a
                      className={outlineButtonClass}
                      download={user.resume.resumeFileName || "resume.pdf"}
                      href={apiEndpoints.myResumeFile(true)}
                    >
                      Download CV
                    </a>
                    <button
                      className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-red-200 bg-red-50 px-5 py-3 text-center font-semibold text-red-600 shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-red-100 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0"
                      disabled={cvUploading || cvDeleting}
                      onClick={handleCvDelete}
                      type="button"
                    >
                      {cvDeleting ? "Deleting..." : "Delete CV"}
                    </button>
                  </>
                )}
              </div>

              {selectedCv && (
                <p className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm text-slate-600">
                  Selected: <strong>{selectedCv.name}</strong> ({(selectedCv.size / 1024 / 1024).toFixed(2)} MB)
                </p>
              )}

              {user?.resume?.resumeUrl ? (
                <p className="text-sm text-[#64748B]">
                  Current CV: <strong>{user.resume.resumeFileName || "Uploaded CV"}</strong>
                </p>
              ) : (
                <p className="text-sm text-[#64748B]">No CV uploaded yet.</p>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

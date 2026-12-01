import { useEffect, useState } from "react";
import Sidebar from "../components/Sidebar";
import { FormMessage, submitButtonClass } from "../components/AuthUi";
import { useAuth } from "../context/AuthContext";
import { apiEndpoints, getErrorMessage } from "../lib/api";

const fieldClass =
  "[&_label]:mb-2 [&_label]:block [&_label]:text-sm [&_label]:font-medium [&_input]:w-full [&_input]:rounded-lg [&_input]:border [&_input]:border-[#E2E8F0] [&_input]:p-3 [&_input]:outline-none [&_input]:font-[Manrope,sans-serif] [&_textarea]:w-full [&_textarea]:rounded-lg [&_textarea]:border [&_textarea]:border-[#E2E8F0] [&_textarea]:p-3 [&_textarea]:font-[Manrope,sans-serif] [&_input:focus]:border-[#4F46E5] [&_input:focus]:ring-4 [&_input:focus]:ring-indigo-100 [&_textarea:focus]:border-[#4F46E5] [&_textarea:focus]:ring-4 [&_textarea:focus]:ring-indigo-100";

export default function SeekerProfilePage() {
  const { user, refreshUser } = useAuth();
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
        </main>
      </div>
    </div>
  );
}

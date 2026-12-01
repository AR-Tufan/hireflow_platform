import { useEffect, useState } from "react";
import Sidebar from "../components/Sidebar";
import { FormMessage, submitButtonClass } from "../components/AuthUi";
import { useAuth } from "../context/AuthContext";
import { apiEndpoints, getErrorMessage } from "../lib/api";

const fieldClass =
  "[&_label]:mb-2 [&_label]:block [&_label]:text-sm [&_label]:font-medium [&_input]:w-full [&_input]:rounded-lg [&_input]:border [&_input]:border-[#E2E8F0] [&_input]:p-3 [&_input]:outline-none [&_input]:font-[Manrope,sans-serif] [&_input:focus]:border-[#4F46E5] [&_input:focus]:ring-4 [&_input:focus]:ring-indigo-100";

export default function SeekerSettingsPage() {
  const { user, refreshUser } = useAuth();
  const [emailForm, setEmailForm] = useState({ email: "" });
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [emailError, setEmailError] = useState("");
  const [emailSuccess, setEmailSuccess] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [passwordSuccess, setPasswordSuccess] = useState("");
  const [savingEmail, setSavingEmail] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => {
    setEmailForm({ email: user?.email || "" });
  }, [user?.email]);

  function updateEmail(event) {
    setEmailForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  function updatePassword(event) {
    setPasswordForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  async function handleEmailSubmit(event) {
    event.preventDefault();
    setEmailError("");
    setEmailSuccess("");
    setSavingEmail(true);

    try {
      await apiEndpoints.updateMe({ email: emailForm.email.trim() });
      await refreshUser();
      setEmailSuccess("Email address updated successfully.");
    } catch (err) {
      setEmailError(getErrorMessage(err));
    } finally {
      setSavingEmail(false);
    }
  }

  async function handlePasswordSubmit(event) {
    event.preventDefault();
    setPasswordError("");
    setPasswordSuccess("");
    setSavingPassword(true);

    try {
      await apiEndpoints.changePassword(passwordForm);
      setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setPasswordSuccess("Password updated successfully.");
    } catch (err) {
      setPasswordError(getErrorMessage(err));
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="seeker" active="/seeker-settings" />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <h2>Account Settings</h2>

            <form className="mt-5" data-api-form onSubmit={handleEmailSubmit}>
              <h3 className="mb-3">Change Email</h3>
              <FormMessage error={emailError} success={emailSuccess} />
              <div className={`form-group mb-5 ${fieldClass}`}>
                <label htmlFor="email">Email Address</label>
                <input
                  id="email"
                  name="email"
                  onChange={updateEmail}
                  required
                  type="email"
                  value={emailForm.email}
                />
              </div>
              <button className={submitButtonClass} disabled={savingEmail} type="submit">
                {savingEmail ? "Updating..." : "Update Email"}
              </button>
            </form>
          </div>

          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <h3 className="mb-4">Change Password</h3>
            <form data-api-form onSubmit={handlePasswordSubmit}>
              <FormMessage error={passwordError} success={passwordSuccess} />
              <div className={`form-group mb-5 ${fieldClass}`}>
                <label htmlFor="currentPassword">Current Password</label>
                <input
                  autoComplete="current-password"
                  id="currentPassword"
                  name="currentPassword"
                  onChange={updatePassword}
                  placeholder="Enter your current password"
                  required
                  type="password"
                  value={passwordForm.currentPassword}
                />
              </div>
              <div className={`form-group mb-5 ${fieldClass}`}>
                <label htmlFor="newPassword">New Password</label>
                <input
                  autoComplete="new-password"
                  id="newPassword"
                  minLength={6}
                  name="newPassword"
                  onChange={updatePassword}
                  placeholder="At least 6 characters"
                  required
                  type="password"
                  value={passwordForm.newPassword}
                />
              </div>
              <div className={`form-group mb-5 ${fieldClass}`}>
                <label htmlFor="confirmPassword">Confirm New Password</label>
                <input
                  autoComplete="new-password"
                  id="confirmPassword"
                  minLength={6}
                  name="confirmPassword"
                  onChange={updatePassword}
                  placeholder="Re-enter your new password"
                  required
                  type="password"
                  value={passwordForm.confirmPassword}
                />
              </div>
              <button className={submitButtonClass} disabled={savingPassword} type="submit">
                {savingPassword ? "Updating..." : "Update Password"}
              </button>
            </form>
          </div>
        </main>
      </div>
    </div>
  );
}

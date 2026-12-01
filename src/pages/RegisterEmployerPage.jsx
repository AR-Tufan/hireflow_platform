import { useState } from "react";
import { Link } from "react-router-dom";
import { AuthCard, AuthField, FormMessage, submitButtonClass } from "../components/AuthUi";
import { apiEndpoints, getErrorMessage } from "../lib/api";

export default function RegisterEmployerPage() {
  const [form, setForm] = useState({ companyName: "", email: "", password: "", confirmPassword: "" });
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);

  function update(event) {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSuccess("");
    setLoading(true);

    try {
      const response = await apiEndpoints.registerEmployer(form);
      setSuccess(response.message || "Company registered. Verification is pending.");
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthCard title="Employer Registration">
      {success ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center">
          <p className="mb-4 text-sm text-emerald-700">{success}</p>
          <Link
            className="inline-flex rounded-xl bg-[#4F46E5] px-5 py-2.5 text-sm font-semibold text-white no-underline hover:bg-[#4338CA]"
            state={{ notice: success }}
            to="/login"
          >
            Continue to login
          </Link>
        </div>
      ) : (
        <form data-api-form onSubmit={handleSubmit}>
          <FormMessage error={error} />
          <AuthField
            label="Company Name"
            name="companyName"
            placeholder="Company Name"
            value={form.companyName}
            onChange={update}
            autoComplete="organization"
          />
          <AuthField
            label="Work Email"
            name="email"
            type="email"
            placeholder="Email"
            value={form.email}
            onChange={update}
            autoComplete="email"
          />
          <AuthField
            label="Password"
            name="password"
            type="password"
            placeholder="Password"
            value={form.password}
            onChange={update}
            autoComplete="new-password"
          />
          <AuthField
            label="Confirm Password"
            name="confirmPassword"
            type="password"
            placeholder="Confirm Password"
            value={form.confirmPassword}
            onChange={update}
            autoComplete="new-password"
          />
          <button className={submitButtonClass} disabled={loading} type="submit">
            {loading ? "Creating account..." : "Register Company"}
          </button>
        </form>
      )}
    </AuthCard>
  );
}

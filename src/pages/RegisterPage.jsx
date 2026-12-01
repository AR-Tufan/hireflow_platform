import { useState } from "react";
import { Link } from "react-router-dom";
import { AuthCard, AuthField, AuthSelect, FormMessage, submitButtonClass } from "../components/AuthUi";
import { apiEndpoints, getErrorMessage } from "../lib/api";

export default function RegisterPage() {
  const [form, setForm] = useState({ name: "", email: "", role: "seeker", password: "" });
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
      const response = await apiEndpoints.register(form);
      setSuccess(response.message || "Registration successful. Please log in.");
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthCard title="Create an Account" subtitle="Join HireFlow today">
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
            label="Full Name / Company Name"
            name="name"
            placeholder="Enter your name"
            value={form.name}
            onChange={update}
            autoComplete="name"
          />
          <AuthField
            label="Email Address"
            name="email"
            type="email"
            placeholder="Enter your email"
            value={form.email}
            onChange={update}
            autoComplete="email"
          />
          <AuthSelect label="Register As" name="role" value={form.role} onChange={update}>
            <option value="seeker">Job Seeker</option>
            <option value="employer">Employer</option>
          </AuthSelect>
          <AuthField
            label="Password"
            name="password"
            type="password"
            placeholder="Create a password"
            value={form.password}
            onChange={update}
            autoComplete="new-password"
          />
          <button className={submitButtonClass} disabled={loading} type="submit">
            {loading ? "Creating account..." : "Register"}
          </button>
        </form>
      )}
    </AuthCard>
  );
}

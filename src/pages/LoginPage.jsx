import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AuthCard, AuthField, FormMessage, submitButtonClass } from "../components/AuthUi";
import { useAuth } from "../context/AuthContext";
import { dashboardPathForRole, getErrorMessage } from "../lib/api";

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { login } = useAuth();
  const [form, setForm] = useState({ email: "", password: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const notice = location.state?.notice;
  const redirectTo = location.state?.from;

  function update(event) {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const user = await login(form);
      navigate(redirectTo || dashboardPathForRole(user.role), { replace: true });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthCard title="Welcome Back" subtitle="Login to your HireFlow account">
      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700" role="status">
          {notice}
        </div>
      )}
      <form data-api-form onSubmit={handleSubmit}>
        <FormMessage error={error} />
        <AuthField
          label="Email Address"
          name="email"
          type="email"
          placeholder="Enter your email"
          value={form.email}
          onChange={update}
          autoComplete="email"
        />
        <AuthField
          label="Password"
          name="password"
          type="password"
          placeholder="Enter your password"
          value={form.password}
          onChange={update}
          autoComplete="current-password"
        />
        <button className={submitButtonClass} disabled={loading} type="submit">
          {loading ? "Logging in..." : "Login"}
        </button>
      </form>
      <p className="![text-align:center] ![margin-top:20px] ![font-size:14px]">
        Don't have an account? <Link className="text-[#4F46E5] no-underline" to="/register">Register here</Link>
      </p>
    </AuthCard>
  );
}

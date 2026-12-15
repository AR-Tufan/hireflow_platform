import { Navigate, Outlet, useLocation } from "react-router-dom";
import { getSession } from "../lib/api";
import { useAuth } from "../context/AuthContext";

export default function RequireAuth({ roles }) {
  const { user, loading, isAuthenticated } = useAuth();
  const location = useLocation();
  const hasStoredToken = Boolean(getSession().token);

  // During session bootstrap (or the brief moment after login before context
  // settles), avoid redirecting away and causing a false 403/login bounce.
  if (loading || (hasStoredToken && !user)) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="flex items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white px-6 py-4 text-sm font-medium text-slate-600 shadow-sm">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#4F46E5] border-t-transparent" />
          Checking your session...
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <Navigate
        replace
        state={{
          from: `${location.pathname}${location.search}`,
          notice: "Please log in to continue.",
        }}
        to="/login"
      />
    );
  }

  if (roles && !roles.includes(user.role)) {
    return <Navigate replace to="/403" />;
  }

  return <Outlet />;
}

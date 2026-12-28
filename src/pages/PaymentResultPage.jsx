import { Link } from "react-router-dom";
import { ErrorState, LoadingState } from "../components/AsyncState";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints, dashboardPathForRole, getUser } from "../lib/api";

const STATUS_COPY = {
  paid: {
    title: "Payment confirmed",
    message: "Your payment has been verified and your subscription is ready.",
    tone: "text-emerald-700 bg-emerald-50 border-emerald-200",
  },
  failed: {
    title: "Payment failed",
    message: "The payment was not completed. You can return to your dashboard and try again.",
    tone: "text-red-700 bg-red-50 border-red-200",
  },
  cancelled: {
    title: "Payment cancelled",
    message: "The payment was cancelled before completion.",
    tone: "text-amber-700 bg-amber-50 border-amber-200",
  },
  pending: {
    title: "Payment is pending",
    message: "We have not received a confirmed payment yet. Please check again shortly.",
    tone: "text-blue-700 bg-blue-50 border-blue-200",
  },
  verification: {
    title: "Payment verification in progress",
    message: "Your payment is verified, but subscription activation still requires reconciliation.",
    tone: "text-amber-700 bg-amber-50 border-amber-200",
  },
  none: {
    title: "No payment found",
    message: "No payment record is available for this account.",
    tone: "text-slate-700 bg-slate-50 border-slate-200",
  },
};

export default function PaymentResultPage() {
  const { data: response, loading, error, reload } = useApiData(
    () => apiEndpoints.paymentStatus(),
    []
  );
  const user = getUser();
  const dashboardPath = dashboardPathForRole(user?.role);
  const status = response?.data?.status || "none";
  const subscriptionStatus = response?.data?.subscriptionStatus;
  const displayStatus =
    status === "paid" && subscriptionStatus === "pending" ? "verification" : status;
  const copy = STATUS_COPY[displayStatus] || STATUS_COPY.pending;

  if (loading) return <LoadingState label="Checking payment status..." />;
  if (error) return <ErrorState message={error} />;

  return (
    <main className="mx-auto max-w-3xl px-4 py-12">
      <section className={`rounded-2xl border p-8 shadow-sm ${copy.tone}`}>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] opacity-70">Payment result</p>
        <h1 className="mt-3 text-3xl font-bold">{copy.title}</h1>
        <p className="mt-3 text-sm leading-6 opacity-80">{copy.message}</p>
        {response?.data?.subscriptionStatus && (
          <p className="mt-4 text-sm">
            Subscription status: <strong>{response.data.subscriptionStatus}</strong>
          </p>
        )}
        <div className="mt-6 flex flex-wrap gap-3">
          {["failed", "cancelled"].includes(displayStatus) && (
            <Link
              to="/pricing"
              className="inline-flex rounded-xl bg-[#4F46E5] px-5 py-3 text-sm font-semibold text-white"
            >
              Try Again
            </Link>
          )}
          {["pending", "verification"].includes(displayStatus) && (
            <button
              className="rounded-xl border border-slate-300 px-5 py-3 text-sm font-semibold text-slate-700"
              onClick={reload}
              type="button"
            >
              Refresh status
            </button>
          )}
          <Link
            to="/subscription"
            className="inline-flex rounded-xl border border-[#4F46E5] px-5 py-3 text-sm font-semibold text-[#4F46E5]"
          >
            View Subscription
          </Link>
          <Link
            to={dashboardPath}
            className="inline-flex rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white"
          >
            Return to dashboard
          </Link>
        </div>
      </section>
    </main>
  );
}

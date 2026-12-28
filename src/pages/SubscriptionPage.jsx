import { useState } from "react";
import { Link } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { useAuth } from "../context/AuthContext";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints, getErrorMessage } from "../lib/api";
import { formatDate } from "../lib/format";

export default function SubscriptionPage() {
  const { user } = useAuth();
  const role = user?.role === "seeker" ? "seeker" : "employer";
  const subscriptionState = useApiData(() => apiEndpoints.subscriptionMe(), []);
  const creditsState = useApiData(() => apiEndpoints.subscriptionCredits(), []);
  const creditHistoryState = useApiData(() => apiEndpoints.subscriptionCreditTransactions(), []);
  const historyState = useApiData(() => apiEndpoints.subscriptionHistory(), []);
  const [cancelError, setCancelError] = useState("");
  const [cancelling, setCancelling] = useState(false);

  const subscription = subscriptionState.data?.data?.subscription;
  const credits = creditsState.data?.data || {};
  const creditTransactions = creditHistoryState.data?.data || [];
  const history = historyState.data?.data || [];

  async function cancelSubscription() {
    if (!subscription?._id || cancelling) return;
    if (!window.confirm("Cancel this subscription? Unused AI credits will expire.")) return;

    setCancelError("");
    setCancelling(true);
    try {
      await apiEndpoints.cancelSubscription(subscription._id);
      subscriptionState.reload();
      creditsState.reload();
      creditHistoryState.reload();
      historyState.reload();
    } catch (error) {
      setCancelError(getErrorMessage(error));
    } finally {
      setCancelling(false);
    }
  }

  const loading =
    subscriptionState.loading ||
    creditsState.loading ||
    creditHistoryState.loading ||
    historyState.loading;
  const error =
    subscriptionState.error ||
    creditsState.error ||
    creditHistoryState.error ||
    historyState.error;

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role={role} active="/subscription" />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2>Premium Subscription</h2>
              <p className="mt-1 text-sm text-slate-500">Your plan, AI credits and subscription history.</p>
            </div>
            <Link className="rounded-xl bg-[#4F46E5] px-4 py-2.5 text-sm font-semibold text-white" to="/pricing">
              {subscription?.status === "active" ? "Upgrade plan" : "View plans"}
            </Link>
          </div>

          {loading && <LoadingState label="Loading subscription..." />}
          {!loading && error && <ErrorState message={error} />}
          {!loading && !error && (
            <>
              {cancelError && <ErrorState message={cancelError} />}

              {!subscription ? (
                <EmptyState message="You do not have a subscription yet." />
              ) : (
                <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#4F46E5]">
                        Current plan
                      </p>
                      <h3 className="mt-2 text-2xl font-bold">{subscription.plan?.name || "Subscription"}</h3>
                      <p className="mt-1 text-sm text-slate-500">
                        Status: <strong className="capitalize">{subscription.status}</strong>
                      </p>
                    </div>
                    {["active", "pending"].includes(subscription.status) && (
                      <button
                        className="rounded-xl border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-60"
                        disabled={cancelling}
                        onClick={cancelSubscription}
                        type="button"
                      >
                        {cancelling ? "Cancelling..." : "Cancel subscription"}
                      </button>
                    )}
                  </div>

                  <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-xl bg-slate-50 p-4">
                      <p className="text-xs font-semibold uppercase text-slate-500">Start date</p>
                      <p className="mt-2 font-semibold">{formatDate(subscription.startDate)}</p>
                    </div>
                    <div className="rounded-xl bg-slate-50 p-4">
                      <p className="text-xs font-semibold uppercase text-slate-500">Expiry date</p>
                      <p className="mt-2 font-semibold">{formatDate(subscription.endDate)}</p>
                    </div>
                    <div className="rounded-xl bg-slate-50 p-4">
                      <p className="text-xs font-semibold uppercase text-slate-500">AI credits</p>
                      <p className="mt-2 text-2xl font-bold text-[#4F46E5]">{credits.balance ?? 0}</p>
                    </div>
                    <div className="rounded-xl bg-slate-50 p-4">
                      <p className="text-xs font-semibold uppercase text-slate-500">Billing cycle</p>
                      <p className="mt-2 font-semibold capitalize">{subscription.billingCycle || "Monthly"}</p>
                    </div>
                  </div>
                </section>
              )}

              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <h3>AI credit usage</h3>
                <div className="mt-4 grid gap-4 sm:grid-cols-3">
                  <div className="rounded-xl border border-slate-200 p-4">
                    <p className="text-sm text-slate-500">Lifetime allocated</p>
                    <p className="mt-1 text-xl font-bold">{credits.totalAllocated ?? 0}</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-4">
                    <p className="text-sm text-slate-500">Used</p>
                    <p className="mt-1 text-xl font-bold">{credits.totalDebited ?? 0}</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-4">
                    <p className="text-sm text-slate-500">Refunded</p>
                    <p className="mt-1 text-xl font-bold">{credits.totalRefunded ?? 0}</p>
                  </div>
                </div>

                {creditTransactions.length === 0 ? (
                  <div className="mt-5"><EmptyState message="No AI credit transactions yet." /></div>
                ) : (
                  <div className="mt-5 overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-3">Type</th>
                          <th className="py-3">Feature</th>
                          <th className="py-3">Amount</th>
                          <th className="py-3">Date</th>
                        </tr>
                      </thead>
                      <tbody>
                        {creditTransactions.map((item) => (
                          <tr className="border-b border-slate-100" key={item._id}>
                            <td className="py-3 capitalize">{item.type}</td>
                            <td className="py-3">{item.feature || "—"}</td>
                            <td className="py-3">{item.amount ?? 0}</td>
                            <td className="py-3 text-slate-500">{formatDate(item.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <h3>Subscription payment history</h3>
                {history.length === 0 ? (
                  <div className="mt-5"><EmptyState message="No subscription payment history yet." /></div>
                ) : (
                  <div className="mt-5 overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-3">Plan</th>
                          <th className="py-3">Status</th>
                          <th className="py-3">Started</th>
                          <th className="py-3">Expires</th>
                        </tr>
                      </thead>
                      <tbody>
                        {history.map((item) => (
                          <tr className="border-b border-slate-100" key={item._id}>
                            <td className="py-3 font-medium">{item.plan?.name || item.planSnapshot?.name || "Plan"}</td>
                            <td className="py-3 capitalize">{item.status}</td>
                            <td className="py-3 text-slate-500">{formatDate(item.startDate)}</td>
                            <td className="py-3 text-slate-500">{formatDate(item.endDate)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

import { useState } from "react";
import { Link } from "react-router-dom";
import { ErrorState, LoadingState } from "../components/AsyncState";
import { useAuth } from "../context/AuthContext";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints, getErrorMessage } from "../lib/api";

const ROLE_LABELS = {
  employer: "Employer",
  seeker: "Job seeker",
};

function planFeatures(plan) {
  const details = Array.isArray(plan.featureDetails) ? plan.featureDetails : [];
  if (details.length) return details.map((item) => item.label || item.key);
  return Array.isArray(plan.features) ? plan.features : [];
}

function PlanComparison({ plans }) {
  if (!plans.length) return null;
  return (
    <div className="mt-8 overflow-x-auto rounded-2xl border border-slate-200 bg-white">
      <table className="w-full min-w-[620px] text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
            <th className="px-5 py-4">Plan</th>
            <th className="px-5 py-4">Price</th>
            <th className="px-5 py-4">AI credits</th>
            <th className="px-5 py-4">Included features</th>
          </tr>
        </thead>
        <tbody>
          {plans.map((plan) => (
            <tr className="border-b border-slate-100 last:border-0" key={plan.id || plan._id}>
              <td className="px-5 py-4 font-semibold text-slate-900">{plan.name}</td>
              <td className="px-5 py-4">৳{Number(plan.price || 0).toLocaleString()}</td>
              <td className="px-5 py-4">{Number(plan.aiCredits || 0).toLocaleString()}</td>
              <td className="px-5 py-4 text-slate-600">{planFeatures(plan).length}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CheckoutModal({ plan, loading, error, onClose, onConfirm }) {
  if (!plan) return null;
  return (
    <div
      aria-labelledby="checkout-title"
      aria-modal="true"
      className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-950/60 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !loading) onClose();
      }}
      role="dialog"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#4F46E5]">
              Confirm checkout
            </p>
            <h2 className="mt-2 text-2xl font-bold text-slate-900" id="checkout-title">
              {plan.name}
            </h2>
          </div>
          <button
            aria-label="Close checkout"
            className="rounded-lg px-3 py-2 text-slate-500 hover:bg-slate-100"
            disabled={loading}
            onClick={onClose}
            type="button"
          >
            ×
          </button>
        </div>

        <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-5">
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-600">Plan price</span>
            <strong className="text-xl text-slate-900">৳{Number(plan.price).toLocaleString()}</strong>
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-4">
            <span className="text-sm text-slate-600">Payment method</span>
            <strong className="text-sm text-slate-900">SSLCommerz Sandbox</strong>
          </div>
          <p className="mt-4 text-xs leading-5 text-slate-500">
            You will be redirected to the sandbox gateway. HireFlow verifies payment before activating
            your subscription.
          </p>
        </div>

        {error && <div className="mt-5"><ErrorState message={error} /></div>}

        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-semibold text-slate-700 disabled:opacity-60"
            disabled={loading}
            onClick={onClose}
            type="button"
          >
            Cancel
          </button>
          <button
            className="rounded-xl bg-[#4F46E5] px-5 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
            disabled={loading}
            onClick={onConfirm}
            type="button"
          >
            {loading ? "Opening secure checkout..." : "Proceed to Payment"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function PricingPage() {
  const { user, isAuthenticated } = useAuth();
  const authenticatedRole =
    user?.role === "employer" || user?.role === "seeker" ? user.role : null;
  const [selectedPlan, setSelectedPlan] = useState(null);
  const [checkoutInProgress, setCheckoutInProgress] = useState(false);
  const [checkoutError, setCheckoutError] = useState("");

  const plansState = useApiData(
    () => apiEndpoints.subscriptionPlans(authenticatedRole),
    [authenticatedRole]
  );
  const subscriptionState = useApiData(
    () => (isAuthenticated ? apiEndpoints.subscriptionMe() : Promise.resolve({ data: null })),
    [isAuthenticated]
  );

  const plans = plansState.data?.data || [];
  const current = subscriptionState.data?.data?.subscription;
  const currentPlanSlug = current?.plan?.slug;
  const currentStatus = current?.status;
  const isPending = currentStatus === "pending";

  function openCheckout(plan) {
    setCheckoutError("");
    setSelectedPlan(plan);
  }

  async function confirmCheckout() {
    if (!selectedPlan || checkoutInProgress || !isAuthenticated) return;
    setCheckoutInProgress(true);
    setCheckoutError("");
    try {
      const response = await apiEndpoints.checkout(selectedPlan.id || selectedPlan._id);
      const gatewayPageUrl = response?.data?.gatewayPageUrl;
      if (!gatewayPageUrl) throw new Error("The checkout response did not include a gateway URL.");
      window.location.assign(gatewayPageUrl);
    } catch (error) {
      setCheckoutError(getErrorMessage(error));
      setCheckoutInProgress(false);
    }
  }

  if (user?.role === "admin") {
    return (
      <main className="mx-auto max-w-[1280px] px-5 py-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-8">
          <h1 className="text-3xl font-bold">Premium plans</h1>
          <p className="mt-3 text-slate-600">Admin accounts do not require a subscription.</p>
          <Link
            className="mt-6 inline-flex rounded-xl bg-[#4F46E5] px-5 py-3 font-semibold text-white"
            to="/admin-dashboard"
          >
            Return to admin dashboard
          </Link>
        </div>
      </main>
    );
  }

  const visibleRoles = authenticatedRole ? [authenticatedRole] : ["employer", "seeker"];

  return (
    <main className="mx-auto max-w-[1280px] px-5 py-12">
      <section className="mx-auto max-w-3xl text-center">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#4F46E5]">Premium plans</p>
        <h1 className="mt-3 text-4xl font-extrabold tracking-tight text-slate-900">
          Choose the plan that fits your workflow
        </h1>
        <p className="mt-4 text-base leading-7 text-slate-600">
          Plans and prices are loaded from HireFlow. Paid plans use SSLCommerz Sandbox.
        </p>
      </section>

      {plansState.loading && <LoadingState label="Loading plans..." />}
      {!plansState.loading && plansState.error && <ErrorState message={plansState.error} />}
      {!plansState.loading && !plansState.error && plans.length === 0 && (
        <div className="mt-8"><ErrorState message="No subscription plans are available." /></div>
      )}

      {!plansState.loading && !plansState.error && plans.length > 0 &&
        visibleRoles.map((role) => {
          const rolePlans = plans.filter((plan) => plan.targetRole === role);
          if (!rolePlans.length) return null;
          return (
            <section className="mt-12" key={role}>
              <div className="mb-6">
                <h2 className="text-2xl font-bold text-slate-900">{ROLE_LABELS[role]} plans</h2>
                <p className="mt-2 text-sm text-slate-600">
                  {role === "employer"
                    ? "Hiring tools, candidate insights and team-ready premium features."
                    : "Premium CV tools, job insights and interview preparation."}
                </p>
              </div>

              <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                {rolePlans.map((plan) => {
                  const id = plan.id || plan._id;
                  const isCurrent = currentPlanSlug === plan.slug && currentStatus === "active";
                  const isFree = Number(plan.price) <= 0;
                  const features = planFeatures(plan);

                  return (
                    <article
                      className={`rounded-2xl border bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.05)] ${
                        plan.slug?.includes("pro") ? "border-[#4F46E5]" : "border-slate-200"
                      }`}
                      key={id}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h2 className="text-xl font-bold text-slate-900">{plan.name}</h2>
                          <p className="mt-1 text-sm text-slate-500">{ROLE_LABELS[role]} plan</p>
                        </div>
                        {isCurrent && (
                          <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                            Current
                          </span>
                        )}
                      </div>

                      <div className="mt-6">
                        <span className="text-4xl font-extrabold text-slate-900">
                          ৳{Number(plan.price).toLocaleString()}
                        </span>
                        {!isFree && <span className="ml-2 text-sm text-slate-500">/ month</span>}
                      </div>

                      <p className="mt-3 text-sm text-slate-600">{plan.description}</p>
                      <p className="mt-4 text-sm font-semibold text-[#4F46E5]">
                        {Number(plan.aiCredits || 0).toLocaleString()} AI credits / month
                      </p>

                      <ul className="mt-5 space-y-3 text-sm text-slate-700">
                        {features.map((feature) => (
                          <li className="flex gap-2" key={feature}>
                            <span className="text-emerald-600">✓</span>
                            <span>{feature}</span>
                          </li>
                        ))}
                      </ul>

                      {isFree ? (
                        <button
                          className="mt-7 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-600"
                          disabled
                          type="button"
                        >
                          Included free
                        </button>
                      ) : !isAuthenticated ? (
                        <Link
                          className="mt-7 block w-full rounded-xl bg-[#4F46E5] px-4 py-3 text-center text-sm font-semibold text-white"
                          to="/login"
                        >
                          Sign in to select
                        </Link>
                      ) : isCurrent ? (
                        <button
                          className="mt-7 w-full rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700"
                          disabled
                          type="button"
                        >
                          Current plan
                        </button>
                      ) : (
                        <button
                          className="mt-7 w-full rounded-xl bg-[#4F46E5] px-4 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
                          disabled={checkoutInProgress || isPending}
                          onClick={() => openCheckout(plan)}
                          type="button"
                        >
                          {isPending ? "Checkout in progress" : "Select plan"}
                        </button>
                      )}
                    </article>
                  );
                })}
              </div>

              <PlanComparison plans={rolePlans} />
            </section>
          );
        })}

      <CheckoutModal
        error={checkoutError}
        loading={checkoutInProgress}
        onClose={() => {
          if (!checkoutInProgress) {
            setSelectedPlan(null);
            setCheckoutError("");
          }
        }}
        onConfirm={confirmCheckout}
        plan={selectedPlan}
      />
    </main>
  );
}

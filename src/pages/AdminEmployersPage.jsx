import { useState } from "react";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import StatusBadge from "../components/StatusBadge";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints, getErrorMessage } from "../lib/api";
import { formatDate } from "../lib/format";

const filters = [
  ["pending", "Pending"],
  ["verified", "Verified"],
  ["rejected", "Rejected"],
  ["all", "All"],
];

export default function AdminEmployersPage() {
  const [filter, setFilter] = useState("pending");
  const [busyId, setBusyId] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");

  const query =
    filter === "all"
      ? "?limit=100"
      : `?verificationStatus=${encodeURIComponent(filter)}&limit=100`;
  const { data, loading, error, setData } = useApiData(
    () => apiEndpoints.adminEmployers(query),
    [filter]
  );

  const employers = data?.data || [];

  async function changeVerification(employer, decision) {
    const companyName = employer.company?.name || employer.companyName || "this employer";
    if (decision === "reject") {
      const confirmed = window.confirm(
        `Reject ${companyName}? Their employer account will be marked as rejected.`
      );
      if (!confirmed) return;
    }

    setBusyId(employer._id);
    setActionError("");
    setActionSuccess("");

    try {
      const response = await apiEndpoints.adminVerifyEmployer(employer._id, decision);
      const nextStatus = decision === "reject" ? "rejected" : "verified";
      const updated = employers.map((item) =>
        item._id === employer._id ? { ...item, verificationStatus: nextStatus } : item
      );
      const shouldRemove = filter !== "all" && filter !== nextStatus;

      setData({
        ...data,
        data: shouldRemove ? updated.filter((item) => item._id !== employer._id) : updated,
      });
      setActionSuccess(response.message || `Employer ${nextStatus} successfully.`);
    } catch (err) {
      setActionError(getErrorMessage(err));
    } finally {
      setBusyId("");
    }
  }

  function changeFilter(nextFilter) {
    setFilter(nextFilter);
    setActionError("");
    setActionSuccess("");
  }

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="admin" active="/admin-employers" />

        <main className="dashboard-content flex flex-col gap-6" data-api-area>
          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <h2 className="!mb-0">Employer Verification</h2>
              <label className="flex items-center gap-2 text-sm font-medium text-slate-600">
                Status
                <select
                  className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm font-medium text-[#334155] outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100"
                  onChange={(event) => changeFilter(event.target.value)}
                  value={filter}
                >
                  {filters.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {actionError && (
              <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">
                {actionError}
              </div>
            )}
            {actionSuccess && (
              <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700" role="status">
                {actionSuccess}
              </div>
            )}

            {loading && <LoadingState label="Loading employers..." />}
            {!loading && error && <ErrorState message={error} />}
            {!loading && !error && employers.length === 0 && (
              <EmptyState
                message={filter === "all" ? "No employers found." : `No ${filter} employers found.`}
              />
            )}
            {!loading && !error && employers.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b-2 border-[#E2E8F0]">
                      <th className="py-[10px]">Company Name</th>
                      <th className="py-[10px]">Employer</th>
                      <th className="py-[10px]">Industry</th>
                      <th className="py-[10px]">Location</th>
                      <th className="py-[10px]">Registered</th>
                      <th className="py-[10px]">Status</th>
                      <th className="py-[10px]">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {employers.map((employer) => {
                      const isBusy = busyId === employer._id;
                      return (
                        <tr className="border-b border-[#E2E8F0]" key={employer._id}>
                          <td className="py-[15px] font-medium">
                            {employer.company?.name || employer.companyName || "—"}
                          </td>
                          <td className="py-[15px]">
                            {employer.name || "—"}
                            {employer.email && (
                              <span className="block text-xs text-[#64748B]">{employer.email}</span>
                            )}
                          </td>
                          <td className="py-[15px] text-sm text-[#334155]">
                            {employer.company?.industry || "—"}
                          </td>
                          <td className="py-[15px] text-sm text-[#334155]">
                            {employer.company?.location || "—"}
                          </td>
                          <td className="py-[15px] text-sm text-[#64748B]">
                            {formatDate(employer.createdAt)}
                          </td>
                          <td className="py-[15px]">
                            <StatusBadge className="capitalize" status={employer.verificationStatus} />
                          </td>
                          <td className="py-[15px]">
                            <div className="flex flex-wrap gap-2">
                              <button
                                className="btn btn-primary inline-flex cursor-pointer items-center justify-center rounded-xl bg-[#4F46E5] px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-50"
                                disabled={isBusy || employer.verificationStatus === "verified"}
                                onClick={() => changeVerification(employer, "verify")}
                                type="button"
                              >
                                Verify
                              </button>
                              <button
                                className="btn btn-outline inline-flex cursor-pointer items-center justify-center rounded-xl border border-red-300 bg-transparent px-3 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                                disabled={isBusy || employer.verificationStatus === "rejected"}
                                onClick={() => changeVerification(employer, "reject")}
                                type="button"
                              >
                                Reject
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

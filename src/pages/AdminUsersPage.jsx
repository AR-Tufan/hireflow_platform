import { useEffect, useState } from "react";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints, getErrorMessage } from "../lib/api";
import { formatDate } from "../lib/format";

const pageSize = 10;
const roleLabels = {
  seeker: "Job Seeker",
  employer: "Employer",
  admin: "Admin",
};

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export default function AdminUsersPage() {
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");

  const params = new URLSearchParams({ page: String(page), limit: String(pageSize) });
  if (roleFilter !== "all") params.set("role", roleFilter);
  if (statusFilter !== "all") params.set("isActive", statusFilter === "active" ? "true" : "false");
  if (search) params.set("q", escapeRegExp(search));
  const query = `?${params.toString()}`;

  const { data, loading, error, setData } = useApiData(
    () => apiEndpoints.adminUsers(query),
    [query]
  );

  const users = data?.data || [];
  const meta = data?.meta;

  useEffect(() => {
    if (!loading && !error && meta?.totalPages > 0 && page > meta.totalPages) {
      setPage(meta.totalPages);
    }
  }, [loading, error, meta?.totalPages, page]);

  function clearMessages() {
    setActionError("");
    setActionSuccess("");
  }

  function changeFilters(updates) {
    Object.entries(updates).forEach(([key, value]) => {
      if (key === "role") setRoleFilter(value);
      if (key === "status") setStatusFilter(value);
    });
    setPage(1);
    clearMessages();
  }

  function handleSearch(event) {
    event.preventDefault();
    setSearch(searchInput.trim());
    setPage(1);
    clearMessages();
  }

  function clearSearch() {
    setSearchInput("");
    setSearch("");
    setPage(1);
    clearMessages();
  }

  async function changeStatus(user, nextActive) {
    if (!nextActive) {
      const confirmed = window.confirm(
        `Suspend ${user.name}? They will be signed out and unable to access HireFlow until reactivated.`
      );
      if (!confirmed) return;
    }

    setBusyId(user._id);
    clearMessages();

    try {
      const response = await apiEndpoints.adminSetUserStatus(user._id, nextActive);
      const updated = users.map((item) =>
        item._id === user._id ? { ...item, isActive: nextActive } : item
      );
      const shouldRemove =
        statusFilter !== "all" && statusFilter !== (nextActive ? "active" : "suspended");
      const visible = shouldRemove
        ? updated.filter((item) => item._id !== user._id)
        : updated;
      const nextTotal =
        typeof meta?.total === "number" ? Math.max(0, meta.total - (shouldRemove ? 1 : 0)) : meta?.total;
      const nextMeta = meta
        ? {
            ...meta,
            total: nextTotal,
            totalPages: Math.max(1, Math.ceil(nextTotal / meta.limit)),
            hasNextPage: meta.page * meta.limit < nextTotal,
          }
        : meta;

      setData({ ...data, data: visible, meta: nextMeta });
      setActionSuccess(response.message || `User ${nextActive ? "activated" : "suspended"} successfully.`);
    } catch (err) {
      setActionError(getErrorMessage(err));
    } finally {
      setBusyId("");
    }
  }

  const start = meta?.total ? (meta.page - 1) * meta.limit + 1 : 0;
  const end = meta?.total ? Math.min(meta.page * meta.limit, meta.total) : 0;

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="admin" active="/admin-users" />

        <main className="dashboard-content flex flex-col gap-6" data-api-area>
          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <h2 className="!mb-0">All Registered Users</h2>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-sm font-medium text-slate-600">
                  Role
                  <select
                    className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm font-medium text-[#334155] outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100"
                    onChange={(event) => changeFilters({ role: event.target.value })}
                    value={roleFilter}
                  >
                    <option value="all">All</option>
                    <option value="seeker">Job Seeker</option>
                    <option value="employer">Employer</option>
                    <option value="admin">Admin</option>
                  </select>
                </label>
                <label className="flex items-center gap-2 text-sm font-medium text-slate-600">
                  Status
                  <select
                    className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm font-medium text-[#334155] outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100"
                    onChange={(event) => changeFilters({ status: event.target.value })}
                    value={statusFilter}
                  >
                    <option value="all">All</option>
                    <option value="active">Active</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </label>
                <form className="flex items-center gap-2" data-api-form onSubmit={handleSearch}>
                  <input
                    aria-label="Search users by name"
                    className="w-44 rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100"
                    onChange={(event) => setSearchInput(event.target.value)}
                    placeholder="Search by name"
                    type="search"
                    value={searchInput}
                  />
                  <button
                    className="rounded-lg bg-[#4F46E5] px-3 py-2 text-sm font-semibold text-white transition hover:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={loading}
                    type="submit"
                  >
                    Search
                  </button>
                  {search && (
                    <button
                      className="rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-50"
                      onClick={clearSearch}
                      type="button"
                    >
                      Clear
                    </button>
                  )}
                </form>
              </div>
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

            {loading && <LoadingState label="Loading users..." />}
            {!loading && error && <ErrorState message={error} />}
            {!loading && !error && users.length === 0 && (
              <EmptyState message="No users match the current filters." />
            )}
            {!loading && !error && users.length > 0 && (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left">
                    <thead>
                      <tr className="border-b-2 border-[#E2E8F0]">
                        <th className="py-[10px]">User Name</th>
                        <th className="py-[10px]">Email</th>
                        <th className="py-[10px]">Role</th>
                        <th className="py-[10px]">Joined</th>
                        <th className="py-[10px]">Status</th>
                        <th className="py-[10px]">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {users.map((user) => {
                        const isBusy = busyId === user._id;
                        const isAdmin = user.role === "admin";
                        return (
                          <tr className="border-b border-[#E2E8F0]" key={user._id}>
                            <td className="py-[15px] font-medium">{user.name || "—"}</td>
                            <td className="py-[15px] text-sm text-[#334155]">{user.email || "—"}</td>
                            <td className="py-[15px]">
                              {roleLabels[user.role] || user.role || "—"}
                              {user.company?.name && (
                                <span className="block text-xs text-[#64748B]">{user.company.name}</span>
                              )}
                            </td>
                            <td className="py-[15px] text-sm text-[#64748B]">{formatDate(user.createdAt)}</td>
                            <td className="py-[15px]">
                              <span
                                className={`inline-flex rounded-md px-2 py-1 text-xs font-semibold ${
                                  user.isActive === false
                                    ? "bg-red-50 text-red-700"
                                    : "bg-emerald-50 text-emerald-700"
                                }`}
                              >
                                {user.isActive === false ? "Suspended" : "Active"}
                              </span>
                            </td>
                            <td className="py-[15px]">
                              {isAdmin ? (
                                <span className="text-xs text-[#64748B]">No actions available</span>
                              ) : (
                                <div className="flex flex-wrap gap-2">
                                  {user.isActive === false ? (
                                    <button
                                      className="inline-flex cursor-pointer items-center justify-center rounded-xl bg-[#4F46E5] px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-50"
                                      disabled={isBusy}
                                      onClick={() => changeStatus(user, true)}
                                      type="button"
                                    >
                                      Activate
                                    </button>
                                  ) : (
                                    <button
                                      className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-red-300 bg-transparent px-3 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                                      disabled={isBusy}
                                      onClick={() => changeStatus(user, false)}
                                      type="button"
                                    >
                                      Suspend
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {meta && (
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4">
                    <p className="text-sm text-slate-500">
                      Showing {start}–{end} of {meta.total}
                    </p>
                    <div className="flex items-center gap-3">
                      <button
                        className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={!meta.hasPrevPage || loading}
                        onClick={() => setPage((current) => Math.max(1, current - 1))}
                        type="button"
                      >
                        Previous
                      </button>
                      <span className="text-sm text-slate-500">
                        Page {meta.page ?? page} of {meta.totalPages || 1}
                      </span>
                      <button
                        className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={!meta.hasNextPage || loading}
                        onClick={() => setPage((current) => current + 1)}
                        type="button"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

import { useEffect, useState } from "react";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import StatusBadge from "../components/StatusBadge";
import { useApiData } from "../hooks/useApiData";
import {
  apiEndpoints,
  getErrorMessage,
  privateFileObjectUrl,
  triggerBrowserDownload,
} from "../lib/api";
import { formatDate } from "../lib/format";

const pageSize = 10;
const filters = [
  ["pending", "Pending"],
  ["verified", "Verified"],
  ["rejected", "Rejected"],
  ["all", "All"],
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function askRejectionReason(companyName) {
  const reason = window.prompt(
    `Reason for rejecting ${companyName}? This will be shown to the employer.`,
    ""
  );
  if (reason === null) return null;

  const trimmed = reason.trim().slice(0, 500);
  const confirmed = window.confirm(
    `Reject ${companyName}?${trimmed ? `\n\nReason: ${trimmed}` : ""}`
  );
  return confirmed ? trimmed : null;
}

export default function AdminEmployersPage() {
  const [filter, setFilter] = useState("pending");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");
  const [reviewEmployer, setReviewEmployer] = useState(null);
  const [reviewActionId, setReviewActionId] = useState("");
  const [documentPreview, setDocumentPreview] = useState(null);

  const params = new URLSearchParams({ page: String(page), limit: String(pageSize) });
  if (filter !== "all") params.set("verificationStatus", filter);
  if (search) params.set("q", escapeRegExp(search));
  const query = `?${params.toString()}`;

  const { data, loading, error, setData } = useApiData(
    () => apiEndpoints.adminEmployers(query),
    [query]
  );

  const employers = data?.data || [];
  const meta = data?.meta;

  const {
    data: reviewData,
    loading: reviewLoading,
    error: reviewError,
    reload: reloadReview,
  } = useApiData(
    () =>
      reviewEmployer
        ? apiEndpoints.adminEmployerDocuments(reviewEmployer._id)
        : Promise.resolve(null),
    [reviewEmployer?._id]
  );

  useEffect(() => {
    if (!loading && !error && meta?.totalPages > 0 && page > meta.totalPages) {
      setPage(meta.totalPages);
    }
  }, [loading, error, meta?.totalPages, page]);

  function clearMessages() {
    setActionError("");
    setActionSuccess("");
  }

  function changeFilter(nextFilter) {
    setFilter(nextFilter);
    setPage(1);
    setReviewEmployer(null);
    clearMessages();
  }

  function handleSearch(event) {
    event.preventDefault();
    setSearch(searchInput.trim());
    setPage(1);
    setReviewEmployer(null);
    clearMessages();
  }

  function clearSearch() {
    setSearchInput("");
    setSearch("");
    setPage(1);
    setReviewEmployer(null);
    clearMessages();
  }

  function toggleReview(employer) {
    setReviewEmployer((current) => (current?._id === employer._id ? null : employer));
    clearMessages();
  }

  async function changeVerification(employer, decision, options = {}) {
    const companyName = employer.company?.name || employer.companyName || "this employer";
    let reason = "";

    if (decision === "reject") {
      const rejectionReason = askRejectionReason(companyName);
      if (rejectionReason === null) return;
      reason = rejectionReason;
    } else {
      const confirmed = window.confirm(
        options.fromReview
          ? `Verify ${companyName}? Review the submitted documents before confirming.`
          : `Verify ${companyName}? Their employer account will be marked as verified.`
      );
      if (!confirmed) return;
    }

    setBusyId(employer._id);
    clearMessages();

    try {
      const response = await apiEndpoints.adminVerifyEmployer(
        employer._id,
        decision,
        reason
      );
      const nextStatus = decision === "reject" ? "rejected" : "verified";
      const updated = employers.map((item) =>
        item._id === employer._id
          ? {
              ...item,
              verificationStatus: nextStatus,
              verificationRejectionReason: reason,
            }
          : item
      );
      const shouldRemove = filter !== "all" && filter !== nextStatus;
      const visible = shouldRemove
        ? updated.filter((item) => item._id !== employer._id)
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
      setActionSuccess(response.message || `Employer ${nextStatus} successfully.`);

      if (reviewEmployer?._id === employer._id) {
        setReviewEmployer((current) =>
          current
            ? {
                ...current,
                verificationStatus: nextStatus,
                verificationRejectionReason: reason,
              }
            : current
        );
        reloadReview();
      }
    } catch (err) {
      setActionError(getErrorMessage(err));
    } finally {
      setBusyId("");
    }
  }

  async function openReviewDocument(document, download) {
    if (!reviewEmployer) return;

    setReviewActionId(document.id);
    setActionError("");
    try {
      const path = apiEndpoints.adminEmployerDocumentFile(
        reviewEmployer._id,
        document.id
      );
      const url = await privateFileObjectUrl(`${path}${download ? "?download=true" : ""}`);
      if (download) {
        triggerBrowserDownload(url, document.originalName);
        window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      } else {
        if (documentPreview?.url) URL.revokeObjectURL(documentPreview.url);
        setDocumentPreview({ document, url });
      }
    } catch (err) {
      setActionError(getErrorMessage(err));
    } finally {
      setReviewActionId("");
    }
  }

  function closeDocumentPreview() {
    if (documentPreview?.url) URL.revokeObjectURL(documentPreview.url);
    setDocumentPreview(null);
  }

  const start = meta?.total ? (meta.page - 1) * meta.limit + 1 : 0;
  const end = meta?.total ? Math.min(meta.page * meta.limit, meta.total) : 0;
  const emptyMessage = search
    ? "No employers match your search."
    : filter === "all"
      ? "No employers found."
      : `No ${filter} employers found.`;
  const reviewDocuments = reviewData?.documents || [];
  const reviewStatus =
    reviewEmployer?.verificationStatus ||
    reviewData?.employer?.verificationStatus ||
    "pending";
  const reviewRejectionReason =
    reviewEmployer?.verificationRejectionReason ||
    reviewData?.employer?.verificationRejectionReason ||
    "";

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="admin" active="/admin-employers" />

        <main className="dashboard-content flex flex-col gap-6" data-api-area>
          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <h2 className="!mb-0">Employer Verification</h2>
              <div className="flex flex-wrap items-center gap-2">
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
                <form className="flex items-center gap-2" data-api-form onSubmit={handleSearch}>
                  <input
                    aria-label="Search employers by name or company"
                    className="w-56 rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100"
                    onChange={(event) => setSearchInput(event.target.value)}
                    placeholder="Name or company"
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

            {loading && <LoadingState label="Loading employers..." />}
            {!loading && error && <ErrorState message={error} />}
            {!loading && !error && employers.length === 0 && <EmptyState message={emptyMessage} />}
            {!loading && !error && employers.length > 0 && (
              <>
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
                              {employer.verificationStatus === "rejected" &&
                                employer.verificationRejectionReason && (
                                  <p className="mt-1 max-w-xs text-xs text-red-600">
                                    {employer.verificationRejectionReason}
                                  </p>
                                )}
                            </td>
                            <td className="py-[15px]">
                              <div className="flex flex-wrap gap-2">
                                <button
                                  className="rounded-xl border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold text-[#4F46E5] transition hover:bg-[#EEF2FF] disabled:cursor-not-allowed disabled:opacity-50"
                                  disabled={isBusy}
                                  onClick={() => toggleReview(employer)}
                                  type="button"
                                >
                                  {reviewEmployer?._id === employer._id
                                    ? "Hide Documents"
                                    : "Review Documents"}
                                </button>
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

                {reviewEmployer && (
                  <div className="mt-6 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="!mb-1">Document Review</h3>
                        <p className="text-sm text-[#64748B]">
                          {reviewEmployer.company?.name ||
                            reviewEmployer.companyName ||
                            "Company not added"}{" "}
                          · {reviewEmployer.name || "Employer"}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge className="capitalize" status={reviewStatus} />
                        <button
                          className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
                          onClick={() => setReviewEmployer(null)}
                          type="button"
                        >
                          Close
                        </button>
                      </div>
                    </div>

                    {reviewStatus === "rejected" && reviewRejectionReason && (
                      <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                        <strong>Rejection reason:</strong> {reviewRejectionReason}
                      </div>
                    )}

                    <div className="mt-4 flex flex-wrap gap-2">
                      <button
                        className="inline-flex items-center justify-center rounded-xl bg-[#4F46E5] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={
                          busyId === reviewEmployer._id || reviewStatus === "verified"
                        }
                        onClick={() =>
                          changeVerification(reviewEmployer, "verify", { fromReview: true })
                        }
                        type="button"
                      >
                        Verify Employer
                      </button>
                      <button
                        className="inline-flex items-center justify-center rounded-xl border border-red-300 bg-white px-4 py-2 text-xs font-semibold text-red-600 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={
                          busyId === reviewEmployer._id || reviewStatus === "rejected"
                        }
                        onClick={() =>
                          changeVerification(reviewEmployer, "reject", { fromReview: true })
                        }
                        type="button"
                      >
                        Reject Employer
                      </button>
                    </div>

                    <div className="mt-5">
                      {reviewLoading && (
                        <LoadingState label="Loading verification documents..." />
                      )}
                      {!reviewLoading && reviewError && (
                        <ErrorState message={reviewError} />
                      )}
                      {!reviewLoading && !reviewError && reviewDocuments.length === 0 && (
                        <EmptyState message="This employer has not uploaded any verification documents yet." />
                      )}
                      {!reviewLoading && !reviewError && reviewDocuments.length > 0 && (
                        <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white">
                          <table className="w-full border-collapse text-left">
                            <thead>
                              <tr className="border-b-2 border-[#E2E8F0]">
                                <th className="px-3 py-[10px]">Document</th>
                                <th className="px-3 py-[10px]">Uploaded</th>
                                <th className="px-3 py-[10px]">Status</th>
                                <th className="px-3 py-[10px]">Actions</th>
                              </tr>
                            </thead>
                            <tbody>
                              {reviewDocuments.map((document) => {
                                const isDocumentBusy = reviewActionId === document.id;
                                return (
                                  <tr className="border-b border-[#E2E8F0]" key={document.id}>
                                    <td className="px-3 py-[15px]">
                                      <p className="font-medium text-slate-700">
                                        {document.originalName || "Verification document"}
                                      </p>
                                      <span className="text-xs text-[#64748B]">
                                        {formatFileSize(document.size)}
                                      </span>
                                    </td>
                                    <td className="px-3 py-[15px] text-sm text-[#64748B]">
                                      {formatDate(document.uploadedAt)}
                                    </td>
                                    <td className="px-3 py-[15px]">
                                      <StatusBadge
                                        className="capitalize"
                                        status={document.status}
                                      />
                                      {document.status === "rejected" &&
                                        document.rejectionReason && (
                                          <p className="mt-1 max-w-xs text-xs text-red-600">
                                            {document.rejectionReason}
                                          </p>
                                        )}
                                    </td>
                                    <td className="px-3 py-[15px]">
                                      <div className="flex flex-wrap gap-2">
                                        <button
                                          className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold text-[#4F46E5] transition hover:bg-[#EEF2FF] disabled:cursor-not-allowed disabled:opacity-50"
                                          disabled={isDocumentBusy}
                                          onClick={() =>
                                            openReviewDocument(document, false)
                                          }
                                          type="button"
                                        >
                                          Preview
                                        </button>
                                        <button
                                          className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold text-[#4F46E5] transition hover:bg-[#EEF2FF] disabled:cursor-not-allowed disabled:opacity-50"
                                          disabled={isDocumentBusy}
                                          onClick={() =>
                                            openReviewDocument(document, true)
                                          }
                                          type="button"
                                        >
                                          Download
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
                  </div>
                )}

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

      {documentPreview && (
        <div
          aria-label="Verification document preview"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3"
          role="dialog"
        >
          <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] p-4">
              <div className="min-w-0">
                <h3 className="!mb-0 truncate">
                  {documentPreview.document.originalName || "Verification document"}
                </h3>
                <p className="text-xs text-[#64748B]">
                  {formatFileSize(documentPreview.document.size)} ·{" "}
                  {documentPreview.document.mimeType || "Unknown type"}
                </p>
              </div>
              <button
                className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
                onClick={closeDocumentPreview}
                type="button"
              >
                Close
              </button>
            </div>
            <div className="flex-1 overflow-auto bg-slate-100 p-3">
              {String(documentPreview.document.mimeType || "").startsWith("image/") ? (
                <img
                  alt={documentPreview.document.originalName || "Verification document"}
                  className="mx-auto max-h-[75vh] max-w-full object-contain"
                  src={documentPreview.url}
                />
              ) : (
                <iframe
                  className="h-[75vh] w-full rounded-lg bg-white"
                  src={documentPreview.url}
                  title={documentPreview.document.originalName || "Verification document"}
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

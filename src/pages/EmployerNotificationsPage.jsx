import { useState } from "react";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints, getErrorMessage } from "../lib/api";
import { formatDate } from "../lib/format";

export default function EmployerNotificationsPage() {
  const { data, loading, error, setData } = useApiData(() => apiEndpoints.notifications(), []);
  const [actionError, setActionError] = useState("");
  const [markingId, setMarkingId] = useState("");
  const [markingAll, setMarkingAll] = useState(false);

  const notifications = data?.data || [];
  const unreadCount = data?.meta?.unreadCount ?? notifications.filter((n) => !n.isRead).length;

  async function markRead(id) {
    setMarkingId(id);
    setActionError("");
    try {
      const res = await apiEndpoints.markNotificationRead(id);
      const updated = res.data;
      setData({
        ...data,
        data: notifications.map((n) => (n._id === id ? { ...n, ...updated, isRead: true } : n)),
        meta: { ...data?.meta, unreadCount: Math.max(0, unreadCount - (notifications.find((n) => n._id === id && !n.isRead) ? 1 : 0)) },
      });
    } catch (err) {
      setActionError(getErrorMessage(err));
    } finally {
      setMarkingId("");
    }
  }

  async function markAllRead() {
    setMarkingAll(true);
    setActionError("");
    try {
      await apiEndpoints.markAllNotificationsRead();
      setData({
        ...data,
        data: notifications.map((n) => ({ ...n, isRead: true })),
        meta: { ...data?.meta, unreadCount: 0 },
      });
    } catch (err) {
      setActionError(getErrorMessage(err));
    } finally {
      setMarkingAll(false);
    }
  }

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="employer" active="/employer-notifications" />

        <main className="dashboard-content flex flex-col gap-6">
          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <h2 className="!mb-0">Notifications</h2>
                {unreadCount > 0 && (
                  <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-[#4F46E5] px-2 py-0.5 text-xs font-semibold text-white">
                    {unreadCount} unread
                  </span>
                )}
              </div>
              {unreadCount > 0 && (
                <button
                  className="btn btn-outline inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] bg-transparent px-4 py-2 text-sm font-semibold text-[#4F46E5] transition hover:bg-[#4F46E5] hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
                  disabled={markingAll}
                  onClick={markAllRead}
                  type="button"
                >
                  {markingAll ? "Marking..." : "Mark all as read"}
                </button>
              )}
            </div>

            {actionError && <p className="mb-4 text-sm text-red-600">{actionError}</p>}
            {loading && <LoadingState label="Loading notifications..." />}
            {!loading && error && <ErrorState message={error} />}
            {!loading && !error && notifications.length === 0 && (
              <EmptyState message="You have no notifications yet." />
            )}

            {!loading && !error && notifications.length > 0 && (
              <div className="overflow-hidden rounded-xl border border-[#E2E8F0]">
                {notifications.map((n) => (
                  <div
                    key={n._id}
                    className={`flex flex-col gap-2 border-b border-[#E2E8F0] p-4 last:border-b-0 sm:flex-row sm:items-start sm:justify-between ${
                      n.isRead ? "bg-white" : "bg-[#EEF2FF]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="text-[#0F172A]">{n.title || "Notification"}</strong>
                        {!n.isRead && (
                          <span className="rounded-full bg-[#4F46E5]/10 px-2 py-0.5 text-[11px] font-semibold text-[#4F46E5]">
                            Unread
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-sm text-[#334155]">{n.message}</p>
                      <p className="mt-1 text-xs text-[#64748B]">{formatDate(n.createdAt)}</p>
                    </div>
                    {!n.isRead && (
                      <button
                        className="shrink-0 self-start rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#475569] transition hover:border-[#4F46E5] hover:text-[#4F46E5] disabled:cursor-not-allowed disabled:opacity-60"
                        disabled={markingId === n._id || markingAll}
                        onClick={() => markRead(n._id)}
                        type="button"
                      >
                        {markingId === n._id ? "Marking..." : "Mark as read"}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

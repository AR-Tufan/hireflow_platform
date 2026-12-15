import { Link } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import { EmptyState, ErrorState, LoadingState } from "../components/AsyncState";
import { useApiData } from "../hooks/useApiData";
import { apiEndpoints, getErrorMessage } from "../lib/api";

function timeAgo(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const diff = Date.now() - d.getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? "" : "s"} ago`;
  const days = Math.floor(hrs / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

export default function SeekerNotificationsPage() {
  const { data, loading, error, reload, setData } = useApiData(() => apiEndpoints.notifications(), []);
  const notifications = data?.data || [];

  async function markRead(id) {
    try {
      await apiEndpoints.markNotificationRead(id);
      setData({ ...(data || {}), data: notifications.map((n) => (n._id === id ? { ...n, isRead: true } : n)) });
    } catch {
      // ignore; reload will reflect real state
    }
  }

  async function markAll() {
    try {
      await apiEndpoints.markAllNotificationsRead();
      setData({ ...(data || {}), data: notifications.map((n) => ({ ...n, isRead: true })) });
    } catch (err) {
      window.alert(getErrorMessage(err));
    }
  }

  return (
    <div className="container mx-auto max-w-[1280px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="seeker" active="/seeker-notifications" />
        <main className="dashboard-content flex flex-col gap-6">
          <div className="dashboard-box rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2>Notifications</h2>
              <div className="flex gap-2">
                <button
                  className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#4F46E5] bg-transparent px-3 py-2 text-xs font-semibold text-[#4F46E5] transition hover:bg-[#4F46E5] hover:text-white"
                  onClick={reload}
                  type="button"
                >
                  Refresh
                </button>
                <button
                  className="inline-flex cursor-pointer items-center justify-center rounded-xl bg-[#4F46E5] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#4338CA]"
                  onClick={markAll}
                  type="button"
                >
                  Mark all read
                </button>
              </div>
            </div>

            {loading && <LoadingState label="Loading notifications..." />}
            {!loading && error && <ErrorState message={error} />}
            {!loading && !error && notifications.length === 0 && (
              <EmptyState message="No notifications yet. You'll see updates here when an employer reviews your application or schedules an interview." />
            )}

            {!loading && !error && notifications.length > 0 && (
              <div className="overflow-hidden rounded-xl border border-[#E2E8F0]">
                {notifications.map((n) => (
                  <div
                    key={n._id}
                    className={`border-b border-[#E2E8F0] p-4 last:border-b-0 ${n.isRead ? "bg-white" : "bg-[#EEF2FF]"}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <p className="text-sm text-slate-800">
                        <strong>{n.title || "Notification"}:</strong> {n.message}
                        <span className="ml-2 text-xs text-slate-500">({timeAgo(n.createdAt)})</span>
                      </p>
                      <div className="flex items-center gap-3">
                        {n.link ? (
                          <Link className="text-xs font-semibold text-[#4F46E5] no-underline" to={n.link} onClick={() => { if (!n.isRead) markRead(n._id); }}>
                            View
                          </Link>
                        ) : null}
                        {!n.isRead && (
                          <button className="text-xs font-semibold text-slate-500 hover:text-slate-800" onClick={() => markRead(n._id)} type="button">
                            Mark read
                          </button>
                        )}
                      </div>
                    </div>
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

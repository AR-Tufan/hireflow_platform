import { useEffect, useMemo, useState } from "react";
import Sidebar from "../components/Sidebar";
import { ErrorState } from "../components/AsyncState";
import {
  adminReportQuery,
  apiEndpoints,
  downloadAdminReport,
  getErrorMessage,
} from "../lib/api";

const RANGE_OPTIONS = [
  { value: "7d", label: "Last 7 Days" },
  { value: "30d", label: "Last 30 Days" },
  { value: "all", label: "All Time" },
  { value: "custom", label: "Custom Date Range" },
];

const ROLE_OPTIONS = [
  { value: "", label: "All Roles" },
  { value: "employer", label: "Employer" },
  { value: "seeker", label: "Seeker" },
];

const SUBSCRIPTION_STATUS_OPTIONS = [
  { value: "", label: "All Statuses" },
  { value: "active", label: "Active" },
  { value: "expired", label: "Expired" },
  { value: "cancelled", label: "Cancelled" },
  { value: "pending", label: "Pending" },
  { value: "suspended", label: "Suspended" },
  { value: "none", label: "None" },
];

const FEATURE_OPTIONS = [
  { value: "", label: "All Features" },
  { value: "ai_cv_review", label: "AI CV review" },
  { value: "advanced_insights", label: "Advanced candidate insights" },
  { value: "application_analytics", label: "Application analytics" },
  { value: "hiring_analytics", label: "Hiring analytics" },
];

const PAGE_SIZE = 10;

const COLORS = {
  indigo: "#4F46E5",
  purple: "#7C3AED",
  emerald: "#10B981",
  amber: "#F59E0B",
  sky: "#0EA5E9",
  red: "#EF4444",
  slate: "#94A3B8",
};

function formatCount(value) {
  return new Intl.NumberFormat().format(value || 0);
}

function formatMoney(value) {
  return `${new Intl.NumberFormat("en-US").format(value || 0)} BDT`;
}

function formatPct(value) {
  return `${Number(value || 0).toFixed(1)}%`;
}

function formatDateTime(value) {
  if (!value) return "All Time";
  return new Date(value).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDate(value) {
  if (!value) return "Beginning";
  return new Date(value).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatUtcDate(value) {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatDateTimeUtc(value) {
  if (!value) return "—";
  return `${formatUtcDate(value)}, ${new Date(value).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  })} UTC`;
}

function StatCard({ label, value, note, accent = COLORS.indigo, icon }) {
  return (
    <div
      className="stat-card rounded-2xl border border-[#E2E8F0] border-l-4 bg-white p-5 shadow-sm"
      style={{ borderLeftColor: accent }}
    >
      <div className="mb-2 flex items-start justify-between gap-3">
        <h4 className="text-xs font-bold uppercase tracking-[0.08em] text-[#64748B]">{label}</h4>
        {icon ? <span className="text-base leading-none">{icon}</span> : null}
      </div>
      <div className="text-[28px] font-extrabold leading-none text-[#0F172A]">{value}</div>
      {note ? <p className="mt-2 text-xs font-medium text-[#64748B]">{note}</p> : null}
    </div>
  );
}

function SectionHeading({ eyebrow, title, description, action }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.16em] text-[#4F46E5]">{eyebrow}</p>
        <h2 className="text-2xl font-extrabold text-[#0F172A]">{title}</h2>
        {description ? <p className="mt-1 max-w-3xl text-sm text-[#64748B]">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}

function ChartCard({ title, subtitle, children, className = "" }) {
  return (
    <div className={`rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-[0_12px_30px_rgba(15,23,42,0.04)] ${className}`}>
      <div className="mb-4">
        <h3 className="text-base font-bold text-[#0F172A]">{title}</h3>
        {subtitle ? <p className="mt-1 text-xs text-[#64748B]">{subtitle}</p> : null}
      </div>
      {children}
    </div>
  );
}

function EmptyChart({ message = "No data for the selected period." }) {
  return (
    <div className="flex min-h-[220px] items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 text-center text-sm text-slate-500">
      {message}
    </div>
  );
}

function Legend({ items }) {
  return (
    <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs font-medium text-slate-600">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
          {item.label}
        </span>
      ))}
    </div>
  );
}

function GroupedBarChart({ data, series, maxHeight = 220, valueFormatter = (v) => formatCount(v) }) {
  const max = Math.max(
    1,
    ...data.flatMap((point) => series.map((s) => Number(point[s.key]) || 0))
  );
  const ticks = [max, Math.round((max * 2) / 3), Math.round(max / 3), 0];
  const hasData = data.some((point) => series.some((s) => (Number(point[s.key]) || 0) > 0));

  if (!data.length || !hasData) return <EmptyChart />;

  const dense = data.length > 24;
  const columnGap = dense ? 1 : 8;

  return (
    <div className="overflow-x-auto">
      <div className="grid min-w-[320px] grid-cols-[40px_minmax(0,1fr)] gap-3">
        <div className="flex flex-col justify-between pb-8 text-[10px] font-medium text-slate-400" style={{ height: maxHeight }}>
          {ticks.map((tick, index) => (
            <span key={`${tick}-${index}`}>{formatCount(tick)}</span>
          ))}
        </div>
        <div>
          <div
            className="relative grid items-end border-b border-slate-200"
            style={{ height: maxHeight, gap: `${columnGap}px`, gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))` }}
          >
            <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
              {[0, 1, 2, 3].map((line) => (
                <div key={line} className="border-t border-dashed border-slate-100" />
              ))}
            </div>
            {data.map((point) => (
              <div key={point.key} className="relative z-10 flex h-full items-end justify-center gap-1 px-0.5">
                {series.map((s) => {
                  const value = Number(point[s.key]) || 0;
                  const height = Math.max(value > 0 ? 6 : 0, (value / max) * (maxHeight - 10));
                  return (
                    <div
                      key={s.key}
                      className="max-w-[22px] flex-1 rounded-t-md transition-all"
                      style={{ height: `${height}px`, backgroundColor: s.color, minWidth: dense ? 0 : 6 }}
                      title={`${s.label}: ${valueFormatter(value)}`}
                      aria-label={`${point.label} ${s.label} ${valueFormatter(value)}`}
                    />
                  );
                })}
              </div>
            ))}
          </div>
          <div className="mt-2 grid" style={{ gap: `${columnGap}px`, gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))` }}>
            {data.map((point) => (
              <div key={point.key} className="truncate text-center text-[10px] font-medium text-slate-500" title={point.label}>
                {point.label}
              </div>
            ))}
          </div>
        </div>
      </div>
      <Legend items={series.map((s) => ({ label: s.label, color: s.color }))} />
    </div>
  );
}

function DonutChart({ items, centerLabel, centerValue }) {
  const total = items.reduce((sum, item) => sum + (Number(item.value) || 0), 0);
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const segments = items.map((item) => {
    const value = Number(item.value) || 0;
    const fraction = total ? value / total : 0;
    const dash = fraction * circumference;
    const segment = { ...item, value, fraction, dash, offset };
    offset += dash;
    return segment;
  });

  return (
    <div className="grid items-center gap-6 md:grid-cols-[220px_minmax(0,1fr)]">
      <div className="mx-auto relative h-[220px] w-[220px]">
        <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90">
          <circle cx="70" cy="70" r={radius} fill="none" stroke="#E2E8F0" strokeWidth="18" />
          {segments.map((segment) => (
            <circle
              key={segment.label}
              cx="70"
              cy="70"
              r={radius}
              fill="none"
              stroke={segment.color}
              strokeWidth="18"
              strokeDasharray={`${segment.dash} ${Math.max(circumference - segment.dash, 0)}`}
              strokeDashoffset={-segment.offset}
              strokeLinecap="butt"
            />
          ))}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <div className="text-[28px] font-extrabold text-[#0F172A]">{centerValue}</div>
          <div className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">{centerLabel}</div>
        </div>
      </div>
      <div className="space-y-3">
        {items.map((item) => {
          const value = Number(item.value) || 0;
          const pct = total ? ((value / total) * 100).toFixed(1) : "0.0";
          return (
            <div key={item.label} className="flex items-center justify-between gap-4 rounded-xl bg-slate-50 px-4 py-3">
              <div className="flex items-center gap-3">
                <span className="h-3 w-3 rounded-full" style={{ backgroundColor: item.color }} />
                <span className="text-sm font-semibold text-slate-700">{item.label}</span>
              </div>
              <div className="text-right">
                <div className="text-sm font-bold text-[#0F172A]">{formatCount(value)}</div>
                <div className="text-xs text-slate-500">{pct}%</div>
              </div>
            </div>
          );
        })}
        {!total ? <p className="text-sm text-slate-500">No distribution data for this period.</p> : null}
      </div>
    </div>
  );
}

function HorizontalBarList({ items, valueFormatter = (v) => formatCount(v) }) {
  const max = Math.max(1, ...items.map((item) => Number(item.value) || 0));
  if (!items.length) return <EmptyChart />;
  return (
    <div className="space-y-3">
      {items.map((item) => {
        const value = Number(item.value) || 0;
        const width = (value / max) * 100;
        return (
          <div key={item.label}>
            <div className="mb-1 flex items-center justify-between gap-3 text-sm">
              <span className="font-medium text-slate-700">{item.label}</span>
              <span className="font-bold text-[#0F172A]">{valueFormatter(value)}</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full" style={{ width: `${width}%`, backgroundColor: item.color || COLORS.indigo }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function FunnelChart({ stages }) {
  const max = Math.max(1, ...stages.map((stage) => Number(stage.value) || 0));
  const hasData = stages.some((stage) => (Number(stage.value) || 0) > 0);
  if (!hasData) return <EmptyChart message="No application funnel data for the selected period." />;
  return (
    <div className="space-y-4">
      {stages.map((stage, index) => {
        const value = Number(stage.value) || 0;
        const width = Math.max(value > 0 ? 10 : 4, (value / max) * 100);
        const prev = index === 0 ? value : Number(stages[index - 1].value) || 0;
        const conversion = prev > 0 ? ((value / prev) * 100).toFixed(1) : "0.0";
        return (
          <div key={stage.label}>
            <div className="mb-1 flex items-center justify-between gap-3 text-sm">
              <span className="font-semibold text-slate-700">{stage.label}</span>
              <span className="text-slate-500">
                <span className="font-bold text-[#0F172A]">{formatCount(value)}</span>
                {index > 0 ? <span className="ml-2 text-xs">{conversion}% of previous</span> : null}
              </span>
            </div>
            <div className="flex justify-center">
              <div
                className="rounded-lg px-3 py-2 text-center text-xs font-semibold text-white shadow-sm"
                style={{ width: `${width}%`, backgroundColor: stage.color, minWidth: value > 0 ? "72px" : "36px" }}
              >
                {formatCount(value)}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TrendSparkline({ points = [] }) {
  const values = points.map((p) => Number(p.count) || 0);
  if (!values.length) return <span className="text-xs text-slate-400">—</span>;
  const max = Math.max(1, ...values);
  const width = 124;
  const height = 28;
  const step = values.length > 1 ? width / (values.length - 1) : 0;
  const coords = values.map((value, index) => [
    Number((index * step).toFixed(1)),
    Number((height - 3 - (value / max) * (height - 7)).toFixed(1)),
  ]);
  const polyline = coords.map(([x, y]) => `${x},${y}`).join(" ");
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-7 w-[124px]" role="img" aria-label="Date-wise usage trend">
      <polyline fill="none" stroke={COLORS.indigo} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={polyline} />
      {coords.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={values[i] > 0 ? 2 : 1.2} fill={values[i] > 0 ? COLORS.indigo : COLORS.slate} />
      ))}
    </svg>
  );
}

function StatusBadge({ status }) {
  const palette = {
    active: "bg-emerald-50 text-emerald-700 border-emerald-200",
    expired: "bg-amber-50 text-amber-700 border-amber-200",
    cancelled: "bg-red-50 text-red-700 border-red-200",
    pending: "bg-sky-50 text-sky-700 border-sky-200",
    suspended: "bg-slate-100 text-slate-600 border-slate-200",
    none: "bg-slate-100 text-slate-600 border-slate-200",
  };
  return (
    <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${palette[status] || palette.none}`}>
      {status || "none"}
    </span>
  );
}

function SkeletonBlock({ className = "" }) {
  return <div className={`animate-pulse rounded-xl bg-slate-100 ${className}`} />;
}

function ReportsSkeleton() {
  return (
    <div className="space-y-6" aria-label="Loading reports">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <SkeletonBlock key={i} className="h-[110px]" />
        ))}
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <SkeletonBlock className="h-[340px]" />
        <SkeletonBlock className="h-[340px]" />
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <SkeletonBlock className="h-[340px]" />
        <SkeletonBlock className="h-[340px]" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <SkeletonBlock key={`usage-${i}`} className="h-[110px]" />
        ))}
      </div>
      <SkeletonBlock className="h-[420px]" />
    </div>
  );
}

export default function AdminReportsPage() {
  const [range, setRange] = useState("30d");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [appliedRange, setAppliedRange] = useState({ key: "30d" });
  const [rangeError, setRangeError] = useState("");
  const [filters, setFilters] = useState({
    role: "",
    feature: "",
    subscriptionStatus: "",
    search: "",
    sortBy: "lastUsedAt",
    sortOrder: "desc",
    page: 1,
  });
  const [searchDraft, setSearchDraft] = useState("");
  const [trendFeature, setTrendFeature] = useState("");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [exporting, setExporting] = useState("");

  const reportQuery = useMemo(() => ({
    range: appliedRange.key,
    ...(appliedRange.key === "custom"
      ? { startDate: appliedRange.startDate, endDate: appliedRange.endDate }
      : {}),
    role: filters.role,
    feature: filters.feature,
    subscriptionStatus: filters.subscriptionStatus,
    search: filters.search,
    sortBy: filters.sortBy,
    sortOrder: filters.sortOrder,
    page: filters.page,
    limit: PAGE_SIZE,
  }), [appliedRange, filters]);

  const queryKey = adminReportQuery(reportQuery);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    apiEndpoints
      .adminReports(reportQuery)
      .then((res) => {
        if (!active) return;
        setData(res.data);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(getErrorMessage(err));
        setLoading(false);
      });
    return () => { active = false; };
    // queryKey represents the full reportQuery object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey, refreshNonce]);

  function handleRangeChange(next) {
    setRange(next);
    setRangeError("");
    if (next !== "custom") {
      setAppliedRange({ key: next });
      setFilters((current) => ({ ...current, page: 1 }));
    }
  }

  function handleApplyCustomRange(event) {
    event.preventDefault();
    if (!startDate || !endDate) {
      setRangeError("Select both Start Date and End Date before applying the custom range.");
      return;
    }
    if (startDate > endDate) {
      setRangeError("Start Date cannot be after End Date.");
      return;
    }
    setRangeError("");
    setAppliedRange({ key: "custom", startDate, endDate });
    setFilters((current) => ({ ...current, page: 1 }));
  }

  function updateFilter(patch) {
    setFilters((current) => ({ ...current, ...patch, page: 1 }));
  }

  function handleSearchSubmit(event) {
    event.preventDefault();
    updateFilter({ search: searchDraft.trim() });
  }

  function clearUsageFilters() {
    setSearchDraft("");
    setTrendFeature("");
    setFilters({
      role: "",
      feature: "",
      subscriptionStatus: "",
      search: "",
      sortBy: "lastUsedAt",
      sortOrder: "desc",
      page: 1,
    });
  }

  async function handleExport(format, report) {
    const key = report + ":" + format;
    setExporting(key);
    const { page, limit, ...exportFilters } = reportQuery;
    try { await downloadAdminReport({ ...exportFilters, format, report }); }
    catch (err) { window.alert(getErrorMessage(err)); }
    finally { setExporting(""); }
  }

  const platform = data?.platformUsage;
  const premium = data?.premiumSubscriptions;
  const usage = data?.premiumFeatureUsage;
  const platformTrend = platform?.users?.growthTrend || [];
  const activityTrend = platform?.activity?.trend || [];
  const premiumTrend = premium?.period?.growthTrend || [];
  const usageTrend = usage?.usageTrend || [];
  const featureBreakdown = usage?.featureBreakdown || [];
  const userWiseUsage = usage?.userWiseUsage || [];
  const usagePagination = usage?.pagination || { page: 1, totalPages: 1, total: 0 };
  const selectedFeatureTrend = featureBreakdown.find((f) => f.featureKey === trendFeature) || featureBreakdown[0];
  const hasActiveUsageFilters = Boolean(filters.role || filters.feature || filters.subscriptionStatus || filters.search);
  const hasPlatformData = (platform?.users?.total || 0) > 0 || (platform?.activity?.jobsPosted || 0) > 0 || (platform?.activity?.applicationsSubmitted || 0) > 0 || (platform?.activity?.interviewsScheduled || 0) > 0;
  const hasPremiumData = (premium?.lifetime?.successfulPurchases || 0) > 0 || (premium?.current?.activeTotal || 0) > 0 || (premium?.lifetime?.statusCounts?.pending || 0) > 0;
  const hasUsageData = (usage?.summary?.totalEvents || 0) > 0;

  return (
    <div className="container mx-auto max-w-[1440px] px-5">
      <div className="dashboard-layout mt-[30px] grid min-h-[70vh] grid-cols-1 gap-6 md:grid-cols-[250px_minmax(0,1fr)]">
        <Sidebar role="admin" active="/admin-reports" />
        <main className="dashboard-content flex flex-col gap-6">
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.16em] text-[#4F46E5]">Admin analytics</p>
                <h1 className="text-3xl font-extrabold text-[#0F172A]">Platform Analytics &amp; Reports</h1>
                <p className="mt-2 max-w-3xl text-sm text-[#64748B]">Real-time operational, premium revenue, and premium feature usage reporting from HireFlow database records. Use predefined or custom date ranges to inspect growth, activity, conversions, and feature adoption.</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-sm font-semibold text-[#334155]">
                  <span>Date range</span>
                  <select value={range} onChange={(e) => handleRangeChange(e.target.value)} className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm font-medium text-[#334155] outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100">
                    {RANGE_OPTIONS.map((option) => (<option key={option.value} value={option.value}>{option.label}</option>))}
                  </select>
                </label>
                <button type="button" onClick={() => setRefreshNonce((n) => n + 1)} className="rounded-lg border border-[#E2E8F0] bg-white px-4 py-2 text-sm font-semibold text-[#334155] hover:bg-slate-50">Refresh</button>
              </div>
            </div>
            {range === "custom" ? (
              <form onSubmit={handleApplyCustomRange} className="mt-5 flex flex-wrap items-end gap-3 rounded-xl border border-indigo-100 bg-indigo-50/50 p-4" aria-label="Custom date range filter">
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#334155]">
                  <span>Start Date</span>
                  <input type="date" value={startDate} max={endDate || undefined} onChange={(e) => { setStartDate(e.target.value); setRangeError(""); }} className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm font-medium text-[#334155] outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100" />
                </label>
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#334155]">
                  <span>End Date</span>
                  <input type="date" value={endDate} min={startDate || undefined} onChange={(e) => { setEndDate(e.target.value); setRangeError(""); }} className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm font-medium text-[#334155] outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100" />
                </label>
                <button type="submit" className="rounded-lg bg-[#4F46E5] px-5 py-2 text-sm font-semibold text-white hover:bg-[#4338CA]">Apply Filter</button>
                <span className="text-xs text-slate-500">UTC calendar dates; the entire End Date is included.</span>
              </form>
            ) : null}
            {rangeError ? (<p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{rangeError}</p>) : null}
            <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-600">
              <span><span className="font-semibold text-slate-800">Selected range:</span> {data?.range?.label || RANGE_OPTIONS.find((o) => o.value === range)?.label}</span>
              <span><span className="font-semibold text-slate-800">From:</span> {formatDate(data?.range?.startDate)}</span>
              <span><span className="font-semibold text-slate-800">To:</span> {formatDate(data?.range?.key === "custom" ? data?.range?.endDateInclusive : data?.range?.endDate)}{data?.range?.key === "custom" ? " (inclusive, UTC)" : ""}</span>
              <span><span className="font-semibold text-slate-800">Generated:</span> {formatDateTime(data?.generatedAt)}</span>
            </div>
            {error ? (<div className="mt-4"><ErrorState message={error} /><button type="button" onClick={() => setRefreshNonce((n) => n + 1)} className="mt-3 rounded-lg bg-[#4F46E5] px-4 py-2 text-sm font-semibold text-white hover:bg-[#4338CA]">Retry</button></div>) : null}
          </div>

          {loading ? <ReportsSkeleton /> : null}

          {!loading && !error && data ? (<>
            <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
              <SectionHeading eyebrow={`Report 1 · ${data?.range?.label || appliedRange.key}`} title="Platform Usage Analytics" description="Registered users and recorded platform activity (jobs, applications, interviews). Login/session tracking is not claimed because it is not stored as a reliable activity record." action={(<div className="flex flex-wrap gap-2"><button type="button" disabled={exporting === "platform-usage:pdf"} onClick={() => handleExport("pdf", "platform-usage")} className="rounded-lg bg-[#4F46E5] px-4 py-2 text-sm font-semibold text-white hover:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-60">{exporting === "platform-usage:pdf" ? "Generating PDF..." : "Download PDF"}</button><button type="button" disabled={exporting === "platform-usage:csv"} onClick={() => handleExport("csv", "platform-usage")} className="rounded-lg border border-[#E2E8F0] bg-white px-4 py-2 text-sm font-semibold text-[#334155] hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60">{exporting === "platform-usage:csv" ? "Generating CSV..." : "Download CSV"}</button></div>)} />
              <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard label="Total registered users" value={formatCount(platform.users.total)} note="Employers + Job Seekers" accent={COLORS.indigo} />
                <StatCard label="Employers" value={formatCount(platform.users.employers)} note={formatPct(platform.distribution.employerPercentage) + " of registered users"} accent={COLORS.sky} />
                <StatCard label="Job Seekers" value={formatCount(platform.users.seekers)} note={formatPct(platform.distribution.seekerPercentage) + " of registered users"} accent={COLORS.purple} />
                <StatCard label="Interview conversion" value={formatPct(platform.activity.interviewConversionRate)} note="Applications that reached Interview stage" accent={COLORS.emerald} />
                <StatCard label="Jobs posted" value={formatCount(platform.activity.jobsPosted)} note="Created in selected period" accent={COLORS.indigo} />
                <StatCard label="Applications submitted" value={formatCount(platform.activity.applicationsSubmitted)} note="Created in selected period" accent={COLORS.amber} />
                <StatCard label="Interviews scheduled" value={formatCount(platform.activity.interviewsScheduled)} note="Interview records created in period" accent={COLORS.sky} />
                <StatCard label="Reached interview stage" value={formatCount(platform.activity.applicationsReachedInterview)} note="Distinct applications (no double counting)" accent={COLORS.emerald} />
              </div>
              {!hasPlatformData ? (<div className="mt-6"><EmptyChart message="No platform usage records found for the selected date range." /></div>) : null}
              <div className="mt-6 grid gap-5 xl:grid-cols-2">
                <ChartCard title="User growth trend" subtitle="Employer vs Job Seeker registrations over time."><GroupedBarChart data={platformTrend} series={[{ key: "employers", label: "Employers", color: COLORS.indigo }, { key: "seekers", label: "Job Seekers", color: COLORS.purple }]} /></ChartCard>
                <ChartCard title="User distribution" subtitle="Employer vs Job Seeker share for the selected period."><DonutChart items={[{ label: "Employers", value: platform.distribution.employers, color: COLORS.indigo }, { label: "Job Seekers", value: platform.distribution.seekers, color: COLORS.purple }]} centerLabel="Users" centerValue={formatCount(platform.users.total)} /></ChartCard>
              </div>
              <div className="mt-5 grid gap-5 xl:grid-cols-2">
                <ChartCard title="Platform activity trend" subtitle="Jobs posted, applications submitted, and interviews scheduled."><GroupedBarChart data={activityTrend} series={[{ key: "jobs", label: "Jobs posted", color: COLORS.indigo }, { key: "applications", label: "Applications", color: COLORS.emerald }, { key: "interviews", label: "Interviews scheduled", color: COLORS.amber }]} /></ChartCard>
                <ChartCard title="Application funnel" subtitle="Applications submitted to shortlisted to interview stage to hired (real status/timeline data)."><FunnelChart stages={[{ label: "Applications submitted", value: platform.funnel.submitted, color: COLORS.indigo }, { label: "Shortlisted (or beyond)", value: platform.funnel.shortlisted, color: COLORS.sky }, { label: "Reached interview stage", value: platform.funnel.interview, color: COLORS.amber }, { label: "Hired", value: platform.funnel.hired, color: COLORS.emerald }]} /></ChartCard>
              </div>
              <div className="mt-5 grid gap-5 xl:grid-cols-2">
                <ChartCard title="Applications by current status" subtitle="Current application status counts for records created in the selected period."><HorizontalBarList items={(platform.applicationsByStatus || []).map((row, index) => ({ label: row.status, value: row.count, color: [COLORS.indigo, COLORS.sky, COLORS.amber, COLORS.emerald, COLORS.red, COLORS.purple][index % 6] }))} /></ChartCard>
                <ChartCard title="Jobs by category" subtitle="Job postings created in the selected period."><HorizontalBarList items={(platform.jobsByCategory || []).map((row, index) => ({ label: row.category || "Uncategorized", value: row.count, color: [COLORS.purple, COLORS.indigo, COLORS.sky, COLORS.emerald, COLORS.amber, COLORS.slate][index % 6] }))} /></ChartCard>
              </div>
              <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-5 text-slate-600">
                <p><span className="font-semibold text-slate-800">Activity definition:</span> {platform.notes.activityDefinition}</p>
                <p className="mt-1"><span className="font-semibold text-slate-800">Interview definition:</span> {platform.notes.interviewDefinition}</p>
              </div>
            </section>

            <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
              <SectionHeading eyebrow={`Report 2 · ${data?.range?.label || appliedRange.key}`} title="Premium Subscription Analytics" description="Paid Premium adoption and revenue from verified SSLCommerz records. Current active users are calculated from active, non-expired subscriptions; lifetime counts use unique users with successful verified payments." action={(<div className="flex flex-wrap gap-2"><button type="button" disabled={exporting === "premium-subscriptions:pdf"} onClick={() => handleExport("pdf", "premium-subscriptions")} className="rounded-lg bg-[#7C3AED] px-4 py-2 text-sm font-semibold text-white hover:bg-[#6D28D9] disabled:cursor-not-allowed disabled:opacity-60">{exporting === "premium-subscriptions:pdf" ? "Generating PDF..." : "Download PDF"}</button><button type="button" disabled={exporting === "premium-subscriptions:csv"} onClick={() => handleExport("csv", "premium-subscriptions")} className="rounded-lg border border-[#E2E8F0] bg-white px-4 py-2 text-sm font-semibold text-[#334155] hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60">{exporting === "premium-subscriptions:csv" ? "Generating CSV..." : "Download CSV"}</button></div>)} />
              <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard label="Active Premium Employers" value={formatCount(premium.current.activeEmployers)} note={formatPct(premium.current.employerPenetrationPercentage) + " of employers"} accent={COLORS.indigo} />
                <StatCard label="Active Premium Seekers" value={formatCount(premium.current.activeSeekers)} note={formatPct(premium.current.seekerPenetrationPercentage) + " of seekers"} accent={COLORS.emerald} />
                <StatCard label="Total active Premium" value={formatCount(premium.current.activeTotal)} note={formatPct(premium.current.premiumPenetrationPercentage) + " of registered users"} accent={COLORS.purple} />
                <StatCard label="Total Premium revenue" value={formatMoney(premium.lifetime.revenueBdt)} note="Lifetime verified successful payments" accent={COLORS.amber} />
                <StatCard label="Lifetime Premium Employers" value={formatCount(premium.lifetime.uniqueEmployers)} note="Unique employers with a successful purchase" accent={COLORS.sky} />
                <StatCard label="Lifetime Premium Seekers" value={formatCount(premium.lifetime.uniqueSeekers)} note="Unique seekers with a successful purchase" accent={COLORS.emerald} />
                <StatCard label="Successful purchases" value={formatCount(premium.lifetime.successfulPurchases)} note={"Selected period: " + formatCount(premium.period.successfulPurchases)} accent={COLORS.indigo} />
                <StatCard label="Expired / Cancelled" value={formatCount(premium.lifetime.expiredSubscriptions) + " / " + formatCount(premium.lifetime.cancelledSubscriptions)} note="Lifetime subscription status counts" accent={COLORS.red} />
              </div>
              {!hasPremiumData ? (<div className="mt-6"><EmptyChart message="No premium subscription or verified payment records found yet." /></div>) : null}
              <div className="mt-6 grid gap-5 xl:grid-cols-2">
                <ChartCard title="Current Premium distribution" subtitle="Active, non-expired Premium subscriptions by role."><DonutChart items={[{ label: "Active Premium Employers", value: premium.distribution.employers, color: COLORS.indigo }, { label: "Active Premium Seekers", value: premium.distribution.seekers, color: COLORS.emerald }]} centerLabel="Active" centerValue={formatCount(premium.current.activeTotal)} /></ChartCard>
                <ChartCard title="Lifetime Premium customers" subtitle="Unique users who successfully purchased Premium at least once."><HorizontalBarList items={[{ label: "Lifetime Premium Employers", value: premium.lifetime.uniqueEmployers, color: COLORS.indigo }, { label: "Lifetime Premium Seekers", value: premium.lifetime.uniqueSeekers, color: COLORS.emerald }, { label: "Total Unique Premium Customers", value: premium.lifetime.uniqueTotal, color: COLORS.purple }]} /></ChartCard>
              </div>
              <div className="mt-5 grid gap-5 xl:grid-cols-2">
                <ChartCard title="Premium subscription growth" subtitle="Successful verified purchases over time (selected range)."><GroupedBarChart data={premiumTrend} series={[{ key: "purchases", label: "Successful purchases", color: COLORS.indigo }]} /></ChartCard>
                <ChartCard title="Premium revenue trend" subtitle="Verified revenue in BDT over time (selected range)."><GroupedBarChart data={premiumTrend} series={[{ key: "revenueBdt", label: "Revenue (BDT)", color: COLORS.emerald }]} valueFormatter={(v) => formatMoney(v)} /></ChartCard>
              </div>
              <div className="mt-5 grid gap-5 xl:grid-cols-2">
                <ChartCard title="Subscription status" subtitle="Active, expired, cancelled (and other recorded statuses)."><HorizontalBarList items={[{ label: "Active", value: premium.lifetime.statusCounts.active, color: COLORS.emerald }, { label: "Expired", value: premium.lifetime.statusCounts.expired, color: COLORS.amber }, { label: "Cancelled", value: premium.lifetime.statusCounts.cancelled, color: COLORS.red }, { label: "Pending", value: premium.lifetime.statusCounts.pending, color: COLORS.sky }, { label: "Suspended", value: premium.lifetime.statusCounts.suspended, color: COLORS.slate }]} /></ChartCard>
                <ChartCard title="Selected period summary" subtitle="Counts and revenue for the selected date range.">
                  <div className="overflow-x-auto"><table className="w-full border-collapse text-sm"><tbody>{[["Successful purchases", formatCount(premium.period.successfulPurchases)], ["Revenue (BDT)", formatMoney(premium.period.revenueBdt)], ["Expired subscriptions in period", formatCount(premium.period.expiredSubscriptions)], ["Cancelled subscriptions in period", formatCount(premium.period.cancelledSubscriptions)], ["Subscriptions created (active)", formatCount(premium.period.statusCounts.active)], ["Subscriptions created (pending)", formatCount(premium.period.statusCounts.pending)]].map(([label, value]) => (<tr key={label} className="border-b border-slate-100 last:border-0"><td className="py-3 pr-4 font-medium text-slate-600">{label}</td><td className="py-3 text-right font-bold text-[#0F172A]">{value}</td></tr>))}</tbody></table></div>
                </ChartCard>
              </div>
              <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-5 text-slate-600">
                <p><span className="font-semibold text-slate-800">Active definition:</span> {premium.notes.activeDefinition}</p>
                <p className="mt-1"><span className="font-semibold text-slate-800">Lifetime definition:</span> {premium.notes.lifetimeDefinition}</p>
                <p className="mt-1"><span className="font-semibold text-slate-800">Date filter:</span> {premium.notes.dateFilterDefinition}</p>
              </div>
            </section>

            <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
              <SectionHeading
                eyebrow={`Report 3 · ${data?.range?.label || appliedRange.key}`}
                title="Premium Feature Usage Analytics"
                description="Real usage events recorded from gated premium analytics routes and successful credit-backed AI operations. All figures respect the selected date range and filters below."
                action={(
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={exporting === "premium-feature-usage:pdf"} onClick={() => handleExport("pdf", "premium-feature-usage")} className="rounded-lg bg-[#10B981] px-4 py-2 text-sm font-semibold text-white hover:bg-[#059669] disabled:cursor-not-allowed disabled:opacity-60">{exporting === "premium-feature-usage:pdf" ? "Generating PDF..." : "Download PDF"}</button>
                    <button type="button" disabled={exporting === "premium-feature-usage:csv"} onClick={() => handleExport("csv", "premium-feature-usage")} className="rounded-lg border border-[#E2E8F0] bg-white px-4 py-2 text-sm font-semibold text-[#334155] hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60">{exporting === "premium-feature-usage:csv" ? "Generating CSV..." : "Download CSV"}</button>
                  </div>
                )}
              />
              <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">
                <p className="font-bold">Historical usage data availability</p>
                <p className="mt-1">{usage?.notes?.historicalData}</p>
                {!hasUsageData ? (
                  <p className="mt-1 font-semibold">No premium feature usage events are available for the selected range. Future feature usage will appear here automatically as it is recorded.</p>
                ) : null}
              </div>
              <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard label="Total usage events" value={formatCount(usage?.summary?.totalEvents)} note="Recorded feature usages in range" accent={COLORS.indigo} />
                <StatCard label="Total unique users" value={formatCount(usage?.summary?.uniqueUsers)} note="Distinct users with usage" accent={COLORS.purple} />
                <StatCard label="Employer usage count" value={formatCount(usage?.summary?.employerUsageCount)} note="Events by employers" accent={COLORS.sky} />
                <StatCard label="Seeker usage count" value={formatCount(usage?.summary?.seekerUsageCount)} note="Events by job seekers" accent={COLORS.emerald} />
                <StatCard label="Features used" value={formatCount(usage?.summary?.featuresUsed)} note="Distinct features in range" accent={COLORS.amber} />
                <StatCard label="User-feature rows" value={formatCount(usage?.summary?.userFeatureRows)} note="Unique user + feature pairs" accent={COLORS.indigo} />
              </div>
              {!hasUsageData ? (<div className="mt-6"><EmptyChart message="No premium feature usage records for the selected date range and filters." /></div>) : null}
              <div className="mt-6 grid gap-5 xl:grid-cols-2">
                <ChartCard title="Usage breakdown by feature" subtitle="Total recorded usage events per Premium feature.">
                  <HorizontalBarList items={featureBreakdown.map((f, index) => ({ label: f.featureName, value: f.totalUsage, color: [COLORS.indigo, COLORS.purple, COLORS.emerald, COLORS.amber, COLORS.sky][index % 5] }))} />
                </ChartCard>
                <ChartCard title="Usage trend over selected range" subtitle="Employer vs Seeker usage events over time.">
                  <GroupedBarChart data={usageTrend} series={[{ key: "employers", label: "Employers", color: COLORS.indigo }, { key: "seekers", label: "Seekers", color: COLORS.emerald }]} />
                </ChartCard>
              </div>
              <div className="mt-6">
                <ChartCard title="Feature-wise analytics" subtitle="Usage count, unique users, role breakdown and date-wise trend for each feature.">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[820px] border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-bold uppercase tracking-[0.06em] text-slate-500">
                          <th className="px-3 py-3">Feature Name</th>
                          <th className="px-3 py-3 text-right">Total Usage</th>
                          <th className="px-3 py-3 text-right">Unique Users</th>
                          <th className="px-3 py-3 text-right">Employer Usage</th>
                          <th className="px-3 py-3 text-right">Seeker Usage</th>
                          <th className="px-3 py-3 text-center">Date-wise Trend</th>
                        </tr>
                      </thead>
                      <tbody>
                        {featureBreakdown.length ? featureBreakdown.map((feature) => (
                          <tr key={feature.featureKey} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/60">
                            <td className="px-3 py-3 font-semibold text-[#0F172A]">{feature.featureName}</td>
                            <td className="px-3 py-3 text-right font-bold text-[#0F172A]">{formatCount(feature.totalUsage)}</td>
                            <td className="px-3 py-3 text-right text-slate-700">{formatCount(feature.uniqueUsers)}</td>
                            <td className="px-3 py-3 text-right text-slate-700">{formatCount(feature.employerUsage)}</td>
                            <td className="px-3 py-3 text-right text-slate-700">{formatCount(feature.seekerUsage)}</td>
                            <td className="px-3 py-3"><div className="flex justify-center"><TrendSparkline points={feature.trend} /></div></td>
                          </tr>
                        )) : (
                          <tr><td colSpan={6} className="px-3 py-8 text-center text-sm text-slate-500">No feature usage recorded for this range.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  {selectedFeatureTrend ? (
                    <div className="mt-5 border-t border-slate-100 pt-5">
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                        <h4 className="text-sm font-bold text-[#0F172A]">Date-wise usage trend by feature</h4>
                        <label className="flex items-center gap-2 text-xs font-semibold text-[#334155]">
                          <span>Feature</span>
                          <select value={selectedFeatureTrend.featureKey} onChange={(e) => setTrendFeature(e.target.value)} className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-sm font-medium text-[#334155] outline-none focus:border-[#4F46E5]">
                            {featureBreakdown.map((f) => (<option key={f.featureKey} value={f.featureKey}>{f.featureName}</option>))}
                          </select>
                        </label>
                      </div>
                      <GroupedBarChart
                        data={selectedFeatureTrend.trend}
                        series={[{ key: "count", label: "Usage events", color: COLORS.indigo }, { key: "uniqueUsers", label: "Unique users", color: COLORS.emerald }]}
                      />
                    </div>
                  ) : null}
                </ChartCard>
              </div>
              <div className="mt-6">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold text-[#0F172A]">User-wise usage details</h3>
                    <p className="mt-1 text-xs text-[#64748B]">Search, filter, sort and paginate individual user + feature usage records ({formatCount(usagePagination.total)} matching rows).</p>
                  </div>
                  {hasActiveUsageFilters ? (
                    <button type="button" onClick={clearUsageFilters} className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#334155] hover:bg-slate-50">Clear all filters</button>
                  ) : null}
                </div>
                <div className="mb-4 grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                  <form onSubmit={handleSearchSubmit} className="flex items-center gap-2 xl:col-span-2">
                    <input type="search" value={searchDraft} onChange={(e) => setSearchDraft(e.target.value)} placeholder="Search name or email" aria-label="Search by name or email" className="w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm text-[#334155] outline-none focus:border-[#4F46E5] focus:ring-4 focus:ring-indigo-100" />
                    <button type="submit" className="shrink-0 rounded-lg bg-[#4F46E5] px-3 py-2 text-xs font-semibold text-white hover:bg-[#4338CA]">Search</button>
                  </form>
                  <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">
                    <span>User role</span>
                    <select value={filters.role} onChange={(e) => updateFilter({ role: e.target.value })} className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm font-medium text-[#334155] outline-none focus:border-[#4F46E5]">
                      {ROLE_OPTIONS.map((o) => (<option key={o.value} value={o.value}>{o.label}</option>))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">
                    <span>Premium feature</span>
                    <select value={filters.feature} onChange={(e) => updateFilter({ feature: e.target.value })} className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm font-medium text-[#334155] outline-none focus:border-[#4F46E5]">
                      {FEATURE_OPTIONS.map((o) => (<option key={o.value} value={o.value}>{o.label}</option>))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">
                    <span>Subscription status</span>
                    <select value={filters.subscriptionStatus} onChange={(e) => updateFilter({ subscriptionStatus: e.target.value })} className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm font-medium text-[#334155] outline-none focus:border-[#4F46E5]">
                      {SUBSCRIPTION_STATUS_OPTIONS.map((o) => (<option key={o.value} value={o.value}>{o.label}</option>))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-500">
                    <span>Sort by</span>
                    <div className="flex gap-2">
                      <select value={filters.sortBy} onChange={(e) => updateFilter({ sortBy: e.target.value })} className="w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm font-medium text-[#334155] outline-none focus:border-[#4F46E5]">
                        <option value="lastUsedAt">Last used date</option>
                        <option value="usageCount">Usage count</option>
                      </select>
                      <select value={filters.sortOrder} onChange={(e) => updateFilter({ sortOrder: e.target.value })} className="rounded-lg border border-[#E2E8F0] bg-white px-2 py-2 text-sm font-medium text-[#334155] outline-none focus:border-[#4F46E5]" aria-label="Sort order">
                        <option value="desc">Desc</option>
                        <option value="asc">Asc</option>
                      </select>
                    </div>
                  </label>
                </div>
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full min-w-[1100px] border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-bold uppercase tracking-[0.06em] text-slate-500">
                        <th className="px-3 py-3">User Name</th>
                        <th className="px-3 py-3">Email</th>
                        <th className="px-3 py-3">User Role</th>
                        <th className="px-3 py-3">Premium Plan</th>
                        <th className="px-3 py-3">Premium Feature</th>
                        <th className="px-3 py-3 text-right">Total Usage Count</th>
                        <th className="px-3 py-3">First Used Date</th>
                        <th className="px-3 py-3">Last Used Date</th>
                        <th className="px-3 py-3">Subscription Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {userWiseUsage.length ? userWiseUsage.map((row) => (
                        <tr key={`${row.user}-${row.featureKey}`} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/60">
                          <td className="px-3 py-3 font-semibold text-[#0F172A]">{row.userName}</td>
                          <td className="px-3 py-3 text-slate-600">{row.userEmail || "—"}</td>
                          <td className="px-3 py-3 text-slate-700">{row.userRoleLabel}</td>
                          <td className="px-3 py-3 text-slate-700">{row.premiumPlan || "Free"}</td>
                          <td className="px-3 py-3 font-medium text-[#334155]">{row.featureName}</td>
                          <td className="px-3 py-3 text-right font-bold text-[#0F172A]">{formatCount(row.totalUsageCount)}</td>
                          <td className="px-3 py-3 text-slate-600">{formatDateTimeUtc(row.firstUsedAt)}</td>
                          <td className="px-3 py-3 text-slate-600">{formatDateTimeUtc(row.lastUsedAt)}</td>
                          <td className="px-3 py-3"><StatusBadge status={row.subscriptionStatus} /></td>
                        </tr>
                      )) : (
                        <tr><td colSpan={9} className="px-3 py-8 text-center text-sm text-slate-500">No user-wise usage records match the selected range and filters.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
                  <span>Page {usagePagination.page} of {Math.max(usagePagination.totalPages || 1, 1)} · {formatCount(usagePagination.total)} rows</span>
                  <div className="flex items-center gap-2">
                    <button type="button" disabled={filters.page <= 1} onClick={() => setFilters((current) => ({ ...current, page: Math.max(current.page - 1, 1) }))} className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 font-semibold text-[#334155] hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">Previous</button>
                    <button type="button" disabled={filters.page >= (usagePagination.totalPages || 1)} onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))} className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 font-semibold text-[#334155] hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">Next</button>
                  </div>
                </div>
              </div>
              <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-5 text-slate-600">
                <p><span className="font-semibold text-slate-800">Tracking sources:</span> {usage?.notes?.sources}</p>
                <p className="mt-1"><span className="font-semibold text-slate-800">Duplicate prevention:</span> {usage?.notes?.dedupe}</p>
                <p className="mt-1"><span className="font-semibold text-slate-800">Coverage:</span> {usage?.notes?.untrackedFeatures}</p>
                <p className="mt-1"><span className="font-semibold text-slate-800">Instrumented features:</span> {(usage?.notes?.trackedFeatures || []).map((key) => FEATURE_OPTIONS.find((o) => o.value === key)?.label || key).join(", ")}</p>
              </div>
            </section>

            <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
              <SectionHeading eyebrow="Export" title="Generate Report" description="Download the currently filtered reports as branded PDF (with charts/tables) or structured CSV. Exports use the same selected date range, active usage filters, and backend-calculated values." />
              <div className="mt-5 flex flex-wrap gap-3">
                <button type="button" disabled={exporting === "both:pdf"} onClick={() => handleExport("pdf", "both")} className="rounded-lg bg-[#0F172A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1E293B] disabled:cursor-not-allowed disabled:opacity-60">{exporting === "both:pdf" ? "Generating full PDF..." : "Generate Full PDF Report"}</button>
                <button type="button" disabled={exporting === "both:csv"} onClick={() => handleExport("csv", "both")} className="rounded-lg border border-[#E2E8F0] bg-white px-5 py-2.5 text-sm font-semibold text-[#334155] hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60">{exporting === "both:csv" ? "Generating full CSV..." : "Generate Full CSV Report"}</button>
              </div>
              <p className="mt-3 text-xs text-slate-500">Files include HireFlow branding, generation timestamp, selected range, active usage filters, summary statistics, and detailed tables (including user-wise usage details).</p>
            </section>
          </>) : null}
        </main>
      </div>
    </div>
  );
}

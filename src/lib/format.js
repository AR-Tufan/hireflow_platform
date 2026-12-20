export function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export function normalizeSalary(value) {
  const raw = String(value ?? "").trim();
  if (!raw || !/\d/.test(raw)) return "";
  if (/^(৳|tk\.?|bdt\.?)\s*/i.test(raw)) return raw;
  return `৳ ${raw}`;
}

export function formatSalary(job) {
  if (!job) return "—";
  if (job.salary) return job.salary;
  const min = job.salaryMin;
  const max = job.salaryMax;
  if (min || max) {
    return `৳ ${min ? min.toLocaleString() : "0"} - ${max ? max.toLocaleString() : " Negotiable"}`;
  }
  return "Negotiable";
}

export function companyNameOf(job) {
  return job?.company?.name || job?.companyName || "Confidential";
}

export function statusTone(status = "") {
  const value = status.toLowerCase();
  if (["active", "shortlisted", "hired", "verified", "completed"].includes(value)) return "success";
  if (["pending", "pending review", "under review", "upcoming", "draft"].includes(value)) return "warning";
  if (["rejected", "closed", "cancelled", "flagged"].includes(value)) return "danger";
  return "neutral";
}

export const toneClasses = {
  success: "bg-emerald-50 text-emerald-700",
  warning: "bg-amber-50 text-amber-700",
  danger: "bg-red-50 text-red-700",
  neutral: "bg-slate-100 text-slate-600",
};

import { statusTone, toneClasses } from "../lib/format";

export default function StatusBadge({ status, className = "" }) {
  return (
    <span
      className={`inline-flex rounded-md px-2 py-1 text-xs font-semibold ${toneClasses[statusTone(status)]} ${className}`}
    >
      {status || "—"}
    </span>
  );
}

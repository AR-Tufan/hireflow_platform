export function LoadingState({ label = "Loading..." }) {
  return (
    <div className="flex min-h-[180px] items-center justify-center rounded-2xl border border-[#E2E8F0] bg-white text-sm font-medium text-slate-500 shadow-sm">
      <span className="mr-3 h-4 w-4 animate-spin rounded-full border-2 border-[#4F46E5] border-t-transparent" />
      {label}
    </div>
  );
}

export function ErrorState({ message }) {
  return (
    <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700" role="alert">
      {message}
    </div>
  );
}

export function EmptyState({ message = "Nothing here yet." }) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
      {message}
    </div>
  );
}

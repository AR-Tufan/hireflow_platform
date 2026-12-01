const fieldClass =
  "[&_label]:mb-2 [&_label]:block [&_label]:text-sm [&_label]:font-medium [&_input]:w-full [&_input]:rounded-lg [&_input]:border [&_input]:border-[#E2E8F0] [&_input]:p-3 [&_input]:outline-none [&_input]:font-[Manrope,sans-serif] [&_select]:w-full [&_select]:rounded-lg [&_select]:border [&_select]:border-[#E2E8F0] [&_select]:p-3 [&_select]:outline-none [&_select:focus]:border-[#4F46E5] [&_select:focus]:ring-4 [&_select:focus]:ring-indigo-100 [&_select]:font-[Manrope,sans-serif] [&_input:focus]:border-[#4F46E5] [&_input:focus]:ring-4 [&_input:focus]:ring-indigo-100";

export const submitButtonClass =
  "btn btn-primary btn-block inline-flex cursor-pointer rounded-xl px-5 py-3 text-center font-semibold transition duration-300 bg-[#4F46E5] text-white hover:bg-[#4338CA] w-full p-3 text-base items-center justify-center shadow-sm hover:-translate-y-0.5 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0";

export function AuthCard({ title, subtitle, children }) {
  return (
    <div className="auth-wrapper relative isolate flex min-h-[80vh] items-center justify-center px-5 py-16 before:absolute before:inset-x-0 before:top-0 before:h-64 before:bg-gradient-to-b before:from-indigo-50 before:to-transparent">
      <div className="auth-card relative z-10 w-full max-w-[450px] rounded-3xl border border-[#E2E8F0] bg-white p-8 shadow-sm shadow-[0_24px_70px_rgba(15,23,42,0.12)] [&_h2]:mb-[10px] [&_h2]:text-center sm:p-10">
        <h2>{title}</h2>
        {subtitle && (
          <p className="subtitle mb-[25px] text-center text-sm text-[#64748B]">{subtitle}</p>
        )}
        {children}
      </div>
    </div>
  );
}

export function AuthField({
  label,
  name,
  type = "text",
  placeholder,
  value,
  onChange,
  autoComplete,
  required = true,
}) {
  return (
    <div className={`form-group mb-5 ${fieldClass}`}>
      <label htmlFor={name}>{label}</label>
      <input
        id={name}
        name={name}
        type={type}
        placeholder={placeholder}
        required={required}
        value={value}
        onChange={onChange}
        autoComplete={autoComplete}
      />
    </div>
  );
}

export function AuthSelect({ label, name, value, onChange, children }) {
  return (
    <div className={`form-group mb-5 ${fieldClass}`}>
      <label htmlFor={name}>{label}</label>
      <select id={name} name={name} value={value} onChange={onChange}>
        {children}
      </select>
    </div>
  );
}

export function FormMessage({ error, success }) {
  if (error) {
    return (
      <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">
        {error}
      </div>
    );
  }
  if (success) {
    return (
      <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700" role="status">
        {success}
      </div>
    );
  }
  return null;
}

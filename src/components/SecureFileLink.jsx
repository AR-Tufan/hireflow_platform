import { useEffect, useState } from "react";
import { getErrorMessage, privateFileObjectUrl } from "../lib/api";

/**
 * Opens a protected file through the authenticated API and exposes it as a
 * temporary blob URL. A direct link would rely on a query-string token and can
 * break in PDF viewers; this keeps the token in an Authorization header.
 */
export default function SecureFileLink({
  path,
  children,
  className = "",
  download = "",
  emptyLabel = "No CV uploaded",
}) {
  const [state, setState] = useState({ url: "", loading: Boolean(path), error: "" });

  useEffect(() => {
    if (!path) {
      setState({ url: "", loading: false, error: "" });
      return undefined;
    }

    let active = true;
    let objectUrl = "";
    setState({ url: "", loading: true, error: "" });

    privateFileObjectUrl(path)
      .then((url) => {
        if (active) {
          objectUrl = url;
          setState({ url, loading: false, error: "" });
        } else {
          URL.revokeObjectURL(url);
        }
      })
      .catch((error) => {
        if (active) setState({ url: "", loading: false, error: getErrorMessage(error) });
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path]);

  if (!path) return <span className="text-sm text-slate-500">{emptyLabel}</span>;
  if (state.error) {
    return <span className="text-sm text-red-600" role="alert">CV unavailable: {state.error}</span>;
  }
  if (state.loading || !state.url) {
    return (
      <button className={className} disabled type="button">
        Loading CV...
      </button>
    );
  }

  return (
    <a
      className={className}
      {...(download ? { download } : { rel: "noreferrer", target: "_blank" })}
      href={state.url}
    >
      {children}
    </a>
  );
}

import { useCallback, useEffect, useState } from "react";
import { getErrorMessage } from "../lib/api";

export function useApiData(fetcher, deps = []) {
  const [state, setState] = useState({ data: null, loading: true, error: "" });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let active = true;
    setState((current) => ({ ...current, loading: true, error: "" }));

    Promise.resolve()
      .then(fetcher)
      .then((data) => {
        if (active) setState({ data, loading: false, error: "" });
      })
      .catch((error) => {
        if (active) setState({ data: null, loading: false, error: getErrorMessage(error) });
      });

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  return { ...state, reload, setData: (data) => setState((current) => ({ ...current, data })) };
}

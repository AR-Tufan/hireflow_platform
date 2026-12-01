import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { apiEndpoints, clearSession, getSession, saveSession } from "../lib/api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [initialSession] = useState(() => getSession());
  const [token, setToken] = useState(initialSession.token);
  const [user, setUser] = useState(initialSession.user);
  const [loading, setLoading] = useState(Boolean(initialSession.token));

  useEffect(() => {
    if (!initialSession.token) {
      setLoading(false);
      return undefined;
    }

    let active = true;
    apiEndpoints
      .me()
      .then((response) => {
        if (!active) return;
        const freshUser = response.data;
        setUser(freshUser);
        saveSession({ token: initialSession.token, user: freshUser });
      })
      .catch(() => {
        if (!active) return;
        clearSession();
        setToken(null);
        setUser(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [initialSession.token]);

  const value = useMemo(
    () => ({
      token,
      user,
      loading,
      isAuthenticated: Boolean(token && user),
      login: async (credentials) => {
        const response = await apiEndpoints.login(credentials);
        const { token: newToken, user: newUser } = response.data || {};
        if (!newToken || !newUser) throw new Error("Login response was missing the session details");
        saveSession({ token: newToken, user: newUser });
        setToken(newToken);
        setUser(newUser);
        return newUser;
      },
      logout: async () => {
        try {
          await apiEndpoints.logout();
        } catch {
          // Clear local state even when the API call fails.
        }
        clearSession();
        setToken(null);
        setUser(null);
      },
      refreshUser: async () => {
        const response = await apiEndpoints.me();
        setUser(response.data);
        saveSession({ token, user: response.data });
        return response.data;
      },
    }),
    [token, user, loading]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}

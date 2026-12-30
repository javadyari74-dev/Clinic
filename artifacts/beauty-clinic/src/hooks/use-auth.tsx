import { createContext, useContext, useState, useEffect, ReactNode, useCallback } from "react";

export type Permission =
  | "dashboard" | "patients" | "appointments" | "payments"
  | "services" | "laser" | "staff" | "commissions" | "discounts"
  | "inventory" | "accounting" | "reports" | "reminders"
  | "sms" | "surveys" | "loyalty" | "backup" | "purchases";

export interface AuthUser {
  id: number;
  username: string;
  role: "admin" | "staff" | "laser_operator";
  permissions: Permission[];
}

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  isLoading: boolean;
  /**
   * clinicCode: online version only (staff login). twoFactorCode: the texted code of
   * two-step login; without it such an account fails with code "two_factor_required".
   */
  login: (username: string, password: string, clinicCode?: string, twoFactorCode?: string) => Promise<void>;
  /** Online version: a token from the SMS-code login / sign-up */
  loginWithToken: (token: string) => void;
  logout: () => void;
  hasPermission: (p: Permission) => boolean;
}

export type LoginError = Error & { code?: string; phoneHint?: string; resendIn?: number };

const AuthContext = createContext<AuthContextValue | null>(null);

const TOKEN_KEY = "clinic_auth_token";

function parseToken(token: string): AuthUser | null {
  try {
    // JWT payloads are base64url and UTF-8 (Persian usernames): plain atob fails on "-"/"_" and garbles text
    const b64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    return {
      id: payload.sub,
      username: payload.username,
      role: payload.role,
      permissions: payload.permissions ?? [],
    };
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState<AuthUser | null>(() => {
    const t = localStorage.getItem(TOKEN_KEY);
    return t ? parseToken(t) : null;
  });
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (token) {
      const parsed = parseToken(token);
      if (!parsed) {
        localStorage.removeItem(TOKEN_KEY);
        setToken(null);
        setUser(null);
      } else {
        setUser(parsed);
      }
    }
  }, [token]);

  const login = useCallback(async (username: string, password: string, clinicCode?: string, twoFactorCode?: string) => {
    setIsLoading(true);
    try {
      const res = await fetch(`${import.meta.env.BASE_URL.replace(/\/$/, "")}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password, ...(clinicCode ? { clinicCode } : {}), ...(twoFactorCode ? { twoFactorCode } : {}) }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const err = new Error(data.message || data.error || "نام کاربری یا رمز عبور اشتباه است") as LoginError;
        err.code = data.code;
        err.phoneHint = data.phoneHint;
        err.resendIn = data.resendIn;
        throw err;
      }
      const { token: newToken } = await res.json();
      localStorage.setItem(TOKEN_KEY, newToken);
      setToken(newToken);
      setUser(parseToken(newToken));
    } finally {
      setIsLoading(false);
    }
  }, []);

  const loginWithToken = useCallback((newToken: string) => {
    localStorage.setItem(TOKEN_KEY, newToken);
    setToken(newToken);
    setUser(parseToken(newToken));
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUser(null);
  }, []);

  const hasPermission = useCallback((p: Permission): boolean => {
    if (!user) return false;
    if (user.role === "admin") return true;
    if (user.role === "laser_operator") return p === "laser";
    return user.permissions.includes(p);
  }, [user]);

  return (
    <AuthContext.Provider value={{ user, token, isLoading, login, loginWithToken, logout, hasPermission }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

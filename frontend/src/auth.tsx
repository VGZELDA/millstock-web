import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { AppState } from "react-native";
import type { Session } from "@supabase/supabase-js";
import { api, setApiToken, setUnauthorizedHandler } from "@/src/api";
import { queryClient } from "@/src/query-client";
import { configurationError, supabase } from "@/src/supabase";

export type User = {
  user_id: string; email: string; name: string; picture?: string | null;
  role: "admin" | "staff"; perms: string[]; phone?: string | null;
  auth: "email" | "phone"; must_change_password: boolean;
};
type AuthCtx = {
  user: User | null; loading: boolean; error: string | null;
  signInEmail: (email: string, password: string) => Promise<void>;
  signInPhone: (phone: string, password: string) => Promise<void>;
  refreshUser: () => Promise<void>; signOut: () => Promise<void>;
};
const Ctx = createContext<AuthCtx>(null as any);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(configurationError);
  const clear = useCallback(async () => {
    setApiToken(null); queryClient.clear(); setUser(null);
    await supabase.auth.signOut({ scope: "local" });
  }, []);
  const refreshUser = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;
    setApiToken(data.session.access_token);
    try {
      const me = await api<User>("/auth/me");
      setUser(previous => JSON.stringify(previous) === JSON.stringify(me) ? previous : me);
    } catch (e: any) { setError(e.message); }
  }, []);
  useEffect(() => {
    let active = true;
    setUnauthorizedHandler(() => { void clear(); });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setApiToken(session?.access_token ?? null);
      if (!session) { queryClient.clear(); setUser(null); }
      if (event === "SIGNED_IN") setTimeout(() => { if (active) void refreshUser(); }, 0);
    });
    void (async () => {
      try { if (!configurationError) await refreshUser(); }
      catch (e: any) { if (active) setError(e.message); }
      finally { if (active) setLoading(false); }
    })();
    const sub = AppState.addEventListener("change", state => { if (state === "active") void refreshUser(); });
    const resume = () => { if (document.visibilityState === "visible") void refreshUser(); };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", resume);
    return () => {
      active = false; subscription.unsubscribe(); sub.remove(); setUnauthorizedHandler(null);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", resume);
    };
  }, [clear, refreshUser]);
  const login = useCallback(async (credentials: { email?: string; phone?: string; password: string }) => {
    if (configurationError) throw new Error(configurationError);
    setError(null);
    const { session } = await api<{ session: Session }>("/auth/login", { method: "POST", body: credentials });
    const { error: saveError } = await supabase.auth.setSession(session);
    if (saveError) throw saveError;
    setApiToken(session.access_token); queryClient.clear();
    setUser(await api<User>("/auth/me"));
  }, []);
  const signInEmail = useCallback((email: string, password: string) => login({ email, password }), [login]);
  const signInPhone = useCallback((phone: string, password: string) => login({ phone, password }), [login]);
  const signOut = useCallback(async () => {
    try { await api("/auth/logout", { method: "POST" }); } catch {}
    await clear();
  }, [clear]);
  return <Ctx.Provider value={{ user, loading, error, signInEmail, signInPhone, refreshUser, signOut }}>{children}</Ctx.Provider>;
}

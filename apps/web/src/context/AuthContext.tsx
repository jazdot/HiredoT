import React, { createContext, useContext, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import type { UserDTO } from "../api/types";

interface AuthCtx {
  user: UserDTO | null;
  loading: boolean;
  workspaceReadySplash: boolean;
  registrationMode: "invite_only" | "open";
  login: (email: string, password: string) => Promise<void>;
  codeLogin: (code: string) => Promise<void>;
  register: (
    email: string,
    password: string,
    fullName: string,
    role: "candidate" | "employer",
    inviteCode?: string
  ) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthCtx>({
  user: null,
  loading: true,
  workspaceReadySplash: false,
  registrationMode: "open",
  login: async () => {},
  codeLogin: async () => {},
  register: async () => {},
  logout: async () => {},
  refreshUser: async () => {},
});

function clearSessionClientState() {
  try {
    sessionStorage.removeItem("hiredot_onboarding_skipped");
  } catch {
    // ignore storage failures
  }
}

function shouldShowSplash(): boolean {
  if (typeof window === "undefined") return false;
  if (import.meta.env.MODE === "test") return false;
  return !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const [user, setUser] = useState<UserDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [workspaceReadySplash, setWorkspaceReadySplash] = useState(false);
  const [registrationMode, setRegistrationMode] = useState<"invite_only" | "open">("open");

  const triggerReadySplash = () => {
    if (!shouldShowSplash()) return;
    setWorkspaceReadySplash(true);
    setTimeout(() => setWorkspaceReadySplash(false), 450);
  };

  const refreshUser = async () => {
    try {
      const s = await api.session();
      if (s.registration_mode === "invite_only" || s.registration_mode === "open") {
        setRegistrationMode(s.registration_mode);
      }
      setUser(s.authenticated ? s.user : null);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refreshUser();
  }, []);

  const login = async (email: string, password: string) => {
    qc.clear();
    clearSessionClientState();
    const res = await api.login({ email, password });
    triggerReadySplash();
    setUser(res.user);
  };

  const codeLogin = async (code: string) => {
    qc.clear();
    clearSessionClientState();
    const res = await api.codeLogin({ code });
    triggerReadySplash();
    setUser(res.user);
  };

  const register = async (
    email: string,
    password: string,
    fullName: string,
    role: "candidate" | "employer",
    inviteCode?: string
  ) => {
    qc.clear();
    clearSessionClientState();
    const res = await api.register({
      email,
      password,
      full_name: fullName,
      role,
      ...(inviteCode?.trim() ? { invite_code: inviteCode.trim() } : {}),
    });
    triggerReadySplash();
    setUser(res.user);
  };

  const logout = async () => {
    try {
      await api.logout();
    } finally {
      qc.clear();
      clearSessionClientState();
      setWorkspaceReadySplash(false);
      setUser(null);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        workspaceReadySplash,
        registrationMode,
        login,
        codeLogin,
        register,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

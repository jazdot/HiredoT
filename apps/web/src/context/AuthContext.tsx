import React, { createContext, useContext, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import type { UserDTO, VerifyInviteResponseDTO } from "../api/types";

interface AuthCtx {
  user: UserDTO | null;
  loading: boolean;
  workspaceReadySplash: boolean;
  registrationMode: "invite_only" | "open";
  adminViewMode: "candidate" | "employer";
  setAdminViewMode: (m: "candidate" | "employer") => void;
  workspaceRole: "candidate" | "employer";
  login: (email: string, password: string) => Promise<void>;
  verifyInvite: (email: string, inviteCode: string) => Promise<VerifyInviteResponseDTO>;
  register: (params: {
    email?: string;
    signup_token?: string;
    password: string;
    full_name: string;
    date_of_birth?: string;
    role: "candidate" | "employer";
    invite_code?: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthCtx>({
  user: null,
  loading: true,
  workspaceReadySplash: false,
  registrationMode: "open",
  adminViewMode: "candidate",
  setAdminViewMode: () => {},
  workspaceRole: "candidate",
  login: async () => {},
  verifyInvite: async () => ({ signup_token: "", email: "", expires_in: 900 }),
  register: async () => {},
  logout: async () => {},
  refreshUser: async () => {},
});

function clearSessionClientState() {
  try {
    sessionStorage.removeItem("hiredot_onboarding_skipped");
    localStorage.removeItem("hiredot_admin_view_mode");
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
  const [adminViewMode, setAdminViewModeState] = useState<"candidate" | "employer">(() => {
    if (typeof window === "undefined") return "candidate";
    return localStorage.getItem("hiredot_admin_view_mode") === "employer" ? "employer" : "candidate";
  });
  const setAdminViewMode = (mode: "candidate" | "employer") => {
    setAdminViewModeState(mode);
    try {
      localStorage.setItem("hiredot_admin_view_mode", mode);
    } catch {
      // ignore
    }
  };
  const workspaceRole: "candidate" | "employer" =
    user?.role === "admin" ? adminViewMode : user?.role === "employer" ? "employer" : "candidate";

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

  const verifyInvite = async (email: string, inviteCode: string) => {
    return api.verifyInvite({ email, invite_code: inviteCode });
  };

  const register = async (params: {
    email?: string;
    signup_token?: string;
    password: string;
    full_name: string;
    date_of_birth?: string;
    role: "candidate" | "employer";
    invite_code?: string;
  }) => {
    qc.clear();
    clearSessionClientState();
    const res = await api.register(params);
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
        adminViewMode,
        setAdminViewMode,
        workspaceRole,
        login,
        verifyInvite,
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

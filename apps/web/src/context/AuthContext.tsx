import React, { createContext, useContext, useEffect, useState } from "react";
import { api } from "../api/client";
import type { UserDTO } from "../api/types";

interface AuthCtx {
  user: UserDTO | null;
  loading: boolean;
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
  registrationMode: "open",
  login: async () => {},
  codeLogin: async () => {},
  register: async () => {},
  logout: async () => {},
  refreshUser: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [registrationMode, setRegistrationMode] = useState<"invite_only" | "open">("open");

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
    const res = await api.login({ email, password });
    setUser(res.user);
  };

  const codeLogin = async (code: string) => {
    const res = await api.codeLogin({ code });
    setUser(res.user);
  };

  const register = async (
    email: string,
    password: string,
    fullName: string,
    role: "candidate" | "employer",
    inviteCode?: string
  ) => {
    const res = await api.register({
      email,
      password,
      full_name: fullName,
      role,
      ...(inviteCode?.trim() ? { invite_code: inviteCode.trim() } : {}),
    });
    setUser(res.user);
  };

  const logout = async () => {
    await api.logout();
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, registrationMode, login, codeLogin, register, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

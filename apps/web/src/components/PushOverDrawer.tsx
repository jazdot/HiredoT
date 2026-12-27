import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AudioLines,
  Bell,
  Building2,
  LogOut,
  Plus,
  Settings,
  ShieldCheck,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { cn } from "./ui";

interface PushOverDrawerProps {
  open: boolean;
  onClose: () => void;
  onOpenAddJob: () => void;
  unreadCount: number;
  children: React.ReactNode;
}

export function PushOverDrawer({
  open,
  onClose,
  onOpenAddJob,
  unreadCount,
  children,
}: PushOverDrawerProps) {
  const { user, logout, adminViewMode, setAdminViewMode, workspaceRole } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [alertsOpen, setAlertsOpen] = useState(false);
  const swipeStartX = useRef<number | null>(null);

  const isEmployer = workspaceRole === "employer";
  const isAdmin = user?.role === "admin";

  const { data: notifications = [] } = useQuery({
    queryKey: ["notifications"],
    queryFn: api.listNotifications,
    enabled: Boolean(user && !isEmployer && open),
  });

  const markReadMut = useMutation({
    mutationFn: (id: string) => api.markNotificationRead(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });

  useEffect(() => {
    if (!open) {
      setAlertsOpen(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const initials = (user?.full_name || user?.email || "H")
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  const go = (path: string) => {
    onClose();
    navigate(path);
  };

  const handleWorkspaceSwitch = (nextMode: "candidate" | "employer") => {
    setAdminViewMode(nextMode);
    onClose();
    navigate(nextMode === "employer" ? "/employer/cockpit" : "/cockpit");
  };

  return (
    <div
      className={cn(
        "relative min-h-screen w-full transition-colors duration-300",
        open ? "bg-[#141519] overflow-hidden h-[100dvh]" : "bg-canvas"
      )}
    >
      {/* Onyx Dark Drawer Canvas revealed behind pushed-over foreground app */}
      <aside
        aria-label="Workspace drawer"
        aria-hidden={!open}
        data-testid="push-over-drawer"
        className={cn(
          "fixed inset-y-0 left-0 z-20 w-[272px] bg-[#141519] text-[#F4F1EA] flex flex-col px-5 py-6 transition-opacity duration-300",
          open ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        )}
      >
        <div className="flex items-start justify-between gap-2 pb-5 border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-11 h-11 rounded-full bg-[#1E1F25] border-2 border-[#D4A853] text-[#F4F1EA] font-mono font-bold text-sm flex items-center justify-center shrink-0">
              {initials}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold truncate">{user?.full_name || "HiredoT User"}</p>
              <p className="text-[11px] font-mono text-[#9A948C] truncate">{user?.email}</p>
              <span className="inline-block mt-1 px-2 py-0.5 rounded-full bg-[#D4A853]/15 text-[#D4A853] font-mono text-[10px] font-semibold uppercase">
                {user?.role || "candidate"}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="p-1.5 rounded-full text-[#9A948C] hover:text-[#F4F1EA] hover:bg-white/10 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isAdmin && (
          <div className="py-4 border-b border-white/10">
            <div className="grid grid-cols-2 p-1 rounded-full bg-white/10">
              <button
                type="button"
                data-testid="admin-view-candidate"
                onClick={() => handleWorkspaceSwitch("candidate")}
                className={cn(
                  "py-1.5 rounded-full text-xs font-medium transition-colors",
                  adminViewMode === "candidate" ? "bg-[#F4F1EA] text-[#18181B]" : "text-[#9A948C]"
                )}
              >
                Candidate
              </button>
              <button
                type="button"
                data-testid="admin-view-employer"
                onClick={() => handleWorkspaceSwitch("employer")}
                className={cn(
                  "py-1.5 rounded-full text-xs font-medium transition-colors",
                  adminViewMode === "employer" ? "bg-[#F4F1EA] text-[#18181B]" : "text-[#9A948C]"
                )}
              >
                Employer
              </button>
            </div>
          </div>
        )}

        <nav className="flex-1 overflow-y-auto py-4 space-y-1">
          {!isEmployer && (
            <button
              type="button"
              onClick={() => go("/crm")}
              className="w-full h-12 px-3 rounded-xl flex items-center gap-3 text-sm font-medium text-[#F4F1EA] hover:bg-white/10 transition-colors text-left"
            >
              <Building2 className="w-4 h-4 text-[#D4A853]" />
              Network
            </button>
          )}

          {!isEmployer && (
            <div>
              <button
                type="button"
                onClick={() => setAlertsOpen((v) => !v)}
                className="w-full h-12 px-3 rounded-xl flex items-center justify-between text-sm font-medium text-[#F4F1EA] hover:bg-white/10 transition-colors"
              >
                <span className="flex items-center gap-3">
                  <Bell className="w-4 h-4 text-[#D4A853]" />
                  Alerts
                </span>
                {unreadCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[#D4A853] text-[#18181B] font-mono text-[10px] font-bold">
                    {unreadCount}
                  </span>
                )}
              </button>
              {alertsOpen && (
                <div className="px-3 pb-2 space-y-1.5 max-h-40 overflow-y-auto">
                  {notifications.length === 0 ? (
                    <p className="text-[11px] text-[#9A948C] py-1">All caught up.</p>
                  ) : (
                    notifications.slice(0, 6).map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => markReadMut.mutate(n.id)}
                        className={cn(
                          "w-full text-left p-2 rounded-lg text-[11px] transition-colors",
                          n.read_at ? "bg-white/5 text-[#9A948C]" : "bg-[#D4A853]/15 text-[#F4F1EA]"
                        )}
                      >
                        <p className="font-medium truncate">{n.title}</p>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          {isAdmin && (
            <button
              type="button"
              data-testid="nav-admin-console"
              onClick={() => go("/admin")}
              className="w-full h-12 px-3 rounded-xl flex items-center gap-3 text-sm font-medium text-[#F4F1EA] hover:bg-white/10 transition-colors text-left"
            >
              <ShieldCheck className="w-4 h-4 text-[#D4A853]" />
              Admin Console
            </button>
          )}

          <button
            type="button"
            onClick={() => go("/dotongue")}
            className="w-full h-12 px-3 rounded-xl flex items-center gap-3 text-sm font-medium text-[#F4F1EA] hover:bg-white/10 transition-colors text-left"
          >
            <AudioLines className="w-4 h-4 text-[#9A948C]" />
            Try doTongue Studio
          </button>

          <button
            type="button"
            onClick={() => go("/settings")}
            className="w-full h-12 px-3 rounded-xl flex items-center gap-3 text-sm font-medium text-[#F4F1EA] hover:bg-white/10 transition-colors text-left"
          >
            <Settings className="w-4 h-4 text-[#9A948C]" />
            Settings
          </button>

          {!isEmployer && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAddJob();
              }}
              className="w-full h-12 px-3 rounded-xl flex items-center gap-3 text-sm font-medium text-[#D4A853] hover:bg-white/10 transition-colors text-left"
            >
              <Plus className="w-4 h-4" />
              Add Job Link
            </button>
          )}
        </nav>

        <div className="pt-4 border-t border-white/10">
          <button
            type="button"
            data-testid="account-signout-button"
            onClick={async () => {
              onClose();
              await logout();
              navigate("/login");
            }}
            className="w-full h-12 px-3 rounded-xl flex items-center gap-3 text-sm font-medium text-[#F87171] hover:bg-[#F87171]/10 transition-colors text-left"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Foreground App Preview — smoothly pushes right, scales down, rounds corners (89769.jpg style) */}
      <div
        data-testid="push-over-foreground"
        data-open={open ? "true" : "false"}
        onTouchStart={(e) => {
          if (!open) return;
          swipeStartX.current = e.touches[0].clientX;
        }}
        onTouchEnd={(e) => {
          if (!open || swipeStartX.current === null) return;
          const dx = e.changedTouches[0].clientX - swipeStartX.current;
          swipeStartX.current = null;
          if (dx < -55) onClose();
        }}
        style={
          open
            ? {
                transform: "translateX(260px) scale(0.86)",
                transformOrigin: "left center",
              }
            : { transform: "none" }
        }
        className={cn(
          "relative z-30 bg-canvas min-h-screen transition-[transform,border-radius,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
          open
            ? "rounded-[28px] overflow-hidden shadow-[0_32px_80px_rgba(0,0,0,0.55)] h-[100dvh] ring-1 ring-white/15"
            : "rounded-none"
        )}
      >
        {children}
        {open && (
          <button
            type="button"
            aria-label="Return to app"
            onClick={onClose}
            className="fixed inset-0 z-50 bg-black/10 cursor-pointer"
          />
        )}
      </div>
    </div>
  );
}

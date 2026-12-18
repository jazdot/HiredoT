import React, { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  Compass,
  FileCheck2,
  KanbanSquare,
  LayoutGrid,
  LogOut,
  Moon,
  Plus,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Users,
} from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { AddJobModal } from "./AddJobModal";
import { CommandPalette } from "./CommandPalette";
import { Button, Card, cn } from "./ui";

const CANDIDATE_TRACKS = [
  { id: "all", label: "All Live" },
  { id: "fresh_2h", label: "Fresh <2h" },
  { id: "strong_fit", label: "Strong 4.0+" },
  { id: "ats_direct", label: "Direct ATS" },
  { id: "watchlist", label: "Watchlist" },
] as const;

const EMPLOYER_TRACKS = [
  { id: "all", label: "All Roles" },
  { id: "open", label: "Open" },
  { id: "sla_risk", label: "SLA At-Risk" },
  { id: "closed", label: "Closed" },
] as const;

export function AppShell() {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  const [collapsed, setCollapsed] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [addJobOpen, setAddJobOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [hoveredNav, setHoveredNav] = useState<string | null>(null);

  const isEmployer = user?.role === "employer";

  const { data: notifications = [] } = useQuery({
    queryKey: ["notifications"],
    queryFn: api.listNotifications,
    enabled: Boolean(user),
    refetchInterval: 30000,
  });

  const { data: onboardState } = useQuery({
    queryKey: ["onboarding-state"],
    queryFn: api.getOnboardingState,
    enabled: Boolean(user),
    staleTime: 30000,
  });

  const confirmEmailMut = useMutation({
    mutationFn: ({ logId, notifId }: { logId: string; notifId: string }) =>
      api.confirmEmailLog(logId).then(() => api.markNotificationRead(notifId)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["notifications"] });
      qc.invalidateQueries({ queryKey: ["applications"] });
    },
  });

  const markReadMut = useMutation({
    mutationFn: (id: string) => api.markNotificationRead(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const navItems = isEmployer
    ? [
        { to: "/cockpit", label: "Cockpit", icon: Compass, matchPaths: ["/", "/cockpit"] },
        { to: "/employer?view=roles", label: "Roles", icon: Briefcase, matchPaths: ["/employer"] },
        { to: "/employer?view=applicants", label: "Applicants", icon: Users, matchPaths: [] as string[] },
        { to: "/employer?view=sla", label: "SLA & Sync", icon: ShieldCheck, matchPaths: [] as string[] },
        { to: "/ops", label: "Ops", icon: SlidersHorizontal, matchPaths: ["/ops", "/analytics", "/settings", "/crm"] },
      ]
    : [
        { to: "/cockpit", label: "Cockpit", icon: Compass, matchPaths: ["/", "/cockpit"] },
        { to: "/feed", label: "Feed", icon: Briefcase, matchPaths: ["/feed", "/share-capture"] },
        { to: "/pipeline", label: "Pipeline", icon: KanbanSquare, matchPaths: ["/pipeline"] },
        { to: "/studio", label: "Studio", icon: FileCheck2, matchPaths: ["/studio"] },
        { to: "/ops", label: "Ops", icon: LayoutGrid, matchPaths: ["/ops", "/crm", "/analytics", "/settings", "/employer"] },
      ];

  const isNavItemActive = (item: (typeof navItems)[number]) => {
    if (isEmployer && item.to.includes("?view=")) {
      const targetView = item.to.split("view=")[1];
      const currentView = searchParams.get("view") || "roles";
      return location.pathname === "/employer" && currentView === targetView;
    }
    return item.matchPaths.includes(location.pathname);
  };

  const unreadCount = notifications.filter((n) => !n.read_at).length;

  const lockupSrc =
    theme === "dark"
      ? "/brand/svg/hiredot-lockup-horizontal-dark.svg"
      : "/brand/svg/hiredot-lockup-horizontal.svg";
  const markSrc =
    theme === "dark"
      ? "/brand/svg/hiredot-mark-dark.svg"
      : "/brand/svg/hiredot-mark-color.svg";

  const showContextStrip = ["/", "/cockpit", "/feed", "/employer"].includes(location.pathname);
  const activeCandTrack = searchParams.get("track") || "all";
  const activeEmpTrack = searchParams.get("emp_track") || "all";

  const handleCandidateTrack = (trackId: string) => {
    if (location.pathname === "/feed") {
      const next = new URLSearchParams(searchParams);
      if (trackId === "all") next.delete("track");
      else next.set("track", trackId);
      setSearchParams(next);
    } else {
      navigate(trackId === "all" ? "/feed" : `/feed?track=${trackId}`);
    }
  };

  const handleEmployerTrack = (trackId: string) => {
    const next = new URLSearchParams(searchParams);
    if (trackId === "all") next.delete("emp_track");
    else next.set("emp_track", trackId);
    if (location.pathname !== "/employer" && location.pathname !== "/cockpit") {
      navigate(`/employer${next.toString() ? `?${next.toString()}` : ""}`);
    } else {
      setSearchParams(next);
    }
  };

  const roleBadgeLabel =
    user?.role === "admin"
      ? "ADMIN"
      : user?.role === "employer"
      ? "EMPLOYER"
      : user?.role === "guest"
      ? "TEMP KEY"
      : "ON-TIME";

  return (
    <div className="min-h-screen bg-canvas text-inkPrimary flex overflow-x-hidden">
      {/* Desktop Collapsible Left Rail (>= 1024px) */}
      <aside
        className={cn(
          "hidden lg:flex flex-col shrink-0 bg-surface border-r border-borderSubtle sticky top-0 h-screen transition-all duration-200 z-30",
          collapsed ? "w-[68px]" : "w-[240px]"
        )}
      >
        <div className="h-14 px-3.5 flex items-center justify-between border-b border-borderSubtle">
          <NavLink to="/cockpit" className="flex items-center overflow-hidden">
            {collapsed ? (
              <img src={markSrc} alt="HiredoT" className="h-7 w-7 object-contain" />
            ) : (
              <img src={lockupSrc} alt="HiredoT — Hired On Time" className="h-7 w-auto object-contain" />
            )}
          </NavLink>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="p-1.5 rounded-lg text-inkSecondary hover:bg-subtle hover:text-inkPrimary"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 p-2.5 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isNavItemActive(item);
            return (
              <div
                key={item.to}
                className="relative"
                onMouseEnter={() => collapsed && setHoveredNav(item.to)}
                onMouseLeave={() => setHoveredNav(null)}
              >
                <NavLink
                  to={item.to}
                  onClick={() => setHoveredNav(null)}
                  className={cn(
                    "dotrade-press flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors",
                    active
                      ? "bg-subtle text-inkPrimary border-l-2 border-gold"
                      : "text-inkSecondary hover:bg-subtle/70 hover:text-inkPrimary",
                    collapsed && "justify-center px-0"
                  )}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {!collapsed && <span>{item.label}</span>}
                </NavLink>
                {collapsed && hoveredNav === item.to && (
                  <div
                    role="tooltip"
                    className="absolute left-full top-1/2 -translate-y-1/2 ml-2 px-2.5 py-1 rounded-lg bg-[#18181B] text-[#F4F1EA] dark:bg-[#F4F1EA] dark:text-[#18181B] text-xs font-medium whitespace-nowrap shadow-md z-50 pointer-events-none"
                  >
                    {item.label}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="p-3 border-t border-borderSubtle">
          {!collapsed && user && (
            <button
              type="button"
              onClick={() => navigate("/ops?tab=profile")}
              className="w-full text-left mb-2 px-2 py-1.5 rounded-xl hover:bg-subtle transition-colors"
            >
              <p className="text-xs font-semibold text-inkPrimary truncate">{user.full_name}</p>
              <p className="text-[11px] text-inkSecondary truncate">{user.email}</p>
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              await logout();
              navigate("/login");
            }}
            title="Sign out"
            className={cn(
              "dotrade-press w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-inkSecondary hover:bg-subtle hover:text-inkPrimary",
              collapsed && "justify-center px-0"
            )}
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!collapsed && <span>Sign out</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Sticky 56px Top Bar */}
        <header className="sticky top-0 z-30 h-14 bg-surface/95 backdrop-blur-md border-b border-borderSubtle px-3 sm:px-6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {/* Compact mark only on mobile (zero desktop duplication) */}
            <NavLink to="/cockpit" className="lg:hidden flex items-center shrink-0">
              <img src={markSrc} alt="HiredoT" className="h-7 w-7 object-contain" />
            </NavLink>
            <span className="hidden lg:inline-block font-display text-sm font-bold text-inkPrimary tracking-tight truncate">
              {navItems.find((n) => isNavItemActive(n))?.label || "Workspace"}
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono uppercase tracking-wider bg-goldSoft border border-gold/40 text-[#7A5714] dark:text-gold shrink-0">
              {roleBadgeLabel}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Alerts circular 36px button */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                aria-label="Notifications"
                className="dotrade-press w-9 h-9 rounded-full border border-borderSubtle bg-canvas text-inkSecondary hover:text-inkPrimary flex items-center justify-center relative"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 px-1 min-w-[16px] h-4 rounded-full bg-gold text-[#18181B] text-[10px] font-mono font-bold flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <Card className="absolute right-0 mt-2 w-80 max-w-[90vw] p-3.5 z-50 space-y-2 max-h-96 overflow-y-auto">
                  <div className="flex items-center justify-between pb-1.5 border-b border-borderSubtle">
                    <span className="text-xs font-semibold text-inkPrimary">Alerts & Sync Queue</span>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-[11px] text-inkSecondary hover:text-inkPrimary"
                    >
                      Close
                    </button>
                  </div>
                  {notifications.length === 0 ? (
                    <p className="text-xs text-inkSecondary py-4 text-center">No notifications yet</p>
                  ) : (
                    notifications.slice(0, 8).map((n) => (
                      <div
                        key={n.id}
                        className={cn(
                          "p-2.5 rounded-2xl border text-xs space-y-1.5",
                          n.read_at ? "border-borderSubtle bg-canvas/50" : "border-gold/40 bg-goldSoft/40"
                        )}
                      >
                        <p className="font-semibold text-inkPrimary">{n.title}</p>
                        <p className="text-inkSecondary">{n.body}</p>
                        <div className="flex items-center gap-2 pt-1">
                          {n.kind === "email_sync_confirm" && typeof n.payload_json?.email_log_id === "string" && (
                            <Button
                              size="sm"
                              variant="gold"
                              onClick={() =>
                                confirmEmailMut.mutate({
                                  logId: String(n.payload_json.email_log_id),
                                  notifId: n.id,
                                })
                              }
                            >
                              Confirm Move
                            </Button>
                          )}
                          {!n.read_at && (
                            <button
                              type="button"
                              onClick={() => markReadMut.mutate(n.id)}
                              className="text-[11px] text-inkSecondary hover:text-inkPrimary underline"
                            >
                              Dismiss
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </Card>
              )}
            </div>

            {/* Command Search ⌘K circular 36px button */}
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              aria-label="Command Search ⌘K"
              className="dotrade-press w-9 h-9 rounded-full border border-borderSubtle bg-canvas text-inkSecondary hover:text-inkPrimary flex items-center justify-center"
            >
              <Search className="w-4 h-4" />
            </button>

            {/* Theme circular 36px button */}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="dotrade-press w-9 h-9 rounded-full border border-borderSubtle bg-canvas text-inkSecondary hover:text-inkPrimary flex items-center justify-center"
            >
              {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {/* Primary Solid Onyx Pill CTA */}
            {isEmployer ? (
              <Button size="sm" pill onClick={() => navigate("/employer?compose=1")}>
                <Plus className="w-3.5 h-3.5" />
                <span>Post Role</span>
              </Button>
            ) : (
              <Button size="sm" pill onClick={() => setAddJobOpen(true)}>
                <Plus className="w-3.5 h-3.5" />
                <span>Add Job</span>
              </Button>
            )}
          </div>
        </header>

        {/* Horizontal Context Track Strip */}
        {showContextStrip && (
          <div className="bg-canvas/90 border-b border-borderSubtle px-3 sm:px-6 py-2 flex items-center justify-between gap-3 overflow-x-auto">
            <div className="flex items-center gap-1.5 shrink-0">
              {isEmployer
                ? EMPLOYER_TRACKS.map((tr) => {
                    const active = activeEmpTrack === tr.id;
                    return (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => handleEmployerTrack(tr.id)}
                        className={cn(
                          "dotrade-press px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors",
                          active
                            ? "bg-inkPrimary text-canvas"
                            : "bg-subtle text-inkSecondary hover:text-inkPrimary"
                        )}
                      >
                        {tr.label}
                      </button>
                    );
                  })
                : CANDIDATE_TRACKS.map((tr) => {
                    const active = location.pathname === "/feed" && activeCandTrack === tr.id;
                    return (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => handleCandidateTrack(tr.id)}
                        className={cn(
                          "dotrade-press px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors",
                          active
                            ? "bg-inkPrimary text-canvas"
                            : "bg-subtle text-inkSecondary hover:text-inkPrimary"
                        )}
                      >
                        {tr.label}
                      </button>
                    );
                  })}
            </div>
            <div className="hidden sm:flex items-center gap-2 text-[11px] font-mono tabular-nums text-inkMuted shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-statusLive" />
              <span>
                Scanner Active · {onboardState?.fresh_jobs_count ?? 0} Fresh ·{" "}
                {onboardState?.live_jobs_count ?? 0} Live
              </span>
            </div>
          </div>
        )}

        {/* Main Workspace Canvas */}
        <main className="flex-1 p-3 sm:p-6 pb-24 lg:pb-8 max-w-7xl w-full mx-auto min-w-0">
          <Outlet />
        </main>
      </div>

      {/* 5-Tab Bottom Navigation (< 1024px) with top 2px DoTrade active bar */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-surface/95 backdrop-blur-md border-t border-borderSubtle px-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] grid grid-cols-5"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = isNavItemActive(item);
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={cn(
                "relative flex flex-col items-center justify-center pt-2 pb-1 text-[11px] font-medium transition-colors",
                active ? "text-inkPrimary dark:text-gold" : "text-inkSecondary"
              )}
            >
              {active && (
                <span className="absolute top-0 inset-x-4 h-[2px] rounded-full bg-inkPrimary dark:bg-gold" />
              )}
              <Icon className="w-4 h-4 mb-0.5" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        onAddJob={!isEmployer ? () => setAddJobOpen(true) : undefined}
      />
      <AddJobModal open={addJobOpen} onClose={() => setAddJobOpen(false)} />
    </div>
  );
}

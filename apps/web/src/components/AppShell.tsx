import React, { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  Bell,
  Briefcase,
  Building2,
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
  User,
  Users,
} from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { AddJobModal } from "./AddJobModal";
import { CommandPalette } from "./CommandPalette";
import { HiredoTLogo } from "./HiredoTLogo";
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

  const [cmdOpen, setCmdOpen] = useState(false);
  const [addJobOpen, setAddJobOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [hoveredDock, setHoveredDock] = useState<string | null>(null);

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

  const desktopDockItems = isEmployer
    ? [
        { to: "/cockpit", label: "Cockpit", icon: Compass, matchPaths: ["/", "/cockpit"] },
        { to: "/employer?view=roles", label: "Roles", icon: Briefcase, matchPaths: ["/employer"] },
        { to: "/employer?view=applicants", label: "Applicants", icon: Users, matchPaths: [] as string[] },
        { to: "/employer?view=sla", label: "SLA & Sync", icon: ShieldCheck, matchPaths: [] as string[] },
        { to: "/analytics", label: "Analytics", icon: BarChart3, matchPaths: ["/analytics"] },
        { to: "/ops", label: "Ops / Settings", icon: SlidersHorizontal, matchPaths: ["/ops", "/settings", "/crm"] },
      ]
    : [
        { to: "/cockpit", label: "Cockpit", icon: Compass, matchPaths: ["/", "/cockpit"] },
        { to: "/feed", label: "Feed", icon: Briefcase, matchPaths: ["/feed", "/share-capture"] },
        { to: "/pipeline", label: "Pipeline", icon: KanbanSquare, matchPaths: ["/pipeline"] },
        { to: "/studio", label: "Studio", icon: FileCheck2, matchPaths: ["/studio"] },
        { to: "/crm", label: "CRM", icon: Building2, matchPaths: ["/crm"] },
        { to: "/analytics", label: "Analytics", icon: BarChart3, matchPaths: ["/analytics"] },
        { to: "/ops", label: "Ops / Settings", icon: LayoutGrid, matchPaths: ["/ops", "/settings", "/employer"] },
      ];

  const mobileNavItems = isEmployer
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

  const isNavItemActive = (item: { to: string; matchPaths: string[] }) => {
    if (isEmployer && item.to.includes("?view=")) {
      const targetView = item.to.split("view=")[1];
      const currentView = searchParams.get("view") || "roles";
      return location.pathname === "/employer" && currentView === targetView;
    }
    return item.matchPaths.includes(location.pathname);
  };

  const unreadCount = notifications.filter((n) => !n.read_at).length;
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

  const handleSignOut = async () => {
    setAccountOpen(false);
    await logout();
    navigate("/login");
  };

  return (
    <div className="min-h-screen bg-canvas text-inkPrimary flex flex-col overflow-x-hidden">
      {/* Unified Single-Row Top Header (58px sticky, subtle frosted backdrop) */}
      <header className="sticky top-0 z-30 h-[58px] bg-surface/92 backdrop-blur-md border-b border-borderSubtle px-3 sm:px-5 flex items-center justify-between gap-2">
        {/* Left: Compact Horizontal Brand Logo + Mode Pill */}
        <div className="flex items-center gap-2 shrink-0">
          <NavLink to="/cockpit" className="flex items-center shrink-0">
            <HiredoTLogo variant="horizontal" className="h-7 w-auto" />
          </NavLink>
          <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full text-[10px] font-mono uppercase tracking-wider bg-goldSoft border border-gold/40 text-[#7A5714] dark:text-gold">
            {roleBadgeLabel}
          </span>
        </div>

        {/* Center (Desktop >= 768px): Inline Horizontal Track Switcher */}
        {showContextStrip && (
          <div
            data-testid="desktop-track-switcher"
            className="hidden md:flex items-center gap-1 p-1 rounded-full bg-subtle border border-borderSubtle overflow-x-auto max-w-[48vw]"
          >
            {isEmployer
              ? EMPLOYER_TRACKS.map((tr) => {
                  const active = activeEmpTrack === tr.id;
                  return (
                    <button
                      key={tr.id}
                      type="button"
                      onClick={() => handleEmployerTrack(tr.id)}
                      className={cn(
                        "dotrade-press px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors",
                        active
                          ? "bg-surface text-inkPrimary shadow-sm"
                          : "text-inkSecondary hover:text-inkPrimary"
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
                        "dotrade-press px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors",
                        active
                          ? "bg-surface text-inkPrimary shadow-sm"
                          : "text-inkSecondary hover:text-inkPrimary"
                      )}
                    >
                      {tr.label}
                    </button>
                  );
                })}
          </div>
        )}

        {/* Right: Live Badge + Circular Controls + Account Menu + Solid Onyx CTA */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-canvas border border-borderSubtle text-[11px] font-mono tabular-nums text-inkSecondary">
            <span className="w-1.5 h-1.5 rounded-full bg-statusLive" />
            <span>{onboardState?.live_jobs_count ?? 0} Live</span>
          </div>

          {/* Alerts */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setNotifOpen((v) => !v);
                setAccountOpen(false);
              }}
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
                  <span className="text-xs font-semibold text-inkPrimary">Alerts &amp; Sync Queue</span>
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

          {/* Command Search ⌘K */}
          <button
            type="button"
            onClick={() => setCmdOpen(true)}
            aria-label="Command Search ⌘K"
            className="dotrade-press w-9 h-9 rounded-full border border-borderSubtle bg-canvas text-inkSecondary hover:text-inkPrimary flex items-center justify-center"
          >
            <Search className="w-4 h-4" />
          </button>

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="dotrade-press w-9 h-9 rounded-full border border-borderSubtle bg-canvas text-inkSecondary hover:text-inkPrimary flex items-center justify-center"
          >
            {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {/* Account Menu (Profile + Sign Out) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setAccountOpen((v) => !v);
                setNotifOpen(false);
              }}
              aria-label="Account menu"
              className="dotrade-press w-9 h-9 rounded-full border border-borderSubtle bg-canvas text-inkSecondary hover:text-inkPrimary flex items-center justify-center"
            >
              <User className="w-4 h-4" />
            </button>

            {accountOpen && (
              <Card className="absolute right-0 mt-2 w-60 p-3 z-50 space-y-2">
                {user && (
                  <div className="pb-2 border-b border-borderSubtle">
                    <p className="text-xs font-semibold text-inkPrimary truncate">{user.full_name}</p>
                    <p className="text-[11px] text-inkSecondary truncate">{user.email}</p>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setAccountOpen(false);
                    navigate("/ops?tab=profile");
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-xl text-xs font-medium text-inkPrimary hover:bg-subtle"
                >
                  Profile &amp; Setup Hub
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAccountOpen(false);
                    navigate("/ops?tab=settings");
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-xl text-xs font-medium text-inkPrimary hover:bg-subtle"
                >
                  Settings &amp; BYOK
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="w-full text-left px-2.5 py-1.5 rounded-xl text-xs font-medium text-statusDanger hover:bg-statusDanger/10 inline-flex items-center gap-1.5"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign out</span>
                </button>
              </Card>
            )}
          </div>

          {/* Primary Onyx Pill CTA */}
          {isEmployer ? (
            <Button size="sm" pill onClick={() => navigate("/employer?compose=1")} className="whitespace-nowrap">
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Post Role</span>
            </Button>
          ) : (
            <Button
              size="sm"
              pill
              aria-label="Add Job"
              onClick={() => setAddJobOpen(true)}
              className="whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Add Job</span>
            </Button>
          )}
        </div>
      </header>

      {/* Mobile-only (< 768px) Track Switcher Strip on Feed/Cockpit/Employer */}
      {showContextStrip && (
        <div
          data-testid="mobile-track-switcher"
          className="md:hidden bg-canvas/95 border-b border-borderSubtle px-3 py-2 flex items-center gap-1.5 overflow-x-auto"
        >
          {isEmployer
            ? EMPLOYER_TRACKS.map((tr) => {
                const active = activeEmpTrack === tr.id;
                return (
                  <button
                    key={tr.id}
                    type="button"
                    onClick={() => handleEmployerTrack(tr.id)}
                    className={cn(
                      "dotrade-press px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors shrink-0",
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
                      "dotrade-press px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors shrink-0",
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
      )}

      {/* Desktop Detached Floating Left Pill-Dock (>= 768px, including 980px!) */}
      <aside
        data-testid="desktop-dock"
        aria-label="Workspace dock"
        className="hidden md:flex fixed left-3.5 top-[72px] z-30 w-[56px] flex-col items-center gap-1.5 py-2.5 px-1.5 rounded-[28px] bg-surface border border-borderSubtle shadow-[0_8px_28px_-12px_rgba(24,24,27,0.12)]"
      >
        {desktopDockItems.map((item) => {
          const Icon = item.icon;
          const active = isNavItemActive(item);
          return (
            <div
              key={item.to}
              className="relative"
              onMouseEnter={() => setHoveredDock(item.to)}
              onMouseLeave={() => setHoveredDock(null)}
            >
              <NavLink
                to={item.to}
                aria-label={item.label}
                onClick={() => setHoveredDock(null)}
                className={cn(
                  "dotrade-press w-10 h-10 rounded-full flex items-center justify-center transition-colors duration-150",
                  active
                    ? "bg-inkPrimary text-canvas shadow-sm"
                    : "text-inkSecondary hover:bg-subtle hover:text-inkPrimary"
                )}
              >
                <Icon className="w-4 h-4" />
              </NavLink>
              {hoveredDock === item.to && (
                <div
                  role="tooltip"
                  className="absolute left-full top-1/2 -translate-y-1/2 ml-3 px-2.5 py-1 rounded-full bg-[#18181B] text-[#F4F1EA] dark:bg-[#F4F1EA] dark:text-[#18181B] text-xs font-medium whitespace-nowrap shadow-md z-50 pointer-events-none"
                >
                  {item.label}
                </div>
              )}
            </div>
          );
        })}
      </aside>

      {/* Main Workspace Canvas */}
      <main className="flex-1 w-full max-w-[1380px] mx-auto px-3 sm:px-4 md:px-6 md:pl-[82px] pt-4 pb-24 md:pb-8 min-w-0">
        <Outlet />
      </main>

      {/* Mobile 5-Tab Bottom Navigation (< 768px) */}
      <nav
        data-testid="mobile-bottom-nav"
        aria-label="Mobile navigation"
        className="flex md:hidden fixed bottom-0 inset-x-0 z-40 bg-surface/95 backdrop-blur-md border-t border-borderSubtle px-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] grid grid-cols-5"
      >
        {mobileNavItems.map((item) => {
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

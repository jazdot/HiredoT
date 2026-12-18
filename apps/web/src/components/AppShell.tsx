import React, { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  ChevronLeft,
  ChevronRight,
  FileCheck2,
  KanbanSquare,
  LogOut,
  Menu,
  Moon,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { AddJobModal } from "./AddJobModal";
import { CommandPalette } from "./CommandPalette";
import { Button, Card, cn } from "./ui";

const NAV_ITEMS = [
  { to: "/", label: "Feed", icon: Briefcase },
  { to: "/pipeline", label: "Pipeline", icon: KanbanSquare },
  { to: "/studio", label: "Tailor", icon: FileCheck2 },
  { to: "/crm", label: "CRM", icon: Building2 },
  { to: "/analytics", label: "Analytics", icon: BarChart3 },
  { to: "/employer", label: "Employer", icon: ShieldCheck },
  { to: "/settings", label: "Settings", icon: Settings },
];

export function AppShell() {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();

  const [collapsed, setCollapsed] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [addJobOpen, setAddJobOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [hoveredNav, setHoveredNav] = useState<string | null>(null);

  const { data: notifications = [] } = useQuery({
    queryKey: ["notifications"],
    queryFn: api.listNotifications,
    enabled: Boolean(user),
    refetchInterval: 30000,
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

  const unreadCount = notifications.filter((n) => !n.read_at).length;

  const lockupSrc =
    theme === "dark"
      ? "/brand/svg/hiredot-lockup-horizontal-dark.svg"
      : "/brand/svg/hiredot-lockup-horizontal.svg";
  const markSrc =
    theme === "dark"
      ? "/brand/svg/hiredot-mark-dark.svg"
      : "/brand/svg/hiredot-mark-color.svg";

  return (
    <div className="min-h-screen bg-canvas text-inkPrimary flex overflow-x-hidden">
      {/* Desktop Collapsible Left Rail (>= 1024px) */}
      <aside
        className={cn(
          "hidden lg:flex flex-col shrink-0 bg-surface border-r border-borderSubtle transition-[width] duration-200 sticky top-0 h-screen",
          collapsed ? "w-[68px]" : "w-[240px]"
        )}
      >
        <div className="h-14 px-3 flex items-center justify-between border-b border-borderSubtle">
          <NavLink to="/" className="flex items-center overflow-hidden">
            {collapsed ? (
              <img src={markSrc} alt="HiredoT" className="h-7 w-7 object-contain" />
            ) : (
              <img src={lockupSrc} alt="HiredoT — Hired On Time" className="h-7 w-auto object-contain" />
            )}
          </NavLink>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="p-1.5 rounded-md text-inkSecondary hover:bg-subtle hover:text-inkPrimary"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 p-2 space-y-1">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <div
              key={to}
              className="relative"
              onMouseEnter={() => collapsed && setHoveredNav(to)}
              onMouseLeave={() => setHoveredNav(null)}
            >
              <NavLink
                to={to}
                end={to === "/"}
                onClick={() => setHoveredNav(null)}
                className={({ isActive }) => {
                  const feedAlias = to === "/" && location.pathname === "/feed";
                  const active = isActive || feedAlias;
                  return cn(
                    "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors",
                    active
                      ? "bg-subtle text-inkPrimary border-l-2 border-gold"
                      : "text-inkSecondary hover:bg-subtle/70 hover:text-inkPrimary",
                    collapsed && "justify-center px-0"
                  );
                }}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!collapsed && <span>{label}</span>}
              </NavLink>
              {collapsed && hoveredNav === to && (
                <div
                  role="tooltip"
                  className="absolute left-full top-1/2 -translate-y-1/2 ml-2 px-2.5 py-1 rounded bg-[#18181B] text-[#F4F1EA] dark:bg-[#F4F1EA] dark:text-[#18181B] text-xs font-medium whitespace-nowrap shadow-md z-50 pointer-events-none"
                >
                  {label}
                </div>
              )}
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-borderSubtle">
          {!collapsed && user && (
            <div className="mb-2 px-1">
              <p className="text-xs font-semibold text-inkPrimary truncate">{user.full_name}</p>
              <p className="text-[11px] text-inkSecondary truncate">{user.email}</p>
            </div>
          )}
          <button
            type="button"
            onClick={logout}
            title="Sign out"
            className={cn(
              "w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-xs font-medium text-inkSecondary hover:bg-subtle hover:text-inkPrimary",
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
        {/* Sticky Top Command Bar (no duplicate brand wordmark on desktop) */}
        <header className="sticky top-0 z-30 h-14 bg-surface/95 backdrop-blur-sm border-b border-borderSubtle px-3 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {/* Mobile compact mark only */}
            <NavLink to="/" className="lg:hidden flex items-center">
              <img src={markSrc} alt="HiredoT" className="h-7 w-7 object-contain" />
            </NavLink>
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="flex items-center gap-2 px-3 py-1.5 text-xs text-inkSecondary bg-canvas border border-borderSubtle rounded-md hover:border-borderStrong transition-colors"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Search jobs or jump...</span>
              <span className="sm:hidden">Search</span>
              <kbd className="hidden sm:inline font-mono text-[10px] px-1.5 py-0.5 bg-subtle rounded">
                ⌘K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => setAddJobOpen(true)}>
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Add Job URL</span>
              <span className="sm:hidden">Add</span>
            </Button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="p-2 rounded-md border border-borderSubtle bg-canvas text-inkSecondary hover:text-inkPrimary"
            >
              {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                aria-label="Notifications"
                className="p-2 rounded-md border border-borderSubtle bg-canvas text-inkSecondary hover:text-inkPrimary relative"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 px-1 min-w-[16px] h-4 rounded-full bg-gold text-[#18181B] text-[10px] font-mono font-bold flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <Card className="absolute right-0 mt-2 w-80 max-w-[90vw] p-3 z-50 space-y-2 max-h-96 overflow-y-auto">
                  <div className="flex items-center justify-between pb-1 border-b border-borderSubtle">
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
                          "p-2.5 rounded border text-xs space-y-1.5",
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
          </div>
        </header>

        {/* Page Container */}
        <main className="flex-1 p-3 sm:p-6 pb-24 lg:pb-8 max-w-7xl w-full mx-auto min-w-0">
          <Outlet />
        </main>
      </div>

      {/* Mobile Bottom Navigation (< 1024px / < 768px primary mobile nav) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-surface border-t border-borderSubtle px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] grid grid-cols-5 gap-1"
      >
        {[
          { to: "/", label: "Feed", icon: Briefcase },
          { to: "/pipeline", label: "Pipeline", icon: KanbanSquare },
          { to: "/studio", label: "Tailor", icon: FileCheck2 },
          { to: "/crm", label: "CRM", icon: Building2 },
        ].map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === "/"}
            className={({ isActive }) =>
              cn(
                "flex flex-col items-center justify-center py-1 rounded text-[11px] font-medium",
                isActive ? "text-gold" : "text-inkSecondary"
              )
            }
          >
            <Icon className="w-4 h-4 mb-0.5" />
            <span>{label}</span>
          </NavLink>
        ))}

        <button
          type="button"
          onClick={() => setMoreOpen((v) => !v)}
          className={cn(
            "flex flex-col items-center justify-center py-1 rounded text-[11px] font-medium",
            ["/analytics", "/employer", "/settings"].includes(location.pathname)
              ? "text-gold"
              : "text-inkSecondary"
          )}
        >
          <Menu className="w-4 h-4 mb-0.5" />
          <span>More</span>
        </button>
      </nav>

      {/* Mobile More Sheet */}
      {moreOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-black/50 flex items-end"
          onClick={() => setMoreOpen(false)}
        >
          <Card
            className="w-full rounded-b-none p-4 space-y-2 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            {[
              { to: "/analytics", label: "Analytics & AI Ledger" },
              { to: "/employer", label: "Employer Portal" },
              { to: "/settings", label: "Settings, BYOK & Export" },
            ].map((item) => (
              <button
                key={item.to}
                type="button"
                onClick={() => {
                  navigate(item.to);
                  setMoreOpen(false);
                }}
                className="w-full text-left px-3 py-2.5 rounded-md bg-canvas text-sm font-medium text-inkPrimary"
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={logout}
              className="w-full text-left px-3 py-2.5 rounded-md text-sm font-medium text-statusDanger"
            >
              Sign out
            </button>
          </Card>
        </div>
      )}

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
      <AddJobModal open={addJobOpen} onClose={() => setAddJobOpen(false)} />
    </div>
  );
}

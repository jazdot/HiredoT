import React, { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  ChevronDown,
  Command,
  Compass,
  FileText,
  KanbanSquare,
  LogOut,
  Menu,
  Moon,
  Plus,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { CommandPalette } from "./CommandPalette";
import { HiredoTLogo } from "./HiredoTLogo";
import { Button, cn } from "./ui";

interface NavItem {
  to: string;
  label: string;
  icon: React.FC<{ className?: string }>;
}

const CANDIDATE_PRIMARY: NavItem[] = [
  { to: "/cockpit", label: "Home", icon: Compass },
  { to: "/feed", label: "Jobs", icon: Briefcase },
  { to: "/pipeline", label: "Applications", icon: KanbanSquare },
  { to: "/studio", label: "Resume", icon: FileText },
  { to: "/crm", label: "Network", icon: Building2 },
];

const CANDIDATE_SECONDARY: NavItem[] = [
  { to: "/analytics", label: "Insights", icon: BarChart3 },
  { to: "/settings", label: "Settings", icon: Settings },
];

const EMPLOYER_PRIMARY: NavItem[] = [
  { to: "/employer/cockpit", label: "Home", icon: Compass },
  { to: "/employer/roles", label: "Roles", icon: Briefcase },
  { to: "/employer/applicants", label: "Applicants", icon: Users },
  { to: "/employer/company", label: "Company", icon: Building2 },
];

const EMPLOYER_SECONDARY: NavItem[] = [
  { to: "/settings", label: "Settings", icon: Settings },
];

export function AppShell() {
  const { user, logout, adminViewMode, setAdminViewMode, workspaceRole } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [alertsExpanded, setAlertsExpanded] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [hoveredTip, setHoveredTip] = useState<string | null>(null);
  const [addJobOpen, setAddJobOpen] = useState(false);

  const [jobTitle, setJobTitle] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [desc, setDesc] = useState("");
  const [addError, setAddError] = useState<string | null>(null);

  const isEmployer = workspaceRole === "employer";
  const isAdmin = user?.role === "admin";
  const homePath = isEmployer ? "/employer/cockpit" : "/cockpit";

  const primaryItems = isEmployer ? EMPLOYER_PRIMARY : CANDIDATE_PRIMARY;
  const secondaryItems: NavItem[] = [
    ...(isEmployer ? EMPLOYER_SECONDARY : CANDIDATE_SECONDARY),
    ...(isAdmin ? [{ to: "/admin", label: "Admin", icon: ShieldCheck }] : []),
  ];

  const { data: notifications = [] } = useQuery({
    queryKey: ["notifications"],
    queryFn: api.listNotifications,
    enabled: Boolean(user && !isEmployer),
    refetchInterval: 45000,
  });

  const unreadCount = isEmployer ? 0 : notifications.filter((n) => !n.read_at).length;

  const markReadMut = useMutation({
    mutationFn: (id: string) => api.markNotificationRead(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });

  const captureMut = useMutation({
    mutationFn: () =>
      api.captureJob({
        title: jobTitle,
        company_name: companyName,
        source_url: sourceUrl,
        source_type: "manual",
        description_raw: desc,
        save_to_pipeline: true,
      }),
    onSuccess: () => {
      setAddJobOpen(false);
      setJobTitle("");
      setCompanyName("");
      setSourceUrl("");
      setDesc("");
      setAddError(null);
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["applications"] });
    },
    onError: (e: Error) => setAddError(e.message),
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    setHoveredTip(null);
    setAccountOpen(false);
    setAlertsExpanded(false);
    setMobileMoreOpen(false);
  }, [location.pathname, workspaceRole]);

  const initials = (user?.full_name || user?.email || "H")
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  const mobileTabs = isEmployer
    ? isAdmin
      ? EMPLOYER_PRIMARY.slice(0, 4)
      : [...EMPLOYER_PRIMARY, { to: "/settings", label: "Settings", icon: Settings }]
    : CANDIDATE_PRIMARY.slice(0, 4);

  const handleWorkspaceSwitch = (nextMode: "candidate" | "employer") => {
    setAdminViewMode(nextMode);
    setAccountOpen(false);
    navigate(nextMode === "employer" ? "/employer/cockpit" : "/cockpit");
  };

  return (
    <div className="min-h-screen bg-canvas text-inkPrimary">
      <header
        data-testid="app-header"
        className="fixed top-0 inset-x-0 z-40 h-16 bg-canvas/85 backdrop-blur-md border-b border-borderSubtle"
      >
        <div className="h-full px-3 sm:px-5 flex items-center justify-between gap-3">
          <Link to={homePath} className="inline-flex items-center shrink-0">
            <HiredoTLogo variant="horizontal" className="h-8 md:h-9 w-auto" />
          </Link>

          <div className="hidden md:flex flex-1 justify-center">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              data-testid="command-palette-trigger"
              className="dotrade-press w-64 lg:w-80 h-9 px-3.5 rounded-full bg-surface border border-borderSubtle hover:border-borderStrong flex items-center justify-between text-xs text-inkMuted transition-colors"
            >
              <span className="truncate">
                {isEmployer ? "Search roles or jump..." : "Search roles, companies…"}
              </span>
              <kbd className="inline-flex items-center gap-0.5 font-mono text-[10px] px-1.5 py-0.5 rounded bg-subtle border border-borderSubtle text-inkSecondary">
                <Command className="w-2.5 h-2.5" />K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0 relative">
            {isEmployer ? (
              <Button
                size="sm"
                pill
                onClick={() => navigate("/employer/roles?compose=1")}
                className="hidden sm:inline-flex whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" /> Post Role
              </Button>
            ) : (
              <Button
                size="sm"
                pill
                onClick={() => setAddJobOpen(true)}
                className="hidden sm:inline-flex whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" /> Add Job
              </Button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="dotrade-press w-9 h-9 rounded-full border border-borderSubtle bg-surface text-inkSecondary hover:text-inkPrimary flex items-center justify-center"
            >
              {theme === "dark" ? <Sun className="w-4 h-4 text-gold" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              data-testid="account-menu-button"
              aria-label="Account menu"
              onClick={() => setAccountOpen((v) => !v)}
              aria-expanded={accountOpen}
              className="dotrade-press h-9 pl-1.5 pr-2.5 rounded-full border border-borderSubtle bg-surface hover:border-borderStrong inline-flex items-center gap-2 text-xs relative"
            >
              <span className="w-6 h-6 rounded-full bg-inkPrimary text-canvas font-mono font-bold text-[10px] flex items-center justify-center">
                {initials}
              </span>
              {unreadCount > 0 && (
                <span className="w-2 h-2 rounded-full bg-gold" aria-label={`${unreadCount} unread alerts`} />
              )}
              <ChevronDown className="w-3.5 h-3.5 text-inkMuted" />
            </button>

            {accountOpen && (
              <div
                data-testid="account-menu-popover"
                className="absolute right-0 top-12 w-72 rounded-[20px] bg-surface border border-borderSubtle shadow-xl p-2 space-y-1.5 z-50"
              >
                <div className="px-2.5 py-2 border-b border-borderSubtle">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-inkPrimary truncate">{user?.full_name}</p>
                    {user?.role === "admin" && (
                      <span className="px-1.5 py-0.5 rounded-full bg-goldSoft text-[#7A5714] dark:text-gold font-mono text-[10px] font-semibold uppercase">
                        Admin
                      </span>
                    )}
                    {user?.role === "employer" && (
                      <span className="px-1.5 py-0.5 rounded-full bg-subtle text-inkSecondary font-mono text-[10px] uppercase">
                        Employer
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] font-mono text-inkMuted truncate mt-0.5">{user?.email}</p>
                </div>

                {isAdmin && (
                  <div className="px-2 py-1.5 space-y-1.5 border-b border-borderSubtle">
                    <div className="grid grid-cols-2 p-0.5 rounded-full bg-subtle border border-borderSubtle">
                      <button
                        type="button"
                        data-testid="admin-view-candidate"
                        onClick={() => handleWorkspaceSwitch("candidate")}
                        className={cn(
                          "py-1 px-2 rounded-full text-[11px] font-medium transition-colors",
                          adminViewMode === "candidate" ? "bg-surface text-inkPrimary shadow-sm" : "text-inkSecondary"
                        )}
                      >
                        Candidate
                      </button>
                      <button
                        type="button"
                        data-testid="admin-view-employer"
                        onClick={() => handleWorkspaceSwitch("employer")}
                        className={cn(
                          "py-1 px-2 rounded-full text-[11px] font-medium transition-colors",
                          adminViewMode === "employer" ? "bg-surface text-inkPrimary shadow-sm" : "text-inkSecondary"
                        )}
                      >
                        Employer
                      </button>
                    </div>
                    <button
                      type="button"
                      data-testid="nav-admin-console"
                      onClick={() => {
                        setAccountOpen(false);
                        navigate("/admin");
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-xs font-medium text-inkPrimary hover:bg-subtle transition-colors"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-gold" />
                      Admin Console
                    </button>
                  </div>
                )}

                {!isEmployer && (
                  <div className="border-b border-borderSubtle pb-1">
                    <button
                      type="button"
                      onClick={() => setAlertsExpanded((v) => !v)}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs font-medium text-inkPrimary hover:bg-subtle transition-colors"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Bell className="w-3.5 h-3.5 text-inkMuted" /> Alerts
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-inkSecondary">
                        {unreadCount > 0 ? `${unreadCount} unread` : notifications.length}
                      </span>
                    </button>
                    {alertsExpanded && (
                      <div className="mt-1 max-h-44 overflow-y-auto px-1 space-y-1">
                        {notifications.length === 0 ? (
                          <p className="text-[11px] text-inkMuted px-2 py-1.5">No alerts.</p>
                        ) : (
                          notifications.slice(0, 6).map((n) => (
                            <div
                              key={n.id}
                              className="p-2 rounded-xl bg-canvas border border-borderSubtle text-[11px] flex items-start justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-inkPrimary truncate">{n.title}</p>
                                <p className="text-inkSecondary line-clamp-2">{n.body}</p>
                              </div>
                              {!n.read_at && (
                                <button
                                  type="button"
                                  onClick={() => markReadMut.mutate(n.id)}
                                  className="text-[10px] font-mono text-gold shrink-0 hover:underline"
                                >
                                  Read
                                </button>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setAccountOpen(false);
                    navigate("/settings");
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-xs font-medium text-inkPrimary hover:bg-subtle transition-colors"
                >
                  <Settings className="w-3.5 h-3.5 text-inkMuted" />
                  Settings
                </button>

                <button
                  type="button"
                  data-testid="account-signout-button"
                  onClick={async () => {
                    setAccountOpen(false);
                    await logout();
                    navigate("/login");
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-xs font-medium text-statusDanger hover:bg-statusDanger/10 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <aside
        aria-label="Workspace navigation"
        data-testid="desktop-dock"
        className="hidden md:flex fixed left-3.5 top-[80px] z-30 w-[56px] flex-col items-center gap-1.5 py-2.5 px-1.5 rounded-[28px] bg-surface border border-borderSubtle shadow-[0_8px_28px_-12px_rgba(24,24,27,0.12)]"
      >
        {primaryItems.map((item) => (
          <div key={item.to} className="relative">
            <NavLink
              to={item.to}
              aria-label={item.label}
              onClick={() => setHoveredTip(null)}
              onMouseEnter={() => setHoveredTip(item.label)}
              onMouseLeave={() => setHoveredTip(null)}
              className={({ isActive }) =>
                cn(
                  "dotrade-press w-10 h-10 rounded-full flex items-center justify-center transition-colors",
                  isActive
                    ? "bg-inkPrimary text-canvas shadow-sm"
                    : "text-inkSecondary hover:bg-subtle hover:text-inkPrimary"
                )
              }
            >
              <item.icon className="w-4 h-4" />
            </NavLink>
            {hoveredTip === item.label && (
              <div className="pointer-events-none absolute left-14 top-1/2 -translate-y-1/2 px-2.5 py-1 rounded-full bg-inkPrimary text-canvas text-[11px] font-medium whitespace-nowrap shadow-lg">
                {item.label}
              </div>
            )}
          </div>
        ))}

        <div className="w-6 h-px bg-borderSubtle my-0.5" />

        {secondaryItems.map((item) => (
          <div key={item.to} className="relative">
            <NavLink
              to={item.to}
              aria-label={item.label}
              onClick={() => setHoveredTip(null)}
              onMouseEnter={() => setHoveredTip(item.label)}
              onMouseLeave={() => setHoveredTip(null)}
              className={({ isActive }) =>
                cn(
                  "dotrade-press w-10 h-10 rounded-full flex items-center justify-center transition-colors",
                  isActive
                    ? "bg-inkPrimary text-canvas shadow-sm"
                    : "text-inkSecondary hover:bg-subtle hover:text-inkPrimary"
                )
              }
            >
              <item.icon className="w-4 h-4" />
            </NavLink>
            {hoveredTip === item.label && (
              <div className="pointer-events-none absolute left-14 top-1/2 -translate-y-1/2 px-2.5 py-1 rounded-full bg-inkPrimary text-canvas text-[11px] font-medium whitespace-nowrap shadow-lg">
                {item.label}
              </div>
            )}
          </div>
        ))}
      </aside>

      <main className="pt-16 pb-24 md:pb-10 md:pl-[82px] min-h-screen">
        <div className="max-w-6xl mx-auto px-3 sm:px-6 pt-5">
          <Outlet />
        </div>
      </main>

      <nav
        aria-label="Mobile navigation"
        data-testid="mobile-bottom-nav"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-borderSubtle bg-surface/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 h-16">
          {mobileTabs.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                cn(
                  "flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium",
                  isActive ? "text-inkPrimary font-semibold" : "text-inkMuted"
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    className={cn(
                      "px-2.5 py-1 rounded-full transition-colors",
                      isActive ? "bg-inkPrimary text-canvas" : ""
                    )}
                  >
                    <item.icon className="w-4 h-4" />
                  </span>
                  <span>{item.label}</span>
                </>
              )}
            </NavLink>
          ))}
          {(!isEmployer || isAdmin) && (
            <button
              type="button"
              onClick={() => setMobileMoreOpen(true)}
              className="flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-inkMuted"
            >
              <span className="px-2.5 py-1 rounded-full">
                <Menu className="w-4 h-4" />
              </span>
              <span>More</span>
            </button>
          )}
        </div>
      </nav>

      {mobileMoreOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 bg-black/45 flex items-end"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="w-full rounded-t-[24px] bg-surface border-t border-borderSubtle p-4 space-y-2 pb-[max(1rem,env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-borderSubtle">
              <span className="text-xs font-semibold text-inkPrimary">More</span>
              <button type="button" onClick={() => setMobileMoreOpen(false)} aria-label="Close">
                <X className="w-4 h-4 text-inkMuted" />
              </button>
            </div>
            {!isEmployer && (
              <>
                <button
                  type="button"
                  onClick={() => navigate("/crm")}
                  className="w-full flex items-center gap-2.5 p-2.5 rounded-xl text-sm hover:bg-subtle text-left"
                >
                  <Building2 className="w-4 h-4 text-inkMuted" /> Network
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/analytics")}
                  className="w-full flex items-center gap-2.5 p-2.5 rounded-xl text-sm hover:bg-subtle text-left"
                >
                  <BarChart3 className="w-4 h-4 text-inkMuted" /> Insights
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => navigate("/settings")}
              className="w-full flex items-center gap-2.5 p-2.5 rounded-xl text-sm hover:bg-subtle text-left"
            >
              <Settings className="w-4 h-4 text-inkMuted" /> Settings
            </button>
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => navigate("/admin")}
                  className="w-full flex items-center gap-2.5 p-2.5 rounded-xl text-sm hover:bg-subtle text-left"
                >
                  <ShieldCheck className="w-4 h-4 text-gold" /> Admin Console
                </button>
                <div className="grid grid-cols-2 p-1 rounded-full bg-subtle border border-borderSubtle">
                  <button
                    type="button"
                    onClick={() => handleWorkspaceSwitch("candidate")}
                    className={cn(
                      "py-1.5 text-xs rounded-full font-medium",
                      adminViewMode === "candidate" ? "bg-surface text-inkPrimary shadow-sm" : "text-inkSecondary"
                    )}
                  >
                    Candidate
                  </button>
                  <button
                    type="button"
                    onClick={() => handleWorkspaceSwitch("employer")}
                    className={cn(
                      "py-1.5 text-xs rounded-full font-medium",
                      adminViewMode === "employer" ? "bg-surface text-inkPrimary shadow-sm" : "text-inkSecondary"
                    )}
                  >
                    Employer
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {addJobOpen && !isEmployer && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setAddJobOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-[22px] bg-surface border border-borderSubtle shadow-2xl p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-inkPrimary">Add Job URL</h2>
              <button type="button" onClick={() => setAddJobOpen(false)} aria-label="Close">
                <X className="w-4 h-4 text-inkMuted" />
              </button>
            </div>
            <form
              className="space-y-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                captureMut.mutate();
              }}
            >
              <input
                required
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                placeholder="Senior Backend Engineer"
                className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl"
              />
              <input
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Acme Systems"
                className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl"
              />
              <input
                required
                type="url"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="https://jobs.ashbyhq.com/company/role"
                className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl font-mono"
              />
              <textarea
                required
                rows={4}
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                placeholder="Paste raw JD text here..."
                className="w-full p-3 text-xs bg-canvas border border-borderStrong rounded-xl"
              />
              {addError && <p className="text-xs text-statusDanger">{addError}</p>}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" size="sm" onClick={() => setAddJobOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" pill disabled={captureMut.isPending}>
                  {captureMut.isPending ? "Saving..." : "Capture & Deduplicate"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}

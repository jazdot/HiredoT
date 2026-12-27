import React, { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  Briefcase,
  Building2,
  Command,
  Compass,
  KanbanSquare,
  Menu,
  Moon,
  Plus,
  Settings,
  ShieldCheck,
  Sun,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { ApplyConfirmationManager } from "./ApplyConfirmationManager";
import { CommandPalette } from "./CommandPalette";
import { HiredoTLogo } from "./HiredoTLogo";
import { PushOverDrawer } from "./PushOverDrawer";
import { Button, cn } from "./ui";

interface NavItem {
  to: string;
  label: string;
  shortLabel?: string;
  icon: React.FC<{ className?: string }>;
}

const CANDIDATE_DOCK: NavItem[] = [
  { to: "/cockpit", label: "Home", icon: Compass },
  { to: "/feed", label: "Jobs", icon: Briefcase },
  { to: "/pipeline", label: "Applications", shortLabel: "Apps", icon: KanbanSquare },
  { to: "/analytics", label: "Insights", icon: BarChart3 },
  { to: "/studio", label: "Profile", icon: UserRound },
];

const CANDIDATE_DESKTOP_SECONDARY: NavItem[] = [
  { to: "/crm", label: "Network", icon: Building2 },
  { to: "/settings", label: "Settings", icon: Settings },
];

const EMPLOYER_DOCK: NavItem[] = [
  { to: "/employer/cockpit", label: "Home", icon: Compass },
  { to: "/employer/roles", label: "Roles", icon: Briefcase },
  { to: "/employer/applicants", label: "Applicants", shortLabel: "Queue", icon: Users },
  { to: "/employer/company", label: "Company", icon: Building2 },
  { to: "/settings", label: "Settings", icon: Settings },
];

export function AppShell() {
  const { user, workspaceRole } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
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

  const dockItems = isEmployer ? EMPLOYER_DOCK : CANDIDATE_DOCK;
  const desktopSecondary: NavItem[] = [
    ...(isEmployer ? [] : CANDIDATE_DESKTOP_SECONDARY),
    ...(isAdmin ? [{ to: "/admin", label: "Admin", icon: ShieldCheck }] : []),
  ];

  const { data: notifications = [] } = useQuery({
    queryKey: ["notifications"],
    queryFn: api.listNotifications,
    enabled: Boolean(user && !isEmployer),
    refetchInterval: 45000,
  });

  const { data: pendingIntents = [] } = useQuery({
    queryKey: ["pending-apply-intents"],
    queryFn: api.listPendingIntents,
    enabled: Boolean(user && !isEmployer),
    refetchInterval: 60000,
  });

  const unreadCount = isEmployer ? 0 : notifications.filter((n) => !n.read_at).length;
  const pendingCount = isEmployer ? 0 : pendingIntents.length;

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
    const onScroll = () => setScrolled(window.scrollY > 6);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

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
    setDrawerOpen(false);
  }, [location.pathname, workspaceRole]);

  const leftItems = dockItems.slice(0, 2);
  const centerItem = dockItems[2];
  const rightItems = dockItems.slice(3, 5);

  return (
    <PushOverDrawer
      open={drawerOpen}
      onClose={() => setDrawerOpen(false)}
      onOpenAddJob={() => setAddJobOpen(true)}
      unreadCount={unreadCount}
    >
      {/* Scroll-aware borderless header at scrollY <= 6, frosted glass on scroll */}
      <header
        data-testid="app-header"
        data-scrolled={scrolled ? "true" : "false"}
        className={cn(
          "fixed top-0 inset-x-0 z-40 h-16 transition-[background-color,border-color,box-shadow] duration-200",
          scrolled
            ? "bg-canvas/85 backdrop-blur-md border-b border-borderSubtle/80 shadow-[0_1px_12px_rgba(24,24,27,0.05)]"
            : "bg-canvas border-b border-transparent shadow-none"
        )}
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

          <div className="flex items-center gap-2 shrink-0">
            {isEmployer ? (
              <Button
                size="sm"
                pill
                onClick={() => navigate("/employer/roles?compose=1")}
                className="hidden md:inline-flex whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" /> Post Role
              </Button>
            ) : (
              <Button
                size="sm"
                pill
                onClick={() => setAddJobOpen(true)}
                className="hidden md:inline-flex whitespace-nowrap"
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
              data-testid="menu-drawer-button"
              aria-label="Open menu"
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen((v) => !v)}
              className="dotrade-press w-10 h-10 rounded-full border border-borderSubtle bg-surface hover:border-borderStrong text-inkPrimary flex items-center justify-center relative"
            >
              <Menu className="w-4 h-4" />
              {unreadCount > 0 && (
                <span
                  className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-gold"
                  aria-label={`${unreadCount} unread alerts`}
                />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Desktop Left Floating Vertical Dock (>= 768px) */}
      <aside
        aria-label="Primary navigation"
        data-testid="desktop-dock"
        className="hidden md:flex fixed left-4 top-1/2 -translate-y-1/2 z-30 flex-col items-center gap-1.5 p-2 rounded-[26px] bg-surface border border-borderSubtle shadow-[0_12px_36px_rgba(24,24,27,0.08)]"
      >
        {dockItems.map((item) => (
          <div key={item.to} className="relative">
            <NavLink
              to={item.to}
              aria-label={item.label}
              onClick={() => setHoveredTip(null)}
              onMouseEnter={() => setHoveredTip(item.label)}
              onMouseLeave={() => setHoveredTip(null)}
              className={({ isActive }) =>
                cn(
                  "dotrade-press w-10 h-10 rounded-full flex items-center justify-center transition-colors relative",
                  isActive || (item.to === "/studio" && location.pathname === "/profile")
                    ? "bg-inkPrimary text-canvas shadow-sm"
                    : "text-inkSecondary hover:bg-subtle hover:text-inkPrimary"
                )
              }
            >
              <item.icon className="w-4 h-4" />
              {item.to === "/pipeline" && pendingCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-gold" />
              )}
            </NavLink>
            {hoveredTip === item.label && (
              <div className="pointer-events-none absolute left-14 top-1/2 -translate-y-1/2 px-2.5 py-1 rounded-full bg-inkPrimary text-canvas text-[11px] font-medium whitespace-nowrap shadow-lg">
                {item.label}
              </div>
            )}
          </div>
        ))}

        {desktopSecondary.length > 0 && <div className="w-6 h-px bg-borderSubtle my-0.5" />}

        {desktopSecondary.map((item) => (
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

      <main className="pt-16 pb-28 md:pb-10 md:pl-[82px] min-h-screen">
        <div className="max-w-6xl mx-auto px-3 sm:px-6 pt-4">
          <Outlet />
        </div>
      </main>

      {/* Mobile U-Notch Pit Dock (< 768px): Home | Jobs | (Center Circular Apps FAB in SVG U-Cutout) | Insights | Profile */}
      <nav
        aria-label="Mobile navigation"
        data-testid="mobile-bottom-nav"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 pointer-events-none pb-[env(safe-area-inset-bottom)]"
      >
        <div className="relative w-full h-[68px] flex items-end pointer-events-auto">
          {/* 3-piece distortion-free U-notch bar surface */}
          <div className="flex-1 h-[64px] bg-surface border-t border-borderSubtle shadow-[0_-4px_20px_rgba(24,24,27,0.06)]" />
          <svg
            width="96"
            height="64"
            viewBox="0 0 96 64"
            aria-hidden="true"
            data-testid="u-notch-svg"
            className="shrink-0 -mx-px block text-surface"
          >
            <path
              d="M0 0 H10 C18 0 21 3 24 11 C28 24 36 33 48 33 C60 33 68 24 72 11 C75 3 78 0 86 0 H96 V64 H0 Z"
              fill="currentColor"
            />
            <path
              d="M0 0.5 H10 C18 0.5 21 3.5 24 11.5 C28 24.5 36 33.5 48 33.5 C60 33.5 68 24.5 72 11.5 C75 3.5 78 0.5 86 0.5 H96"
              fill="none"
              stroke="var(--border-subtle)"
              strokeWidth="1"
            />
          </svg>
          <div className="flex-1 h-[64px] bg-surface border-t border-borderSubtle shadow-[0_-4px_20px_rgba(24,24,27,0.06)]" />

          {/* Exact 5 nav slots overlaid smoothly */}
          <div className="absolute inset-x-0 bottom-0 h-[64px] grid grid-cols-5 items-center">
            {leftItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                data-testid={`mobile-nav-${item.label.toLowerCase()}`}
                className={({ isActive }) =>
                  cn(
                    "flex flex-col items-center justify-center gap-0.5 h-full text-[10px] font-medium transition-colors",
                    isActive ? "text-inkPrimary font-semibold" : "text-inkMuted"
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <item.icon className={cn("w-5 h-5", isActive && "text-gold")} />
                    <span>{item.label}</span>
                  </>
                )}
              </NavLink>
            ))}

            {/* CENTER — Elevated Circular FAB inside SVG U-Cutout Pit */}
            <div className="flex flex-col items-center justify-end h-full pb-1.5 relative">
              <NavLink
                to={centerItem.to}
                aria-label={centerItem.label}
                data-testid={`mobile-nav-${centerItem.label.toLowerCase()}`}
                className={({ isActive }) =>
                  cn(
                    "dotrade-press absolute -top-7 left-1/2 -translate-x-1/2 w-14 h-14 rounded-full bg-inkPrimary text-canvas flex items-center justify-center shadow-[0_10px_28px_rgba(24,24,27,0.32)] transition-transform",
                    isActive ? "ring-2 ring-gold ring-offset-2 ring-offset-canvas" : "ring-1 ring-borderSubtle"
                  )
                }
              >
                <centerItem.icon className="w-6 h-6" />
                {centerItem.to === "/pipeline" && pendingCount > 0 && (
                  <span
                    data-testid="pending-apply-dot"
                    className="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full bg-gold ring-2 ring-inkPrimary"
                  />
                )}
              </NavLink>
              <span className="text-[10px] font-medium text-inkSecondary leading-none">
                {centerItem.shortLabel || centerItem.label}
              </span>
            </div>

            {rightItems.map((item) => {
              const aliasActive = item.to === "/studio" && location.pathname === "/profile";
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  data-testid={`mobile-nav-${item.label.toLowerCase()}`}
                  className={({ isActive }) =>
                    cn(
                      "flex flex-col items-center justify-center gap-0.5 h-full text-[10px] font-medium transition-colors",
                      isActive || aliasActive ? "text-inkPrimary font-semibold" : "text-inkMuted"
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <item.icon className={cn("w-5 h-5", (isActive || aliasActive) && "text-gold")} />
                      <span>{item.label}</span>
                    </>
                  )}
                </NavLink>
              );
            })}
          </div>
        </div>
        {/* Safe-area floor fill below U-notch */}
        <div className="h-[env(safe-area-inset-bottom)] bg-surface" />
      </nav>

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

      {!isEmployer && <ApplyConfirmationManager />}
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </PushOverDrawer>
  );
}

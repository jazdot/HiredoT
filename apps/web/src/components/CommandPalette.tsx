import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Briefcase, Building2, Command, Search, ShieldCheck, Users } from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";

interface CommandItem {
  id: string;
  label: string;
  category: string;
  path: string;
  keywords?: string;
}

const CANDIDATE_COMMANDS: CommandItem[] = [
  { id: "cockpit", label: "Home", category: "Workspace", path: "/cockpit", keywords: "cockpit dashboard overview" },
  { id: "feed", label: "Jobs", category: "Workspace", path: "/feed", keywords: "feed search discovery fresh 2h" },
  { id: "pipeline", label: "Applications", category: "Workspace", path: "/pipeline", keywords: "pipeline kanban stages" },
  { id: "studio", label: "Resume", category: "Workspace", path: "/studio", keywords: "studio cv typst stories profile" },
  { id: "crm", label: "Network", category: "Workspace", path: "/crm", keywords: "crm companies contacts interviews reminders" },
  { id: "analytics", label: "Insights", category: "Workspace", path: "/analytics", keywords: "analytics funnel cost tokens" },
  { id: "settings", label: "Settings", category: "Account", path: "/settings", keywords: "byok email imap api keys" },
];

const EMPLOYER_COMMANDS: CommandItem[] = [
  { id: "emp-cockpit", label: "Home", category: "Workspace", path: "/employer/cockpit", keywords: "home sla overview" },
  { id: "emp-roles", label: "Roles", category: "Workspace", path: "/employer/roles", keywords: "post direct job ats sync" },
  { id: "emp-applicants", label: "Applicants", category: "Workspace", path: "/employer/applicants", keywords: "candidates stages sla" },
  { id: "emp-company", label: "Company & SLA", category: "Workspace", path: "/employer/company", keywords: "domain verification pledge" },
  { id: "settings", label: "Settings", category: "Account", path: "/settings", keywords: "byok api keys account" },
];

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const { user, workspaceRole } = useAuth();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);

  const isEmployer = workspaceRole === "employer";

  const { data: jobData } = useQuery({
    queryKey: ["jobs", "palette", query],
    queryFn: () => api.listJobs({ q: query.trim() || undefined, limit: 6 }),
    enabled: open && !isEmployer && query.trim().length >= 2,
  });

  const { data: employerJobs = [] } = useQuery({
    queryKey: ["employer-jobs", "palette"],
    queryFn: api.listEmployerJobs,
    enabled: open && isEmployer && query.trim().length >= 2,
  });

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const baseNav: CommandItem[] = [
      ...(isEmployer ? EMPLOYER_COMMANDS : CANDIDATE_COMMANDS),
      ...(user?.role === "admin"
        ? [{ id: "admin", label: "Admin Console", category: "Admin", path: "/admin", keywords: "access codes runner logs" }]
        : []),
    ];
    const navMatches = baseNav.filter(
      (c) => !q || c.label.toLowerCase().includes(q) || (c.keywords || "").toLowerCase().includes(q)
    );
    const jobMatches: CommandItem[] = isEmployer
      ? employerJobs
          .filter((j) => j.title.toLowerCase().includes(q) || j.company.name.toLowerCase().includes(q))
          .slice(0, 5)
          .map((j) => ({
            id: `emp-job-${j.id}`,
            label: `${j.title} — ${j.company.name}`,
            category: "Published Role",
            path: "/employer/roles",
          }))
      : (jobData?.items || []).slice(0, 5).map((j) => ({
          id: `job-${j.id}`,
          label: `${j.title} — ${j.company.name}`,
          category: "Live Role",
          path: `/feed?q=${encodeURIComponent(j.title)}`,
        }));
    return [...navMatches, ...jobMatches];
  }, [query, jobData, employerJobs, isEmployer, user?.role]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((i) => (items.length ? (i + 1) % items.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
      } else if (e.key === "Enter" && items[selectedIndex]) {
        e.preventDefault();
        navigate(items[selectedIndex].path);
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, items, selectedIndex, navigate, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-start justify-center pt-[12vh] px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-[22px] bg-surface border border-borderStrong shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Command palette"
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-borderSubtle">
          <Search className="w-4 h-4 text-inkMuted shrink-0" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isEmployer ? "Jump to roles, applicants, SLA, or settings..." : "Jump to workspace or search roles..."}
            className="flex-1 bg-transparent text-sm text-inkPrimary placeholder:text-inkMuted focus:outline-none"
          />
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-subtle text-inkSecondary border border-borderSubtle">
            ESC
          </kbd>
        </div>

        <div className="max-h-72 overflow-y-auto p-2 space-y-1">
          {items.length === 0 ? (
            <p className="text-xs text-inkSecondary p-4 text-center">No matching commands or roles.</p>
          ) : (
            items.map((item, idx) => {
              const Icon =
                item.category === "Admin"
                  ? ShieldCheck
                  : item.category === "Published Role"
                  ? Users
                  : item.category === "Live Role"
                  ? Briefcase
                  : Building2;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    navigate(item.path);
                    onClose();
                  }}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left text-xs transition-colors ${
                    idx === selectedIndex ? "bg-subtle text-inkPrimary" : "text-inkSecondary hover:bg-subtle/60"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-3.5 h-3.5 text-inkMuted shrink-0" />
                    <span className="truncate font-medium text-inkPrimary">{item.label}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] font-mono text-inkMuted uppercase">{item.category}</span>
                    <ArrowRight className="w-3 h-3 text-inkMuted" />
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-borderSubtle bg-canvas/60 flex items-center justify-between text-[11px] text-inkMuted font-mono">
          <span className="inline-flex items-center gap-1">
            <Command className="w-3 h-3" />K to open
          </span>
          <span>↑↓ Navigate · ↵ Open</span>
        </div>
      </div>
    </div>
  );
}

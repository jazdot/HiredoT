import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Plus, Search } from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { cn } from "./ui";

interface CmdEntry {
  id: string;
  label: string;
  subtitle?: string;
  category: "Workspace" | "Action" | "Live Job";
  path?: string;
  onSelect?: () => void;
  keywords: string;
}

const STATIC_COMMANDS: CmdEntry[] = [
  { id: "cockpit", label: "Cockpit Briefing", category: "Workspace", path: "/cockpit", keywords: "home cockpit briefing momentum" },
  { id: "feed", label: "Live Job Discovery Feed", category: "Workspace", path: "/feed", keywords: "feed jobs search fresh" },
  { id: "pipeline", label: "Application Pipeline (Kanban)", category: "Workspace", path: "/pipeline", keywords: "pipeline kanban stages" },
  { id: "studio", label: "Resume & STAR Studio", category: "Workspace", path: "/studio", keywords: "tailor cv resume typst star profile" },
  { id: "ops", label: "Ops Command Center", category: "Workspace", path: "/ops", keywords: "ops crm analytics logs settings" },
  { id: "crm", label: "Company Watchlist & Dossiers", category: "Workspace", path: "/crm", keywords: "crm companies contacts interviews tasks" },
  { id: "analytics", label: "Analytics & AI Cost Ledger", category: "Workspace", path: "/analytics", keywords: "analytics funnel rejection tokens cost" },
  { id: "logs", label: "Runner & Ingestion Logs", category: "Action", path: "/ops?tab=logs", keywords: "runner logs scan ingestion debug" },
  { id: "profile", label: "Profile & Setup Hub", category: "Workspace", path: "/ops?tab=profile", keywords: "profile domain compass salary dealbreakers setup" },
  { id: "employer", label: "Employer Portal", category: "Workspace", path: "/employer", keywords: "employer post sla ats" },
  { id: "settings", label: "Settings, BYOK & Email Sync", category: "Workspace", path: "/settings", keywords: "settings byok api keys email export" },
];

export function CommandPalette({
  open,
  onClose,
  onAddJob,
}: {
  open: boolean;
  onClose: () => void;
  onAddJob?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const navigate = useNavigate();
  const { user } = useAuth();

  const { data: jobData } = useQuery({
    queryKey: ["cmd-jobs", query],
    queryFn: () => api.listJobs({ q: query, limit: 5 }),
    enabled: open && query.trim().length >= 2,
  });

  const items = useMemo<CmdEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const list: CmdEntry[] = [...STATIC_COMMANDS];
    if (user?.role === "admin") {
      list.splice(5, 0, {
        id: "access",
        label: "Access Directory (Codes & Keys)",
        category: "Action",
        path: "/ops?tab=access",
        keywords: "access directory invite guest key mint revoke",
      });
    }
    if (onAddJob) {
      list.push({
        id: "add-job",
        label: "Capture New Job URL",
        category: "Action",
        onSelect: onAddJob,
        keywords: "add capture url greenhouse lever ashby",
      });
    }

    const filteredStatic = list.filter(
      (c) => !q || c.label.toLowerCase().includes(q) || c.keywords.includes(q)
    );
    const jobEntries: CmdEntry[] = (jobData?.items || []).map((j) => ({
      id: `job-${j.id}`,
      label: j.title,
      subtitle: `${j.company.name} · ${j.work_mode}`,
      category: "Live Job",
      path: `/feed?job=${j.id}`,
      keywords: j.title.toLowerCase(),
    }));
    return [...filteredStatic, ...jobEntries];
  }, [query, jobData, user?.role, onAddJob]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => (items.length ? (i + 1) % items.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
      } else if (e.key === "Enter" && items[activeIndex]) {
        e.preventDefault();
        const chosen = items[activeIndex];
        if (chosen.onSelect) chosen.onSelect();
        else if (chosen.path) navigate(chosen.path);
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, items, activeIndex, navigate, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-start justify-center pt-16 sm:pt-20 p-4"
      onClick={onClose}
      role="dialog"
      aria-label="Command search"
    >
      <div
        className="w-full max-w-xl rounded-[24px] bg-surface/95 backdrop-blur-xl border border-borderSubtle shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-borderSubtle">
          <Search className="w-4 h-4 text-inkMuted shrink-0" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to workspace, action, or live job..."
            className="w-full bg-transparent text-sm text-inkPrimary placeholder:text-inkMuted rounded-lg px-1 py-0.5 focus:outline-none focus:ring-2 focus:ring-inkPrimary/20"
          />
          <kbd className="text-[11px] font-mono text-inkSecondary px-2 py-0.5 bg-subtle rounded-full border border-borderSubtle">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2 space-y-1">
          {items.length === 0 ? (
            <p className="text-xs text-inkSecondary py-6 text-center">No matching commands or live roles.</p>
          ) : (
            items.map((item, idx) => {
              const selected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    if (item.onSelect) item.onSelect();
                    else if (item.path) navigate(item.path);
                    onClose();
                  }}
                  className={cn(
                    "w-full text-left px-3.5 py-2.5 rounded-2xl text-sm flex items-center justify-between gap-3 transition-colors",
                    selected ? "bg-subtle text-inkPrimary" : "text-inkPrimary hover:bg-subtle/70"
                  )}
                >
                  <div className="min-w-0 flex items-center gap-2.5">
                    {item.id === "add-job" ? (
                      <Plus className="w-3.5 h-3.5 text-gold shrink-0" />
                    ) : (
                      <ArrowRight className="w-3.5 h-3.5 text-inkMuted shrink-0" />
                    )}
                    <div className="truncate">
                      <span className="font-medium">{item.label}</span>
                      {item.subtitle && (
                        <span className="ml-2 text-xs text-inkSecondary">{item.subtitle}</span>
                      )}
                    </div>
                  </div>
                  <span
                    className={cn(
                      "shrink-0 text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded-full border",
                      item.category === "Live Job"
                        ? "bg-goldSoft border-gold/40 text-[#7A5714] dark:text-gold"
                        : item.category === "Action"
                        ? "bg-statusLive/10 border-statusLive/30 text-statusLive"
                        : "bg-canvas border-borderSubtle text-inkSecondary"
                    )}
                  >
                    {item.category}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

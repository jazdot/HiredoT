import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { api } from "../api/client";
import { Card } from "./ui";

const NAV_COMMANDS = [
  { label: "Live Job Discovery Feed", path: "/", keywords: "feed jobs search" },
  { label: "Application Pipeline (Kanban)", path: "/pipeline", keywords: "pipeline kanban stages" },
  { label: "Resume & STAR Studio", path: "/studio", keywords: "tailor cv resume typst star profile" },
  { label: "Company & Contact CRM", path: "/crm", keywords: "crm companies contacts interviews tasks" },
  { label: "Analytics & AI Cost Ledger", path: "/analytics", keywords: "analytics funnel rejection tokens cost" },
  { label: "Employer Portal", path: "/employer", keywords: "employer post sla" },
  { label: "Settings, BYOK & Email Sync", path: "/settings", keywords: "settings byok api keys email export" },
];

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const navigate = useNavigate();

  const { data: jobData } = useQuery({
    queryKey: ["cmd-jobs", query],
    queryFn: () => api.listJobs({ q: query, limit: 5 }),
    enabled: open && query.trim().length >= 2,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) onClose();
      } else if (e.key === "Escape" && open) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const filteredNav = NAV_COMMANDS.filter(
    (c) =>
      !query.trim() ||
      c.label.toLowerCase().includes(query.toLowerCase()) ||
      c.keywords.includes(query.toLowerCase())
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center pt-20 p-4"
      onClick={onClose}
    >
      <Card
        className="w-full max-w-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-borderSubtle">
          <Search className="w-4 h-4 text-inkMuted" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to workspace or search live jobs..."
            className="w-full bg-transparent text-sm text-inkPrimary focus:outline-none"
          />
          <kbd className="text-[11px] font-mono text-inkSecondary px-1.5 py-0.5 bg-subtle rounded">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2 space-y-1">
          <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-inkSecondary">
            Navigation
          </div>
          {filteredNav.map((item) => (
            <button
              key={item.path}
              type="button"
              onClick={() => {
                navigate(item.path);
                onClose();
              }}
              className="w-full text-left px-3 py-2 rounded-md text-sm text-inkPrimary hover:bg-subtle flex items-center justify-between"
            >
              <span>{item.label}</span>
              <span className="text-xs font-mono text-inkSecondary">{item.path}</span>
            </button>
          ))}

          {jobData && jobData.items.length > 0 && (
            <>
              <div className="px-2 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-inkSecondary">
                Matching Jobs
              </div>
              {jobData.items.map((j) => (
                <button
                  key={j.id}
                  type="button"
                  onClick={() => {
                    navigate(`/?job=${j.id}`);
                    onClose();
                  }}
                  className="w-full text-left px-3 py-2 rounded-md text-sm text-inkPrimary hover:bg-subtle flex items-center justify-between gap-3"
                >
                  <span className="truncate">
                    {j.title} · <span className="text-inkSecondary">{j.company.name}</span>
                  </span>
                  <span className="text-[11px] font-mono text-gold shrink-0">
                    {j.work_mode}
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
      </Card>
    </div>
  );
}

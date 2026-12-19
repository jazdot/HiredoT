import React from "react";
import { Bookmark } from "lucide-react";
import type { CanonicalJobDTO } from "../api/types";
import { cleanDisplayName } from "../lib/format";
import { cn } from "./ui";

function companyInitials(name: string): string {
  const cleaned = cleanDisplayName(name).replace(/[^A-Za-z0-9\s]/g, " ").trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (cleaned.slice(0, 2) || "CO").toUpperCase();
}

function shortLocation(job: CanonicalJobDTO): string {
  const raw = (job.location_raw || job.location_country || "").trim();
  if (!raw) return job.work_mode === "remote" ? "Remote" : "Location Flexible";
  const parts = raw.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2 && parts[0].length <= 18) {
    return parts[0];
  }
  return raw.slice(0, 24);
}

function formatExpChip(job: CanonicalJobDTO): string | null {
  const min = job.min_exp_years;
  const max = job.max_exp_years;
  if (min != null && max != null && max > min) return `${min}-${max} yrs`;
  if (min != null && min > 0) return `${min}+ yrs`;
  if (max != null && max > 0) return `0-${max} yrs`;
  return null;
}

export function JobCard({
  job,
  onOpen,
  onToggleSave,
  saving = false,
}: {
  job: CanonicalJobDTO;
  onOpen: (job: CanonicalJobDTO) => void;
  onToggleSave?: (job: CanonicalJobDTO) => void;
  saving?: boolean;
}) {
  const isSaved = Boolean(job.user_application_stage);
  const expChip = formatExpChip(job);
  const modeLabel = job.work_mode
    ? job.work_mode.charAt(0).toUpperCase() + job.work_mode.slice(1).toLowerCase()
    : null;
  const matchPct = typeof job.match_pct === "number" ? Math.round(job.match_pct) : null;
  const postedLabel = job.posted_ago || (job.is_fresh_2h ? "Today" : "");

  // Max 3 concise self-explanatory chips on bottom left
  const chips: Array<{ key: string; label: string; gold?: boolean }> = [];
  if (expChip) chips.push({ key: "exp", label: expChip });
  if (modeLabel && chips.length < 2) chips.push({ key: "mode", label: modeLabel });
  if (matchPct !== null && matchPct >= 65) {
    chips.push({ key: "match", label: `${matchPct}% Match`, gold: true });
  } else if (matchPct !== null && chips.length < 3) {
    chips.push({ key: "match", label: `${matchPct}% Match`, gold: false });
  }

  return (
    <div
      role="button"
      tabIndex={0}
      data-testid="job-card"
      onClick={() => onOpen(job)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(job);
        }
      }}
      className={cn(
        "dotrade-card dotrade-press w-full text-left p-4 cursor-pointer",
        "hover:border-borderStrong focus:outline-none focus:ring-2 focus:ring-gold/50"
      )}
    >
      {/* Top Group: 40x40 monogram + tightly stacked Title & Company·Location + 48x48 Bookmark */}
      <div className="flex items-start gap-2">
        <div
          aria-hidden="true"
          className="w-10 h-10 rounded-xl bg-subtle border border-borderSubtle flex items-center justify-center text-xs font-bold tracking-tight text-inkPrimary shrink-0 select-none"
        >
          {companyInitials(job.company.name)}
        </div>

        <div className="min-w-0 flex-1 pr-1">
          <h2 className="text-[15px] font-semibold leading-snug text-inkPrimary line-clamp-2">
            {cleanDisplayName(job.title)}
          </h2>
          <p className="text-[13px] text-inkSecondary truncate mt-0.5">
            {cleanDisplayName(job.company.name)} · {shortLocation(job)}
          </p>
        </div>

        {onToggleSave && (
          <button
            type="button"
            disabled={saving}
            aria-label={isSaved ? "Saved job" : "Save job"}
            aria-pressed={isSaved}
            data-testid="job-card-bookmark"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSave(job);
            }}
            className={cn(
              "w-12 h-12 -mr-2 -mt-2 shrink-0 flex items-center justify-center rounded-xl transition-colors",
              "hover:bg-subtle focus:outline-none focus:ring-2 focus:ring-gold/50 disabled:opacity-60",
              isSaved ? "text-gold" : "text-inkMuted hover:text-inkPrimary"
            )}
          >
            <Bookmark className={cn("w-5 h-5", isSaved && "fill-current")} />
          </button>
        )}
      </div>

      {/* Bottom Row: 16px separation, max 3 chips left + relative age right */}
      <div className="mt-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 overflow-hidden">
          {chips.slice(0, 3).map((chip) => (
            <span
              key={chip.key}
              className={cn(
                "inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 tabular-nums",
                chip.gold
                  ? "bg-goldSoft border border-gold/40 text-[#7A5714] dark:text-gold font-semibold"
                  : "bg-subtle border border-borderSubtle text-inkSecondary"
              )}
            >
              {chip.label}
            </span>
          ))}
        </div>
        {postedLabel && (
          <span className="text-[12px] text-inkMuted font-mono tabular-nums whitespace-nowrap shrink-0">
            {postedLabel}
          </span>
        )}
      </div>
    </div>
  );
}

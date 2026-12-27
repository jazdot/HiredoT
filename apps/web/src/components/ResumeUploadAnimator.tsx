import React from "react";
import { CheckCircle2, Circle } from "lucide-react";
import { HiredoTLogo } from "./HiredoTLogo";
import { cn } from "./ui";

const UPLOAD_STEPS = [
  "Uploading file…",
  "Reading PDF layout…",
  "AI extracting experience & skills…",
  "Updating personalized job matches…",
];

export function ResumeUploadAnimator({
  activeStep,
  elapsedMs,
  completedSummary,
  filename,
}: {
  activeStep: number; // 0..3 while running, 4 when done
  elapsedMs: number;
  completedSummary?: string | null;
  filename?: string;
}) {
  const isDone = activeStep >= UPLOAD_STEPS.length;
  const pct = isDone ? 100 : Math.min(94, Math.max(12, activeStep * 26 + Math.min(18, Math.floor(elapsedMs / 1000))));
  const etaSec = isDone ? 0 : Math.max(2, 16 - Math.floor(elapsedMs / 1000));

  return (
    <div
      data-testid="resume-upload-animator"
      className="rounded-2xl border border-gold/40 bg-goldSoft/40 p-4 space-y-3 overflow-hidden"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {isDone ? (
            <CheckCircle2 className="w-6 h-6 text-statusLive shrink-0" />
          ) : (
            <HiredoTLogo variant="mark" animation="loading" className="w-6 h-6 shrink-0" />
          )}
          <div className="min-w-0">
            <p className="text-sm font-semibold text-inkPrimary line-clamp-2 leading-snug">
              {isDone ? completedSummary || "Resume synced to your profile!" : filename ? `Analyzing ${filename}` : "Processing resume…"}
            </p>
            {!isDone && (
              <p className="text-[11px] font-mono tabular-nums text-inkSecondary">
                {UPLOAD_STEPS[Math.min(activeStep, UPLOAD_STEPS.length - 1)]} · ~{etaSec}s remaining
              </p>
            )}
          </div>
        </div>
        <span className="text-xs font-mono font-semibold tabular-nums text-[#7A5714] dark:text-gold shrink-0">
          {pct}%
        </span>
      </div>

      {/* Kinetic C6 Brushed Gold progress sweep bar */}
      <div className="relative h-2 w-full rounded-full bg-subtle overflow-hidden">
        <div
          className="h-full rounded-full bg-gold transition-all duration-500 ease-out relative overflow-hidden"
          style={{ width: `${pct}%` }}
        >
          {!isDone && (
            <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent animate-pulse" />
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
        {UPLOAD_STEPS.map((label, idx) => {
          const done = idx < activeStep || isDone;
          const current = idx === activeStep && !isDone;
          return (
            <div
              key={label}
              className={cn(
                "flex items-center gap-2 px-2 py-1 rounded-lg transition-colors",
                done ? "text-statusLive" : current ? "text-inkPrimary font-medium bg-surface/70" : "text-inkMuted"
              )}
            >
              {done ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Circle className={cn("w-3.5 h-3.5 shrink-0", current && "text-gold animate-pulse")} />
              )}
              <span className="truncate">{label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

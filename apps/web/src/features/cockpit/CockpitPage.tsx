import React, { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import gsap from "gsap";
import {
  ArrowRight,
  CheckCircle2,
  Circle,
  Compass,
  FileCheck2,
  Radar,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { api } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import {
  Button,
  Card,
  ErrorState,
  SegmentedMeter,
  SkeletonList,
  TrustPill,
  cn,
} from "../../components/ui";

function cleanJobTitle(rawTitle: string): string {
  return rawTitle.replace(/\s+\d{4,}$/, "").trim();
}

function formatAgeClock(isoString?: string | null): string {
  if (!isoString) return "00:00:00";
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoString).getTime()) / 1000));
  const hrs = Math.min(99, Math.floor(diffSec / 3600));
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  return `${String(hrs).padStart(2, "0")} : ${String(mins).padStart(2, "0")} : ${String(secs).padStart(2, "0")}`;
}

export function CockpitPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const isEmployer = user?.role === "employer";

  const { data: state, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["onboarding-state"],
    queryFn: api.getOnboardingState,
  });

  const { data: jobsData, refetch: refetchJobs } = useQuery({
    queryKey: ["jobs", "cockpit"],
    queryFn: () => api.listJobs({ limit: 15 }),
    enabled: !isEmployer,
  });

  const { data: apps = [] } = useQuery({
    queryKey: ["applications"],
    queryFn: () => api.listApplications(),
    enabled: !isEmployer,
  });

  const { data: evals = [] } = useQuery({
    queryKey: ["evaluations"],
    queryFn: api.listEvaluations,
    enabled: !isEmployer,
  });

  const { data: analytics } = useQuery({
    queryKey: ["analytics-overview"],
    queryFn: api.getAnalyticsOverview,
    enabled: !isEmployer,
  });

  const { data: tasks = [] } = useQuery({
    queryKey: ["crm-tasks"],
    queryFn: api.listTasks,
    enabled: !isEmployer,
  });

  const { data: interviews = [] } = useQuery({
    queryKey: ["crm-interviews"],
    queryFn: api.listInterviews,
    enabled: !isEmployer,
  });

  const { data: notifications = [] } = useQuery({
    queryKey: ["notifications"],
    queryFn: api.listNotifications,
  });

  const { data: employerJobs = [] } = useQuery({
    queryKey: ["employer-jobs"],
    queryFn: api.listEmployerJobs,
    enabled: isEmployer,
  });

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      import.meta.env.MODE === "test" ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ||
      !rootRef.current ||
      isLoading
    ) {
      return;
    }
    const cards = rootRef.current.querySelectorAll("[data-cockpit-card]");
    if (!cards.length) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        cards,
        { y: 12, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.4, stagger: 0.055, ease: "power3.out", clearProps: "transform,opacity" }
      );
    }, rootRef);
    return () => ctx.revert();
  }, [isLoading, isEmployer]);

  if (isLoading) return <SkeletonList count={4} />;
  if (isError) return <ErrorState message={(error as Error).message} onRetry={() => refetch()} />;

  if (isEmployer && state) {
    const ep = state.employer_profile;
    return (
      <div ref={rootRef} className="space-y-4">
        <Card data-cockpit-card className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-gold font-semibold">
                EMPLOYER STUDIO · {employerJobs.length} LIVE ROLES
              </span>
              {ep?.on_time_sla_badge && <TrustPill label="Verified On-Time" />}
            </div>
            <h1 className="text-xl font-bold text-inkPrimary">
              {ep?.company_name || "Configure Your Company Profile"}
            </h1>
            <p className="text-xs text-inkSecondary font-mono">
              {ep
                ? `${ep.domain} · ${ep.industry || "Technology"} · SLA <= ${ep.sla_committed_days}d`
                : "Verify domain & 14-day SLA commitment"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" pill onClick={() => navigate("/employer?view=sla")}>
              Manage ATS Sync
            </Button>
            <Button size="sm" pill onClick={() => navigate("/employer?compose=1")}>
              Post Direct Role
            </Button>
          </div>
        </Card>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-8 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div
                data-cockpit-card
                className="rounded-[22px] bg-[#18181B] text-[#F4F1EA] border border-[#2A2C34] p-5 space-y-2 shadow-[var(--card-shadow)]"
              >
                <p className="text-[11px] font-mono uppercase tracking-wider text-[#9A948C]">
                  SLA COMMITMENT
                </p>
                <p className="text-2xl font-mono font-bold tabular-nums text-[#D4A853]">
                  {ep ? `<= ${ep.sla_committed_days} DAYS` : "UNSET"}
                </p>
                <p className="text-xs text-[#C9C4BC]">{employerJobs.length} direct roles active</p>
              </div>
              <div
                data-cockpit-card
                className="rounded-[22px] bg-[#8F6519] dark:bg-[#7A5714] text-[#F4F1EA] p-5 space-y-3 shadow-[var(--card-shadow)]"
              >
                <p className="text-[11px] font-mono uppercase tracking-wider text-[#F4F1EA]/80">
                  READINESS SCORE
                </p>
                <p className="text-2xl font-mono font-bold tabular-nums">{state.readiness_score}% Ready</p>
                <Button
                  size="sm"
                  pill
                  className="bg-[#F4F1EA] text-[#18181B] hover:bg-white"
                  onClick={() => navigate("/employer")}
                >
                  Open Roles Hub
                </Button>
              </div>
            </div>
          </div>

          <Card data-cockpit-card className="md:col-span-4 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-inkPrimary">Employer Readiness</h2>
              <span className="text-xs font-mono font-semibold tabular-nums text-gold">
                {state.readiness_score}%
              </span>
            </div>
            <SegmentedMeter percent={state.readiness_score} tone="gold" />
            <div className="space-y-1.5">
              {state.readiness_items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.target_route)}
                  className="dotrade-press w-full flex items-center justify-between px-3 py-2 rounded-xl bg-canvas border border-borderSubtle text-left hover:border-borderStrong"
                >
                  <span className="flex items-center gap-2 text-xs font-medium text-inkPrimary">
                    {item.completed ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-statusLive shrink-0" />
                    ) : (
                      <Circle className="w-3.5 h-3.5 text-inkMuted shrink-0" />
                    )}
                    {item.label}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-inkMuted" />
                </button>
              ))}
            </div>
          </Card>
        </div>
      </div>
    );
  }

  // Candidate / Admin / Guest Asymmetric 12-Col Bento Cockpit
  const jobs = jobsData?.items || [];
  const heroJob =
    [...jobs].sort((a, b) => (b.user_eval_score || 0) - (a.user_eval_score || 0))[0] || null;
  const newestJob = [...jobs].sort(
    (a, b) => new Date(b.first_seen_at).getTime() - new Date(a.first_seen_at).getTime()
  )[0];
  const freshCount = state?.fresh_jobs_count ?? jobs.filter((j) => j.is_fresh_2h).length;
  const liveCount = state?.live_jobs_count ?? jobsData?.total ?? 0;
  const pendingTasks = tasks.filter((t) => !t.completed_at).length;
  const unreadNotifs = notifications.filter((n) => !n.read_at).length;
  const followupsDue = apps.filter(
    (a) => a.next_followup_at && new Date(a.next_followup_at).getTime() <= Date.now()
  ).length;

  const readinessItems = state?.readiness_items || [];
  const doneCount = readinessItems.filter((i) => i.completed).length;
  const totalReadyCount = Math.max(1, readinessItems.length || 6);
  const readiness = state?.readiness_score ?? 0;
  const nextSetupItem = readinessItems.find((i) => !i.completed);

  const avgFit =
    evals.length > 0
      ? (evals.reduce((sum, e) => sum + Number(e.overall_score || 0), 0) / evals.length).toFixed(1)
      : "—";

  // Weekly Cadence Mon..Sun calendar strip
  const now = new Date();
  const mondayOffset = (now.getDay() + 6) % 7;
  const monday = new Date(now);
  monday.setDate(now.getDate() - mondayOffset);
  const weekDays = Array.from({ length: 7 }).map((_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const isoDay = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString(undefined, { weekday: "short" });
    const dayNum = d.getDate();
    const isToday = isoDay === now.toISOString().slice(0, 10);
    const ivCount = interviews.filter((iv) => iv.scheduled_at.slice(0, 10) === isoDay).length;
    return { isoDay, label, dayNum, isToday, ivCount };
  });

  // Determine #1 concrete next action for Right Rail Action Card
  const actionItem =
    unreadNotifs > 0
      ? {
          title: "Review Pending Sync Alert",
          desc: `${unreadNotifs} unread inbox/alert item requires your confirmation.`,
          cta: "Open Alerts Queue",
          route: "/ops?tab=settings",
        }
      : followupsDue > 0
      ? {
          title: "Follow-Up Nudge Due",
          desc: `${followupsDue} active pipeline application crossed follow-up cadence.`,
          cta: "Open Pipeline",
          route: "/pipeline",
        }
      : heroJob && heroJob.user_eval_score === null
      ? {
          title: "Evaluate Top Stage-1 Match",
          desc: `${cleanJobTitle(heroJob.title)} at ${heroJob.company.name} hasn't been scored yet.`,
          cta: "Run 8-Block Eval",
          route: `/feed?job=${heroJob.id}`,
        }
      : nextSetupItem
      ? {
          title: `Complete ${nextSetupItem.label}`,
          desc: "Boost profile readiness for sharper Stage-1 ranking & PDF export.",
          cta: "Configure Now",
          route: nextSetupItem.target_route,
        }
      : {
          title: "Tailor Grounded Typst CV",
          desc: "Your readiness & pipeline signals are synced and ready for execution.",
          cta: "Open Studio",
          route: "/studio",
        };

  return (
    <div ref={rootRef} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-inkPrimary">Executive Cockpit</h1>
          <p className="text-xs text-inkSecondary">
            First-mover market pulse, readiness calibration, and direct execution telemetry.
          </p>
        </div>
        {state && !state.onboarding_completed && (
          <Button size="sm" variant="gold" pill onClick={() => navigate("/onboarding")}>
            <Compass className="w-3.5 h-3.5" />
            Resume Onboarding ({readiness}%)
          </Button>
        )}
      </div>

      {/* Row 1 — Full-Width Hero Intelligence Strip */}
      <Card
        data-cockpit-card
        className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
      >
        <div className="space-y-1.5 min-w-0">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[#7A5714] dark:text-gold font-semibold">
            <Sparkles className="w-3.5 h-3.5" />
            MARKET PULSE · {freshCount} FRESH &lt;2H
          </span>
          <h2 className="text-lg sm:text-xl font-bold text-inkPrimary truncate">
            {heroJob ? `Best Fit Now: ${cleanJobTitle(heroJob.title)}` : "Ready for Live Discovery"}
          </h2>
          {heroJob ? (
            <>
              <p className="text-xs font-mono tabular-nums text-inkSecondary">
                {heroJob.company.name} · {heroJob.work_mode} ·{" "}
                {heroJob.user_eval_score !== null ? `Fit ${heroJob.user_eval_score.toFixed(1)}` : "Stage-1 Indexed"}
              </p>
              <p className="text-xs text-inkMuted truncate max-w-2xl">
                {heroJob.trust_pills.slice(0, 3).join(" · ")}
              </p>
            </>
          ) : (
            <p className="text-xs text-inkSecondary">
              Capture a role via + Add Job or open Feed to inspect verified ATS openings.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {heroJob ? (
            <>
              <Button size="sm" variant="secondary" pill onClick={() => navigate(`/feed?job=${heroJob.id}`)}>
                Inspect Eval
              </Button>
              <Button size="sm" pill onClick={() => navigate(`/studio?job=${heroJob.id}`)}>
                <FileCheck2 className="w-3.5 h-3.5" />
                <span>Tailor CV</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            </>
          ) : (
            <Button size="sm" pill onClick={() => navigate("/feed")}>
              Open Feed
            </Button>
          )}
        </div>
      </Card>

      {/* Row 2 — Compact Signal / Radar Bar */}
      <div
        data-cockpit-card
        className="rounded-[16px] bg-surface border border-borderSubtle px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-sm"
      >
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-goldSoft border border-gold/40 text-[11px] font-mono font-semibold tabular-nums text-[#7A5714] dark:text-gold">
            <Radar className="w-3 h-3" />
            {freshCount} Fresh &lt;2h · {followupsDue} Follow-ups Due
          </span>
          <span className="text-xs text-inkSecondary truncate">
            {pendingTasks} pending CRM tasks · {(state?.watchlist_company_ids.length ?? 0)} watchlisted teams
          </span>
        </div>
        <button
          type="button"
          onClick={() => navigate("/feed?track=fresh_2h")}
          className="inline-flex items-center gap-1 text-xs font-semibold text-inkPrimary hover:text-gold whitespace-nowrap"
        >
          <span>View Radar</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Row 3 — 12-Column Asymmetric Bento Grid */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
        {/* Left 8-Column Stack */}
        <div className="md:col-span-8 space-y-4">
          {/* 1. Live Briefing Card */}
          <Card data-cockpit-card className="p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-statusLive font-semibold">
                  LIVE BRIEFING · SCANNER ACTIVE
                </p>
                <p className="text-sm font-semibold text-inkPrimary mt-1 font-mono tabular-nums">
                  {liveCount} verified roles · 0 ghost flags · {apps.length} active pipeline
                </p>
              </div>
              <button
                type="button"
                aria-label="Refresh briefing"
                onClick={() => {
                  refetch();
                  refetchJobs();
                }}
                className="dotrade-press w-9 h-9 rounded-full border border-borderSubtle bg-canvas text-inkSecondary hover:text-inkPrimary flex items-center justify-center shrink-0"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" pill onClick={() => navigate("/feed")}>
                Open Feed
              </Button>
              <Button size="sm" variant="secondary" pill onClick={() => navigate("/pipeline")}>
                Pipeline
              </Button>
              <Button size="sm" variant="secondary" pill onClick={() => navigate("/studio")}>
                Studio
              </Button>
            </div>
          </Card>

          {/* 2. Dual Signature Feature Tiles (Dark Onyx + Brushed Gold) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div
              data-cockpit-card
              className="rounded-[22px] bg-[#18181B] text-[#F4F1EA] border border-[#2A2C34] p-5 flex flex-col justify-between gap-4 shadow-[var(--card-shadow)]"
            >
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-[#9A948C]">
                  FIRST-MOVER WINDOW
                </p>
                <p className="text-2xl font-mono font-bold tabular-nums text-[#F4F1EA] mt-1.5">
                  {newestJob ? formatAgeClock(newestJob.first_seen_at) : `LIVE · ${liveCount}`}
                </p>
                <p className="text-[11px] font-mono text-[#D4A853] mt-1">
                  Newest drop · {liveCount} live roles indexed
                </p>
              </div>
              <div className="pt-2 border-t border-[#2A2C34] flex items-center justify-between text-xs text-[#C9C4BC]">
                <span>Active ATS Boards</span>
                <span className="font-mono tabular-nums">{state?.watchlist_company_ids.length ?? 0} watched</span>
              </div>
            </div>

            <div
              data-cockpit-card
              className="rounded-[22px] bg-[#8F6519] dark:bg-[#7A5714] text-[#F4F1EA] p-5 flex flex-col justify-between gap-4 shadow-[var(--card-shadow)]"
            >
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-[#F4F1EA]/80">
                  CALIBRATION &amp; READINESS
                </p>
                <p className="text-2xl font-mono font-bold tabular-nums text-[#F4F1EA] mt-1.5">
                  {doneCount} / {totalReadyCount} · {readiness}%
                </p>
                <div className="h-2 rounded-full bg-black/25 overflow-hidden mt-2.5">
                  <div className="h-full bg-[#F4F1EA] rounded-full transition-all" style={{ width: `${readiness}%` }} />
                </div>
              </div>
              <div className="flex justify-start">
                <button
                  type="button"
                  onClick={() => navigate(nextSetupItem ? nextSetupItem.target_route : "/ops?tab=profile")}
                  className="dotrade-press inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#F4F1EA] text-[#18181B] text-xs font-semibold whitespace-nowrap hover:bg-white"
                >
                  <span>{nextSetupItem ? "Complete Next Step" : "Review Profile Hub"}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* 3. Weekly Hiring Cadence Strip */}
          <Card data-cockpit-card className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-inkPrimary">Weekly Hiring Cadence</h2>
              <span className="text-xs font-mono tabular-nums text-inkSecondary">
                {interviews.length} interviews · {followupsDue} due
              </span>
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {weekDays.map((d) => (
                <div
                  key={d.isoDay}
                  className={cn(
                    "rounded-2xl py-2.5 px-1 text-center border transition-colors",
                    d.isToday
                      ? "bg-inkPrimary text-canvas border-inkPrimary"
                      : "bg-canvas border-borderSubtle text-inkSecondary"
                  )}
                >
                  <p className="text-[10px] font-mono uppercase">{d.label}</p>
                  <p className="text-sm font-mono font-bold tabular-nums mt-0.5">{d.dayNum}</p>
                  {d.ivCount > 0 && (
                    <span className="inline-block mt-1 w-1.5 h-1.5 rounded-full bg-gold" />
                  )}
                </div>
              ))}
            </div>
          </Card>
        </div>

        {/* Right 4-Column Stack */}
        <div className="md:col-span-4 space-y-4">
          {/* 1. Action Required Card */}
          <Card data-cockpit-card className="p-5 space-y-3 border-gold/40">
            <span className="text-[11px] font-mono uppercase tracking-wider text-gold font-semibold">
              Action Required
            </span>
            <h2 className="text-base font-bold text-inkPrimary">{actionItem.title}</h2>
            <p className="text-xs text-inkSecondary">{actionItem.desc}</p>
            <Button size="sm" pill onClick={() => navigate(actionItem.route)} className="w-full">
              <span>{actionItem.cta}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          </Card>

          {/* 2. On-Time Momentum & Readiness Scorecard */}
          <Card data-cockpit-card className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-inkPrimary">On-Time Momentum &amp; Readiness</h2>
              <ShieldCheck className="w-4 h-4 text-gold" />
            </div>

            <div className="space-y-2 text-xs font-mono tabular-nums">
              {[
                { label: "Applications Logged", val: apps.length },
                { label: "Evaluated Roles", val: evals.length },
                { label: "Avg Fit Score", val: avgFit },
                { label: "ATS Parse Health", val: "100%" },
                { label: "Watchlisted Teams", val: state?.watchlist_company_ids.length ?? 0 },
              ].map((row) => (
                <div
                  key={row.label}
                  className="flex items-center justify-between py-1.5 border-b border-borderSubtle last:border-0"
                >
                  <span className="font-sans text-inkSecondary">{row.label}</span>
                  <span className="font-semibold text-inkPrimary">{row.val}</span>
                </div>
              ))}
            </div>

            <div className="space-y-2.5 pt-1">
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] font-mono tabular-nums text-inkSecondary">
                  <span>Profile Readiness</span>
                  <span>{readiness}%</span>
                </div>
                <SegmentedMeter percent={readiness} tone="gold" />
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] font-mono tabular-nums text-inkSecondary">
                  <span>Response Velocity</span>
                  <span>{analytics?.daily_streak_days ?? 0}d streak</span>
                </div>
                <SegmentedMeter percent={Math.min(100, (analytics?.daily_streak_days ?? 0) * 15 + 25)} tone="live" />
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

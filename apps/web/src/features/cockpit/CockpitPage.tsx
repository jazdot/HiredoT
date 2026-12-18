import React, { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import gsap from "gsap";
import {
  ArrowRight,
  Briefcase,
  CheckCircle2,
  Circle,
  Compass,
  ExternalLink,
  ShieldCheck,
  Sparkles,
  Zap,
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

export function CockpitPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const isEmployer = user?.role === "employer";

  const { data: state, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["onboarding-state"],
    queryFn: api.getOnboardingState,
  });

  const { data: jobsData } = useQuery({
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
        { y: 0, opacity: 1, duration: 0.4, stagger: 0.06, ease: "power3.out", clearProps: "transform,opacity" }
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
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold text-inkPrimary">Employer Cockpit</h1>
            <p className="text-xs text-inkSecondary">
              Direct candidate pipeline, ATS verification, and On-Time SLA posture.
            </p>
          </div>
          {!state.onboarding_completed && (
            <Button size="sm" variant="gold" pill onClick={() => navigate("/onboarding")}>
              Complete Employer Setup ({state.readiness_score}%)
            </Button>
          )}
        </div>

        {/* Hero Hiring Card */}
        <Card data-cockpit-card className="p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-mono uppercase tracking-wider text-inkMuted">
                  Employer Organization
                </span>
                {ep?.on_time_sla_badge && <TrustPill label="Verified On-Time" />}
              </div>
              <h2 className="text-lg sm:text-xl font-bold text-inkPrimary">
                {ep?.company_name || "Configure Your Company Profile"}
              </h2>
              <p className="text-xs text-inkSecondary font-mono">
                {ep ? `${ep.domain} · ${ep.industry || "Technology"} · SLA <= ${ep.sla_committed_days}d` : "Verify domain & 14-day SLA commitment"}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" pill onClick={() => navigate("/employer?compose=1")}>
                Post Direct Role
              </Button>
              <Button size="sm" variant="secondary" pill onClick={() => navigate("/employer?view=sla")}>
                Manage ATS Sync
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-borderSubtle">
            {[
              { label: "Direct Roles", val: employerJobs.length },
              { label: "SLA Window", val: ep ? `${ep.sla_committed_days}d` : "—" },
              { label: "Setup Score", val: `${state.readiness_score}%` },
              { label: "Alerts", val: notifications.filter((n) => !n.read_at).length },
            ].map((m) => (
              <div key={m.label} className="p-3 rounded-2xl bg-canvas border border-borderSubtle">
                <p className="text-[11px] font-mono uppercase tracking-wider text-inkMuted">{m.label}</p>
                <p className="text-lg font-mono font-bold tabular-nums text-inkPrimary mt-0.5">{m.val}</p>
              </div>
            ))}
          </div>
        </Card>

        {/* Readiness Scorecard */}
        <Card data-cockpit-card className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-inkPrimary">Employer Readiness Scorecard</h3>
            <span className="text-xs font-mono font-semibold tabular-nums text-gold">
              {state.readiness_score}% Ready
            </span>
          </div>
          <SegmentedMeter percent={state.readiness_score} tone="gold" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            {state.readiness_items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.target_route)}
                className="dotrade-press flex items-center justify-between px-3 py-2 rounded-xl bg-canvas border border-borderSubtle text-left hover:border-borderStrong"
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
    );
  }

  // Candidate / Admin / Guest Cockpit
  const jobs = jobsData?.items || [];
  const heroJob =
    [...jobs].sort((a, b) => (b.user_eval_score || 0) - (a.user_eval_score || 0))[0] || null;
  const freshCount = state?.fresh_jobs_count ?? jobs.filter((j) => j.is_fresh_2h).length;
  const liveCount = state?.live_jobs_count ?? jobsData?.total ?? 0;
  const pendingTasks = tasks.filter((t) => !t.completed_at).length;
  const unreadNotifs = notifications.filter((n) => !n.read_at).length;
  const followupsDue = apps.filter(
    (a) => a.next_followup_at && new Date(a.next_followup_at).getTime() <= Date.now()
  ).length;
  const readiness = state?.readiness_score ?? 0;

  return (
    <div ref={rootRef} className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-inkPrimary">Executive Cockpit</h1>
          <p className="text-xs text-inkSecondary">
            Daily first-mover signals, highest-fit opportunity, and profile calibration momentum.
          </p>
        </div>
        {state && !state.onboarding_completed && (
          <Button size="sm" variant="gold" pill onClick={() => navigate("/onboarding")}>
            <Compass className="w-3.5 h-3.5" />
            Finish Setup ({readiness}%)
          </Button>
        )}
      </div>

      {/* Card 1 — Hero Match Card */}
      <Card data-cockpit-card className="p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-[#7A5714] dark:text-gold font-semibold">
            <Sparkles className="w-3.5 h-3.5" /> Top Hero Match
          </span>
          <button
            type="button"
            onClick={() => navigate("/feed")}
            className="text-xs font-medium text-inkSecondary hover:text-inkPrimary inline-flex items-center gap-1"
          >
            All Live Roles <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {heroJob ? (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg sm:text-xl font-bold text-inkPrimary">{heroJob.title}</h2>
                {heroJob.user_eval_score !== null && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold tabular-nums bg-goldSoft text-[#7A5714] dark:text-gold border border-gold/40">
                    Fit {heroJob.user_eval_score.toFixed(1)}
                  </span>
                )}
              </div>
              <p className="text-xs text-inkSecondary">
                <strong className="text-inkPrimary">{heroJob.company.name}</strong> ·{" "}
                {heroJob.location_raw || heroJob.location_country || "Location Flexible"} ·{" "}
                <span className="capitalize">{heroJob.work_mode}</span>
                {(heroJob.salary_min || heroJob.salary_max) && (
                  <span className="font-mono tabular-nums">
                    {" "}
                    · {heroJob.salary_currency || "USD"} {heroJob.salary_min || "?"}–{heroJob.salary_max || "?"}
                  </span>
                )}
              </p>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {heroJob.trust_pills.slice(0, 4).map((p) => (
                  <TrustPill key={p} label={p} />
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button size="sm" pill onClick={() => navigate(`/feed?job=${heroJob.id}`)}>
                <Sparkles className="w-3.5 h-3.5" />
                Run 8-Block Eval
              </Button>
              <a
                href={heroJob.direct_apply_url}
                target="_blank"
                rel="noreferrer"
                className="dotrade-press inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-full border border-borderStrong bg-surface text-inkPrimary hover:bg-subtle"
              >
                Apply Direct <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-2">
            <div>
              <p className="text-sm font-semibold text-inkPrimary">No live roles matched yet</p>
              <p className="text-xs text-inkSecondary">
                Trigger a watchlist scan or paste a job URL via + Add Job in the top bar.
              </p>
            </div>
            <Button size="sm" pill onClick={() => navigate("/feed")}>
              Open Live Feed
            </Button>
          </div>
        )}
      </Card>

      {/* Card 2 — Signal & Radar Telemetry Strip */}
      <div data-cockpit-card className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            label: "Live Indexed",
            val: liveCount,
            sub: "Verified boards",
            icon: Briefcase,
            route: "/feed",
          },
          {
            label: "Fresh <2h",
            val: freshCount,
            sub: "First-mover window",
            icon: Zap,
            route: "/feed?track=fresh_2h",
            highlight: true,
          },
          {
            label: "Pipeline Active",
            val: apps.length,
            sub: "Tracked roles",
            icon: Compass,
            route: "/pipeline",
          },
          {
            label: "8-Block Evals",
            val: evals.length,
            sub: "Calibrated reports",
            icon: ShieldCheck,
            route: "/feed?track=strong_fit",
          },
        ].map((tile) => {
          const Icon = tile.icon;
          return (
            <button
              key={tile.label}
              type="button"
              onClick={() => navigate(tile.route)}
              className="dotrade-card dotrade-press p-4 text-left hover:border-borderStrong flex flex-col justify-between gap-2"
            >
              <div className="flex items-center justify-between w-full">
                <span className="text-[11px] font-mono uppercase tracking-wider text-inkMuted">
                  {tile.label}
                </span>
                <Icon className={cn("w-4 h-4", tile.highlight ? "text-gold" : "text-inkSecondary")} />
              </div>
              <div>
                <p
                  className={cn(
                    "text-2xl font-mono font-bold tabular-nums",
                    tile.highlight ? "text-gold" : "text-inkPrimary"
                  )}
                >
                  {tile.val}
                </p>
                <p className="text-[11px] text-inkSecondary mt-0.5">{tile.sub}</p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Cards 3 & 4 — Daily Briefing + On-Time Momentum & Readiness */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card data-cockpit-card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-inkPrimary">Daily Executive Briefing</h2>
            <Button size="sm" variant="secondary" pill onClick={() => navigate("/ops")}>
              Open Ops
            </Button>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between p-3 rounded-2xl bg-canvas border border-borderSubtle">
              <div>
                <p className="text-xs font-semibold text-inkPrimary">Follow-Ups &amp; Silence Radar</p>
                <p className="text-[11px] text-inkSecondary">Applications awaiting nudge or update</p>
              </div>
              <span className="text-sm font-mono font-bold tabular-nums text-inkPrimary">
                {followupsDue} due
              </span>
            </div>
            <div className="flex items-center justify-between p-3 rounded-2xl bg-canvas border border-borderSubtle">
              <div>
                <p className="text-xs font-semibold text-inkPrimary">Pending CRM Tasks</p>
                <p className="text-[11px] text-inkSecondary">Outreach drafts &amp; prep action items</p>
              </div>
              <span className="text-sm font-mono font-bold tabular-nums text-inkPrimary">
                {pendingTasks}
              </span>
            </div>
            <div className="flex items-center justify-between p-3 rounded-2xl bg-canvas border border-borderSubtle">
              <div>
                <p className="text-xs font-semibold text-inkPrimary">Sync &amp; Watchlist Alerts</p>
                <p className="text-[11px] text-inkSecondary">
                  {(state?.watchlist_company_ids.length ?? 0)} watchlisted companies monitored
                </p>
              </div>
              <span className="text-sm font-mono font-bold tabular-nums text-gold">
                {unreadNotifs} unread
              </span>
            </div>
          </div>
        </Card>

        <Card data-cockpit-card className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-inkPrimary">On-Time Momentum &amp; Readiness</h2>
              <p className="text-[11px] text-inkSecondary font-mono tabular-nums">
                Active streak: {analytics?.daily_streak_days ?? 0}d · Readiness {readiness}%
              </p>
            </div>
            <Button size="sm" variant="secondary" pill onClick={() => navigate("/ops?tab=profile")}>
              Edit Hub
            </Button>
          </div>

          <SegmentedMeter percent={readiness} tone={readiness >= 80 ? "live" : "gold"} />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(state?.readiness_items || []).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.target_route)}
                className="dotrade-press flex items-center justify-between px-3 py-2 rounded-xl bg-canvas border border-borderSubtle text-left hover:border-borderStrong"
              >
                <span className="flex items-center gap-2 text-xs font-medium text-inkPrimary truncate">
                  {item.completed ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-statusLive shrink-0" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 text-inkMuted shrink-0" />
                  )}
                  <span className="truncate">{item.label}</span>
                </span>
                <ArrowRight className="w-3 h-3 text-inkMuted shrink-0" />
              </button>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

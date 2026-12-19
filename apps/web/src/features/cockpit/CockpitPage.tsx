import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import gsap from "gsap";
import {
  ArrowRight,
  CheckCircle2,
  Circle,
  FileCheck2,
  Sparkles,
} from "lucide-react";
import { api } from "../../api/client";
import type { CanonicalJobDTO } from "../../api/types";
import { HiredoTLogo } from "../../components/HiredoTLogo";
import { JobCard } from "../../components/JobCard";
import {
  Button,
  Card,
  ErrorState,
  SegmentedMeter,
  SkeletonList,
  TrustPill,
} from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { cleanDisplayName } from "../../lib/format";
import { EvaluationDrawer } from "../evaluation/EvaluationDrawer";

export function CockpitPage() {
  const { workspaceRole } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [selectedJob, setSelectedJob] = useState<CanonicalJobDTO | null>(null);
  const isEmployer = workspaceRole === "employer";

  const { data: state, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["onboarding-state"],
    queryFn: api.getOnboardingState,
  });

  const { data: jobsData } = useQuery({
    queryKey: ["jobs", "cockpit"],
    queryFn: () => api.listJobs({ sort: "best_match", limit: 10 }),
    enabled: !isEmployer,
  });

  const { data: employerJobs = [] } = useQuery({
    queryKey: ["employer-jobs"],
    queryFn: api.listEmployerJobs,
    enabled: isEmployer,
  });

  const { data: discoverStatus } = useQuery({
    queryKey: ["discover-status"],
    queryFn: api.getDiscoverStatus,
    enabled: !isEmployer,
    refetchInterval: (q) => {
      const st = q.state.data?.status;
      return st === "queued" || st === "running" ? 2500 : false;
    },
  });

  const toggleSaveMut = useMutation({
    mutationFn: (job: CanonicalJobDTO) =>
      api.createApplication({ canonical_job_id: job.id, stage: "saved", source_channel: "home" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["applications"] });
      qc.invalidateQueries({ queryKey: ["onboarding-state"] });
    },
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
        { y: 0, opacity: 1, duration: 0.38, stagger: 0.05, ease: "power3.out", clearProps: "transform,opacity" }
      );
    }, rootRef);
    return () => ctx.revert();
  }, [isLoading, isEmployer]);

  if (isLoading) return <SkeletonList count={3} />;
  if (isError) return <ErrorState message={(error as Error).message} onRetry={() => refetch()} />;

  // Employer Home (clean, role-segregated)
  if (isEmployer && state) {
    const ep = state.employer_profile;
    return (
      <div ref={rootRef} className="space-y-6">
        <Card data-cockpit-card className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-mono uppercase tracking-wider text-gold font-semibold">
                {employerJobs.length} Open Role{employerJobs.length === 1 ? "" : "s"}
              </span>
              {ep?.on_time_sla_badge && <TrustPill label="Fast Responder" />}
            </div>
            <h1 className="text-xl font-bold text-inkPrimary">
              {ep?.company_name || "Set up your company"}
            </h1>
            <p className="text-sm text-inkSecondary">
              {ep
                ? `${ep.domain} · ${ep.industry || "Hiring"} · Reply within ${ep.sla_committed_days} days`
                : "Verify your domain and response commitment"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" pill onClick={() => navigate("/employer/company")}>
              Company Profile
            </Button>
            <Button pill onClick={() => navigate("/employer/roles")}>
              Roles
              <ArrowRight className="w-4 h-4" />
            </Button>
          </div>
        </Card>

        <Card data-cockpit-card className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-inkPrimary">Setup Readiness</h2>
            <span className="text-xs font-mono font-semibold tabular-nums text-gold">
              {state.readiness_score}%
            </span>
          </div>
          <SegmentedMeter percent={state.readiness_score} tone="gold" />
          <div className="space-y-2">
            {state.readiness_items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.target_route)}
                className="dotrade-press w-full min-h-[48px] flex items-center justify-between px-4 py-2 rounded-2xl bg-canvas border border-borderSubtle text-left hover:border-borderStrong"
              >
                <span className="flex items-center gap-2 text-sm font-medium text-inkPrimary">
                  {item.completed ? (
                    <CheckCircle2 className="w-4 h-4 text-statusLive shrink-0" />
                  ) : (
                    <Circle className="w-4 h-4 text-inkMuted shrink-0" />
                  )}
                  {item.label}
                </span>
                <ArrowRight className="w-4 h-4 text-inkMuted" />
              </button>
            ))}
          </div>
        </Card>
      </div>
    );
  }

  // Candidate / Admin Home — Calm 3-Section Layout (Miller's Law, 8/16/24 spacing)
  const jobs = jobsData?.items || [];
  const heroJob = jobs[0] || null;
  const topThreeJobs = jobs.slice(0, 3);
  const matchesCount = jobsData?.total ?? state?.live_jobs_count ?? 0;
  const activeAppsCount = state?.active_applications_count ?? 0;
  const upcomingInterviews = state?.upcoming_interviews_count ?? 0;
  const readinessItems = state?.readiness_items || [];
  const doneCount = readinessItems.filter((i) => i.completed).length;
  const totalCount = Math.max(1, readinessItems.length || 6);
  const nextItem = readinessItems.find((i) => !i.completed);
  const isDiscoverRunning =
    discoverStatus?.status === "queued" || discoverStatus?.status === "running";

  return (
    <div ref={rootRef} className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold text-inkPrimary">Home</h1>
      </div>

      {/* Section 1 — Top Match Hero Card (p-6, 48px primary CTAs) */}
      <Card data-cockpit-card className="p-6 space-y-4">
        {isDiscoverRunning && !heroJob ? (
          <div className="flex items-center gap-4 py-2">
            <HiredoTLogo variant="mark" animation="loading" className="h-9 w-9 shrink-0" />
            <div className="space-y-1">
              <p className="text-base font-bold text-inkPrimary">Finding matches for your profile…</p>
              <p className="text-sm text-inkSecondary">
                {discoverStatus?.stage || "Scanning live job boards"}
              </p>
            </div>
          </div>
        ) : heroJob ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {typeof heroJob.match_pct === "number" && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-goldSoft border border-gold/40 text-xs font-mono font-semibold tabular-nums text-[#7A5714] dark:text-gold">
                  <Sparkles className="w-3.5 h-3.5" />
                  {Math.round(heroJob.match_pct)}% Match
                </span>
              )}
              {isDiscoverRunning && (
                <span className="inline-flex items-center gap-1.5 text-xs text-inkSecondary">
                  <HiredoTLogo variant="mark" animation="loading" className="h-4 w-4" />
                  Updating matches…
                </span>
              )}
            </div>

            <div className="space-y-1">
              <h2 className="text-xl font-bold text-inkPrimary leading-snug">
                {cleanDisplayName(heroJob.title)}
              </h2>
              <p className="text-sm text-inkSecondary">
                {cleanDisplayName(heroJob.company.name)} · {heroJob.location_raw || heroJob.work_mode}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <Button variant="secondary" pill onClick={() => setSelectedJob(heroJob)} className="sm:w-auto">
                Check Fit
              </Button>
              <Button pill onClick={() => navigate(`/studio?job=${heroJob.id}`)} className="sm:w-auto">
                <FileCheck2 className="w-4 h-4" />
                Tailor Resume
              </Button>
            </div>
          </>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-inkPrimary">Ready to find your next role</h2>
              <p className="text-sm text-inkSecondary">
                Search live roles in Jobs or complete your profile for personalized rankings.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <Button pill onClick={() => navigate("/feed")}>
                Jobs
                <ArrowRight className="w-4 h-4" />
              </Button>
              <Button variant="secondary" pill onClick={() => navigate("/onboarding")}>
                Set up profile
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Section 2 — 3-Metric At-a-Glance Strip (Strictly User-Scoped, Zero Fake Numbers) */}
      <div data-cockpit-card className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => navigate("/feed")}
          className="dotrade-card dotrade-press p-4 text-center hover:border-borderStrong"
        >
          <p className="text-2xl font-mono font-bold tabular-nums text-inkPrimary">{matchesCount}</p>
          <p className="text-xs text-inkSecondary mt-1">Matches</p>
        </button>
        <button
          type="button"
          onClick={() => navigate("/pipeline")}
          className="dotrade-card dotrade-press p-4 text-center hover:border-borderStrong"
        >
          <p className="text-2xl font-mono font-bold tabular-nums text-inkPrimary">{activeAppsCount}</p>
          <p className="text-xs text-inkSecondary mt-1">Active</p>
        </button>
        <button
          type="button"
          onClick={() => navigate("/crm")}
          className="dotrade-card dotrade-press p-4 text-center hover:border-borderStrong"
        >
          <p className="text-2xl font-mono font-bold tabular-nums text-inkPrimary">{upcomingInterviews}</p>
          <p className="text-xs text-inkSecondary mt-1">Interviews</p>
        </button>
      </div>

      {/* Section 3 — Compact Readiness Nudge (if incomplete) + Top 3 Matches */}
      <div data-cockpit-card className="space-y-4">
        {nextItem && (
          <button
            type="button"
            onClick={() => navigate(nextItem.target_route)}
            className="dotrade-press w-full min-h-[48px] px-4 py-3 rounded-2xl bg-surface border border-borderSubtle flex items-center justify-between gap-2 text-left hover:border-gold/50"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="px-2.5 py-0.5 rounded-full bg-goldSoft text-[#7A5714] dark:text-gold text-xs font-mono font-semibold tabular-nums shrink-0">
                Profile {doneCount}/{totalCount}
              </span>
              <span className="text-sm text-inkPrimary truncate">Add {nextItem.label.toLowerCase()}</span>
            </div>
            <ArrowRight className="w-4 h-4 text-inkMuted shrink-0" />
          </button>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-inkPrimary">Top Matches</h2>
            <button
              type="button"
              onClick={() => navigate("/feed")}
              className="inline-flex items-center gap-1 text-sm font-medium text-inkPrimary hover:text-gold whitespace-nowrap"
            >
              See all jobs
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
          {topThreeJobs.length > 0 ? (
            <div className="space-y-2">
              {topThreeJobs.map((job) => (
                <JobCard
                  key={job.id}
                  job={job}
                  onOpen={setSelectedJob}
                  onToggleSave={(j) => {
                    if (!j.user_application_stage) toggleSaveMut.mutate(j);
                  }}
                />
              ))}
            </div>
          ) : (
            <Card className="p-4 text-sm text-inkSecondary">
              Matches will appear here as soon as live search finishes.
            </Card>
          )}
        </div>
      </div>

      <EvaluationDrawer job={selectedJob} onClose={() => setSelectedJob(null)} />
    </div>
  );
}

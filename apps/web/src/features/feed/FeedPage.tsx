import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { JitSetupBanner } from "../../components/JitSetupBanner";
import { BookmarkPlus, ExternalLink, RefreshCw, Search, Sparkles, Trash2 } from "lucide-react";
import { api } from "../../api/client";
import type { CanonicalJobDTO } from "../../api/types";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  OptimisticIndicator,
  PillTrack,
  SkeletonList,
  TrustPill,
} from "../../components/ui";
import { EvaluationDrawer } from "../evaluation/EvaluationDrawer";

export function FeedPage() {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const trackParam = searchParams.get("track") || "";
  const jobParam = searchParams.get("job") || "";

  const [q, setQ] = useState("");
  const [fresh2h, setFresh2h] = useState(trackParam === "fresh_2h");
  const [workMode, setWorkMode] = useState("");
  const [atsDirectOnly, setAtsDirectOnly] = useState(trackParam === "ats_direct");
  const [watchlistOnly, setWatchlistOnly] = useState(trackParam === "watchlist");
  const [strongFitOnly, setStrongFitOnly] = useState(trackParam === "strong_fit");
  const [selectedJob, setSelectedJob] = useState<CanonicalJobDTO | null>(null);
  const [saveSearchName, setSaveSearchName] = useState("");

  useEffect(() => {
    setFresh2h(trackParam === "fresh_2h");
    setAtsDirectOnly(trackParam === "ats_direct");
    setWatchlistOnly(trackParam === "watchlist");
    setStrongFitOnly(trackParam === "strong_fit");
  }, [trackParam]);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ["jobs", { q, fresh2h, workMode, atsDirectOnly, watchlistOnly, strongFitOnly }],
    queryFn: () =>
      api.listJobs({
        q: q || undefined,
        fresh_2h: fresh2h,
        work_mode: workMode || undefined,
        ats_direct_only: atsDirectOnly,
        watchlist_only: watchlistOnly,
        strong_fit_only: strongFitOnly,
        limit: 30,
      }),
  });

  useEffect(() => {
    if (!jobParam) return;
    const match = data?.items?.find((j) => j.id === jobParam);
    if (match) {
      setSelectedJob(match);
    } else if (!selectedJob || selectedJob.id !== jobParam) {
      api.getJob(jobParam).then(setSelectedJob).catch(() => {});
    }
  }, [jobParam, data?.items]);

  const { data: savedSearches = [] } = useQuery({
    queryKey: ["saved-searches"],
    queryFn: api.listSavedSearches,
  });

  const savePipelineMut = useMutation({
    mutationFn: (jobId: string) =>
      api.createApplication({ canonical_job_id: jobId, stage: "saved", source_channel: "feed" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["applications"] });
    },
  });

  const livenessMut = useMutation({
    mutationFn: (jobId: string) => api.checkLiveness(jobId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["jobs"] }),
  });

  const createSearchMut = useMutation({
    mutationFn: () =>
      api.createSavedSearch({
        name: saveSearchName.trim() || q || "Custom Alert",
        filters_json: { q, work_mode: workMode || undefined },
        alert_enabled: true,
      }),
    onSuccess: () => {
      setSaveSearchName("");
      qc.invalidateQueries({ queryKey: ["saved-searches"] });
    },
  });

  const deleteSearchMut = useMutation({
    mutationFn: (id: string) => api.deleteSavedSearch(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["saved-searches"] }),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h1 className="text-xl font-bold text-inkPrimary">Feed</h1>
          <span className="px-2 py-0.5 rounded-full bg-subtle font-mono tabular-nums text-xs text-inkSecondary">
            {data?.total ?? 0}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PillTrack
            size="sm"
            value={trackParam || "all"}
            onChange={(next) => {
              const sp = new URLSearchParams(searchParams);
              if (next === "all") sp.delete("track");
              else sp.set("track", next);
              setSearchParams(sp);
            }}
            items={[
              { id: "all", label: "All" },
              { id: "fresh_2h", label: "Fresh <2h" },
              { id: "ats_direct", label: "Direct ATS" },
              { id: "watchlist", label: "Watchlist" },
              { id: "strong_fit", label: "4.0+ Fit" },
            ]}
          />
          <OptimisticIndicator active={isFetching && !isLoading} label="Syncing..." />
        </div>
      </div>

      <JitSetupBanner moduleId="feed_comp" />

      {/* Filter Bar */}
      <Card className="p-3 sm:p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-inkMuted absolute left-3 top-2.5" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search title, stack, or company..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md text-inkPrimary focus:outline-none focus:ring-2 focus:ring-gold/50"
            />
          </div>

          <select
            value={workMode}
            onChange={(e) => setWorkMode(e.target.value)}
            aria-label="Work mode filter"
            className="px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
          >
            <option value="">All Work Modes</option>
            <option value="remote">Remote</option>
            <option value="hybrid">Hybrid</option>
            <option value="onsite">Onsite</option>
          </select>
        </div>

        {/* Saved Search Quick Bar */}
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-borderSubtle">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-inkSecondary">
            Saved Alerts:
          </span>
          {savedSearches.map((s) => (
            <span
              key={s.id}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-subtle text-xs text-inkPrimary"
            >
              <button
                type="button"
                onClick={() => setQ(String(s.filters_json?.q || ""))}
                className="hover:underline"
              >
                {s.name}
              </button>
              <button
                type="button"
                onClick={() => deleteSearchMut.mutate(s.id)}
                aria-label={`Delete ${s.name}`}
                className="text-inkSecondary hover:text-statusDanger"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </span>
          ))}
          <form
            className="flex items-center gap-1.5 ml-auto"
            onSubmit={(e) => {
              e.preventDefault();
              createSearchMut.mutate();
            }}
          >
            <input
              value={saveSearchName}
              onChange={(e) => setSaveSearchName(e.target.value)}
              placeholder="Alert name..."
              className="px-2 py-1 text-xs bg-canvas border border-borderSubtle rounded text-inkPrimary w-32"
            />
            <Button type="submit" size="sm" variant="secondary">
              Save Alert
            </Button>
          </form>
        </div>
      </Card>

      {/* 5 UI States */}
      {isLoading ? (
        <SkeletonList count={4} />
      ) : isError ? (
        <ErrorState message={(error as Error).message} onRetry={() => refetch()} />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          title={
            strongFitOnly
              ? "No roles evaluated at 4.0+ yet"
              : watchlistOnly
              ? "No watchlisted openings found"
              : "No matching live roles"
          }
          description={
            strongFitOnly
              ? "Evaluate your top Stage-1 matches in All Live to surface 4.0+ Strong Fits here."
              : watchlistOnly
              ? "Watch companies in CRM or switch to All Live to browse verified boards."
              : "Try clearing filters or click + Add Job in the top bar to capture a posting."
          }
          action={
            <Button
              pill
              size="sm"
              onClick={() => {
                setQ("");
                setFresh2h(false);
                setWorkMode("");
                setAtsDirectOnly(false);
                setWatchlistOnly(false);
                setStrongFitOnly(false);
                const next = new URLSearchParams(searchParams);
                next.delete("track");
                setSearchParams(next);
              }}
            >
              View All Live Roles
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {data.items.map((job) => (
            <Card key={job.id} data-testid="job-card" className="p-4 hover:border-borderStrong transition-colors">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-inkPrimary">{job.title}</h2>
                    {job.user_eval_score !== null && (
                      <span
                        className={`px-2 py-0.5 rounded text-xs font-mono font-semibold tabular-nums ${
                          job.user_eval_score >= 4.0
                            ? "bg-goldSoft text-[#7A5714] dark:text-gold border border-gold/40"
                            : "bg-subtle text-inkPrimary"
                        }`}
                      >
                        Fit {job.user_eval_score.toFixed(1)}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-inkSecondary">
                    <span className="font-medium text-inkPrimary">{job.company.name}</span> ·{" "}
                    {job.location_raw || job.location_country || "Location Flexible"}
                    {!((job.location_raw || "").toLowerCase().includes(job.work_mode.toLowerCase())) && (
                      <>
                        {" "}· <span className="capitalize">{job.work_mode}</span>
                      </>
                    )}
                    {job.salary_min || job.salary_max ? (
                      <span className="font-mono tabular-nums">
                        {" "}
                        · {job.salary_currency || "USD"} {job.salary_min || "?"}–{job.salary_max || "?"}
                      </span>
                    ) : null}
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {job.trust_pills.map((pill) => (
                      <TrustPill key={pill} label={pill} />
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => livenessMut.mutate(job.id)}
                    title="Verify posting liveness"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </Button>
                  <a
                    href={job.direct_apply_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-borderStrong bg-surface text-inkPrimary hover:bg-subtle"
                  >
                    Apply <ExternalLink className="w-3 h-3" />
                  </a>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={Boolean(job.user_application_stage) || savePipelineMut.isPending}
                    onClick={() => savePipelineMut.mutate(job.id)}
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    {job.user_application_stage ? job.user_application_stage : "Save"}
                  </Button>
                  <Button size="sm" onClick={() => setSelectedJob(job)}>
                    <Sparkles className="w-3.5 h-3.5" />
                    Evaluate
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <EvaluationDrawer job={selectedJob} onClose={() => setSelectedJob(null)} />
    </div>
  );
}

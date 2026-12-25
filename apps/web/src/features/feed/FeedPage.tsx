import React, { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, SlidersHorizontal, Trash2, X } from "lucide-react";
import { api } from "../../api/client";
import type { CanonicalJobDTO } from "../../api/types";
import { HiredoTLogo } from "../../components/HiredoTLogo";
import { JitSetupBanner } from "../../components/JitSetupBanner";
import { JobCard } from "../../components/JobCard";
import {
  Button,
  EmptyState,
  ErrorState,
  PillTrack,
  SkeletonList,
} from "../../components/ui";
import { EvaluationDrawer } from "../evaluation/EvaluationDrawer";

type FeedTab = "best" | "new" | "saved" | "tracked";

export function FeedPage() {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const trackParam = searchParams.get("track") || "";
  const jobParam = searchParams.get("job") || "";

  const initialTab: FeedTab =
    trackParam === "fresh_2h" || trackParam === "new"
      ? "new"
      : trackParam === "saved"
      ? "saved"
      : trackParam === "watchlist" || trackParam === "tracked"
      ? "tracked"
      : "best";

  const [tab, setTab] = useState<FeedTab>(initialTab);
  const [q, setQ] = useState("");
  const [workMode, setWorkMode] = useState("");
  const [locationFilter, setLocationFilter] = useState("");
  const [minMatch, setMinMatch] = useState<string>("");
  const [sortBy, setSortBy] = useState<"best_match" | "newest">("best_match");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedJob, setSelectedJob] = useState<CanonicalJobDTO | null>(null);
  const [saveSearchName, setSaveSearchName] = useState("");
  const [activeDiscoverTaskId, setActiveDiscoverTaskId] = useState<string | null>(null);

  useEffect(() => {
    if (trackParam === "fresh_2h" || trackParam === "new") setTab("new");
    else if (trackParam === "saved") setTab("saved");
    else if (trackParam === "watchlist" || trackParam === "tracked") setTab("tracked");
    else if (!trackParam) setTab("best");
  }, [trackParam]);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const queryParams = {
    q: q || undefined,
    fresh_2h: tab === "new",
    saved_only: tab === "saved",
    watchlist_only: tab === "tracked",
    work_mode: workMode || undefined,
    location: locationFilter || undefined,
    min_match: minMatch ? Number(minMatch) : undefined,
    sort: tab === "new" ? "newest" : sortBy,
    limit: 20,
  };

  const {
    data: infiniteData,
    isLoading,
    isError,
    error,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: ["jobs", "infinite", queryParams],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.listJobs({ ...queryParams, offset: pageParam }),
    getNextPageParam: (lastPage) =>
      lastPage.has_more && lastPage.next_offset !== null && lastPage.next_offset !== undefined
        ? lastPage.next_offset
        : lastPage.offset + lastPage.items.length < lastPage.total
        ? lastPage.offset + lastPage.items.length
        : undefined,
  });

  const data = useMemo(() => {
    if (!infiniteData) return undefined;
    const seen = new Set<string>();
    const items: CanonicalJobDTO[] = [];
    for (const pg of infiniteData.pages) {
      for (const j of pg.items) {
        if (!seen.has(j.id)) {
          seen.add(j.id);
          items.push(j);
        }
      }
    }
    const last = infiniteData.pages[infiniteData.pages.length - 1];
    return { items, total: last?.total ?? items.length };
  }, [infiniteData]);

  useEffect(() => {
    if (!hasNextPage || isFetchingNextPage || !sentinelRef.current) return;
    if (typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasNextPage && !isFetchingNextPage) {
          fetchNextPage();
        }
      },
      { rootMargin: "240px" }
    );
    io.observe(sentinelRef.current);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, data?.items.length]);

  const { data: discoverStatus } = useQuery({
    queryKey: ["discover-status"],
    queryFn: api.getDiscoverStatus,
    refetchInterval: (query) => {
      const st = query.state.data?.status;
      return st === "queued" || st === "running" || Boolean(activeDiscoverTaskId) ? 2500 : false;
    },
  });

  // Poll explicit discover-now task if started here
  useEffect(() => {
    if (!activeDiscoverTaskId) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const res = await api.pollJobTask(activeDiscoverTaskId);
        if (cancelled) return;
        if (res.status === "completed" || res.status === "failed") {
          setActiveDiscoverTaskId(null);
          qc.invalidateQueries({ queryKey: ["jobs"] });
          qc.invalidateQueries({ queryKey: ["discover-status"] });
          qc.invalidateQueries({ queryKey: ["onboarding-state"] });
        }
      } catch {
        if (!cancelled) setActiveDiscoverTaskId(null);
      }
    }, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeDiscoverTaskId, qc]);

  useEffect(() => {
    if (discoverStatus?.status === "completed" && !activeDiscoverTaskId) {
      qc.invalidateQueries({ queryKey: ["jobs"] });
    }
  }, [discoverStatus?.status, discoverStatus?.task_id, activeDiscoverTaskId, qc]);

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

  // Optimistic <50ms bookmark toggle (Doherty Threshold)
  const toggleSaveMut = useMutation({
    mutationFn: (job: CanonicalJobDTO) =>
      api.createApplication({ canonical_job_id: job.id, stage: "saved", source_channel: "feed" }),
    onMutate: async (job) => {
      await qc.cancelQueries({ queryKey: ["jobs"] });
      const prev = qc.getQueryData<{ items: CanonicalJobDTO[]; total: number; limit: number; offset: number }>([
        "jobs",
        queryParams,
      ]);
      if (prev) {
        qc.setQueryData(["jobs", queryParams], {
          ...prev,
          items: prev.items.map((item) =>
            item.id === job.id ? { ...item, user_application_stage: item.user_application_stage || "saved" } : item
          ),
        });
      }
      return { prev };
    },
    onError: (_err, _job, ctx) => {
      if (ctx?.prev) qc.setQueryData(["jobs", queryParams], ctx.prev);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["applications"] });
      qc.invalidateQueries({ queryKey: ["onboarding-state"] });
    },
  });

  const discoverNowMut = useMutation({
    mutationFn: (query: string) =>
      api.discoverNow({
        query,
        location: locationFilter || undefined,
        work_mode: workMode || undefined,
        force: false,
      }),
    onSuccess: (res) => {
      setActiveDiscoverTaskId(res.task_id);
      qc.invalidateQueries({ queryKey: ["discover-status"] });
    },
  });

  const createSearchMut = useMutation({
    mutationFn: () =>
      api.createSavedSearch({
        name: saveSearchName.trim() || q || "Saved Search",
        filters_json: {
          q,
          location: locationFilter || undefined,
          work_mode: workMode || undefined,
        },
        alert_enabled: true,
      }),
    onSuccess: () => {
      setSaveSearchName("");
      qc.invalidateQueries({ queryKey: ["saved-searches"] });
      qc.invalidateQueries({ queryKey: ["discover-status"] });
    },
  });

  const deleteSearchMut = useMutation({
    mutationFn: (id: string) => api.deleteSavedSearch(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["saved-searches"] }),
  });

  const activeFilterCount =
    (workMode ? 1 : 0) + (locationFilter ? 1 : 0) + (minMatch ? 1 : 0) + (sortBy === "newest" ? 1 : 0);

  const isDiscoverRunning =
    Boolean(activeDiscoverTaskId) ||
    discoverStatus?.status === "queued" ||
    discoverStatus?.status === "running";

  const showExpandSearchCta =
    q.trim().length >= 2 && !isLoading && (data?.items.length ?? 0) < 5 && !isDiscoverRunning;

  return (
    <div className="space-y-6">
      {/* Compact Match Count Pill (redundant Jobs h1 removed) */}

      {/* Single-Row Search + Filters Trigger (Hick's Law, 48px touch targets) */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-inkMuted absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search role, skill, or company"
              aria-label="Search role, skill, or company"
              className="w-full h-12 pl-11 pr-9 text-sm bg-surface border border-borderStrong rounded-2xl text-inkPrimary placeholder:text-inkMuted"
            />
            {q && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQ("")}
                className="w-8 h-8 flex items-center justify-center rounded-full text-inkMuted hover:bg-subtle absolute right-2 top-1/2 -translate-y-1/2"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => setFiltersOpen(true)}
            aria-label="Filters"
            className="h-12 px-4 rounded-2xl shrink-0 relative"
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span className="hidden sm:inline">Filters</span>
            {activeFilterCount > 0 && (
              <span className="w-5 h-5 rounded-full bg-inkPrimary text-canvas text-[10px] font-mono font-bold flex items-center justify-center">
                {activeFilterCount}
              </span>
            )}
          </Button>
        </div>

        {/* Clean 4-Pill Strip (Hidden Scrollbar) */}
        <PillTrack
          size="sm"
          value={tab}
          onChange={(next) => {
            setTab(next);
            const sp = new URLSearchParams(searchParams);
            if (next === "best") sp.delete("track");
            else if (next === "new") sp.set("track", "fresh_2h");
            else if (next === "saved") sp.set("track", "saved");
            else sp.set("track", "watchlist");
            setSearchParams(sp);
          }}
          items={[
            { id: "best", label: "Best Matches" },
            { id: "new", label: "New" },
            { id: "saved", label: "Saved" },
            { id: "tracked", label: "Tracked" },
          ]}
        />
      </div>

      {/* Live Discovery Progress Strip (Tesler's Law + Doherty Threshold) */}
      {isDiscoverRunning && (
        <div
          data-testid="live-discovery-banner"
          className="flex items-center gap-3 px-4 py-3 rounded-2xl bg-goldSoft border border-gold/40 text-xs text-inkPrimary"
        >
          <HiredoTLogo variant="mark" animation="loading" className="h-6 w-6 shrink-0" />
          <span className="font-medium truncate">
            {discoverStatus?.stage || "Searching live job boards for your profile…"}
          </span>
        </div>
      )}

      {/* Slim 48px JIT nudge (never blocks job #1 above the fold) */}
      <JitSetupBanner moduleId="feed_comp" />

      {/* On-Demand Discovery Trigger when DB has < 5 search hits */}
      {showExpandSearchCta && (
        <div className="dotrade-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <p className="text-sm text-inkSecondary">
            Only {data?.items.length ?? 0} match{data?.items.length === 1 ? "" : "es"} saved for{" "}
            <span className="font-semibold text-inkPrimary">&ldquo;{q.trim()}&rdquo;</span>.
          </p>
          <Button
            pill
            disabled={discoverNowMut.isPending}
            onClick={() => discoverNowMut.mutate(q.trim())}
            className="shrink-0"
          >
            <Search className="w-4 h-4" />
            Search live boards for &ldquo;{q.trim()}&rdquo;
          </Button>
        </div>
      )}

      {/* Job Card Feed */}
      {isLoading ? (
        <SkeletonList count={4} />
      ) : isError ? (
        <ErrorState message={(error as Error).message} onRetry={() => refetch()} />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          title={
            tab === "saved"
              ? "No saved jobs yet"
              : tab === "tracked"
              ? "No openings at tracked companies"
              : q.trim()
              ? `No saved matches for "${q.trim()}"`
              : "No matching roles yet"
          }
          description={
            tab === "saved"
              ? "Tap the bookmark icon on any role to save it here."
              : tab === "tracked"
              ? "Track companies in Network or switch back to Best Matches."
              : "Try broadening your filters or searching live job boards."
          }
          action={
            q.trim().length >= 2 ? (
              <Button pill onClick={() => discoverNowMut.mutate(q.trim())}>
                <Search className="w-4 h-4" />
                Search live boards for &ldquo;{q.trim()}&rdquo;
              </Button>
            ) : (
              <Button
                pill
                onClick={() => {
                  setQ("");
                  setWorkMode("");
                  setLocationFilter("");
                  setMinMatch("");
                  setTab("best");
                  const next = new URLSearchParams(searchParams);
                  next.delete("track");
                  setSearchParams(next);
                }}
              >
                Show Best Matches
              </Button>
            )
          }
        />
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-inkSecondary font-mono tabular-nums px-1" data-testid="feed-showing-count">
            Showing {data.items.length} of {data.total} matches
          </p>
          {data.items.map((job) => (
            <JobCard
              key={job.id}
              job={job}
              onOpen={setSelectedJob}
              onToggleSave={(j) => {
                if (!j.user_application_stage) toggleSaveMut.mutate(j);
              }}
              saving={toggleSaveMut.isPending && toggleSaveMut.variables?.id === job.id}
            />
          ))}
          <div ref={sentinelRef} className="pt-2 flex flex-col items-center gap-2">
            {isFetchingNextPage && (
              <div className="w-full h-24 rounded-2xl bg-surface border border-borderSubtle animate-pulse" />
            )}
            {hasNextPage && !isFetchingNextPage && (
              <Button
                variant="secondary"
                pill
                data-testid="feed-load-more-btn"
                onClick={() => fetchNextPage()}
              >
                Load More ({data.total - data.items.length} left)
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Clean Slide-Up Filters Sheet */}
      {filtersOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setFiltersOpen(false)}
        >
          <div
            data-testid="feed-filters-sheet"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-[24px] sm:rounded-[24px] bg-surface border border-borderSubtle p-6 space-y-6 shadow-2xl max-h-[85vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-inkPrimary">Filters &amp; Alerts</h2>
              <button
                type="button"
                aria-label="Close filters"
                onClick={() => setFiltersOpen(false)}
                className="w-10 h-10 rounded-full hover:bg-subtle flex items-center justify-center text-inkSecondary"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label htmlFor="filter-sort" className="block text-xs font-medium text-inkSecondary mb-2">
                  Sort by
                </label>
                <div className="grid grid-cols-2 p-1 rounded-full bg-subtle border border-borderSubtle">
                  {(["best_match", "newest"] as const).map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setSortBy(val)}
                      className={`h-10 rounded-full text-xs font-medium transition-colors ${
                        sortBy === val ? "bg-surface text-inkPrimary shadow-sm" : "text-inkSecondary"
                      }`}
                    >
                      {val === "best_match" ? "Best Match" : "Newest"}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="filter-work-mode" className="block text-xs font-medium text-inkSecondary mb-2">
                  Work Mode
                </label>
                <select
                  id="filter-work-mode"
                  value={workMode}
                  onChange={(e) => setWorkMode(e.target.value)}
                  className="w-full h-12 px-4 text-sm bg-canvas border border-borderStrong rounded-2xl text-inkPrimary"
                >
                  <option value="">All Work Modes</option>
                  <option value="remote">Remote</option>
                  <option value="hybrid">Hybrid</option>
                  <option value="onsite">Onsite</option>
                </select>
              </div>

              <div>
                <label htmlFor="filter-location" className="block text-xs font-medium text-inkSecondary mb-2">
                  City or Country
                </label>
                <input
                  id="filter-location"
                  value={locationFilter}
                  onChange={(e) => setLocationFilter(e.target.value)}
                  placeholder="e.g. Bengaluru, Dubai, Remote"
                  className="w-full h-12 px-4 text-sm bg-canvas border border-borderStrong rounded-2xl text-inkPrimary"
                />
              </div>

              <div>
                <label htmlFor="filter-min-match" className="block text-xs font-medium text-inkSecondary mb-2">
                  Minimum Match %
                </label>
                <select
                  id="filter-min-match"
                  value={minMatch}
                  onChange={(e) => setMinMatch(e.target.value)}
                  className="w-full h-12 px-4 text-sm bg-canvas border border-borderStrong rounded-2xl text-inkPrimary"
                >
                  <option value="">Any Match</option>
                  <option value="50">50%+</option>
                  <option value="65">65%+</option>
                  <option value="75">75%+</option>
                </select>
              </div>
            </div>

            <div className="pt-4 border-t border-borderSubtle space-y-2">
              <p className="text-xs font-semibold text-inkPrimary">Saved Alerts</p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  createSearchMut.mutate();
                }}
                className="flex items-center gap-2"
              >
                <input
                  value={saveSearchName}
                  onChange={(e) => setSaveSearchName(e.target.value)}
                  placeholder="Alert name (e.g. Bengaluru Auto)"
                  className="flex-1 min-w-0 h-12 px-4 text-sm bg-canvas border border-borderStrong rounded-2xl text-inkPrimary"
                />
                <Button type="submit" variant="secondary" className="h-12 rounded-2xl shrink-0">
                  Save
                </Button>
              </form>
              {savedSearches.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-2">
                  {savedSearches.map((s) => (
                    <span
                      key={s.id}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-subtle border border-borderSubtle text-xs text-inkPrimary"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setQ(String(s.filters_json?.q || ""));
                          setLocationFilter(String(s.filters_json?.location || ""));
                          setWorkMode(String(s.filters_json?.work_mode || ""));
                          setFiltersOpen(false);
                        }}
                      >
                        {s.name}
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete alert ${s.name}`}
                        onClick={() => deleteSearchMut.mutate(s.id)}
                        className="text-inkMuted hover:text-statusDanger"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                pill
                className="flex-1"
                onClick={() => {
                  setWorkMode("");
                  setLocationFilter("");
                  setMinMatch("");
                  setSortBy("best_match");
                }}
              >
                Reset
              </Button>
              <Button type="button" pill className="flex-1" onClick={() => setFiltersOpen(false)}>
                Apply Filters
              </Button>
            </div>
          </div>
        </div>
      )}

      <EvaluationDrawer job={selectedJob} onClose={() => setSelectedJob(null)} />
    </div>
  );
}

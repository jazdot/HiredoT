import React, { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FileCheck2,
  RefreshCw,
  ShieldAlert,
  Target,
  X,
} from "lucide-react";
import { api, type StreamInstantSnapshot } from "../../api/client";
import { HiredoTLogo } from "../../components/HiredoTLogo";
import { JitSetupBanner } from "../../components/JitSetupBanner";
import { cleanDisplayName } from "../../lib/format";
import type { CanonicalJobDTO, JobEvaluationDTO } from "../../api/types";
import { Button, Card, OptimisticIndicator, PillTrack } from "../../components/ui";

type DrawerTab = "overview" | "skills" | "pay" | "resume" | "interview" | "trust" | "answers";

interface LiveSectionsState {
  overview?: { real_scope?: string };
  skills?: { req_match_gaps?: Array<{ req: string; status: string; evidence: string }> };
  pay_level?: { comp_benchmark?: string; level_strategy?: string };
  resume_tips?: { tailoring_plan?: string[] };
  interview_prep?: { star_hooks?: string[] };
}

export function EvaluationDrawer({
  job,
  onClose,
}: {
  job: CanonicalJobDTO | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState<DrawerTab>("overview");
  const [streaming, setStreaming] = useState(false);
  const [streamStage, setStreamStage] = useState("");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [instant, setInstant] = useState<StreamInstantSnapshot | null>(null);
  const [liveSections, setLiveSections] = useState<LiveSectionsState>({});
  const [streamedEval, setStreamedEval] = useState<JobEvaluationDTO | null>(null);
  const [draftProgress, setDraftProgress] = useState<{ stage: string; elapsedMs: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setTab("overview");
    setStreaming(false);
    setStreamStage("");
    setElapsedMs(0);
    setStreamError(null);
    setInstant(null);
    setLiveSections({});
    setStreamedEval(null);
    abortRef.current?.abort();
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, [job?.id]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, []);

  const { data: evalList = [], isLoading } = useQuery({
    queryKey: ["evaluations"],
    queryFn: api.listEvaluations,
    enabled: Boolean(job),
  });

  const savedEval = evalList.find((e) => e.canonical_job_id === job?.id) || null;
  const ev = (streamedEval && streamedEval.canonical_job_id === job?.id ? streamedEval : savedEval) || null;

  const stopTimer = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const runStreamingCheck = async () => {
    if (!job || streaming) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setStreaming(true);
    setStreamError(null);
    setStreamStage("Scanning skills & location…");
    setElapsedMs(0);
    setInstant(null);
    setLiveSections({});

    const started = Date.now();
    stopTimer();
    timerRef.current = window.setInterval(() => {
      setElapsedMs(Date.now() - started);
    }, 500);

    let completed = false;
    try {
      await api.streamEvaluation(job.id, {
        signal: controller.signal,
        onInstant: (snap) => {
          setInstant(snap);
          setStreamStage("Analyzing role fit…");
        },
        onProgress: (stage) => {
          setStreamStage(stage || "Analyzing role fit…");
        },
        onSection: (section, data) => {
          setLiveSections((prev) => ({ ...prev, [section]: data }));
        },
        onComplete: (payload) => {
          completed = true;
          setStreamedEval(payload.evaluation);
          stopTimer();
          setStreaming(false);
          setStreamStage("");
          qc.invalidateQueries({ queryKey: ["evaluations"] });
          qc.invalidateQueries({ queryKey: ["jobs"] });
          qc.invalidateQueries({ queryKey: ["ai-usage"] });
        },
      });
    } catch (err) {
      if ((err as Error)?.name === "AbortError") {
        stopTimer();
        setStreaming(false);
        return;
      }
      // Graceful fallback to async polling if SSE drops behind proxy
      if (!completed) {
        try {
          setStreamStage("Finishing analysis…");
          const fallback = await api.evaluateJob(job.id, {
            force_override: true,
            use_deep: false,
            onProgress: (stage, ms) => {
              setStreamStage(stage);
              setElapsedMs(ms);
            },
          });
          completed = true;
          setStreamedEval(fallback);
          qc.invalidateQueries({ queryKey: ["evaluations"] });
          qc.invalidateQueries({ queryKey: ["jobs"] });
          qc.invalidateQueries({ queryKey: ["ai-usage"] });
        } catch (fallbackErr) {
          setStreamError((fallbackErr as Error)?.message || "Could not analyze fit right now.");
        }
      }
    } finally {
      stopTimer();
      setStreaming(false);
      setStreamStage("");
    }
  };

  const draftMut = useMutation({
    mutationFn: () => {
      setDraftProgress({ stage: "Drafting tailored answers...", elapsedMs: 0 });
      return api.generateDraftAnswers(ev!.id, {
        use_deep: false,
        onProgress: (stage, ms) => setDraftProgress({ stage, elapsedMs: ms }),
      });
    },
    onSuccess: (updated) => {
      setDraftProgress(null);
      setStreamedEval(updated);
      qc.invalidateQueries({ queryKey: ["evaluations"] });
      qc.invalidateQueries({ queryKey: ["ai-usage"] });
    },
    onError: () => setDraftProgress(null),
  });

  const livenessMut = useMutation({
    mutationFn: (jobId: string) => api.checkLiveness(jobId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["jobs"] }),
  });

  if (!job) return null;

  const blocks = ev?.blocks_json;
  const subScores = blocks?.sub_scores;
  const penalties = blocks?.penalties;
  const canonicalMatchPct =
    instant?.match_pct ??
    blocks?.canonical_match_pct ??
    (typeof job.match_pct === "number" ? Math.round(job.match_pct) : null);

  const workModeLabel =
    job.work_mode === "remote" ? "Remote" : job.work_mode === "hybrid" ? "Hybrid" : "Onsite";
  const headerMeta = [cleanDisplayName(job.company.name), job.location_raw || job.location_country, workModeLabel]
    .filter(Boolean)
    .join(" · ");

  const salarySummary = (blocks?.comp_benchmark?.salary_summary || "").trim();
  const marketContext = (blocks?.comp_benchmark?.market_context || "").trim();
  const showDistinctMarketContext =
    Boolean(marketContext) &&
    marketContext.toLowerCase() !== salarySummary.toLowerCase() &&
    !salarySummary.toLowerCase().includes(marketContext.toLowerCase());

  const showUnifiedFitCard = streaming || Boolean(instant) || Boolean(ev && blocks);
  const rejectReasons = instant ? instant.reject_reasons : ev?.stage1_reject_reasons || [];

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex justify-end" onClick={onClose}>
      <div
        className="w-full max-w-2xl bg-canvas h-full overflow-y-auto border-l border-borderSubtle p-4 sm:p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Clean unwrapped header: zero status pill clutter */}
        <div className="relative pb-3 border-b border-borderSubtle">
          <button
            type="button"
            onClick={onClose}
            className="absolute right-0 top-0 p-1.5 rounded-full hover:bg-subtle text-inkSecondary"
            aria-label="Close evaluation drawer"
          >
            <X className="w-4 h-4" />
          </button>
          <h2
            data-testid="drawer-job-title"
            className="text-lg sm:text-xl font-semibold leading-snug break-words pr-8 text-inkPrimary"
          >
            {cleanDisplayName(job.title)}
          </h2>
          <p className="text-xs sm:text-sm text-inkSecondary mt-1 break-words">{headerMeta}</p>
        </div>

        {/* Clean action row: always fast lane, zero Thorough mode toggle, zero duplicate progress bar */}
        <div className="flex flex-wrap items-center gap-2">
          <Button pill onClick={runStreamingCheck} disabled={streaming} data-testid="check-fit-btn">
            <Target className="w-4 h-4" />
            {streaming ? "Checking…" : ev ? "Re-check Fit" : "Check Fit"}
          </Button>
          <Button
            variant="secondary"
            pill
            onClick={() => {
              onClose();
              navigate(`/studio?job=${job.id}`);
            }}
          >
            <FileCheck2 className="w-4 h-4" />
            Tailor Resume
          </Button>
          <a
            href={job.direct_apply_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-4 min-h-[48px] text-sm font-medium rounded-full border border-borderStrong bg-surface text-inkPrimary hover:bg-subtle"
          >
            Open Posting <ExternalLink className="w-4 h-4" />
          </a>
        </div>

        <JitSetupBanner moduleId="eval_rules" />

        {streamError && (
          <Card className="p-3 border-statusDanger/40 bg-statusDanger/10 text-xs text-statusDanger">
            {streamError}
          </Card>
        )}

        {isLoading && !showUnifiedFitCard && (
          <p className="text-xs text-inkSecondary">Loading fit details…</p>
        )}

        {!isLoading && !showUnifiedFitCard && (
          <Card className="p-4 space-y-1">
            <p className="text-sm font-semibold text-inkPrimary">Ready to check fit</p>
            <p className="text-xs text-inkSecondary">
              Tap <strong>Check Fit</strong> for instant skill &amp; location matching followed by live AI insights.
            </p>
          </Card>
        )}

        {/* Single Unified Fit Card (instant snapshot + inline live streaming + final calibrated result) */}
        {showUnifiedFitCard && (
          <div className="space-y-3">
            <Card className="p-5 space-y-3" data-testid="fit-card">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-[11px] uppercase tracking-wider text-inkSecondary font-semibold">
                    Fit Breakdown
                  </p>
                  {ev ? (
                    <div className="flex items-baseline gap-2.5">
                      <span
                        className={`text-2xl font-mono font-bold tabular-nums ${
                          ev.overall_score >= 4.0 ? "text-gold" : "text-inkPrimary"
                        }`}
                      >
                        {Number(ev.overall_score).toFixed(1)} / 5.0
                      </span>
                      <span className="px-2.5 py-0.5 text-[11px] font-mono rounded-full bg-goldSoft text-[#7A5714] dark:text-gold uppercase">
                        {ev.recommendation.replace("_", " ")}
                      </span>
                    </div>
                  ) : (
                    <p className="text-sm font-medium text-inkPrimary">
                      {instant?.geo_label || "Instant match snapshot ready"}
                    </p>
                  )}
                </div>

                {canonicalMatchPct !== null && (
                  <span
                    data-testid="drawer-match-pct"
                    className="px-3 py-1 rounded-full bg-goldSoft border border-gold/40 text-xs font-mono font-semibold tabular-nums text-[#7A5714] dark:text-gold shrink-0"
                  >
                    {canonicalMatchPct}% Match
                  </span>
                )}
              </div>

              {/* Single inline live streaming progress indicator */}
              {streaming && (
                <div
                  data-testid="fit-stream-indicator"
                  className="flex items-center gap-2.5 rounded-xl bg-goldSoft/50 border border-gold/30 px-3 py-2 text-xs text-inkPrimary"
                >
                  <HiredoTLogo variant="mark" animation="loading" className="h-5 w-5 shrink-0" />
                  <span className="font-medium">{streamStage || "Analyzing role fit…"}</span>
                  <span className="ml-auto font-mono tabular-nums text-inkSecondary">
                    {Math.round(elapsedMs / 1000)}s
                  </span>
                </div>
              )}

              {/* Instant deterministic snapshot chips while streaming or before AI scores arrive */}
              {instant && !ev && (
                <div className="space-y-2 pt-2 border-t border-borderSubtle text-xs">
                  <p className="text-inkSecondary">{instant.exp_label}</p>
                  {instant.matched_skills.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {instant.matched_skills.map((sk) => (
                        <span
                          key={sk}
                          className="px-2 py-0.5 rounded-full bg-statusLive/12 text-statusLive font-medium text-[11px]"
                        >
                          {sk}
                        </span>
                      ))}
                    </div>
                  )}
                  {instant.missing_skills.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {instant.missing_skills.slice(0, 4).map((sk) => (
                        <span
                          key={sk}
                          className="px-2 py-0.5 rounded-full bg-subtle text-inkSecondary text-[11px]"
                        >
                          Gap: {sk}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Progressive live overview line while SSE streams */}
              {streaming && liveSections.overview?.real_scope && (
                <p className="text-xs text-inkSecondary pt-2 border-t border-borderSubtle" data-testid="fit-stream-overview">
                  {liveSections.overview.real_scope}
                </p>
              )}

              {/* Final calibrated sub-scores (or withheld warning) */}
              {ev && blocks && (
                blocks.sub_scores_withheld ? (
                  <div data-testid="eval-subscores-withheld" className="pt-2 border-t border-borderSubtle">
                    <div className="flex items-start gap-2 rounded-xl border border-statusDanger/40 bg-statusDanger/10 px-3 py-2 text-xs text-statusDanger">
                      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                      <p>
                        <strong>Sub-scores withheld</strong> — Suspicious hidden instructions were detected in this posting. Score capped at{" "}
                        <span className="font-mono tabular-nums font-semibold">&lt;= 2.0 (Skip)</span>.
                      </p>
                    </div>
                  </div>
                ) : (
                  subScores && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-borderSubtle" data-testid="eval-subscores">
                      {[
                        { key: "technical_fit", label: "Skills", val: subScores.technical_fit },
                        { key: "domain_fit", label: "Domain", val: subScores.domain_fit },
                        { key: "level_fit", label: "Level", val: subScores.level_fit },
                        { key: "evidence_depth", label: "Proof", val: subScores.evidence_depth },
                      ].map((s) => (
                        <div key={s.key} className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                            <span className="text-inkSecondary">{s.label}</span>
                            <span className="font-semibold text-inkPrimary">{s.val}/5</span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-subtle overflow-hidden">
                            <div
                              className="h-full bg-gold rounded-full transition-all"
                              style={{ width: `${Math.max(10, Math.min(100, (s.val / 5) * 100))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                )
              )}

              {penalties && (penalties.missing_must_have_count > 0 || penalties.experience_gap_flag || penalties.legitimacy_risk_flag) && (
                <div className="flex flex-wrap gap-1.5 text-[11px] font-mono tabular-nums text-statusWarn pt-1">
                  {penalties.missing_must_have_count > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-statusWarn/10 border border-statusWarn/30">
                      Missing Must-Haves: {penalties.missing_must_have_count}
                    </span>
                  )}
                  {penalties.experience_gap_flag && (
                    <span className="px-2 py-0.5 rounded-full bg-statusWarn/10 border border-statusWarn/30">
                      Experience Gap
                    </span>
                  )}
                  {penalties.legitimacy_risk_flag && (
                    <span className="px-2 py-0.5 rounded-full bg-statusWarn/10 border border-statusWarn/30">
                      Trust Warning
                    </span>
                  )}
                </div>
              )}
            </Card>

            {rejectReasons.length > 0 && (
              <Card className="p-3.5 border-statusWarn/40 bg-statusWarn/10 text-xs space-y-1">
                <div className="font-semibold text-statusWarn flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" /> Deal-Breaker Alerts
                </div>
                <ul className="list-disc pl-4 text-inkSecondary">
                  {rejectReasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </Card>
            )}

            {/* Progressive streamed sections or saved full tabs */}
            {!ev && streaming && Object.keys(liveSections).length > 0 && (
              <div className="space-y-2.5 text-xs">
                {liveSections.skills?.req_match_gaps && (
                  <Card className="p-4 space-y-2" data-testid="fit-stream-skills">
                    <h3 className="text-sm font-semibold text-inkPrimary">Skills Match</h3>
                    <div className="space-y-1.5">
                      {liveSections.skills.req_match_gaps.map((r, i) => (
                        <div key={i} className="p-2.5 rounded-xl bg-canvas border border-borderSubtle flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-medium text-inkPrimary break-words">{r.req}</p>
                            <p className="text-inkSecondary break-words">{r.evidence}</p>
                          </div>
                          <span className="px-2 py-0.5 rounded-full font-mono uppercase shrink-0 text-[10px] bg-subtle text-inkSecondary">
                            {r.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  </Card>
                )}
                {liveSections.pay_level && (
                  <Card className="p-4 space-y-1">
                    <h3 className="text-sm font-semibold text-inkPrimary">Pay &amp; Level</h3>
                    {liveSections.pay_level.level_strategy && (
                      <p className="text-inkSecondary">{liveSections.pay_level.level_strategy}</p>
                    )}
                    {liveSections.pay_level.comp_benchmark && (
                      <p className="text-inkSecondary font-mono tabular-nums">{liveSections.pay_level.comp_benchmark}</p>
                    )}
                  </Card>
                )}
              </div>
            )}

            {ev && blocks && (
              <>
                <PillTrack
                  size="sm"
                  value={tab}
                  onChange={setTab}
                  items={[
                    { id: "overview", label: "Overview" },
                    { id: "skills", label: "Skills Match" },
                    { id: "pay", label: "Pay & Level" },
                    { id: "resume", label: "Resume Tips" },
                    { id: "interview", label: "Interview Prep" },
                    { id: "trust", label: "Trust Check" },
                    { id: "answers", label: "Answers" },
                  ]}
                />

                {tab === "overview" && (
                  <Card className="p-4 space-y-2 text-xs">
                    <h3 className="text-sm font-semibold text-inkPrimary">Overview</h3>
                    <p className="text-inkSecondary break-words">{blocks.role_summary.real_scope}</p>
                    <p className="text-inkSecondary">
                      <strong>Level:</strong> {blocks.level_strategy.target_band} vs {blocks.level_strategy.jd_band}
                    </p>
                    <p className="text-inkSecondary font-mono tabular-nums">
                      <strong>Estimated Pay:</strong> {salarySummary || "Not disclosed in posting"}
                    </p>
                  </Card>
                )}

                {tab === "skills" && (
                  <Card className="p-4 space-y-2 text-xs">
                    <h3 className="text-sm font-semibold text-inkPrimary">Skills Match</h3>
                    <div className="space-y-1.5">
                      {blocks.req_match_gaps.map((row, idx) => (
                        <div
                          key={idx}
                          className="p-2.5 rounded-xl bg-canvas border border-borderSubtle flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-inkPrimary break-words">{row.requirement}</p>
                            <p className="text-inkSecondary break-words">{row.candidate_evidence}</p>
                            {row.mitigation_framing && (
                              <p className="text-inkMuted mt-0.5 break-words">{row.mitigation_framing}</p>
                            )}
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-full font-mono uppercase shrink-0 self-start sm:self-center text-[10px] ${
                              row.gap_severity === "none"
                                ? "bg-statusLive/15 text-statusLive"
                                : row.gap_severity === "minor" || row.gap_severity === "moderate"
                                ? "bg-statusWarn/15 text-statusWarn"
                                : "bg-statusDanger/15 text-statusDanger"
                            }`}
                          >
                            {row.gap_severity === "none"
                              ? "match"
                              : row.gap_severity === "minor" || row.gap_severity === "moderate"
                              ? "partial"
                              : "gap"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </Card>
                )}

                {tab === "pay" && (
                  <Card className="p-4 space-y-2 text-xs">
                    <h3 className="text-sm font-semibold text-inkPrimary">Pay &amp; Level</h3>
                    <p className="text-inkSecondary">
                      <strong>Target Level:</strong> {blocks.level_strategy.target_band} vs {blocks.level_strategy.jd_band}
                    </p>
                    <p className="text-inkSecondary break-words">{blocks.level_strategy.positioning_advice}</p>
                    <p className="text-inkSecondary font-mono tabular-nums pt-1 border-t border-borderSubtle">
                      <strong>Estimated Pay:</strong> {salarySummary || "Not disclosed in posting"}
                      {showDistinctMarketContext ? ` · ${marketContext}` : ""}
                    </p>
                  </Card>
                )}

                {tab === "resume" && (
                  <Card className="p-4 space-y-2 text-xs">
                    <h3 className="text-sm font-semibold text-inkPrimary">Resume Tips</h3>
                    {blocks.tailoring_plan.priority_keywords.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {blocks.tailoring_plan.priority_keywords.map((kw) => (
                          <span key={kw} className="px-2 py-0.5 rounded-full bg-subtle font-mono text-[11px]">
                            {kw}
                          </span>
                        ))}
                      </div>
                    )}
                    <ul className="list-disc pl-4 text-inkSecondary space-y-1">
                      {blocks.tailoring_plan.elevate_bullets.map((b, i) => (
                        <li key={i} className="break-words">{b}</li>
                      ))}
                    </ul>
                  </Card>
                )}

                {tab === "interview" && (
                  <Card className="p-4 space-y-2 text-xs">
                    <h3 className="text-sm font-semibold text-inkPrimary">Interview Prep</h3>
                    <ul className="list-disc pl-4 text-inkSecondary space-y-1">
                      {blocks.star_prep.recommended_prompts.map((p, i) => (
                        <li key={i} className="break-words">{p}</li>
                      ))}
                    </ul>
                  </Card>
                )}

                {tab === "trust" && (
                  <Card className="p-4 space-y-2 text-xs">
                    <h3 className="text-sm font-semibold text-inkPrimary flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-statusLive" /> Trust Check
                    </h3>
                    <p className="font-mono tabular-nums text-inkSecondary">
                      Reposts (90d): {blocks.legitimacy_signals.repost_count_90d} · Direct company board:{" "}
                      {blocks.legitimacy_signals.is_direct_ats ? "Yes" : "No"}
                    </p>
                    {blocks.legitimacy_signals.risk_notes.map((n, idx) => (
                      <p key={idx} className="text-statusWarn break-words">{n}</p>
                    ))}
                  </Card>
                )}

                {tab === "answers" && (
                  <Card className="p-4 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-inkPrimary">Answers</h3>
                      <div className="flex items-center gap-2">
                        <OptimisticIndicator
                          active={draftMut.isPending}
                          label={
                            draftProgress
                              ? `${Math.round(draftProgress.elapsedMs / 1000)}s · ${draftProgress.stage}`
                              : "Drafting..."
                          }
                        />
                        <Button
                          size="sm"
                          variant="gold"
                          pill
                          data-testid="generate-draft-answers-btn"
                          onClick={() => draftMut.mutate()}
                          disabled={draftMut.isPending}
                        >
                          {blocks.draft_answers.generated ? "Regenerate Answers" : "Generate Draft Answers"}
                        </Button>
                      </div>
                    </div>
                    {blocks.draft_answers.generated ? (
                      <div className="space-y-2.5">
                        <textarea
                          readOnly
                          rows={4}
                          value={blocks.draft_answers.outreach_draft || ""}
                          className="w-full p-2.5 rounded-xl bg-canvas border border-borderSubtle text-inkPrimary font-sans text-xs"
                        />
                        {blocks.draft_answers.screening_answers?.length > 0 && (
                          <div className="space-y-1.5">
                            {blocks.draft_answers.screening_answers.map((qa, qi) => (
                              <div key={qi} className="p-2.5 rounded-xl bg-canvas border border-borderSubtle space-y-1">
                                <p className="font-semibold text-inkPrimary">Q: {qa.question}</p>
                                <p className="text-inkSecondary">{qa.answer}</p>
                              </div>
                            ))}
                          </div>
                        )}
                        <p className="text-[11px] text-inkSecondary">
                          Editable drafts only — HiredoT never sends emails or submits applications automatically.
                        </p>
                      </div>
                    ) : (
                      <p className="text-inkSecondary">
                        Click <strong>Generate Draft Answers</strong> to prepare editable outreach and screening replies on demand.
                      </p>
                    )}
                  </Card>
                )}
              </>
            )}
          </div>
        )}

        <details className="rounded-2xl bg-surface border border-borderSubtle p-4 text-xs group" data-testid="listing-details-toggle">
          <summary className="cursor-pointer font-semibold text-inkPrimary flex items-center justify-between list-none">
            <span>Listing details</span>
            <ChevronDown className="w-4 h-4 text-inkMuted transition-transform group-open:rotate-180" />
          </summary>
          <div className="pt-3 mt-3 border-t border-borderSubtle space-y-2 font-mono text-[11px] text-inkSecondary">
            <div>Source status: {job.status} · Direct board: {job.trust_pills.some((p) => p.toLowerCase().includes("direct ats")) ? "Yes" : "No"}</div>
            {ev && <div>Canonical match: {canonicalMatchPct ?? Math.round(ev.stage1_vector_score * 100)}% · Model: {ev.model_used}</div>}
            <div className="break-all">URL: {job.direct_apply_url}</div>
            <div className="pt-1">
              <Button size="sm" variant="secondary" pill onClick={() => livenessMut.mutate(job.id)} disabled={livenessMut.isPending}>
                <RefreshCw className="w-3.5 h-3.5" /> Check if still open
              </Button>
            </div>
          </div>
        </details>
      </div>
    </div>
  );
}

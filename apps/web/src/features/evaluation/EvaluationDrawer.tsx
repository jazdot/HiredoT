import { HiredoTLogo } from "../../components/HiredoTLogo";
import React, { useState } from "react";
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
  Sparkles,
  X,
} from "lucide-react";
import { api } from "../../api/client";
import { JitSetupBanner } from "../../components/JitSetupBanner";
import { cleanDisplayName } from "../../lib/format";
import type { CanonicalJobDTO } from "../../api/types";
import { Button, Card, OptimisticIndicator, PillTrack, TrustPill } from "../../components/ui";

type DrawerTab = "overview" | "skills" | "pay" | "resume" | "interview" | "trust" | "answers";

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
  const [useDeepEval, setUseDeepEval] = useState(false);
  const [evalProgress, setEvalProgress] = useState<{ stage: string; elapsedMs: number } | null>(null);
  const [draftProgress, setDraftProgress] = useState<{ stage: string; elapsedMs: number } | null>(null);

  const { data: evalList = [], isLoading } = useQuery({
    queryKey: ["evaluations"],
    queryFn: api.listEvaluations,
    enabled: Boolean(job),
  });
  const ev = evalList.find((e) => e.canonical_job_id === job?.id) || null;

  const evalMut = useMutation({
    mutationFn: (opts: { force_override?: boolean; use_deep?: boolean }) => {
      setEvalProgress({ stage: "Checking your fit...", elapsedMs: 0 });
      return api.evaluateJob(job!.id, {
        ...opts,
        onProgress: (stage, elapsedMs) => setEvalProgress({ stage, elapsedMs }),
      });
    },
    onSuccess: () => {
      setEvalProgress(null);
      qc.invalidateQueries({ queryKey: ["evaluations"] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["ai-usage"] });
    },
    onError: () => setEvalProgress(null),
  });

  const draftMut = useMutation({
    mutationFn: () => {
      setDraftProgress({ stage: "Drafting tailored answers...", elapsedMs: 0 });
      return api.generateDraftAnswers(ev!.id, {
        use_deep: useDeepEval,
        onProgress: (stage, elapsedMs) => setDraftProgress({ stage, elapsedMs }),
      });
    },
    onSuccess: () => {
      setDraftProgress(null);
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

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex justify-end" onClick={onClose}>
      <div
        className="w-full max-w-2xl bg-canvas h-full overflow-y-auto border-l border-borderSubtle p-4 sm:p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-borderSubtle">
          <div className="min-w-0">
            <p className="text-xs font-medium text-inkSecondary">{cleanDisplayName(job.company.name)}</p>
            <h2 className="text-lg font-bold text-inkPrimary truncate">{cleanDisplayName(job.title)}</h2>
            <div className="flex flex-wrap gap-1.5 mt-2">
              {job.trust_pills.map((p) => (
                <TrustPill key={p} label={p} />
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-subtle text-inkSecondary"
            aria-label="Close evaluation drawer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              pill
              onClick={() => evalMut.mutate({ force_override: true, use_deep: useDeepEval })}
              disabled={evalMut.isPending}
            >
              <Sparkles className="w-4 h-4" />
              {ev ? "Re-check Fit" : "Check Fit"}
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
              Apply Now <ExternalLink className="w-4 h-4" />
            </a>
            <label className="flex items-center gap-1.5 text-xs text-inkSecondary cursor-pointer select-none ml-1">
              <input
                type="checkbox"
                checked={useDeepEval}
                onChange={(e) => setUseDeepEval(e.target.checked)}
              />
              Thorough mode
            </label>
          </div>
          <OptimisticIndicator
            active={evalMut.isPending}
            label={
              evalProgress
                ? `${Math.round(evalProgress.elapsedMs / 1000)}s · ${evalProgress.stage}`
                : "Analyzing fit..."
            }
          />
        </div>

        <JitSetupBanner moduleId="eval_rules" />

        {isLoading && <p className="text-xs text-inkSecondary">Checking saved fit breakdown...</p>}

        {!isLoading && evalMut.isPending && !ev && (
          <Card className="p-6 flex items-center gap-4 border-gold/40 bg-goldSoft/40">
            <HiredoTLogo variant="mark" animation="loading" className="h-9 w-9 shrink-0" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-inkPrimary">
                {evalProgress && evalProgress.elapsedMs > 8000
                  ? "Scoring skills & gaps…"
                  : "Comparing your experience…"}
              </p>
              <p className="text-xs text-inkSecondary font-mono tabular-nums">
                {evalProgress ? `${Math.round(evalProgress.elapsedMs / 1000)}s elapsed` : "Starting analysis…"}
              </p>
            </div>
          </Card>
        )}

        {!isLoading && !evalMut.isPending && !ev && (
          <Card className="p-4 space-y-1">
            <p className="text-sm font-semibold text-inkPrimary">Ready to check fit</p>
            <p className="text-xs text-inkSecondary">
              Tap <strong>Check Fit</strong> above to compare your skills, experience, and salary match.
            </p>
          </Card>
        )}

        {ev && blocks && (
          <div className="space-y-3">
            <Card className="p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-inkSecondary font-semibold">
                    Fit Breakdown
                  </p>
                  <div className="flex items-baseline gap-2.5 mt-1">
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
                </div>
                <div className="text-right text-xs font-mono tabular-nums text-inkSecondary">
                  <div>{Math.round(ev.stage1_vector_score * 100)}% Match</div>
                </div>
              </div>

              {blocks.sub_scores_withheld ? (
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

            {!ev.stage1_passed && (
              <Card className="p-3.5 border-statusWarn/40 bg-statusWarn/10 text-xs space-y-1">
                <div className="font-semibold text-statusWarn flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" /> Deal-Breaker Alerts
                </div>
                <ul className="list-disc pl-4 text-inkSecondary">
                  {ev.stage1_reject_reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </Card>
            )}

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
                <p className="text-inkSecondary">{blocks.role_summary.real_scope}</p>
                <p className="text-inkSecondary">
                  <strong>Level:</strong> {blocks.level_strategy.target_band} vs {blocks.level_strategy.jd_band}
                </p>
                <p className="text-inkSecondary font-mono tabular-nums">
                  <strong>Pay:</strong> {blocks.comp_benchmark.salary_summary}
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
                        <p className="font-medium text-inkPrimary">{row.requirement}</p>
                        <p className="text-inkSecondary">{row.candidate_evidence}</p>
                        {row.mitigation_framing && (
                          <p className="text-inkMuted mt-0.5">{row.mitigation_framing}</p>
                        )}
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full font-mono uppercase shrink-0 self-start sm:self-center text-[10px] ${
                          row.gap_severity === "none"
                            ? "bg-statusLive/15 text-statusLive"
                            : row.gap_severity === "minor"
                            ? "bg-statusWarn/15 text-statusWarn"
                            : "bg-statusDanger/15 text-statusDanger"
                        }`}
                      >
                        {row.gap_severity === "none" ? "match" : row.gap_severity === "minor" ? "partial" : "gap"}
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
                <p className="text-inkSecondary">{blocks.level_strategy.positioning_advice}</p>
                <p className="text-inkSecondary font-mono tabular-nums pt-1 border-t border-borderSubtle">
                  <strong>Estimated Pay:</strong> {blocks.comp_benchmark.salary_summary} ({blocks.comp_benchmark.market_context})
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
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              </Card>
            )}

            {tab === "interview" && (
              <Card className="p-4 space-y-2 text-xs">
                <h3 className="text-sm font-semibold text-inkPrimary">Interview Prep</h3>
                {blocks.star_prep.recommended_prompts.length > 0 ? (
                  <ul className="list-disc pl-4 text-inkSecondary space-y-1">
                    {blocks.star_prep.recommended_prompts.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-inkSecondary">Add interview stories in Resume to link tailored examples here.</p>
                )}
              </Card>
            )}

            {tab === "trust" && (
              <Card className="p-4 space-y-2 text-xs">
                <h3 className="text-sm font-semibold text-inkPrimary flex items-center gap-1.5">
                  {blocks.legitimacy_signals.prompt_injection_detected ? (
                    <ShieldAlert className="w-4 h-4 text-statusDanger" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-statusLive" />
                  )}
                  Trust Check
                </h3>
                <p className="font-mono tabular-nums text-inkSecondary">
                  Reposts (90d): {blocks.legitimacy_signals.repost_count_90d} · Direct company board:{" "}
                  {blocks.legitimacy_signals.is_direct_ats ? "Yes" : "No"}
                </p>
                {blocks.legitimacy_signals.risk_notes.map((n, idx) => (
                  <p key={idx} className="text-statusWarn">{n}</p>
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
          </div>
        )}

        <details className="rounded-2xl bg-surface border border-borderSubtle p-4 text-xs group" data-testid="listing-details-toggle">
          <summary className="cursor-pointer font-semibold text-inkPrimary flex items-center justify-between list-none">
            <span>Listing details</span>
            <ChevronDown className="w-4 h-4 text-inkMuted transition-transform group-open:rotate-180" />
          </summary>
          <div className="pt-3 mt-3 border-t border-borderSubtle space-y-2 font-mono text-[11px] text-inkSecondary">
            <div>Source status: {job.status} · Direct board: {job.trust_pills.some((p) => p.toLowerCase().includes("direct ats")) ? "Yes" : "No"}</div>
            {ev && <div>Match similarity: {(ev.stage1_vector_score * 100).toFixed(0)}% · Model: {ev.model_used}</div>}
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

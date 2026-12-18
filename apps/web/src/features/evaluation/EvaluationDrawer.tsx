import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, CheckCircle2, FileCheck2, ShieldAlert, Sparkles, X } from "lucide-react";
import { api } from "../../api/client";
import type { CanonicalJobDTO } from "../../api/types";
import { Button, Card, OptimisticIndicator, TrustPill } from "../../components/ui";

export function EvaluationDrawer({
  job,
  onClose,
}: {
  job: CanonicalJobDTO | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [overrideReason, setOverrideReason] = useState("");
  const [useDeepEval, setUseDeepEval] = useState(false);
  const [evalProgress, setEvalProgress] = useState<{ stage: string; elapsedMs: number } | null>(null);

  const { data: evalList = [], isLoading, isError, error } = useQuery({
    queryKey: ["evaluations"],
    queryFn: api.listEvaluations,
    enabled: Boolean(job),
  });
  const ev = evalList.find((e) => e.canonical_job_id === job?.id) || null;

  const evalMut = useMutation({
    mutationFn: (opts: { force_override?: boolean; override_reason?: string; force_draft?: boolean; use_deep?: boolean }) => {
      setEvalProgress({ stage: "Queued for local LLM slot...", elapsedMs: 0 });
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

  if (!job) return null;

  const blocks = ev?.blocks_json;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex justify-end" onClick={onClose}>
      <div
        className="w-full max-w-2xl bg-canvas h-full overflow-y-auto border-l border-borderSubtle p-4 sm:p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-borderSubtle">
          <div className="min-w-0">
            <p className="text-xs font-medium text-inkSecondary">{job.company.name}</p>
            <h2 className="text-lg font-bold text-inkPrimary truncate">{job.title}</h2>
            <div className="flex flex-wrap gap-1.5 mt-2">
              {job.trust_pills.map((p) => (
                <TrustPill key={p} label={p} />
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-subtle text-inkSecondary"
            aria-label="Close evaluation drawer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              onClick={() =>
                evalMut.mutate({
                  force_override: true,
                  override_reason: overrideReason || undefined,
                  use_deep: useDeepEval,
                })
              }
              disabled={evalMut.isPending}
            >
              <Sparkles className="w-3.5 h-3.5" />
              {ev ? "Re-run 8-Block Eval" : "Run 8-Block Eval"}
            </Button>
            <label className="flex items-center gap-1.5 text-xs text-inkSecondary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={useDeepEval}
                onChange={(e) => setUseDeepEval(e.target.checked)}
              />
              Deep 32B
            </label>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                onClose();
                navigate(`/studio?job=${job.id}`);
              }}
            >
              <FileCheck2 className="w-3.5 h-3.5" />
              Tailor Resume
            </Button>
          </div>
          <OptimisticIndicator
            active={evalMut.isPending}
            label={
              evalProgress
                ? `${Math.round(evalProgress.elapsedMs / 1000)}s · ${evalProgress.stage}`
                : "Running 8-Block AI..."
            }
          />
        </div>

        {isLoading && <p className="text-xs text-inkSecondary">Checking cached evaluation...</p>}

        {!isLoading && !ev && (
          <Card className="p-4 space-y-2">
            <p className="text-sm font-medium text-inkPrimary">Not yet evaluated</p>
            <p className="text-xs text-inkSecondary">
              Click <strong>Run 8-Block Eval</strong> to run Stage-1 vector triage + A–H analysis and fresh liveness check.
              {(error as Error)?.message ? "" : ""}
            </p>
          </Card>
        )}

        {ev && blocks && (
          <div className="space-y-3">
            {/* Score Summary Card */}
            <Card className="p-4 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-inkSecondary font-semibold">
                  8-Block Fit Score
                </p>
                <div className="flex items-baseline gap-2.5 mt-1">
                  <span
                    className={`text-2xl font-mono font-bold tabular-nums ${
                      ev.overall_score >= 4.0 ? "text-gold" : "text-inkPrimary"
                    }`}
                  >
                    {Number(ev.overall_score).toFixed(1)} / 5.0
                  </span>
                  <span className="px-2 py-0.5 text-xs font-mono rounded bg-goldSoft text-gold uppercase">
                    {ev.recommendation.replace("_", " ")}
                  </span>
                </div>
              </div>
              <div className="text-right text-xs font-mono tabular-nums text-inkSecondary">
                <div>Stage-1 Vector: {(ev.stage1_vector_score * 100).toFixed(0)}%</div>
                <div className="flex items-center justify-end gap-1.5 mt-0.5">
                  <span>Model:</span>
                  <span
                    className={`px-1.5 py-0.5 rounded font-semibold ${
                      ev.model_used.includes("fallback")
                        ? "bg-statusWarn/15 text-statusWarn border border-statusWarn/40"
                        : "bg-goldSoft text-[#7A5714] dark:text-gold border border-gold/40"
                    }`}
                  >
                    {ev.model_used}
                  </span>
                </div>
              </div>
            </Card>

            {!ev.stage1_passed && (
              <Card className="p-3 border-statusWarn/40 bg-statusWarn/10 text-xs space-y-1">
                <div className="font-semibold text-statusWarn flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" /> Stage-1 Hard Rule Flags
                </div>
                <ul className="list-disc pl-4 text-inkSecondary">
                  {ev.stage1_reject_reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </Card>
            )}

            {/* Block A & C & D */}
            <Card className="p-4 space-y-2 text-xs">
              <h3 className="text-sm font-semibold text-inkPrimary">A. Role & Domain Summary</h3>
              <p className="text-inkSecondary">{blocks.role_summary.real_scope}</p>
              <p className="text-inkSecondary">
                <strong>Level:</strong> {blocks.level_strategy.target_band} vs {blocks.level_strategy.jd_band} —{" "}
                {blocks.level_strategy.positioning_advice}
              </p>
              <p className="text-inkSecondary font-mono tabular-nums">
                <strong>Comp:</strong> {blocks.comp_benchmark.salary_summary} ({blocks.comp_benchmark.market_context})
              </p>
            </Card>

            {/* Block B */}
            <Card className="p-4 space-y-2 text-xs">
              <h3 className="text-sm font-semibold text-inkPrimary">B. Requirement Match & Gap Mitigation</h3>
              <div className="space-y-2">
                {blocks.req_match_gaps.map((g, idx) => (
                  <div key={idx} className="p-2.5 rounded bg-canvas border border-borderSubtle space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-inkPrimary">{g.requirement}</span>
                      <span className="font-mono text-[11px] uppercase px-1.5 py-0.5 rounded bg-subtle text-inkSecondary">
                        gap: {g.gap_severity}
                      </span>
                    </div>
                    <p className="text-inkSecondary">Evidence: {g.candidate_evidence}</p>
                    <p className="text-inkSecondary">Framing: {g.mitigation_framing}</p>
                  </div>
                ))}
              </div>
            </Card>

            {/* Block E & F */}
            <Card className="p-4 space-y-2 text-xs">
              <h3 className="text-sm font-semibold text-inkPrimary">E & F. Tailoring Plan & STAR Hooks</h3>
              {blocks.tailoring_plan.priority_keywords.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {blocks.tailoring_plan.priority_keywords.map((kw) => (
                    <span key={kw} className="px-2 py-0.5 rounded bg-subtle font-mono text-[11px]">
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

            {/* Block G Legitimacy */}
            <Card className="p-4 space-y-2 text-xs">
              <h3 className="text-sm font-semibold text-inkPrimary flex items-center gap-1.5">
                {blocks.legitimacy_signals.prompt_injection_detected ? (
                  <ShieldAlert className="w-4 h-4 text-statusDanger" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-statusLive" />
                )}
                G. Legitimacy & Risk Audit
              </h3>
              <p className="font-mono tabular-nums text-inkSecondary">
                Reposts (90d): {blocks.legitimacy_signals.repost_count_90d} · Direct ATS:{" "}
                {blocks.legitimacy_signals.is_direct_ats ? "Yes" : "No"}
              </p>
              {blocks.legitimacy_signals.risk_notes.map((n, idx) => (
                <p key={idx} className="text-statusWarn">
                  {n}
                </p>
              ))}
            </Card>

            {/* Block H Conditional Drafts */}
            <Card className="p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-inkPrimary">H. Human-Editable Outreach Draft</h3>
                {!blocks.draft_answers.generated && (
                  <Button
                    size="sm"
                    variant="gold"
                    onClick={() => evalMut.mutate({ force_override: true, force_draft: true })}
                  >
                    Override & Draft
                  </Button>
                )}
              </div>
              {blocks.draft_answers.generated ? (
                <textarea
                  readOnly
                  rows={4}
                  value={blocks.draft_answers.outreach_draft || ""}
                  className="w-full p-2.5 rounded bg-canvas border border-borderSubtle text-inkPrimary font-sans text-xs"
                />
              ) : (
                <p className="text-inkSecondary">{blocks.draft_answers.reason}</p>
              )}
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}

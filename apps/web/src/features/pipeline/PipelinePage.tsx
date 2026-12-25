import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { AddJobModal } from "../../components/AddJobModal";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, ExternalLink, KanbanSquare, List, MessageSquare, RotateCcw, X } from "lucide-react";
import { api } from "../../api/client";
import { HorizontalScrollStrip } from "../../components/HorizontalScrollStrip";
import { JitSetupBanner } from "../../components/JitSetupBanner";
import type { ApplicationDTO, ApplicationStage } from "../../api/types";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  OptimisticIndicator,
  SkeletonList,
} from "../../components/ui";

const STAGES: Array<{ id: ApplicationStage; label: string }> = [
  { id: "saved", label: "Saved" },
  { id: "evaluating", label: "Evaluating" },
  { id: "ready", label: "Ready" },
  { id: "applied", label: "Applied" },
  { id: "assessment", label: "Assessment" },
  { id: "interview", label: "Interview" },
  { id: "offer", label: "Offer" },
  { id: "rejected", label: "Rejected" },
  { id: "ghosted", label: "Ghosted" },
];

export function PipelinePage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [addJobOpen, setAddJobOpen] = useState(false);
  const [view, setView] = useState<"kanban" | "table">("kanban");
  const [selectedApp, setSelectedApp] = useState<ApplicationDTO | null>(null);
  const [notesDraft, setNotesDraft] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [undoToast, setUndoToast] = useState<{ id: string; title: string; fromStage: ApplicationStage; toStage: ApplicationStage } | null>(null);

  const { data: apps = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ["applications"],
    queryFn: () => api.listApplications(),
  });

  const { data: pendingIntents = [] } = useQuery({
    queryKey: ["pending-apply-intents"],
    queryFn: api.listPendingIntents,
  });

  const resolveIntentMut = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "applied" | "dismiss" }) =>
      api.resolveApplyIntent(id, { action }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["pending-apply-intents"] });
      qc.invalidateQueries({ queryKey: ["applications"] });
      qc.invalidateQueries({ queryKey: ["onboarding-state"] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
    },
  });

  const { data: events = [] } = useQuery({
    queryKey: ["app-events", selectedApp?.id],
    queryFn: () => api.listApplicationEvents(selectedApp!.id),
    enabled: Boolean(selectedApp),
  });

  const moveMut = useMutation({
    mutationFn: ({ id, stage, notes_md }: { id: string; stage?: ApplicationStage; notes_md?: string; skipUndo?: boolean }) =>
      api.updateApplication(id, { stage, notes_md }),
    onMutate: async ({ id, stage, skipUndo }) => {
      if (!stage) return;
      await qc.cancelQueries({ queryKey: ["applications"] });
      const prev = qc.getQueryData<ApplicationDTO[]>(["applications"]);
      const current = (prev || []).find((a) => a.id === id);
      if (!skipUndo && current && current.stage !== stage) {
        setUndoToast({ id, title: current.job_title || "Application", fromStage: current.stage, toStage: stage });
      }
      qc.setQueryData<ApplicationDTO[]>(["applications"], (old) =>
        (old || []).map((a) => (a.id === id ? { ...a, stage } : a))
      );
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(["applications"], ctx.prev);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["applications"] });
      if (selectedApp) qc.invalidateQueries({ queryKey: ["app-events", selectedApp.id] });
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-full bg-subtle font-mono tabular-nums text-xs text-inkSecondary font-medium">
            {apps.length} tracked
          </span>
        </div>

        <div className="flex items-center gap-2">
          <OptimisticIndicator active={moveMut.isPending} label="Saving stage..." />
          <div className="inline-flex rounded-md border border-borderSubtle bg-surface p-0.5">
            <button
              type="button"
              onClick={() => setView("kanban")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded ${
                view === "kanban" ? "bg-subtle font-semibold text-inkPrimary" : "text-inkSecondary"
              }`}
            >
              <KanbanSquare className="w-3.5 h-3.5" /> Kanban
            </button>
            <button
              type="button"
              onClick={() => setView("table")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded ${
                view === "table" ? "bg-subtle font-semibold text-inkPrimary" : "text-inkSecondary"
              }`}
            >
              <List className="w-3.5 h-3.5" /> Table
            </button>
          </div>
        </div>
      </div>

      {pendingIntents.length > 0 && (
        <Card
          data-testid="pending-intents-card"
          className="p-4 border-gold/40 bg-goldSoft/45 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-inkPrimary">
              Finish marking applied ({pendingIntents.length})
            </h2>
          </div>
          <div className="space-y-2">
            {pendingIntents.map((intent) => (
              <div
                key={intent.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl bg-surface border border-borderSubtle"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-inkPrimary break-words">{intent.job_title}</p>
                  <p className="text-xs text-inkSecondary break-words">
                    {intent.company_name} · {intent.location_raw}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    size="sm"
                    pill
                    className="h-11"
                    data-testid={`mark-applied-intent-${intent.id}`}
                    onClick={() => resolveIntentMut.mutate({ id: intent.id, action: "applied" })}
                    disabled={resolveIntentMut.isPending}
                  >
                    Mark Applied
                  </Button>
                  <button
                    type="button"
                    aria-label={`Dismiss ${intent.job_title}`}
                    onClick={() => resolveIntentMut.mutate({ id: intent.id, action: "dismiss" })}
                    className="w-10 h-10 rounded-full hover:bg-subtle text-inkMuted flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <JitSetupBanner moduleId="pipeline_sync" />

      {isLoading ? (
        <SkeletonList count={4} />
      ) : isError ? (
        <ErrorState message={(error as Error).message} onRetry={() => refetch()} />
      ) : apps.length === 0 ? (
        <EmptyState
          title="No applications yet"
          description="Save a role from Jobs or paste a posting link to track every stage."
          action={
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2">
              <Button pill onClick={() => navigate("/feed")}>
                Browse Jobs
              </Button>
              <Button variant="secondary" pill onClick={() => setAddJobOpen(true)}>
                + Add Job Link
              </Button>
            </div>
          }
        />
      ) : view === "kanban" ? (
        <HorizontalScrollStrip edgeFromClassName="from-canvas" innerClassName="flex gap-3 pb-2">
          {STAGES.map((st) => {
            const colApps = apps.filter((a) => a.stage === st.id);
            return (
              <div
                key={st.id}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragId) {
                    moveMut.mutate({ id: dragId, stage: st.id });
                    setDragId(null);
                  }
                }}
                className="w-64 shrink-0 bg-subtle/60 border border-borderSubtle rounded-lg p-2.5 space-y-2"
              >
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-semibold text-inkPrimary">{st.label}</span>
                  <span className="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-surface text-inkSecondary border border-borderSubtle">
                    {colApps.length}
                  </span>
                </div>

                <div className="space-y-2 min-h-[120px]">
                  {colApps.map((a) => (
                    <Card
                      key={a.id}
                      draggable
                      onDragStart={() => setDragId(a.id)}
                      className="p-3 space-y-2 cursor-grab active:cursor-grabbing hover:border-borderStrong"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-inkPrimary truncate">
                            {a.job_title || "Role"}
                          </p>
                          <p className="text-[11px] text-inkSecondary truncate">
                            {a.company_name || "Company"}
                          </p>
                        </div>
                        {a.eval_score !== null && (
                          <span className="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-goldSoft text-gold">
                            {Number(a.eval_score).toFixed(1)}
                          </span>
                        )}
                      </div>

                      {a.silence_days_computed > 0 && (
                        <p className="text-[11px] font-mono tabular-nums text-statusWarn flex items-center gap-1">
                          <Clock className="w-3 h-3" /> No reply · {a.silence_days_computed}d
                        </p>
                      )}

                      <div className="flex items-center justify-between gap-1 pt-1 border-t border-borderSubtle">
                        <select
                          aria-label={`Stage for ${a.job_title}`}
                          value={a.stage}
                          onChange={(e) =>
                            moveMut.mutate({ id: a.id, stage: e.target.value as ApplicationStage })
                          }
                          className="text-[11px] bg-canvas border border-borderSubtle rounded px-1.5 py-0.5 text-inkPrimary"
                        >
                          {STAGES.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedApp(a);
                            setNotesDraft(a.notes_md || "");
                          }}
                          className="text-[11px] text-inkSecondary hover:text-inkPrimary inline-flex items-center gap-1"
                        >
                          <MessageSquare className="w-3 h-3" /> Details
                        </button>
                      </div>
                    </Card>
                  ))}
                </div>
              </div>
            );
          })}
        </HorizontalScrollStrip>
      ) : (
        <Card className="overflow-hidden">
          <HorizontalScrollStrip edgeFromClassName="from-surface" innerClassName="w-full">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-borderSubtle bg-subtle/50 text-inkSecondary">
              <tr>
                <th className="p-3 font-semibold">Role</th>
                <th className="p-3 font-semibold">Company</th>
                <th className="p-3 font-semibold">Stage</th>
                <th className="p-3 font-semibold">Fit</th>
                <th className="p-3 font-semibold">Silence</th>
                <th className="p-3 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borderSubtle">
              {apps.map((a) => (
                <tr key={a.id} className="hover:bg-subtle/40">
                  <td className="p-3 font-medium text-inkPrimary">{a.job_title || "Role"}</td>
                  <td className="p-3 text-inkSecondary">{a.company_name || "Company"}</td>
                  <td className="p-3">
                    <select
                      value={a.stage}
                      onChange={(e) =>
                        moveMut.mutate({ id: a.id, stage: e.target.value as ApplicationStage })
                      }
                      className="text-xs bg-canvas border border-borderSubtle rounded px-2 py-1"
                    >
                      {STAGES.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="p-3 font-mono tabular-nums">
                    {a.eval_score !== null ? Number(a.eval_score).toFixed(1) : "—"}
                  </td>
                  <td className="p-3 font-mono tabular-nums">
                    {a.silence_days_computed > 0 ? `${a.silence_days_computed}d` : "—"}
                  </td>
                  <td className="p-3 flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSelectedApp(a);
                        setNotesDraft(a.notes_md || "");
                      }}
                    >
                      Timeline
                    </Button>
                    {a.direct_apply_url && (
                      <a
                        href={a.direct_apply_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-inkSecondary hover:text-inkPrimary"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </HorizontalScrollStrip>
        </Card>
      )}

      {undoToast && (
        <div className="fixed bottom-20 lg:bottom-5 left-1/2 -translate-x-1/2 z-50">
          <Card className="px-4 py-2.5 flex items-center gap-3 border-gold/50 shadow-lg text-xs">
            <span>
              Moved <strong>{undoToast.title}</strong> to <strong className="capitalize">{undoToast.toStage}</strong>
            </span>
            <Button
              size="sm"
              variant="gold"
              onClick={() => {
                moveMut.mutate({ id: undoToast.id, stage: undoToast.fromStage, skipUndo: true });
                setUndoToast(null);
              }}
            >
              <RotateCcw className="w-3 h-3" /> Undo
            </Button>
            <button type="button" onClick={() => setUndoToast(null)} aria-label="Dismiss undo">
              <X className="w-3.5 h-3.5 text-inkSecondary" />
            </button>
          </Card>
        </div>
      )}

      {selectedApp && (
        <div className="fixed inset-0 z-50 bg-black/50 flex justify-end" onClick={() => setSelectedApp(null)}>
          <div
            className="w-full max-w-md bg-canvas h-full overflow-y-auto border-l border-borderSubtle p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-borderSubtle pb-3">
              <div>
                <h2 className="text-base font-bold text-inkPrimary">{selectedApp.job_title}</h2>
                <p className="text-xs text-inkSecondary">{selectedApp.company_name}</p>
              </div>
              <button type="button" onClick={() => setSelectedApp(null)}>
                <X className="w-4 h-4 text-inkSecondary" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-inkPrimary">Notes</label>
              <textarea
                rows={4}
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                className="w-full p-2.5 text-xs bg-surface border border-borderStrong rounded-md"
              />
              <Button
                size="sm"
                onClick={() => moveMut.mutate({ id: selectedApp.id, notes_md: notesDraft })}
              >
                Save Notes
              </Button>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-inkSecondary">
                Stage Audit History
              </h3>
              <div className="space-y-2">
                {events.map((ev) => (
                  <Card key={ev.id} className="p-2.5 text-xs flex items-center justify-between">
                    <span>
                      {ev.from_stage ? `${ev.from_stage} → ` : ""}
                      <strong>{ev.to_stage}</strong>{" "}
                      <span className="text-inkSecondary">({ev.trigger})</span>
                    </span>
                    <span className="font-mono text-[11px] text-inkSecondary tabular-nums">
                      {new Date(ev.created_at).toLocaleDateString()}
                    </span>
                  </Card>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
      <AddJobModal open={addJobOpen} onClose={() => setAddJobOpen(false)} />
    </div>
  );
}

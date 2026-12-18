import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Calendar, CheckSquare, Sparkles, Star, Users, X } from "lucide-react";
import { api } from "../../api/client";
import type { CompanySummaryDTO } from "../../api/types";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  SkeletonList,
  TrustPill,
} from "../../components/ui";

export function CrmPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"companies" | "contacts" | "interviews" | "tasks">("companies");
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null);
  const [useDeepGambit, setUseDeepGambit] = useState(false);
  const [gambitDraft, setGambitDraft] = useState<{ subject: string; body: string; model_used?: string } | null>(null);

  // Quick form states
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactRole, setContactRole] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskPriority, setTaskPriority] = useState<"low" | "medium" | "high">("medium");
  const [ivAppId, setIvAppId] = useState("");
  const [ivRound, setIvRound] = useState("Technical Screen");
  const [ivDate, setIvDate] = useState(() => new Date(Date.now() + 86400000).toISOString().slice(0, 16));

  const { data: companies = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ["crm-companies"],
    queryFn: () => api.listCompanies(),
  });
  const { data: dossier } = useQuery({
    queryKey: ["company-dossier", selectedCompanyId],
    queryFn: () => api.getCompanyDossier(selectedCompanyId!),
    enabled: Boolean(selectedCompanyId),
  });
  const { data: contacts = [] } = useQuery({ queryKey: ["contacts"], queryFn: api.listContacts });
  const { data: interviews = [] } = useQuery({ queryKey: ["interviews"], queryFn: api.listInterviews });
  const { data: tasks = [] } = useQuery({ queryKey: ["tasks"], queryFn: api.listTasks });
  const { data: apps = [] } = useQuery({ queryKey: ["applications"], queryFn: () => api.listApplications() });

  const watchMut = useMutation({
    mutationFn: (id: string) => api.toggleWatchlist(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["crm-companies"] });
      if (selectedCompanyId) qc.invalidateQueries({ queryKey: ["company-dossier", selectedCompanyId] });
    },
  });

  const gambitMut = useMutation({
    mutationFn: (comp: CompanySummaryDTO) =>
      api.gambitPitch({
        company_id: comp.id,
        signals_text: `Company ${comp.name} (${comp.domain || "tech"}) using ${comp.ats_provider || "direct"} hiring.`,
        use_deep: useDeepGambit,
      }),
    onSuccess: (res) => setGambitDraft({ subject: res.subject, body: res.body, model_used: res.model_used }),
  });

  const addContactMut = useMutation({
    mutationFn: () => api.createContact({ name: contactName, email: contactEmail || null, role_title: contactRole || null }),
    onSuccess: () => {
      setContactName("");
      setContactEmail("");
      setContactRole("");
      qc.invalidateQueries({ queryKey: ["contacts"] });
    },
  });

  const addTaskMut = useMutation({
    mutationFn: () => api.createTask({ title: taskTitle, priority: taskPriority }),
    onSuccess: () => {
      setTaskTitle("");
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });

  const toggleTaskMut = useMutation({
    mutationFn: ({ id, completed }: { id: string; completed: boolean }) =>
      api.updateTask(id, { completed }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  });

  const addInterviewMut = useMutation({
    mutationFn: () =>
      api.createInterview({
        application_id: ivAppId,
        round_name: ivRound,
        scheduled_at: new Date(ivDate).toISOString(),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["interviews"] }),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-inkPrimary">Career CRM &amp; Company Dossiers</h1>
          <p className="text-xs text-inkSecondary">
            Evidence-backed company responsiveness, watchlists, recruiter contacts, interviews, and daily tasks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 self-start">
          {tab === "companies" && (
            <label className="flex items-center gap-1.5 text-xs text-inkSecondary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={useDeepGambit}
                onChange={(e) => setUseDeepGambit(e.target.checked)}
              />
              Use Deep 32B Model
            </label>
          )}
          <div className="inline-flex rounded-md border border-borderSubtle bg-surface p-0.5">
          {[
            { id: "companies", label: "Companies" },
            { id: "contacts", label: "Contacts" },
            { id: "interviews", label: "Interviews" },
            { id: "tasks", label: "Tasks" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded ${
                tab === t.id ? "bg-subtle text-inkPrimary font-semibold" : "text-inkSecondary"
              }`}
            >
              {t.label}
            </button>
          ))}
          </div>
        </div>
      </div>

      {tab === "companies" && (
        isLoading ? <SkeletonList count={4} /> :
        isError ? <ErrorState message={(error as Error).message} onRetry={() => refetch()} /> :
        companies.length === 0 ? (
          <EmptyState title="No companies indexed yet" description="Capture or seed jobs to populate company dossiers." />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {companies.map((c) => (
              <Card key={c.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-inkPrimary">{c.name}</h2>
                    <p className="text-xs text-inkSecondary font-mono">{c.domain || c.slug}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => watchMut.mutate(c.id)}
                    aria-label={`Watchlist ${c.name}`}
                    className={`p-1.5 rounded border ${
                      c.watchlisted ? "border-gold/50 bg-goldSoft text-gold" : "border-borderSubtle text-inkSecondary"
                    }`}
                  >
                    <Star className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {c.on_time_sla_badge && <TrustPill label="Verified On-Time" />}
                  {c.ats_provider && <TrustPill label={`ATS: ${c.ats_provider}`} />}
                  <TrustPill
                    label={
                      c.median_response_hours !== null
                        ? `Replies in ~${Math.max(1, Math.round(c.median_response_hours / 24))}d (n=${c.response_sample_count})`
                        : `Samples: ${c.response_sample_count}/5 (k-anon)`
                    }
                  />
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <Button size="sm" variant="secondary" onClick={() => setSelectedCompanyId(c.id)}>
                    Open Dossier
                  </Button>
                  <Button size="sm" variant="gold" onClick={() => gambitMut.mutate(c)} disabled={gambitMut.isPending}>
                    <Sparkles className="w-3.5 h-3.5" /> {gambitMut.isPending ? "Drafting..." : "Gambit Draft"}
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )
      )}

      {tab === "contacts" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-3">
            <h2 className="text-sm font-bold text-inkPrimary flex items-center gap-1.5">
              <Users className="w-4 h-4" /> Add Contact
            </h2>
            <form
              className="space-y-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                addContactMut.mutate();
              }}
            >
              <input
                required
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="Full Name"
                className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
              />
              <input
                value={contactRole}
                onChange={(e) => setContactRole(e.target.value)}
                placeholder="Role (Technical Recruiter)"
                className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
              />
              <input
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="Email"
                className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
              />
              <Button type="submit" size="sm" className="w-full">Save Contact</Button>
            </form>
          </Card>

          <div className="lg:col-span-2 space-y-2.5">
            {contacts.length === 0 ? (
              <EmptyState title="No contacts yet" description="Recruiter emails parsed from Email Sync also appear here automatically." />
            ) : (
              contacts.map((ct) => (
                <Card key={ct.id} className="p-3.5 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold text-inkPrimary">{ct.name}</p>
                    <p className="text-inkSecondary">
                      {ct.role_title || ct.relationship} {ct.email ? `· ${ct.email}` : ""}
                    </p>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-subtle font-mono text-[11px]">{ct.relationship}</span>
                </Card>
              ))
            )}
          </div>
        </div>
      )}

      {tab === "interviews" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-3">
            <h2 className="text-sm font-bold text-inkPrimary flex items-center gap-1.5">
              <Calendar className="w-4 h-4" /> Log Interview Round
            </h2>
            <form
              className="space-y-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                addInterviewMut.mutate();
              }}
            >
              <select
                required
                value={ivAppId}
                onChange={(e) => setIvAppId(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
              >
                <option value="">Select Application...</option>
                {apps.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.job_title} ({a.company_name})
                  </option>
                ))}
              </select>
              <input
                required
                value={ivRound}
                onChange={(e) => setIvRound(e.target.value)}
                placeholder="Round Name"
                className="w-full px-2.5 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
              />
              <input
                required
                type="datetime-local"
                value={ivDate}
                onChange={(e) => setIvDate(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-canvas border border-borderStrong rounded font-mono"
              />
              <Button type="submit" size="sm" className="w-full" disabled={!ivAppId}>Schedule</Button>
            </form>
          </Card>

          <div className="lg:col-span-2 space-y-2.5">
            {interviews.length === 0 ? (
              <EmptyState title="No interviews scheduled" description="Log technical screens and onsite rounds here." />
            ) : (
              interviews.map((iv) => (
                <Card key={iv.id} className="p-3.5 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold text-inkPrimary">{iv.round_name}</p>
                    <p className="text-inkSecondary font-mono tabular-nums">
                      {new Date(iv.scheduled_at).toLocaleString()} ({iv.duration_mins} mins)
                    </p>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-subtle font-mono text-[11px]">
                    {iv.outcome || "upcoming"}
                  </span>
                </Card>
              ))
            )}
          </div>
        </div>
      )}

      {tab === "tasks" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-3">
            <h2 className="text-sm font-bold text-inkPrimary flex items-center gap-1.5">
              <CheckSquare className="w-4 h-4" /> New Task
            </h2>
            <form
              className="space-y-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                addTaskMut.mutate();
              }}
            >
              <input
                required
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="Follow up with hiring manager..."
                className="w-full px-2.5 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
              />
              <select
                value={taskPriority}
                onChange={(e) => setTaskPriority(e.target.value as "low" | "medium" | "high")}
                className="w-full px-2.5 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
              >
                <option value="high">High Priority</option>
                <option value="medium">Medium Priority</option>
                <option value="low">Low Priority</option>
              </select>
              <Button type="submit" size="sm" className="w-full">Add Task</Button>
            </form>
          </Card>

          <div className="lg:col-span-2 space-y-2">
            {tasks.length === 0 ? (
              <EmptyState title="All caught up" description="Create tasks to build your daily job-search momentum streak." />
            ) : (
              tasks.map((t) => (
                <Card key={t.id} className="p-3 flex items-center justify-between text-xs">
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(t.completed_at)}
                      onChange={(e) => toggleTaskMut.mutate({ id: t.id, completed: e.target.checked })}
                    />
                    <span className={t.completed_at ? "line-through text-inkSecondary" : "font-medium text-inkPrimary"}>
                      {t.title}
                    </span>
                  </label>
                  <span className="px-2 py-0.5 rounded bg-subtle font-mono text-[11px] uppercase">
                    {t.priority}
                  </span>
                </Card>
              ))
            )}
          </div>
        </div>
      )}

      {/* Company Dossier Modal */}
      {selectedCompanyId && dossier && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setSelectedCompanyId(null)}>
          <Card className="w-full max-w-xl p-5 space-y-4 max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-base font-bold text-inkPrimary">{dossier.company.name}</h2>
                <p className="text-xs text-inkSecondary font-mono">{dossier.company.domain}</p>
              </div>
              <button type="button" onClick={() => setSelectedCompanyId(null)}>
                <X className="w-4 h-4 text-inkSecondary" />
              </button>
            </div>
            <p className="text-xs text-inkSecondary">
              Live roles: <strong className="font-mono tabular-nums">{dossier.live_jobs.length}</strong> · Your applications:{" "}
              <strong className="font-mono tabular-nums">{dossier.application_count}</strong>
            </p>
            <div className="space-y-2">
              {dossier.live_jobs.map((j) => (
                <div key={j.id} className="p-2.5 rounded bg-canvas border border-borderSubtle text-xs flex justify-between">
                  <span className="font-medium text-inkPrimary">{j.title}</span>
                  <span className="font-mono text-inkSecondary">{j.work_mode}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* Gambit Draft Modal */}
      {gambitDraft && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setGambitDraft(null)}>
          <Card className="w-full max-w-lg p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-inkPrimary">Gambit Mode — Human-Editable Draft Only</h2>
                {gambitDraft.model_used && (
                  <p className="text-[11px] font-mono text-inkSecondary">Model: {gambitDraft.model_used}</p>
                )}
              </div>
              <button type="button" onClick={() => setGambitDraft(null)}>
                <X className="w-4 h-4 text-inkSecondary" />
              </button>
            </div>
            <p className="text-xs font-semibold text-inkPrimary">Subject: {gambitDraft.subject}</p>
            <textarea
              rows={7}
              defaultValue={gambitDraft.body}
              className="w-full p-2.5 text-xs bg-canvas border border-borderStrong rounded"
            />
            <p className="text-[11px] text-inkSecondary">
              HiredoT never sends employer emails automatically. Review, copy, and send manually.
            </p>
          </Card>
        </div>
      )}
    </div>
  );
}

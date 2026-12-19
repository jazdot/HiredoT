import React, { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Download, KeyRound, LogOut, Mail, RotateCcw, SlidersHorizontal, Upload } from "lucide-react";
import { api } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import { ProfileSetupPanel } from "./ProfileSetupPanel";
import { Button, Card, PillTrack } from "../../components/ui";

export function SettingsPage() {
  const { user, logout, workspaceRole, refreshUser } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get("tab") === "profile" ? "profile" : "config";

  const isEmployerWorkspace = workspaceRole === "employer";
  const canUseCandidateSync = Boolean(user && user.role !== "employer");

  const [fullName, setFullName] = useState(user?.full_name || "");
  const [dob, setDob] = useState(user?.date_of_birth || "");
  const [accountMsg, setAccountMsg] = useState<string | null>(null);
  const [accountErr, setAccountErr] = useState<string | null>(null);

  const [aiLane, setAiLane] = useState<"hiredot-fast" | "hiredot-deep">("hiredot-fast");

  const [provider, setProvider] = useState("openai_compatible");
  const [modelFast, setModelFast] = useState("hiredot-fast");
  const [modelDeep, setModelDeep] = useState("hiredot-deep");
  const [embeddingModel, setEmbeddingModel] = useState("gte-modernbert-base");
  const [baseUrl, setBaseUrl] = useState("http://10.120.11.164:8000/v1");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [budget, setBudget] = useState("25.00");

  const [newKeyName, setNewKeyName] = useState("");
  const [createdRawKey, setCreatedRawKey] = useState<string | null>(null);

  const [emSender, setEmSender] = useState("");
  const [emSubject, setEmSubject] = useState("");
  const [emBody, setEmBody] = useState("");
  const [imapHost, setImapHost] = useState("imap.gmail.com");
  const [imapUser, setImapUser] = useState("");
  const [imapPass, setImapPass] = useState("");
  const [imapMsg, setImapMsg] = useState<string | null>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      setFullName(user.full_name || "");
      setDob(user.date_of_birth || "");
    }
  }, [user]);

  const { data: aiConfigs = [] } = useQuery({ queryKey: ["ai-configs"], queryFn: api.listAiConfigs });
  const { data: apiKeys = [] } = useQuery({ queryKey: ["api-keys"], queryFn: api.listApiKeys });
  const { data: emailLogs = [] } = useQuery({
    queryKey: ["email-logs"],
    queryFn: api.listEmailLogs,
    enabled: canUseCandidateSync && !isEmployerWorkspace,
  });
  const { data: imapCfg } = useQuery({
    queryKey: ["imap-config"],
    queryFn: api.getImapConfig,
    enabled: canUseCandidateSync && !isEmployerWorkspace,
  });
  const { data: onbState } = useQuery({
    queryKey: ["onboarding-state"],
    queryFn: api.getOnboardingState,
    enabled: canUseCandidateSync && !isEmployerWorkspace,
  });

  useEffect(() => {
    const lane = onbState?.profile?.preferred_ai_lane;
    if (lane === "hiredot-deep") setAiLane("hiredot-deep");
    else if (lane === "hiredot-fast") setAiLane("hiredot-fast");
  }, [onbState?.profile?.preferred_ai_lane]);

  const updateAccountMut = useMutation({
    mutationFn: () =>
      api.updateMe({
        full_name: fullName.trim(),
        ...(dob ? { date_of_birth: dob } : {}),
      }),
    onSuccess: async () => {
      setAccountErr(null);
      setAccountMsg("Account details saved.");
      await refreshUser();
    },
    onError: (e: Error) => {
      setAccountMsg(null);
      setAccountErr(e.message);
    },
  });

  const laneMut = useMutation({
    mutationFn: (lane: "hiredot-fast" | "hiredot-deep") =>
      api.patchCandidateOnboarding({ preferred_ai_lane: lane }),
    onSuccess: (_, lane) => {
      setAiLane(lane);
      qc.invalidateQueries({ queryKey: ["onboarding-state"] });
      qc.invalidateQueries({ queryKey: ["profile"] });
    },
  });

  const saveAiMut = useMutation({
    mutationFn: () =>
      api.upsertAiConfig({
        provider,
        model_fast: modelFast,
        model_deep: modelDeep,
        embedding_model: embeddingModel || undefined,
        base_url: baseUrl || undefined,
        api_key: apiKeyInput || undefined,
        monthly_budget_usd: Number(budget) || 25,
        is_active: true,
      }),
    onSuccess: () => {
      setApiKeyInput("");
      qc.invalidateQueries({ queryKey: ["ai-configs"] });
    },
  });

  const createKeyMut = useMutation({
    mutationFn: () =>
      api.createApiKey({
        name: newKeyName.trim(),
        scopes: ["jobs:read", "jobs:write", "evaluations:write", "applications:read", "applications:write", "profile:read", "mcp:invoke"],
      }),
    onSuccess: (res) => {
      setNewKeyName("");
      setCreatedRawKey(res.raw_key);
      qc.invalidateQueries({ queryKey: ["api-keys"] });
    },
  });

  const deleteKeyMut = useMutation({
    mutationFn: (id: string) => api.deleteApiKey(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["api-keys"] }),
  });

  const testEmailMut = useMutation({
    mutationFn: () =>
      api.ingestInboundEmail({
        sender_email: emSender,
        subject: emSubject,
        body_text: emBody,
      }),
    onSuccess: () => {
      setEmSender("");
      setEmSubject("");
      setEmBody("");
      qc.invalidateQueries({ queryKey: ["email-logs"] });
      qc.invalidateQueries({ queryKey: ["applications"] });
      qc.invalidateQueries({ queryKey: ["notifications"] });
    },
  });

  const saveImapMut = useMutation({
    mutationFn: () =>
      api.upsertImapConfig({
        imap_host: imapHost,
        imap_port: 993,
        imap_username: imapUser,
        imap_password: imapPass || undefined,
        mailbox_folder: "INBOX",
        enabled: true,
      }),
    onSuccess: () => {
      setImapPass("");
      setImapMsg("Inbox connection encrypted and saved.");
      qc.invalidateQueries({ queryKey: ["imap-config"] });
    },
  });

  const undoEmailMut = useMutation({
    mutationFn: (id: string) => api.undoEmailLog(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["email-logs"] });
      qc.invalidateQueries({ queryKey: ["applications"] });
    },
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-inkPrimary">Settings</h1>
        {!isEmployerWorkspace && (
          <PillTrack
            size="sm"
            value={activeTab}
            onChange={(next) => {
              const sp = new URLSearchParams(searchParams);
              if (next === "config") sp.delete("tab");
              else sp.set("tab", next);
              setSearchParams(sp);
            }}
            items={[
              { id: "config", label: "Account & Tools" },
              { id: "profile", label: "Job Preferences" },
            ]}
          />
        )}
      </div>

      {!isEmployerWorkspace && activeTab === "profile" ? (
        <ProfileSetupPanel />
      ) : (
        <div className="space-y-4 max-w-3xl">
          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-bold text-inkPrimary">Account &amp; Preferences</h2>
            <form
              className="grid grid-cols-1 sm:grid-cols-2 gap-3.5"
              onSubmit={(e) => {
                e.preventDefault();
                updateAccountMut.mutate();
              }}
            >
              <div>
                <label htmlFor="acc-name" className="block text-xs font-medium text-inkSecondary mb-1">Full Name</label>
                <input
                  id="acc-name"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl"
                />
              </div>
              <div>
                <label htmlFor="acc-dob" className="block text-xs font-medium text-inkSecondary mb-1">Date of Birth</label>
                <input
                  id="acc-dob"
                  type="date"
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl font-mono tabular-nums"
                />
              </div>
              <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs">
                  {accountErr && <span className="text-statusDanger">{accountErr}</span>}
                  {accountMsg && <span className="text-statusLive">{accountMsg}</span>}
                </div>
                <Button type="submit" size="sm" pill disabled={updateAccountMut.isPending}>
                  Save Account
                </Button>
              </div>
            </form>
          </Card>

          {!isEmployerWorkspace && (
            <Card className="p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-inkMuted" />
                <h2 className="text-sm font-bold text-inkPrimary">Auto-Track Emails</h2>
              </div>
              <div className="p-3 rounded-xl bg-canvas border border-borderSubtle flex flex-wrap items-center justify-between gap-2 text-xs">
                <code className="font-mono text-inkPrimary truncate">{user?.inbound_track_alias}</code>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  pill
                  onClick={() => navigator.clipboard?.writeText(user?.inbound_track_alias || "")}
                >
                  Copy address
                </Button>
              </div>

              <details className="rounded-xl bg-canvas/60 border border-borderSubtle p-3 group">
                <summary className="cursor-pointer text-xs font-semibold text-inkPrimary flex items-center justify-between list-none">
                  <span>Connect Email Inbox (IMAP)</span>
                  <ChevronDown className="w-4 h-4 text-inkMuted transition-transform group-open:rotate-180" />
                </summary>
                <form
                  className="space-y-2.5 pt-3 mt-3 border-t border-borderSubtle"
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveImapMut.mutate();
                  }}
                >
                  <p className="text-xs text-inkSecondary">
                    Read-only scanning for interview and status updates.
                    {imapCfg?.enabled ? ` Connected: ${imapCfg.imap_username}.` : ""}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="imap-host" className="block text-xs font-medium text-inkSecondary mb-1">IMAP Host</label>
                      <input id="imap-host" value={imapHost} onChange={(e) => setImapHost(e.target.value)} className="w-full px-3 py-2 text-xs bg-surface border border-borderStrong rounded-xl font-mono" />
                    </div>
                    <div>
                      <label htmlFor="imap-user" className="block text-xs font-medium text-inkSecondary mb-1">IMAP Username</label>
                      <input id="imap-user" required value={imapUser} onChange={(e) => setImapUser(e.target.value)} className="w-full px-3 py-2 text-xs bg-surface border border-borderStrong rounded-xl" />
                    </div>
                  </div>
                  <input type="password" value={imapPass} onChange={(e) => setImapPass(e.target.value)} placeholder="App Password" className="w-full px-3 py-2 text-xs bg-surface border border-borderStrong rounded-xl font-mono" />
                  <Button type="submit" size="sm" variant="secondary" pill>Save Inbox</Button>
                  {imapMsg && <p className="text-xs text-statusLive">{imapMsg}</p>}
                </form>
              </details>

              <details className="rounded-xl bg-canvas/60 border border-borderSubtle p-3 group">
                <summary className="cursor-pointer text-xs font-semibold text-inkPrimary flex items-center justify-between list-none">
                  <span>Paste an email to track manually</span>
                  <ChevronDown className="w-4 h-4 text-inkMuted transition-transform group-open:rotate-180" />
                </summary>
                <form
                  className="space-y-2 pt-3 mt-3 border-t border-borderSubtle"
                  onSubmit={(e) => {
                    e.preventDefault();
                    testEmailMut.mutate();
                  }}
                >
                  <input required type="email" value={emSender} onChange={(e) => setEmSender(e.target.value)} placeholder="recruiter@company.com" className="w-full px-3 py-2 text-xs bg-surface border border-borderStrong rounded-xl" />
                  <input required value={emSubject} onChange={(e) => setEmSubject(e.target.value)} placeholder="Subject (e.g. Interview Invitation)" className="w-full px-3 py-2 text-xs bg-surface border border-borderStrong rounded-xl" />
                  <textarea required rows={2} value={emBody} onChange={(e) => setEmBody(e.target.value)} placeholder="Paste email body..." className="w-full p-2.5 text-xs bg-surface border border-borderStrong rounded-xl" />
                  <Button type="submit" size="sm" pill>Read Email</Button>
                </form>
                {emailLogs.length > 0 && (
                  <div className="space-y-1.5 mt-3 max-h-36 overflow-y-auto">
                    {emailLogs.map((l) => (
                      <div key={l.id} className="p-2 rounded-xl bg-surface border border-borderSubtle flex items-center justify-between text-xs gap-2">
                        <div className="min-w-0">
                          <p className="font-medium truncate">{l.subject}</p>
                          <p className="text-[11px] font-mono text-inkSecondary">{l.detected_stage || "other"}</p>
                        </div>
                        {l.previous_stage && !l.undone_at && (
                          <Button size="sm" variant="secondary" onClick={() => undoEmailMut.mutate(l.id)}>
                            <RotateCcw className="w-3 h-3" /> Undo
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </details>
            </Card>
          )}

          <Card className="p-5 space-y-3" data-testid="byok-settings-card">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-gold" />
              <h2 className="text-sm font-bold text-inkPrimary">AI Preferences</h2>
            </div>

            {!isEmployerWorkspace && (
              <div className="grid grid-cols-2 p-1 rounded-full bg-subtle border border-borderSubtle max-w-sm">
                <button
                  type="button"
                  onClick={() => laneMut.mutate("hiredot-fast")}
                  className={`py-1.5 px-3 rounded-full text-xs font-medium transition-colors ${
                    aiLane === "hiredot-fast" ? "bg-surface text-inkPrimary shadow-sm" : "text-inkSecondary"
                  }`}
                >
                  Standard (Fast)
                </button>
                <button
                  type="button"
                  onClick={() => laneMut.mutate("hiredot-deep")}
                  className={`py-1.5 px-3 rounded-full text-xs font-medium transition-colors ${
                    aiLane === "hiredot-deep" ? "bg-surface text-inkPrimary shadow-sm" : "text-inkSecondary"
                  }`}
                >
                  Thorough (Deep)
                </button>
              </div>
            )}

            <details className="rounded-2xl bg-canvas/60 border border-borderSubtle p-4 group" data-testid="advanced-settings-accordion">
              <summary className="cursor-pointer text-xs font-semibold text-inkPrimary flex items-center justify-between list-none">
                <span>Advanced (BYOK, API Keys &amp; Data)</span>
                <ChevronDown className="w-4 h-4 text-inkMuted transition-transform group-open:rotate-180" />
              </summary>
              <div className="space-y-4 pt-4 mt-3 border-t border-borderSubtle">
            <details className="rounded-xl bg-surface border border-borderSubtle p-3 group" data-testid="byok-drawer">
              <summary className="cursor-pointer text-xs font-semibold text-inkPrimary flex items-center justify-between list-none">
                <span>Use Your Own AI Key (BYOK)</span>
                <ChevronDown className="w-4 h-4 text-inkMuted transition-transform group-open:rotate-180" />
              </summary>
              <form
                className="space-y-3 pt-3 mt-3 border-t border-borderSubtle"
                onSubmit={(e) => {
                  e.preventDefault();
                  saveAiMut.mutate();
                }}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="byok-provider" className="block text-xs font-medium text-inkSecondary mb-1">Provider</label>
                    <select id="byok-provider" value={provider} onChange={(e) => setProvider(e.target.value)} className="w-full px-3 py-2 text-xs bg-surface border border-borderStrong rounded-xl">
                      <option value="openai_compatible">OpenAI-Compatible</option>
                      <option value="gemini">Google Gemini</option>
                      <option value="openai">OpenAI</option>
                      <option value="anthropic">Anthropic</option>
                      <option value="ollama">Local Ollama</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="byok-budget" className="block text-xs font-medium text-inkSecondary mb-1">Monthly Budget (USD)</label>
                    <input id="byok-budget" type="number" step="0.5" value={budget} onChange={(e) => setBudget(e.target.value)} className="w-full px-3 py-2 text-xs bg-surface border border-borderStrong rounded-xl font-mono tabular-nums" />
                  </div>
                  <div>
                    <label htmlFor="byok-fast" className="block text-xs font-medium text-inkSecondary mb-1">Fast Model</label>
                    <input id="byok-fast" value={modelFast} onChange={(e) => setModelFast(e.target.value)} className="w-full px-3 py-2 text-xs bg-surface border border-borderStrong rounded-xl font-mono" />
                  </div>
                  <div>
                    <label htmlFor="byok-deep" className="block text-xs font-medium text-inkSecondary mb-1">Deep Model</label>
                    <input id="byok-deep" value={modelDeep} onChange={(e) => setModelDeep(e.target.value)} className="w-full px-3 py-2 text-xs bg-surface border border-borderStrong rounded-xl font-mono" />
                  </div>
                  <div>
                    <label htmlFor="byok-base-url" className="block text-xs font-medium text-inkSecondary mb-1">API Base URL</label>
                    <input id="byok-base-url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} className="w-full px-3 py-2 text-xs bg-surface border border-borderStrong rounded-xl font-mono" />
                  </div>
                  <div>
                    <label htmlFor="byok-embed" className="block text-xs font-medium text-inkSecondary mb-1">Embedding Model</label>
                    <input id="byok-embed" value={embeddingModel} onChange={(e) => setEmbeddingModel(e.target.value)} className="w-full px-3 py-2 text-xs bg-surface border border-borderStrong rounded-xl font-mono" />
                  </div>
                </div>
                <div>
                  <label htmlFor="byok-api-key" className="block text-xs font-medium text-inkSecondary mb-1">API Key</label>
                  <input id="byok-api-key" type="password" value={apiKeyInput} onChange={(e) => setApiKeyInput(e.target.value)} placeholder="Leave blank to use default" className="w-full px-3 py-2 text-xs bg-surface border border-borderStrong rounded-xl font-mono" />
                </div>
                <Button type="submit" size="sm" pill>Save AI Key</Button>
                {aiConfigs.map((c) => (
                  <div key={c.id} className="text-xs p-2 rounded-xl bg-surface border border-borderSubtle flex justify-between">
                    <span className="font-mono">{c.provider}: {c.model_deep}</span>
                    <span className={c.is_active ? "text-statusLive font-semibold" : "text-inkSecondary"}>{c.is_active ? "Active" : "Inactive"}</span>
                  </div>
                ))}
              </form>
            </details>
            <details className="rounded-xl bg-surface border border-borderSubtle p-3 group" data-testid="developer-integrations-drawer">
              <summary className="cursor-pointer text-xs font-semibold text-inkPrimary flex items-center justify-between list-none">
                <span>Developer &amp; Integrations</span>
                <ChevronDown className="w-4 h-4 text-inkMuted transition-transform group-open:rotate-180" />
              </summary>
              <div className="space-y-4 pt-3 mt-3 border-t border-borderSubtle">
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold text-inkPrimary flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5" /> Browser Extension &amp; API Keys
                  </h3>
                  <form
                    className="flex flex-col sm:flex-row gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      createKeyMut.mutate();
                    }}
                  >
                    <input required aria-label="API Key Name" value={newKeyName} onChange={(e) => setNewKeyName(e.target.value)} placeholder="Chrome Extension" className="flex-1 min-w-0 px-3 py-2 text-xs bg-surface border border-borderStrong rounded-xl" />
                    <Button type="submit" size="sm" pill className="whitespace-nowrap shrink-0">Create Key</Button>
                  </form>
                  {createdRawKey && (
                    <div className="p-2.5 rounded-xl bg-goldSoft border border-gold/40 text-xs font-mono break-all">
                      Copy once: <strong>{createdRawKey}</strong>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    {apiKeys.map((k) => (
                      <div key={k.id} className="p-2.5 rounded-xl bg-surface border border-borderSubtle flex items-center justify-between text-xs gap-2">
                        <div>
                          <span className="font-semibold text-inkPrimary">{k.name}</span>{" "}
                          <span className="font-mono text-inkSecondary">{k.key_prefix}…</span>
                        </div>
                        <button type="button" onClick={() => deleteKeyMut.mutate(k.id)} className="text-statusDanger text-[11px] hover:underline">
                          Revoke
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {!isEmployerWorkspace && (
                  <div className="pt-3 border-t border-borderSubtle space-y-2">
                    <h3 className="text-xs font-semibold text-inkPrimary">Export or Restore Data (ZIP)</h3>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <a href="/api/v1/export/zip" className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-full bg-[#18181B] text-[#F4F1EA] dark:bg-[#F4F1EA] dark:text-[#18181B]">
                        <Download className="w-3.5 h-3.5" /> Export Backup
                      </a>
                      <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-full border border-borderStrong bg-surface cursor-pointer hover:bg-subtle">
                        <Upload className="w-3.5 h-3.5" /> Import Backup
                        <input
                          type="file"
                          accept=".zip"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const res = await api.importZip(file);
                            setImportMsg(`Restored: ${JSON.stringify(res.counts)}`);
                            qc.invalidateQueries();
                          }}
                        />
                      </label>
                    </div>
                    {importMsg && <p className="text-xs text-statusLive font-mono">{importMsg}</p>}
                  </div>
                )}
              </div>
            </details>
              </div>
            </details>
          </Card>
        </div>
      )}


    </div>
  );
}

import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, KeyRound, LogOut, Mail, RotateCcw, ShieldCheck, Upload } from "lucide-react";
import { api } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import { Button, Card } from "../../components/ui";

export function SettingsPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();

  // BYOK LLM
  const [provider, setProvider] = useState("openai_compatible");
  const [modelFast, setModelFast] = useState("hiredot-fast");
  const [modelDeep, setModelDeep] = useState("hiredot-deep");
  const [embeddingModel, setEmbeddingModel] = useState("gte-modernbert-base");
  const [baseUrl, setBaseUrl] = useState("http://10.120.11.164:8000/v1");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [budget, setBudget] = useState("25.00");

  // API Key create
  const [newKeyName, setNewKeyName] = useState("");
  const [createdRawKey, setCreatedRawKey] = useState<string | null>(null);

  // Inbound Email Test
  const [emSender, setEmSender] = useState("");
  const [emSubject, setEmSubject] = useState("");
  const [emBody, setEmBody] = useState("");

  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [imapHost, setImapHost] = useState("imap.gmail.com");
  const [imapUser, setImapUser] = useState("");
  const [imapPass, setImapPass] = useState("");
  const [imapMsg, setImapMsg] = useState<string | null>(null);

  // Admin Access Codes
  const [acLabel, setAcLabel] = useState("");
  const [acMode, setAcMode] = useState<"temp_guest_login" | "invite_register">("temp_guest_login");
  const [acTtlHours, setAcTtlHours] = useState<number>(24);
  const [acMaxUses, setAcMaxUses] = useState<number>(1);
  const [acAllowLabLlm, setAcAllowLabLlm] = useState<boolean>(false);
  const [mintedCode, setMintedCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);

  const { data: aiConfigs = [] } = useQuery({ queryKey: ["ai-configs"], queryFn: api.listAiConfigs });
  const { data: apiKeys = [] } = useQuery({ queryKey: ["api-keys"], queryFn: api.listApiKeys });
  const { data: emailLogs = [] } = useQuery({ queryKey: ["email-logs"], queryFn: api.listEmailLogs });
  const { data: imapCfg } = useQuery({ queryKey: ["imap-config"], queryFn: api.getImapConfig });
  const { data: accessCodes = [] } = useQuery({
    queryKey: ["admin-access-codes"],
    queryFn: api.listAccessCodes,
    enabled: user?.role === "admin",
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
      setImapMsg("Read-only IMAP config encrypted & saved.");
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

  const createCodeMut = useMutation({
    mutationFn: () =>
      api.createAccessCode({
        label: acLabel.trim(),
        mode: acMode,
        allow_lab_llm: acAllowLabLlm,
        max_uses: Math.max(1, Number(acMaxUses) || 1),
        ttl_hours: acTtlHours,
      }),
    onSuccess: (res) => {
      setAcLabel("");
      setMintedCode(res.plaintext_code);
      setCopiedCode(false);
      qc.invalidateQueries({ queryKey: ["admin-access-codes"] });
    },
  });

  const revokeCodeMut = useMutation({
    mutationFn: (id: string) => api.revokeAccessCode(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-access-codes"] }),
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-inkPrimary">Settings, BYOK AI, Email Sync &amp; Portability</h1>
        <p className="text-xs text-inkSecondary">
          Encrypted BYOK model routing, dedicated inbound tracking alias, scoped API keys, and ZIP export/import.
        </p>
      </div>

      {user?.role === "admin" && (
        <Card className="p-4 space-y-3" data-testid="admin-access-codes-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-inkPrimary flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-gold" /> Access Codes &amp; Temporary Keys
              </h2>
              <p className="text-xs text-inkSecondary">
                Mint SHA-256 hashed expiring invite codes or temporary guest passkeys (plaintext shown once).
              </p>
            </div>
          </div>

          <form
            className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
            onSubmit={(e) => {
              e.preventDefault();
              createCodeMut.mutate();
            }}
          >
            <div className="sm:col-span-4">
              <label className="block text-[11px] font-medium text-inkSecondary mb-1">Label</label>
              <input
                required
                value={acLabel}
                onChange={(e) => setAcLabel(e.target.value)}
                placeholder="Recruiter Demo / Beta Invite"
                className="w-full px-2.5 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-[11px] font-medium text-inkSecondary mb-1">Mode</label>
              <select
                value={acMode}
                onChange={(e) => setAcMode(e.target.value as "temp_guest_login" | "invite_register")}
                className="w-full px-2.5 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
              >
                <option value="temp_guest_login">Temporary Guest Key</option>
                <option value="invite_register">Expiring Invite Code</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-inkSecondary mb-1">TTL</label>
              <select
                value={acTtlHours}
                onChange={(e) => setAcTtlHours(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 text-xs bg-canvas border border-borderStrong rounded font-mono tabular-nums"
              >
                <option value={1}>1h</option>
                <option value={24}>24h</option>
                <option value={168}>7d</option>
                <option value={720}>30d</option>
              </select>
            </div>
            <div className="sm:col-span-1">
              <label className="block text-[11px] font-medium text-inkSecondary mb-1">Uses</label>
              <input
                type="number"
                min={1}
                max={500}
                value={acMaxUses}
                onChange={(e) => setAcMaxUses(Number(e.target.value))}
                className="w-full px-2 py-1.5 text-xs bg-canvas border border-borderStrong rounded font-mono tabular-nums"
              />
            </div>
            <div className="sm:col-span-2 flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-[11px] text-inkSecondary cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={acAllowLabLlm}
                  onChange={(e) => setAcAllowLabLlm(e.target.checked)}
                  className="accent-gold"
                />
                Lab LLM
              </label>
              <Button type="submit" size="sm" disabled={createCodeMut.isPending}>
                Mint
              </Button>
            </div>
          </form>

          {mintedCode && (
            <div className="p-2.5 rounded bg-goldSoft border border-gold/40 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-mono break-all text-inkPrimary">
                Copy once: <strong>{mintedCode}</strong>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard?.writeText(mintedCode);
                  setCopiedCode(true);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-borderStrong bg-surface text-[11px] font-medium"
              >
                <Copy className="w-3 h-3" /> {copiedCode ? "Copied" : "Copy"}
              </button>
            </div>
          )}

          <div className="space-y-1.5">
            {accessCodes.map((c) => (
              <div
                key={c.id}
                className="p-2 rounded bg-canvas border border-borderSubtle flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-inkPrimary">{c.label}</span>
                  <span className="font-mono text-inkSecondary">{c.code_prefix}…</span>
                  <span className="px-1.5 py-0.5 rounded bg-subtle text-[10px] font-mono text-inkSecondary">
                    {c.mode === "temp_guest_login" ? "guest_key" : "invite"}
                  </span>
                  {c.allow_lab_llm && (
                    <span className="px-1.5 py-0.5 rounded bg-goldSoft text-[10px] font-mono text-[#7A5714] dark:text-gold">
                      Lab LLM
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 font-mono tabular-nums text-[11px]">
                  <span className="text-inkSecondary">
                    {c.use_count}/{c.max_uses} uses
                  </span>
                  <span className="text-inkMuted">exp {new Date(c.expires_at).toLocaleString()}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded uppercase font-semibold ${
                      c.status === "active"
                        ? "bg-statusLive/15 text-statusLive"
                        : "bg-statusDanger/10 text-statusDanger"
                    }`}
                  >
                    {c.status}
                  </span>
                  {c.status === "active" && (
                    <button
                      type="button"
                      onClick={() => revokeCodeMut.mutate(c.id)}
                      className="text-statusDanger hover:underline font-sans"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* BYOK LLM */}
        <Card className="p-4 sm:p-5 space-y-3" data-testid="byok-settings-card">
          <h2 className="text-sm font-bold text-inkPrimary">BYOK AI Provider</h2>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              saveAiMut.mutate();
            }}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="byok-provider" className="block text-xs font-medium text-inkSecondary mb-1">
                  Provider
                </label>
                <select
                  id="byok-provider"
                  value={provider}
                  onChange={(e) => {
                    const next = e.target.value;
                    setProvider(next);
                    if (next === "openai_compatible") {
                      setModelFast("hiredot-fast");
                      setModelDeep("hiredot-deep");
                      setEmbeddingModel("gte-modernbert-base");
                      if (!baseUrl) setBaseUrl("http://10.120.11.164:8000/v1");
                    } else if (next === "gemini") {
                      setModelFast("gemini-2.5-flash");
                      setModelDeep("gemini-2.5-pro");
                    }
                  }}
                  className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                >
                  <option value="openai_compatible">OpenAI-Compatible (Self-Hosted LLM)</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="openai">OpenAI</option>
                  <option value="anthropic">Anthropic</option>
                  <option value="ollama">Local Ollama</option>
                </select>
              </div>
              <div>
                <label htmlFor="byok-budget" className="block text-xs font-medium text-inkSecondary mb-1">
                  Monthly Budget (USD)
                </label>
                <input
                  id="byok-budget"
                  type="number"
                  step="0.5"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  placeholder="25.00"
                  className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl font-mono tabular-nums text-inkPrimary"
                />
              </div>
              <div>
                <label htmlFor="byok-fast" className="block text-xs font-medium text-inkSecondary mb-1">
                  Fast Model
                </label>
                <input
                  id="byok-fast"
                  value={modelFast}
                  onChange={(e) => setModelFast(e.target.value)}
                  placeholder="hiredot-fast"
                  className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl font-mono text-inkPrimary"
                />
              </div>
              <div>
                <label htmlFor="byok-deep" className="block text-xs font-medium text-inkSecondary mb-1">
                  Deep Model
                </label>
                <input
                  id="byok-deep"
                  value={modelDeep}
                  onChange={(e) => setModelDeep(e.target.value)}
                  placeholder="hiredot-deep"
                  className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl font-mono text-inkPrimary"
                />
              </div>
              <div>
                <label htmlFor="byok-base-url" className="block text-xs font-medium text-inkSecondary mb-1">
                  API Base URL
                </label>
                <input
                  id="byok-base-url"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="http://10.120.11.164:8000/v1"
                  className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl font-mono text-inkPrimary"
                />
              </div>
              <div>
                <label htmlFor="byok-embed" className="block text-xs font-medium text-inkSecondary mb-1">
                  Embedding Model
                </label>
                <input
                  id="byok-embed"
                  value={embeddingModel}
                  onChange={(e) => setEmbeddingModel(e.target.value)}
                  placeholder="gte-modernbert-base"
                  className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl font-mono text-inkPrimary"
                />
              </div>
            </div>
            <div>
              <label htmlFor="byok-api-key" className="block text-xs font-medium text-inkSecondary mb-1">
                API Key (Fernet Encrypted)
              </label>
              <input
                id="byok-api-key"
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder="Leave blank to use server default"
                className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl font-mono text-inkPrimary"
              />
            </div>
            <Button type="submit" size="sm" pill>Save Active Provider</Button>
          </form>
          {aiConfigs.map((c) => (
            <div key={c.id} className="text-xs p-2 rounded bg-canvas border border-borderSubtle flex justify-between">
              <span className="font-mono">{c.provider}: {c.model_deep}</span>
              <span className={c.is_active ? "text-statusLive font-semibold" : "text-inkSecondary"}>
                {c.is_active ? "Active" : "Inactive"}
              </span>
            </div>
          ))}
        </Card>

        {/* Scoped API Keys */}
        <Card className="p-4 sm:p-5 space-y-3">
          <h2 className="text-sm font-bold text-inkPrimary flex items-center gap-1.5">
            <KeyRound className="w-4 h-4" /> Extension &amp; MCP API Keys
          </h2>
          <form
            className="flex flex-col sm:flex-row gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              createKeyMut.mutate();
            }}
          >
            <input
              required
              aria-label="API Key Name"
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              placeholder="Chrome Extension / Claude MCP"
              className="flex-1 min-w-0 px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
            <Button type="submit" size="sm" pill className="whitespace-nowrap shrink-0">Create Key</Button>
          </form>
          {createKeyMut.isError && (
            <p className="text-xs text-statusDanger">{(createKeyMut.error as Error).message}</p>
          )}
          {createdRawKey && (
            <div className="p-2.5 rounded bg-goldSoft border border-gold/40 text-xs font-mono break-all">
              Copy now (shown once): <strong>{createdRawKey}</strong>
            </div>
          )}
          <div className="space-y-1.5">
            {apiKeys.map((k) => (
              <div key={k.id} className="p-2.5 rounded-xl bg-canvas border border-borderSubtle flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-semibold text-inkPrimary">{k.name}</span>{" "}
                  <span className="font-mono text-inkSecondary">{k.key_prefix}…</span>
                </div>
                <button
                  type="button"
                  onClick={() => deleteKeyMut.mutate(k.id)}
                  className="text-statusDanger text-[11px] hover:underline"
                >
                  Revoke
                </button>
              </div>
            ))}
          </div>
        </Card>

        {/* Email Sync */}
        <Card className="p-4 space-y-3">
          <h2 className="text-sm font-bold text-inkPrimary flex items-center gap-1.5">
            <Mail className="w-4 h-4" /> Inbound Email Sync &amp; 1-Click Undo
          </h2>
          <div className="p-2.5 rounded bg-canvas border border-borderSubtle text-xs">
            <span className="text-inkSecondary">Your forwarding alias: </span>
            <code className="font-mono text-inkPrimary font-semibold">{user?.inbound_track_alias}</code>
          </div>
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              testEmailMut.mutate();
            }}
          >
            <input
              required
              type="email"
              value={emSender}
              onChange={(e) => setEmSender(e.target.value)}
              placeholder="Sender (recruiter@company.com)"
              className="w-full px-2.5 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
            />
            <input
              required
              value={emSubject}
              onChange={(e) => setEmSubject(e.target.value)}
              placeholder="Email Subject (e.g. Interview Invitation)"
              className="w-full px-2.5 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
            />
            <textarea
              required
              rows={2}
              value={emBody}
              onChange={(e) => setEmBody(e.target.value)}
              placeholder="Paste email body to parse..."
              className="w-full p-2 text-xs bg-canvas border border-borderStrong rounded"
            />
            <Button type="submit" size="sm">Parse Inbound Email</Button>
          </form>
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {emailLogs.map((l) => (
              <div key={l.id} className="p-2 rounded bg-canvas border border-borderSubtle flex items-center justify-between text-xs gap-2">
                <div className="min-w-0">
                  <p className="font-medium truncate">{l.subject}</p>
                  <p className="text-[11px] font-mono text-inkSecondary">
                    {l.detected_stage || "unclassified"} ({Math.round(l.confidence * 100)}%)
                  </p>
                </div>
                {l.previous_stage && !l.undone_at && (
                  <Button size="sm" variant="secondary" onClick={() => undoEmailMut.mutate(l.id)}>
                    <RotateCcw className="w-3 h-3" /> Undo
                  </Button>
                )}
              </div>
            ))}
          </div>
        </Card>

        {/* Optional Read-Only IMAP */}
        <Card className="p-4 space-y-3">
          <h2 className="text-sm font-bold text-inkPrimary">Optional Read-Only IMAP Sync</h2>
          <p className="text-xs text-inkSecondary">
            Connect an app password for read-only stage scanning (HiredoT never sends employer emails).
            {imapCfg?.enabled ? ` Currently enabled for ${imapCfg.imap_username}.` : ""}
          </p>
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              saveImapMut.mutate();
            }}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="imap-host" className="block text-xs font-medium text-inkSecondary mb-1">IMAP Host</label>
                <input
                  id="imap-host"
                  value={imapHost}
                  onChange={(e) => setImapHost(e.target.value)}
                  placeholder="imap.gmail.com"
                  className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl font-mono"
                />
              </div>
              <div>
                <label htmlFor="imap-user" className="block text-xs font-medium text-inkSecondary mb-1">IMAP Username</label>
                <input
                  id="imap-user"
                  required
                  value={imapUser}
                  onChange={(e) => setImapUser(e.target.value)}
                  placeholder="you@gmail.com"
                  className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl"
                />
              </div>
            </div>
            <input
              type="password"
              value={imapPass}
              onChange={(e) => setImapPass(e.target.value)}
              placeholder="App Password (Fernet encrypted)"
              className="w-full px-2.5 py-1.5 text-xs bg-canvas border border-borderStrong rounded font-mono"
            />
            <Button type="submit" size="sm" variant="secondary">Save IMAP Config</Button>
          </form>
          {imapMsg && <p className="text-xs text-statusLive">{imapMsg}</p>}
        </Card>

        {/* Export / Import */}
        <Card className="p-4 space-y-3">
          <h2 className="text-sm font-bold text-inkPrimary">Full Data Portability (ZIP)</h2>
          <p className="text-xs text-inkSecondary">
            Download your MasterProfile, STAR stories, applications, contacts, and tasks or restore from backup.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <a
              href="/api/v1/export/zip"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md bg-[#18181B] text-[#F4F1EA] dark:bg-[#F4F1EA] dark:text-[#18181B]"
            >
              <Download className="w-3.5 h-3.5" /> Export Backup ZIP
            </a>
            <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-borderStrong bg-surface cursor-pointer hover:bg-subtle">
              <Upload className="w-3.5 h-3.5" /> Import Backup ZIP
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
          <div className="pt-3 border-t border-borderSubtle flex items-center justify-between">
            <span className="text-xs text-inkMuted">Session controls</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              pill
              onClick={async () => {
                await logout();
                navigate("/login");
              }}
            >
              <LogOut className="w-3.5 h-3.5" /> Sign out
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}

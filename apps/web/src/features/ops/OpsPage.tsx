import React, { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  KeyRound,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Terminal,
  X,
} from "lucide-react";
import { api } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import { Button, Card, ErrorState, PillTrack, SkeletonList, cn } from "../../components/ui";
import { CrmPage } from "../crm/CrmPage";
import { AnalyticsPage } from "../analytics/AnalyticsPage";
import { SettingsPage } from "../settings/SettingsPage";
import { ProfileSetupPanel } from "../settings/ProfileSetupPanel";

type OpsTab = "logs" | "profile" | "settings" | "access" | "crm" | "analytics";

const DURATION_PRESETS = [
  { label: "1h", hours: 1 },
  { label: "6h", hours: 6 },
  { label: "24h", hours: 24 },
  { label: "3d", hours: 72 },
  { label: "7d", hours: 168 },
  { label: "30d", hours: 720 },
];

export function OpsPage({ defaultTab = "logs" }: { defaultTab?: OpsTab }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const paramTab = searchParams.get("tab") as OpsTab | null;
  const activeTab: OpsTab =
    paramTab && ["logs", "profile", "settings", "access", "crm", "analytics"].includes(paramTab)
      ? paramTab
      : defaultTab;

  const setTab = (next: OpsTab) => {
    const updated = new URLSearchParams(searchParams);
    updated.set("tab", next);
    setSearchParams(updated);
  };

  // Runner logs state
  const [expandedLogs, setExpandedLogs] = useState(false);
  const [copiedLogs, setCopiedLogs] = useState(false);

  const { data: runnerData, isLoading: logsLoading, isError: logsErr, error: logsError, refetch: refetchLogs } =
    useQuery({
      queryKey: ["ops-runner-logs"],
      queryFn: () => api.getRunnerLogs(40),
      enabled: activeTab === "logs",
    });

  const scanNowMut = useMutation({
    mutationFn: api.triggerOpsScanNow,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ops-runner-logs"] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["onboarding-state"] });
    },
  });

  // Admin Access Directory state
  const isAdmin = user?.role === "admin";
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "expired" | "revoked" | "exhausted">("all");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [acLabel, setAcLabel] = useState("");
  const [acMode, setAcMode] = useState<"temp_guest_login" | "invite_register">("temp_guest_login");
  const [acTtlHours, setAcTtlHours] = useState(24);
  const [customDatetime, setCustomDatetime] = useState("");
  const [acMaxUses, setAcMaxUses] = useState(1);
  const [acAllowLabLlm, setAcAllowLabLlm] = useState(false);
  const [mintedCode, setMintedCode] = useState<string | null>(null);
  const [copiedMint, setCopiedMint] = useState(false);

  const { data: accessCodes = [] } = useQuery({
    queryKey: ["admin-access-codes"],
    queryFn: api.listAccessCodes,
    enabled: isAdmin && activeTab === "access",
  });

  const createCodeMut = useMutation({
    mutationFn: () => {
      let ttl = acTtlHours;
      if (customDatetime) {
        const diffMs = new Date(customDatetime).getTime() - Date.now();
        ttl = Math.min(720, Math.max(1, Math.ceil(diffMs / 3600000)));
      }
      return api.createAccessCode({
        label: acLabel.trim(),
        mode: acMode,
        allow_lab_llm: acAllowLabLlm,
        max_uses: Math.max(1, acMaxUses),
        ttl_hours: ttl,
      });
    },
    onSuccess: (res) => {
      setAcLabel("");
      setCustomDatetime("");
      setMintedCode(res.plaintext_code);
      setCopiedMint(false);
      setSheetOpen(false);
      qc.invalidateQueries({ queryKey: ["admin-access-codes"] });
    },
  });

  const revokeCodeMut = useMutation({
    mutationFn: (id: string) => api.revokeAccessCode(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-access-codes"] }),
  });

  // Flattened Ops sub-tabs (CRM & Analytics have dedicated dock icons; keep accessible via deep link)
  const tabItems = useMemo(() => {
    const items: Array<{ id: OpsTab; label: string }> = [
      { id: "logs", label: "Runner & Logs" },
      { id: "profile", label: "Profile & Setup" },
      { id: "settings", label: "Settings" },
    ];
    if (isAdmin) items.splice(1, 0, { id: "access", label: "Access Directory" });
    if (activeTab === "crm") items.push({ id: "crm", label: "CRM" });
    if (activeTab === "analytics") items.push({ id: "analytics", label: "Analytics" });
    return items;
  }, [isAdmin, activeTab]);

  const filteredCodes = accessCodes.filter(
    (c) => statusFilter === "all" || c.status === statusFilter
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-inkPrimary">Ops Command Center</h1>
          <p className="text-xs text-inkSecondary">
            Scanner telemetry, profile calibration hub, BYOK routing &amp; access directory.
          </p>
        </div>
        {/* Scroll container with subtle edge fade */}
        <div className="relative max-w-full">
          <div className="overflow-x-auto pb-1 pr-4">
            <PillTrack items={tabItems} value={activeTab} onChange={setTab} size="sm" />
          </div>
        </div>
      </div>

      {activeTab === "crm" && <CrmPage />}
      {activeTab === "analytics" && <AnalyticsPage />}
      {activeTab === "profile" && <ProfileSetupPanel />}
      {activeTab === "settings" && <SettingsPage />}

      {/* Runner & Logs Console */}
      {activeTab === "logs" && (
        <div className="space-y-4" data-testid="ops-runner-logs">
          {logsLoading ? (
            <SkeletonList count={3} />
          ) : logsErr ? (
            <ErrorState message={(logsError as Error).message} onRetry={() => refetchLogs()} />
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  { label: "Runner", val: runnerData?.runner_status || "active" },
                  { label: "24h Scans", val: runnerData?.runs_24h ?? 0 },
                  { label: "Live Jobs", val: runnerData?.live_jobs ?? 0 },
                  { label: "Watchlisted", val: runnerData?.watchlisted_companies ?? 0 },
                ].map((m) => (
                  <Card key={m.label} className="p-4">
                    <p className="text-[11px] font-mono uppercase tracking-wider text-inkMuted">{m.label}</p>
                    <p className="text-lg font-mono font-bold tabular-nums text-inkPrimary mt-0.5 capitalize">
                      {m.val}
                    </p>
                  </Card>
                ))}
              </div>

              <Card className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-gold" />
                    <h2 className="text-sm font-bold text-inkPrimary">Live Ingestion &amp; AI Event Stream</h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      pill
                      disabled={scanNowMut.isPending}
                      onClick={() => scanNowMut.mutate()}
                    >
                      <RefreshCw className={cn("w-3.5 h-3.5", scanNowMut.isPending && "animate-spin")} />
                      {scanNowMut.isPending ? "Scanning..." : "Scan Now"}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      pill
                      onClick={async () => {
                        const txt = (runnerData?.logs || []).map((l) => l.line).join("\n");
                        await navigator.clipboard?.writeText(txt);
                        setCopiedLogs(true);
                        setTimeout(() => setCopiedLogs(false), 2000);
                      }}
                    >
                      {copiedLogs ? <Check className="w-3.5 h-3.5 text-statusLive" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedLogs ? "Copied" : "Copy Logs"}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      pill
                      onClick={() => setExpandedLogs((v) => !v)}
                    >
                      {expandedLogs ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                      {expandedLogs ? "Compact" : "Expand"}
                    </Button>
                  </div>
                </div>

                {scanNowMut.data && (
                  <p className="text-xs font-mono text-statusLive">
                    Scan {scanNowMut.data.status}: {scanNowMut.data.jobs_found} found ·{" "}
                    {scanNowMut.data.jobs_new} new · {scanNowMut.data.jobs_deduped} deduped
                  </p>
                )}

                <div
                  className={cn(
                    "rounded-[18px] bg-[#121214] text-[#F4F1EA] border border-[#2A2C34] p-4 font-mono text-[11px] leading-relaxed overflow-y-auto space-y-1",
                    expandedLogs ? "max-h-[520px]" : "max-h-72"
                  )}
                >
                  {(runnerData?.logs || []).length === 0 ? (
                    <p className="text-[#9A948C]">No ingestion or inference events recorded yet.</p>
                  ) : (
                    runnerData!.logs.map((entry, idx) => (
                      <div key={idx} className="break-all">
                        <span
                          className={
                            entry.level === "WARN" || entry.level === "ERROR"
                              ? "text-[#D4A853]"
                              : "text-[#C9C4BC]"
                          }
                        >
                          {entry.line}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </Card>
            </>
          )}
        </div>
      )}

      {/* Admin Access Directory */}
      {activeTab === "access" && isAdmin && (
        <div className="space-y-4" data-testid="ops-access-directory">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: "Total Keys", val: accessCodes.length },
              { label: "Active", val: accessCodes.filter((c) => c.status === "active").length },
              { label: "Invite Codes", val: accessCodes.filter((c) => c.mode === "invite_register").length },
              { label: "Guest Keys", val: accessCodes.filter((c) => c.mode === "temp_guest_login").length },
            ].map((s) => (
              <Card key={s.label} className="p-4">
                <p className="text-[11px] font-mono uppercase tracking-wider text-inkMuted">{s.label}</p>
                <p className="text-xl font-mono font-bold tabular-nums text-inkPrimary mt-0.5">{s.val}</p>
              </Card>
            ))}
          </div>

          <Card className="p-4 sm:p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {(["all", "active", "expired", "revoked", "exhausted"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={cn(
                      "dotrade-press px-3 py-1 rounded-full text-xs font-medium capitalize",
                      statusFilter === st ? "bg-inkPrimary text-canvas" : "bg-subtle text-inkSecondary"
                    )}
                  >
                    {st}
                  </button>
                ))}
              </div>
              <Button
                size="sm"
                pill
                data-testid="open-access-sheet-btn"
                onClick={() => setSheetOpen(true)}
              >
                <Plus className="w-3.5 h-3.5" /> Mint Key / Invite Code
              </Button>
            </div>

            {mintedCode && (
              <div className="p-3.5 rounded-2xl border border-gold bg-goldSoft flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7A5714] dark:text-gold">
                    Generated Code (Shown Once)
                  </p>
                  <code className="text-xs font-mono text-inkPrimary break-all">{mintedCode}</code>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  pill
                  onClick={async () => {
                    await navigator.clipboard?.writeText(mintedCode);
                    setCopiedMint(true);
                  }}
                >
                  {copiedMint ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedMint ? "Copied" : "Copy"}
                </Button>
              </div>
            )}

            <div className="divide-y divide-borderSubtle">
              {filteredCodes.length === 0 ? (
                <p className="text-xs text-inkSecondary py-6 text-center">No matching access codes.</p>
              ) : (
                filteredCodes.map((ac) => (
                  <div key={ac.id} className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-inkPrimary">{ac.label}</span>
                        <span className="font-mono text-inkMuted">{ac.code_prefix}...</span>
                        <span className="px-2 py-0.5 rounded-full bg-subtle font-mono text-[10px]">
                          {ac.mode === "invite_register" ? "Invite" : "Guest Key"}
                        </span>
                        <span
                          className={cn(
                            "px-2 py-0.5 rounded-full font-mono text-[10px] uppercase",
                            ac.status === "active"
                              ? "bg-statusLive/15 text-statusLive"
                              : "bg-statusDanger/10 text-statusDanger"
                          )}
                        >
                          {ac.status}
                        </span>
                      </div>
                      <p className="text-[11px] font-mono tabular-nums text-inkSecondary mt-0.5">
                        Uses: {ac.use_count}/{ac.max_uses} · Lab LLM: {ac.allow_lab_llm ? "On" : "Off"} · Expires:{" "}
                        {new Date(ac.expires_at).toLocaleString()}
                      </p>
                    </div>
                    {ac.status === "active" && (
                      <Button
                        size="sm"
                        variant="danger"
                        pill
                        onClick={() => revokeCodeMut.mutate(ac.id)}
                      >
                        Revoke
                      </Button>
                    )}
                  </div>
                ))
              )}
            </div>
          </Card>

          {sheetOpen && (
            <div
              className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
              onClick={() => setSheetOpen(false)}
            >
              <div
                data-testid="access-code-sheet"
                className="w-full sm:max-w-lg rounded-t-[24px] sm:rounded-[24px] bg-surface border border-borderSubtle shadow-2xl p-5 sm:p-6 space-y-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between pb-2 border-b border-borderSubtle">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-gold" />
                    <h3 className="text-sm font-bold text-inkPrimary">Mint Access Key or Invite Code</h3>
                  </div>
                  <button type="button" onClick={() => setSheetOpen(false)} aria-label="Close sheet">
                    <X className="w-4 h-4 text-inkSecondary" />
                  </button>
                </div>

                <form
                  className="space-y-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    createCodeMut.mutate();
                  }}
                >
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { id: "temp_guest_login" as const, title: "Temporary Guest Key", desc: "1-click short session" },
                      { id: "invite_register" as const, title: "Expiring Invite Code", desc: "Full account registration" },
                    ].map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setAcMode(m.id)}
                        className={cn(
                          "dotrade-press p-3 rounded-2xl border text-left space-y-0.5",
                          acMode === m.id ? "border-gold bg-goldSoft/45" : "border-borderSubtle bg-canvas"
                        )}
                      >
                        <p className="text-xs font-bold text-inkPrimary flex items-center gap-1.5">
                          <KeyRound className="w-3.5 h-3.5 text-gold" />
                          {m.title}
                        </p>
                        <p className="text-[11px] text-inkSecondary">{m.desc}</p>
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-inkSecondary mb-1">Label</label>
                      <input
                        required
                        value={acLabel}
                        onChange={(e) => setAcLabel(e.target.value)}
                        placeholder="Recruiter Demo / Phase 11 Pass"
                        className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-inkSecondary mb-1">Max Uses</label>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        value={acMaxUses}
                        onChange={(e) => setAcMaxUses(Number(e.target.value))}
                        className="w-full px-3 py-1.5 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-inkSecondary mb-1.5">Duration Preset</label>
                    <div className="flex flex-wrap gap-1.5 mb-2">
                      {DURATION_PRESETS.map((d) => (
                        <button
                          key={d.label}
                          type="button"
                          onClick={() => {
                            setAcTtlHours(d.hours);
                            setCustomDatetime("");
                          }}
                          className={cn(
                            "dotrade-press px-3 py-1 rounded-full text-xs font-mono border",
                            !customDatetime && acTtlHours === d.hours
                              ? "bg-inkPrimary text-canvas border-inkPrimary"
                              : "bg-canvas border-borderSubtle text-inkSecondary"
                          )}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="datetime-local"
                      aria-label="Custom exact expiry datetime"
                      value={customDatetime}
                      onChange={(e) => setCustomDatetime(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                    />
                  </div>

                  <label className="flex items-center gap-2 text-xs text-inkSecondary cursor-pointer">
                    <input
                      type="checkbox"
                      checked={acAllowLabLlm}
                      onChange={(e) => setAcAllowLabLlm(e.target.checked)}
                    />
                    Allow shared 10.120.11.164 Lab LLM inference
                  </label>

                  <Button type="submit" pill disabled={createCodeMut.isPending} className="w-full">
                    {createCodeMut.isPending ? "Minting SHA-256 Key..." : "Create Access Code"}
                  </Button>
                </form>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

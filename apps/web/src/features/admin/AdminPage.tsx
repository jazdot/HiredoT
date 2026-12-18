import React, { useState } from "react";
import { Navigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Play, RefreshCw, ShieldCheck, Terminal } from "lucide-react";
import { api } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import { HorizontalScrollStrip } from "../../components/HorizontalScrollStrip";
import { Button, Card, PillTrack, SkeletonList } from "../../components/ui";

export function AdminPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"access" | "runner">("access");

  const [acLabel, setAcLabel] = useState("");
  const [acMode, setAcMode] = useState<"temp_guest_login" | "invite_register">("temp_guest_login");
  const [acTtlHours, setAcTtlHours] = useState<number>(24);
  const [acMaxUses, setAcMaxUses] = useState<number>(1);
  const [acAllowLabLlm, setAcAllowLabLlm] = useState<boolean>(false);
  const [mintedCode, setMintedCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [scanResult, setScanResult] = useState<string | null>(null);

  if (user && user.role !== "admin") {
    return <Navigate to={user.role === "employer" ? "/employer/cockpit" : "/cockpit"} replace />;
  }

  const { data: accessCodes = [] } = useQuery({
    queryKey: ["admin-access-codes"],
    queryFn: api.listAccessCodes,
    enabled: user?.role === "admin",
  });

  const { data: runnerData, isLoading: logsLoading, refetch: refetchLogs } = useQuery({
    queryKey: ["ops-runner-logs"],
    queryFn: () => api.getRunnerLogs(40),
    enabled: user?.role === "admin",
  });

  const createCodeMut = useMutation({
    mutationFn: () =>
      api.createAccessCode({
        label: acLabel.trim(),
        mode: acMode,
        ttl_hours: acTtlHours,
        max_uses: acMaxUses,
        allow_lab_llm: acAllowLabLlm,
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

  const scanNowMut = useMutation({
    mutationFn: api.triggerOpsScanNow,
    onSuccess: (res) => {
      setScanResult(`Scanned · +${res.jobs_new} new / ${res.jobs_deduped} deduped (${res.status})`);
      refetchLogs();
      qc.invalidateQueries({ queryKey: ["jobs"] });
    },
  });

  return (
    <div className="space-y-5" data-testid="admin-console-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h1 className="text-xl font-bold text-inkPrimary">Admin</h1>
          <span className="px-2 py-0.5 rounded-full bg-goldSoft text-[#7A5714] dark:text-gold font-mono text-[11px] font-semibold uppercase">
            Console
          </span>
        </div>

        <PillTrack
          size="sm"
          value={tab}
          onChange={setTab}
          items={[
            { id: "access", label: "Access Directory", count: accessCodes.filter((c) => c.status === "active").length },
            { id: "runner", label: "Runner & Logs", count: runnerData?.runs_24h ?? 0 },
          ]}
        />
      </div>

      {tab === "access" && (
        <Card className="p-5 space-y-4" data-testid="admin-access-codes-card">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-gold" />
            <h2 className="text-sm font-bold text-inkPrimary">Access Directory</h2>
          </div>

          <form
            className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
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
                className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-[11px] font-medium text-inkSecondary mb-1">Mode</label>
              <select
                value={acMode}
                onChange={(e) => setAcMode(e.target.value as "temp_guest_login" | "invite_register")}
                className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl"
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
                className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl font-mono tabular-nums"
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
                className="w-full px-2.5 py-2 text-xs bg-canvas border border-borderStrong rounded-xl font-mono tabular-nums"
              />
            </div>
            <div className="sm:col-span-2 flex items-center justify-between gap-2 pb-1">
              <label className="flex items-center gap-1.5 text-xs text-inkSecondary cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={acAllowLabLlm}
                  onChange={(e) => setAcAllowLabLlm(e.target.checked)}
                />
                Lab LLM
              </label>
              <Button type="submit" size="sm" pill disabled={createCodeMut.isPending}>
                Mint
              </Button>
            </div>
          </form>

          {mintedCode && (
            <div className="p-3 rounded-2xl bg-goldSoft border border-gold/40 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-mono break-all text-inkPrimary">
                Copy once: <strong>{mintedCode}</strong>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard?.writeText(mintedCode);
                  setCopiedCode(true);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-borderStrong bg-surface text-[11px] font-medium"
              >
                <Copy className="w-3 h-3" /> {copiedCode ? "Copied" : "Copy"}
              </button>
            </div>
          )}

          <div className="space-y-2">
            {accessCodes.map((c) => (
              <div
                key={c.id}
                className="p-3 rounded-2xl bg-canvas border border-borderSubtle flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-inkPrimary">{c.label}</span>
                  <span className="font-mono text-inkSecondary">{c.code_prefix}…</span>
                  <span className="px-2 py-0.5 rounded-full bg-subtle text-[10px] font-mono text-inkSecondary">
                    {c.mode === "temp_guest_login" ? "guest_key" : "invite"}
                  </span>
                  {c.allow_lab_llm && (
                    <span className="px-2 py-0.5 rounded-full bg-goldSoft text-[10px] font-mono text-[#7A5714] dark:text-gold">
                      Lab LLM
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 font-mono tabular-nums text-[11px]">
                  <span className="text-inkSecondary">
                    {c.use_count}/{c.max_uses}
                  </span>
                  <span className="text-inkMuted">{new Date(c.expires_at).toLocaleString()}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full uppercase font-semibold ${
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

      {tab === "runner" && (
        <div className="space-y-4">
          {logsLoading ? (
            <SkeletonList count={2} />
          ) : (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <Card className="p-4">
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-inkMuted">Watchlist Scanner</p>
                  <p className="text-lg font-mono font-bold text-statusLive mt-1">
                    {runnerData?.runner_status || "active"}
                  </p>
                </Card>
                <Card className="p-4">
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-inkMuted">Runs (24h)</p>
                  <p className="text-2xl font-mono font-bold tabular-nums text-inkPrimary mt-1">
                    {runnerData?.runs_24h ?? 0}
                  </p>
                </Card>
                <Card className="p-4">
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-inkMuted">Live Jobs</p>
                  <p className="text-2xl font-mono font-bold tabular-nums text-inkPrimary mt-1">
                    {runnerData?.live_jobs ?? 0}
                  </p>
                </Card>
                <Card className="p-4">
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-inkMuted">Watchlists</p>
                  <p className="text-2xl font-mono font-bold tabular-nums text-gold mt-1">
                    {runnerData?.watchlisted_companies ?? 0}
                  </p>
                </Card>
              </div>

              <Card className="p-4 bg-[#121214] text-[#F4F1EA] border-[#2A2C34] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-mono">
                    <Terminal className="w-4 h-4 text-[#D4A853]" />
                    <span>Runner Telemetry</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="secondary" pill onClick={() => refetchLogs()}>
                      <RefreshCw className="w-3.5 h-3.5" /> Refresh
                    </Button>
                    <Button
                      size="sm"
                      variant="gold"
                      pill
                      disabled={scanNowMut.isPending}
                      onClick={() => scanNowMut.mutate()}
                    >
                      <Play className="w-3.5 h-3.5" /> {scanNowMut.isPending ? "Scanning..." : "Scan Watchlists Now"}
                    </Button>
                  </div>
                </div>
                {scanResult && <p className="text-xs font-mono text-[#D4A853]">{scanResult}</p>}
                <HorizontalScrollStrip edgeFromClassName="from-[#121214]" innerClassName="w-full">
                  <div className="max-h-80 overflow-y-auto font-mono text-[11px] leading-relaxed space-y-1 min-w-[600px]">
                    {(runnerData?.logs || []).length === 0 ? (
                      <p className="text-[#9A948C]">No runner logs recorded yet.</p>
                    ) : (
                      runnerData!.logs.map((entry, idx) => (
                        <div
                          key={idx}
                          className={
                            entry.level === "error"
                              ? "text-[#E05A5A]"
                              : entry.level === "warn"
                              ? "text-[#D4A853]"
                              : "text-[#C9C4BC]"
                          }
                        >
                          {entry.line}
                        </div>
                      ))
                    )}
                  </div>
                </HorizontalScrollStrip>
              </Card>
            </>
          )}
        </div>
      )}
    </div>
  );
}

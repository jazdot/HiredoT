import React from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { Card, ErrorState, SkeletonList } from "../../components/ui";

export function AnalyticsPage() {
  const { data: overview, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["analytics-overview"],
    queryFn: api.getAnalyticsOverview,
  });

  const { data: usage } = useQuery({
    queryKey: ["ai-usage"],
    queryFn: api.getAiUsage,
  });

  if (isLoading) return <SkeletonList count={4} />;
  if (isError) return <ErrorState message={(error as Error).message} onRetry={() => refetch()} />;

  const stages = overview ? Object.entries(overview.stage_counts) : [];
  const maxStage = Math.max(1, ...stages.map(([, c]) => c));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-inkPrimary">Funnel Analytics &amp; AI Cost Ledger</h1>
        <p className="text-xs text-inkSecondary">
          Stage velocity, rejection gap diagnostics, and transparent per-call LLM token telemetry.
        </p>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4">
          <p className="text-[11px] uppercase tracking-wider text-inkSecondary font-semibold">Applications</p>
          <p className="text-2xl font-mono font-bold tabular-nums text-inkPrimary mt-1">
            {overview?.total_applications ?? 0}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-[11px] uppercase tracking-wider text-inkSecondary font-semibold">Daily Streak</p>
          <p className="text-2xl font-mono font-bold tabular-nums text-gold mt-1">
            {overview?.daily_streak_days ?? 0}d
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-[11px] uppercase tracking-wider text-inkSecondary font-semibold">AI Calls Logged</p>
          <p className="text-2xl font-mono font-bold tabular-nums text-inkPrimary mt-1">
            {usage?.summary.total_calls ?? 0}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-[11px] uppercase tracking-wider text-inkSecondary font-semibold">Total AI Cost</p>
          <p className="text-2xl font-mono font-bold tabular-nums text-inkPrimary mt-1">
            ${(usage?.summary.total_cost_usd ?? 0).toFixed(4)}
          </p>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-3">
          <h2 className="text-sm font-bold text-inkPrimary">Conversion Funnel</h2>
          <div className="space-y-2">
            {stages.map(([stage, count]) => (
              <div key={stage} className="space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="capitalize text-inkPrimary">{stage}</span>
                  <span className="font-mono tabular-nums text-inkSecondary">{count}</span>
                </div>
                <div className="h-2 bg-subtle rounded overflow-hidden">
                  <div
                    className="h-full bg-gold transition-all"
                    style={{ width: `${(count / maxStage) * 100}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-4 space-y-3">
          <h2 className="text-sm font-bold text-inkPrimary">Rejection Pattern Gap Diagnostics</h2>
          {overview && overview.top_rejection_gaps.length > 0 ? (
            <div className="space-y-2">
              {overview.top_rejection_gaps.map((g) => (
                <div key={g.requirement} className="flex items-center justify-between text-xs p-2 rounded bg-canvas">
                  <span className="text-inkPrimary">{g.requirement}</span>
                  <span className="font-mono tabular-nums text-statusWarn">{g.count}x</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-inkSecondary">No recurring rejection gaps recorded yet.</p>
          )}
        </Card>
      </div>

      {/* AI Cost Ledger Table */}
      <Card className="overflow-hidden">
        <div className="p-4 border-b border-borderSubtle">
          <h2 className="text-sm font-bold text-inkPrimary">Recent AI Usage Ledger</h2>
        </div>
        <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
          <table className="w-full min-w-[640px] text-left text-xs">
          <thead className="bg-subtle/50 text-inkSecondary border-b border-borderSubtle">
            <tr>
              <th className="p-3">Feature</th>
              <th className="p-3">Provider / Model</th>
              <th className="p-3">Tokens (In/Out)</th>
              <th className="p-3">Latency</th>
              <th className="p-3">Cost (USD)</th>
              <th className="p-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-borderSubtle">
            {(usage?.logs || []).map((l) => (
              <tr key={l.id}>
                <td className="p-3 font-mono">{l.feature}</td>
                <td className="p-3 text-inkSecondary">
                  {l.provider}/{l.model}
                </td>
                <td className="p-3 font-mono tabular-nums">
                  {l.prompt_tokens} / {l.completion_tokens}
                </td>
                <td className="p-3 font-mono tabular-nums">{l.latency_ms}ms</td>
                <td className="p-3 font-mono tabular-nums">${Number(l.cost_usd).toFixed(6)}</td>
                <td className="p-3 font-mono">{l.status}</td>
              </tr>
            ))}
          </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

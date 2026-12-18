import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Users } from "lucide-react";
import { api } from "../../api/client";
import { HorizontalScrollStrip } from "../../components/HorizontalScrollStrip";
import { Card, EmptyState, PillTrack, SkeletonList } from "../../components/ui";

const STAGE_OPTS = ["applied", "assessment", "interview", "offer", "rejected"] as const;
type EmployerStage = (typeof STAGE_OPTS)[number];

export function EmployerApplicantsPage() {
  const qc = useQueryClient();
  const [stageFilter, setStageFilter] = useState<"all" | EmployerStage>("all");

  const { data, isLoading } = useQuery({
    queryKey: ["employer-applicants"],
    queryFn: api.listEmployerApplicants,
  });

  const stageMut = useMutation({
    mutationFn: ({ id, stage }: { id: string; stage: EmployerStage }) =>
      api.updateEmployerApplicantStage(id, stage),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["employer-applicants"] });
    },
  });

  if (isLoading) return <SkeletonList count={4} />;

  const items = data?.items || [];
  const filtered = stageFilter === "all" ? items : items.filter((a) => a.stage === stageFilter);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h1 className="text-xl font-bold text-inkPrimary">Applicants</h1>
          <span className="px-2 py-0.5 rounded-full bg-subtle font-mono tabular-nums text-xs text-inkSecondary">
            {data?.total_applicants ?? 0}
          </span>
        </div>
        <PillTrack
          size="sm"
          value={stageFilter}
          onChange={setStageFilter}
          items={[
            { id: "all", label: "All", count: items.length },
            { id: "applied", label: "Applied", count: items.filter((i) => i.stage === "applied").length },
            { id: "assessment", label: "Assessment", count: items.filter((i) => i.stage === "assessment").length },
            { id: "interview", label: "Interview", count: items.filter((i) => i.stage === "interview").length },
            { id: "offer", label: "Offer", count: items.filter((i) => i.stage === "offer").length },
            { id: "rejected", label: "Rejected", count: items.filter((i) => i.stage === "rejected").length },
          ]}
        />
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-inkMuted">Total</p>
          <p className="text-2xl font-mono font-bold tabular-nums text-inkPrimary mt-1">
            {data?.total_applicants ?? 0}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-inkMuted">Responded</p>
          <p className="text-2xl font-mono font-bold tabular-nums text-statusLive mt-1">
            {data?.responded_count ?? 0}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-inkMuted">SLA At Risk</p>
          <p className="text-2xl font-mono font-bold tabular-nums text-statusDanger mt-1">
            {data?.at_risk_count ?? 0}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-inkMuted">Committed SLA</p>
          <p className="text-2xl font-mono font-bold tabular-nums text-gold mt-1">
            {data?.sla_committed_days ?? 14}d
          </p>
        </Card>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Users className="w-7 h-7" />}
          title="No applicants in this stage"
          description="Submissions appear once candidates move a role to Applied."
        />
      ) : (
        <Card className="overflow-hidden">
          <HorizontalScrollStrip edgeFromClassName="from-surface" innerClassName="w-full">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="bg-subtle/60 border-b border-borderSubtle text-inkSecondary">
                <tr>
                  <th className="p-3.5 font-semibold">Candidate</th>
                  <th className="p-3.5 font-semibold">Role</th>
                  <th className="p-3.5 font-semibold">SLA Elapsed</th>
                  <th className="p-3.5 font-semibold">Response Status</th>
                  <th className="p-3.5 font-semibold">Stage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderSubtle">
                {filtered.map((app) => (
                  <tr key={app.application_id} className="hover:bg-subtle/40">
                    <td className="p-3.5 font-semibold text-inkPrimary">{app.candidate_name}</td>
                    <td className="p-3.5 text-inkSecondary">{app.job_title}</td>
                    <td className="p-3.5 font-mono tabular-nums text-inkPrimary">
                      {app.sla_hours_elapsed.toFixed(1)}h
                    </td>
                    <td className="p-3.5">
                      {app.first_response_at ? (
                        <span className="inline-flex items-center gap-1 text-statusLive font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Responded
                        </span>
                      ) : app.sla_at_risk ? (
                        <span className="inline-flex items-center gap-1 text-statusDanger font-medium">
                          <AlertTriangle className="w-3.5 h-3.5" /> At Risk
                        </span>
                      ) : (
                        <span className="text-inkMuted">Pending</span>
                      )}
                    </td>
                    <td className="p-3.5">
                      <select
                        value={app.stage}
                        onChange={(e) =>
                          stageMut.mutate({
                            id: app.application_id,
                            stage: e.target.value as EmployerStage,
                          })
                        }
                        className="px-2.5 py-1 text-xs bg-canvas border border-borderStrong rounded-lg"
                      >
                        {STAGE_OPTS.map((s) => (
                          <option key={s} value={s}>
                            {s.charAt(0).toUpperCase() + s.slice(1)}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </HorizontalScrollStrip>
        </Card>
      )}
    </div>
  );
}

import React from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Briefcase, Building2, Clock, Plus, Users } from "lucide-react";
import { api } from "../../api/client";
import { Button, Card, SkeletonList, TrustPill } from "../../components/ui";

export function EmployerCockpitPage() {
  const { data: ep, isLoading: epLoading } = useQuery({
    queryKey: ["employer-profile"],
    queryFn: api.getEmployerProfile,
  });

  const { data: jobs = [] } = useQuery({
    queryKey: ["employer-jobs"],
    queryFn: api.listEmployerJobs,
  });

  const { data: applicants } = useQuery({
    queryKey: ["employer-applicants"],
    queryFn: api.listEmployerApplicants,
  });

  if (epLoading) return <SkeletonList count={3} />;

  const liveJobs = jobs.filter((j) => j.status === "live");
  const slaDays = Number(ep?.sla_committed_days || applicants?.sla_committed_days || 14);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h1 className="text-xl font-bold text-inkPrimary">
            {ep?.configured ? String(ep.company_name) : "Employer Cockpit"}
          </h1>
          {Boolean(ep?.on_time_sla_badge) && <TrustPill label="Verified On-Time" />}
        </div>
        <div className="flex items-center gap-2">
          <Link to="/employer/roles?compose=1">
            <Button size="sm" pill>
              <Plus className="w-3.5 h-3.5" /> Post Role
            </Button>
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-inkMuted">Live Roles</p>
          <p className="text-2xl font-mono font-bold tabular-nums text-inkPrimary mt-1.5">{liveJobs.length}</p>
        </Card>
        <Card className="p-5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-inkMuted">Applicants</p>
          <p className="text-2xl font-mono font-bold tabular-nums text-inkPrimary mt-1.5">
            {applicants?.total_applicants ?? 0}
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-inkMuted">Responded</p>
          <p className="text-2xl font-mono font-bold tabular-nums text-statusLive mt-1.5">
            {applicants?.responded_count ?? 0}
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-inkMuted">SLA At Risk</p>
          <p
            className={`text-2xl font-mono font-bold tabular-nums mt-1.5 ${
              (applicants?.at_risk_count ?? 0) > 0 ? "text-statusDanger" : "text-gold"
            }`}
          >
            {applicants?.at_risk_count ?? 0}
            <span className="text-xs font-normal text-inkMuted ml-1.5">/ {slaDays}d SLA</span>
          </p>
        </Card>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Link to="/employer/roles" className="block">
          <Card className="p-5 h-full hover:border-borderStrong transition-colors flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="w-9 h-9 rounded-2xl bg-subtle flex items-center justify-center text-inkPrimary mb-2">
                <Briefcase className="w-4 h-4" />
              </div>
              <h2 className="text-sm font-bold text-inkPrimary">Direct Roles &amp; ATS</h2>
              <p className="text-xs font-mono tabular-nums text-inkSecondary">
                {jobs.length} {jobs.length === 1 ? "role" : "roles"} published
              </p>
            </div>
            <ArrowUpRight className="w-4 h-4 text-inkMuted shrink-0" />
          </Card>
        </Link>

        <Link to="/employer/applicants" className="block">
          <Card className="p-5 h-full hover:border-borderStrong transition-colors flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="w-9 h-9 rounded-2xl bg-subtle flex items-center justify-center text-inkPrimary mb-2">
                <Users className="w-4 h-4" />
              </div>
              <h2 className="text-sm font-bold text-inkPrimary">Applicant Queue</h2>
              <p className="text-xs font-mono tabular-nums text-inkSecondary">
                {applicants?.total_applicants ?? 0} active submissions
              </p>
            </div>
            <ArrowUpRight className="w-4 h-4 text-inkMuted shrink-0" />
          </Card>
        </Link>

        <Link to="/employer/company" className="block">
          <Card className="p-5 h-full hover:border-borderStrong transition-colors flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="w-9 h-9 rounded-2xl bg-subtle flex items-center justify-center text-inkPrimary mb-2">
                <Building2 className="w-4 h-4" />
              </div>
              <h2 className="text-sm font-bold text-inkPrimary">Company &amp; SLA</h2>
              <p className="text-xs font-mono text-inkSecondary">
                {ep?.configured ? String(ep.verified_domain) : "Setup required"}
              </p>
            </div>
            <ArrowUpRight className="w-4 h-4 text-inkMuted shrink-0" />
          </Card>
        </Link>
      </div>

      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-inkPrimary">Recent Roles</h2>
          <Link to="/employer/roles" className="text-xs text-inkSecondary hover:text-inkPrimary">
            Manage all
          </Link>
        </div>
        {jobs.length === 0 ? (
          <p className="text-xs text-inkSecondary">No roles published yet.</p>
        ) : (
          <div className="space-y-2">
            {jobs.slice(0, 5).map((j) => (
              <div
                key={j.id}
                className="p-3 rounded-2xl bg-canvas border border-borderSubtle flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-inkPrimary truncate">{j.title}</p>
                  <p className="text-[11px] font-mono text-inkMuted flex items-center gap-1.5 mt-0.5">
                    <Clock className="w-3 h-3" /> {j.work_mode} · {j.location_raw || "Flexible"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {j.trust_pills.map((p) => (
                    <TrustPill key={p} label={p} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

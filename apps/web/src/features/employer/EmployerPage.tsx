import React, { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { JitSetupBanner } from "../../components/JitSetupBanner";
import { ShieldCheck } from "lucide-react";
import { api } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import { Button, Card, EmptyState, SkeletonList, TrustPill } from "../../components/ui";

export function EmployerPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const empTrack = searchParams.get("emp_track") || "all";
  const empView = searchParams.get("view") || "roles";

  const [companyName, setCompanyName] = useState("");
  const [domain, setDomain] = useState("");
  const [slaDays, setSlaDays] = useState("14");
  const [title, setTitle] = useState("");
  const [applyUrl, setApplyUrl] = useState("");
  const [workMode, setWorkMode] = useState("remote");
  const [desc, setDesc] = useState("");
  const [atsUrl, setAtsUrl] = useState("");
  const [syncResult, setSyncResult] = useState<string | null>(null);

  const isEmployer = user?.role === "employer" || user?.role === "admin";

  const { data: ep, isLoading } = useQuery({
    queryKey: ["employer-profile"],
    queryFn: api.getEmployerProfile,
    enabled: isEmployer,
  });

  const { data: jobs = [] } = useQuery({
    queryKey: ["employer-jobs"],
    queryFn: api.listEmployerJobs,
    enabled: isEmployer,
  });

  const setupMut = useMutation({
    mutationFn: () =>
      api.setupEmployer({
        company_name: companyName,
        domain,
        sla_committed_days: Number(slaDays) || 14,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["employer-profile"] }),
  });

  const postJobMut = useMutation({
    mutationFn: () =>
      api.postEmployerJob({
        title,
        direct_apply_url: applyUrl,
        work_mode: workMode,
        description_raw: desc,
      }),
    onSuccess: () => {
      setTitle("");
      setApplyUrl("");
      setDesc("");
      qc.invalidateQueries({ queryKey: ["employer-jobs"] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
    },
  });

  const atsSyncMut = useMutation({
    mutationFn: () => api.syncEmployerAts(atsUrl),
    onSuccess: (res) => {
      setSyncResult(`Synced ${res.imported} ${res.imported === 1 ? "role" : "roles"} via ${res.provider || "ATS"}`);
      qc.invalidateQueries({ queryKey: ["employer-jobs"] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
    },
  });

  if (!isEmployer) {
    return (
      <EmptyState
        icon={<ShieldCheck className="w-8 h-8" />}
        title="Employer Portal Requires Employer Account"
        description="Register an employer account on the Sign-In screen to post direct jobs and earn the Verified On-Time SLA badge."
      />
    );
  }

  if (isLoading) return <SkeletonList count={3} />;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-inkPrimary">Employer Lite Portal</h1>
        <p className="text-xs text-inkSecondary">
          Post direct roles and commit to the 14-day On-Time SLA pledge for the Brushed Gold badge.
        </p>
      </div>

      <JitSetupBanner moduleId="employer_pipeline" />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-inkPrimary">Company Verification &amp; SLA Pledge</h2>
            {Boolean(ep?.on_time_sla_badge) && <TrustPill label="Verified On-Time" />}
          </div>
          {ep?.configured ? (
            <div className="text-xs text-inkSecondary space-y-1">
              <p>
                Company: <strong className="text-inkPrimary">{String(ep.company_name)}</strong>
              </p>
              <p className="font-mono">
                Domain: {String(ep.verified_domain)} · SLA: {String(ep.sla_committed_days)}d
              </p>
            </div>
          ) : null}

          <form
            className="space-y-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              setupMut.mutate();
            }}
          >
            <input
              required
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="Company Name"
              className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                required
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="company.com"
                className="px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded font-mono"
              />
              <input
                required
                type="number"
                value={slaDays}
                onChange={(e) => setSlaDays(e.target.value)}
                placeholder="SLA Days (<= 14)"
                className="px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded font-mono tabular-nums"
              />
            </div>
            <Button type="submit" size="sm">Save Employer Profile</Button>
          </form>
        </Card>

        <Card className="p-4 space-y-3">
          <h2 className="text-sm font-bold text-inkPrimary">Post Direct Role</h2>
          <form
            className="space-y-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              postJobMut.mutate();
            }}
          >
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Role Title"
              className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                required
                type="url"
                value={applyUrl}
                onChange={(e) => setApplyUrl(e.target.value)}
                placeholder="https://company.com/jobs/1"
                className="px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded font-mono"
              />
              <select
                value={workMode}
                onChange={(e) => setWorkMode(e.target.value)}
                className="px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
              >
                <option value="remote">Remote</option>
                <option value="hybrid">Hybrid</option>
                <option value="onsite">Onsite</option>
              </select>
            </div>
            <textarea
              required
              minLength={20}
              rows={3}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="Job description (min 20 chars)..."
              className="w-full p-2.5 text-xs bg-canvas border border-borderStrong rounded"
            />
            <Button type="submit" size="sm" disabled={!ep?.configured || postJobMut.isPending}>
              Publish Verified Role
            </Button>
          </form>
        </Card>
      </div>

      <Card className="p-4 space-y-3">
        <h2 className="text-sm font-bold text-inkPrimary">Public ATS Board Auto-Sync</h2>
        <form
          className="flex flex-col sm:flex-row gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            atsSyncMut.mutate();
          }}
        >
          <input
            required
            type="url"
            value={atsUrl}
            onChange={(e) => setAtsUrl(e.target.value)}
            placeholder="https://jobs.ashbyhq.com/your-company"
            className="flex-1 px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded font-mono"
          />
          <Button type="submit" size="sm" variant="secondary" disabled={!ep?.configured || atsSyncMut.isPending}>
            {atsSyncMut.isPending ? "Syncing..." : "Sync ATS Board"}
          </Button>
        </form>
        {syncResult && <p className="text-xs text-statusLive font-mono">{syncResult}</p>}
      </Card>

      <Card className="p-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-inkPrimary">
            {empView === "applicants"
              ? "Verified Direct Roles & Applicants"
              : empView === "sla"
              ? "SLA Tracked Roles"
              : "Your Published Roles"}
          </h2>
          <span className="text-[11px] font-mono text-inkMuted uppercase">{empTrack}</span>
        </div>
        {jobs.length === 0 ? (
          <p className="text-xs text-inkSecondary">No direct roles published yet.</p>
        ) : (
          jobs.filter((j) => empTrack === "all" || (empTrack === "closed" ? j.status !== "live" : j.status === "live")).map((j) => (
            <div key={j.id} className="p-2.5 rounded bg-canvas border border-borderSubtle flex items-center justify-between text-xs">
              <span className="font-semibold text-inkPrimary">{j.title}</span>
              <div className="flex gap-1.5">
                {j.trust_pills.map((p) => <TrustPill key={p} label={p} />)}
              </div>
            </div>
          ))
        )}
      </Card>
    </div>
  );
}

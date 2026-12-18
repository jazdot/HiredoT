import React, { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Briefcase, ExternalLink, Plus, RefreshCw } from "lucide-react";
import { api } from "../../api/client";
import { Button, Card, EmptyState, PillTrack, SkeletonList, TrustPill } from "../../components/ui";

export function EmployerRolesPage() {
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const [filter, setFilter] = useState<"all" | "live" | "closed">("all");
  const [showCompose, setShowCompose] = useState(searchParams.get("compose") === "1");
  useEffect(() => {
    if (searchParams.get("compose") === "1") setShowCompose(true);
  }, [searchParams]);

  const [title, setTitle] = useState("");
  const [applyUrl, setApplyUrl] = useState("");
  const [workMode, setWorkMode] = useState("remote");
  const [locationRaw, setLocationRaw] = useState("");
  const [desc, setDesc] = useState("");
  const [atsUrl, setAtsUrl] = useState("");
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const { data: ep } = useQuery({
    queryKey: ["employer-profile"],
    queryFn: api.getEmployerProfile,
  });

  const { data: jobs = [], isLoading } = useQuery({
    queryKey: ["employer-jobs"],
    queryFn: api.listEmployerJobs,
  });

  const postMut = useMutation({
    mutationFn: () =>
      api.postEmployerJob({
        title,
        direct_apply_url: applyUrl,
        work_mode: workMode,
        location_raw: locationRaw || undefined,
        description_raw: desc,
      }),
    onSuccess: () => {
      setTitle("");
      setApplyUrl("");
      setLocationRaw("");
      setDesc("");
      setFormError(null);
      setShowCompose(false);
      qc.invalidateQueries({ queryKey: ["employer-jobs"] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
    },
    onError: (e: Error) => setFormError(e.message),
  });

  const syncMut = useMutation({
    mutationFn: () => api.syncEmployerAts(atsUrl),
    onSuccess: (res) => {
      setSyncMsg(
        res.error
          ? `Sync blocked: ${res.error}`
          : `Synced ${res.imported} ${res.imported === 1 ? "role" : "roles"} via ${res.provider || "ATS"}`
      );
      qc.invalidateQueries({ queryKey: ["employer-jobs"] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
    },
    onError: (e: Error) => setSyncMsg(e.message),
  });

  const filtered = jobs.filter((j) =>
    filter === "all" ? true : filter === "live" ? j.status === "live" : j.status !== "live"
  );

  if (isLoading) return <SkeletonList count={3} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h1 className="text-xl font-bold text-inkPrimary">Roles</h1>
          {Boolean(ep?.on_time_sla_badge) && <TrustPill label="Verified On-Time" />}
          <span className="px-2 py-0.5 rounded-full bg-subtle font-mono tabular-nums text-xs text-inkSecondary">
            {jobs.length}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <PillTrack
            size="sm"
            value={filter}
            onChange={setFilter}
            items={[
              { id: "all", label: "All", count: jobs.length },
              { id: "live", label: "Live", count: jobs.filter((j) => j.status === "live").length },
              { id: "closed", label: "Closed", count: jobs.filter((j) => j.status !== "live").length },
            ]}
          />
          <Button size="sm" pill onClick={() => setShowCompose(true)}>
            <Plus className="w-3.5 h-3.5" /> Post Role
          </Button>
        </div>
      </div>

      {!ep?.configured && (
        <Card className="p-4 border-gold/40 bg-goldSoft flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-inkPrimary font-medium">Configure your company profile before posting direct roles.</span>
          <Link to="/employer/company">
            <Button size="sm" pill>Setup Company</Button>
          </Link>
        </Card>
      )}

      {showCompose && (
        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-bold text-inkPrimary">Publish Direct Role</h2>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              postMut.mutate();
            }}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Role Title"
                className="px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl"
              />
              <input
                required
                type="url"
                value={applyUrl}
                onChange={(e) => setApplyUrl(e.target.value)}
                placeholder="https://company.com/jobs/1"
                className="px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl font-mono"
              />
              <select
                value={workMode}
                onChange={(e) => setWorkMode(e.target.value)}
                className="px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl"
              >
                <option value="remote">Remote</option>
                <option value="hybrid">Hybrid</option>
                <option value="onsite">Onsite</option>
              </select>
              <input
                value={locationRaw}
                onChange={(e) => setLocationRaw(e.target.value)}
                placeholder="Location (optional)"
                className="px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl"
              />
            </div>
            <textarea
              required
              minLength={20}
              rows={4}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="Job description (min 20 chars)..."
              className="w-full p-3 text-xs bg-canvas border border-borderStrong rounded-xl"
            />
            {formError && <p className="text-xs text-statusDanger">{formError}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={() => setShowCompose(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" pill disabled={!ep?.configured || postMut.isPending}>
                {postMut.isPending ? "Publishing..." : "Publish Verified Role"}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card className="p-5 space-y-3">
        <h2 className="text-sm font-bold text-inkPrimary">Public ATS Board Sync</h2>
        <form
          className="flex flex-col sm:flex-row gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            syncMut.mutate();
          }}
        >
          <input
            required
            type="url"
            value={atsUrl}
            onChange={(e) => setAtsUrl(e.target.value)}
            placeholder="https://jobs.ashbyhq.com/your-company"
            className="flex-1 px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl font-mono"
          />
          <Button type="submit" size="sm" variant="secondary" pill disabled={!ep?.configured || syncMut.isPending}>
            <RefreshCw className="w-3.5 h-3.5" /> {syncMut.isPending ? "Syncing..." : "Sync Board"}
          </Button>
        </form>
        {syncMsg && <p className="text-xs font-mono text-inkSecondary">{syncMsg}</p>}
      </Card>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Briefcase className="w-7 h-7" />}
          title="No roles found"
          description="Publish a direct opening or sync your public ATS board."
        />
      ) : (
        <div className="space-y-2.5">
          {filtered.map((j) => (
            <Card key={j.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <p className="text-sm font-bold text-inkPrimary truncate">{j.title}</p>
                <p className="text-xs text-inkSecondary font-mono">
                  {j.work_mode} · {j.location_raw || j.location_country || "Flexible"} · {j.status}
                </p>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {j.trust_pills.map((p) => (
                    <TrustPill key={p} label={p} />
                  ))}
                </div>
              </div>
              <a
                href={j.direct_apply_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-inkPrimary hover:text-gold shrink-0"
              >
                Open URL <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

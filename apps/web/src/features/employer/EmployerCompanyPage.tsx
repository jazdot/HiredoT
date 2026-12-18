import React, { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2 } from "lucide-react";
import { api } from "../../api/client";
import { JitSetupBanner } from "../../components/JitSetupBanner";
import { Button, Card, SkeletonList, TrustPill } from "../../components/ui";

export function EmployerCompanyPage() {
  const qc = useQueryClient();
  const [companyName, setCompanyName] = useState("");
  const [domain, setDomain] = useState("");
  const [industry, setIndustry] = useState("");
  const [teamSize, setTeamSize] = useState("");
  const [atsBoardUrl, setAtsBoardUrl] = useState("");
  const [slaDays, setSlaDays] = useState("14");
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const { data: ep, isLoading } = useQuery({
    queryKey: ["employer-profile"],
    queryFn: api.getEmployerProfile,
  });

  useEffect(() => {
    if (!ep) return;
    if (ep.company_name) setCompanyName(String(ep.company_name));
    if (ep.verified_domain) setDomain(String(ep.verified_domain));
    if (ep.industry) setIndustry(String(ep.industry));
    if (ep.team_size) setTeamSize(String(ep.team_size));
    if (ep.ats_board_url) setAtsBoardUrl(String(ep.ats_board_url));
    if (ep.sla_committed_days) setSlaDays(String(ep.sla_committed_days));
  }, [ep]);

  const saveMut = useMutation({
    mutationFn: () =>
      api.patchEmployerOnboarding({
        company_name: companyName,
        domain,
        industry,
        team_size: teamSize,
        ats_board_url: atsBoardUrl || undefined,
        sla_committed_days: Number(slaDays) || 14,
        complete_onboarding: true,
      }),
    onSuccess: () => {
      setErrMsg(null);
      setSavedMsg("Company profile and SLA updated.");
      qc.invalidateQueries({ queryKey: ["employer-profile"] });
      qc.invalidateQueries({ queryKey: ["onboarding-state"] });
    },
    onError: (e: Error) => {
      setSavedMsg(null);
      setErrMsg(e.message);
    },
  });

  if (isLoading) return <SkeletonList count={2} />;

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2.5">
        <h1 className="text-xl font-bold text-inkPrimary">Company</h1>
        {Boolean(ep?.on_time_sla_badge) && <TrustPill label="Fast Responder" />}
      </div>

      <JitSetupBanner moduleId="employer_pipeline" />

      <Card className="p-5 max-w-2xl space-y-4">
        <div className="flex items-center gap-2">
          <Building2 className="w-4 h-4 text-inkMuted" />
          <h2 className="text-sm font-bold text-inkPrimary">Verification &amp; Response Commitment</h2>
        </div>

        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            saveMut.mutate();
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-inkSecondary mb-1">Company Name</label>
              <input
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Acme Systems"
                className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-inkSecondary mb-1">Verified Domain</label>
              <input
                required
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="acme.io"
                className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-inkSecondary mb-1">Industry</label>
              <input
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                placeholder="Cloud Infrastructure"
                className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-inkSecondary mb-1">Team Size</label>
              <input
                value={teamSize}
                onChange={(e) => setTeamSize(e.target.value)}
                placeholder="51-250"
                className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-inkSecondary mb-1">Public ATS Board URL</label>
              <input
                type="url"
                value={atsBoardUrl}
                onChange={(e) => setAtsBoardUrl(e.target.value)}
                placeholder="https://jobs.ashbyhq.com/acme"
                className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-inkSecondary mb-1">Reply within (days ≤ 14)</label>
              <input
                required
                type="number"
                min={1}
                max={90}
                value={slaDays}
                onChange={(e) => setSlaDays(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl font-mono tabular-nums"
              />
            </div>
          </div>

          {errMsg && <p className="text-xs text-statusDanger">{errMsg}</p>}
          {savedMsg && <p className="text-xs text-statusLive">{savedMsg}</p>}

          <Button type="submit" size="sm" pill disabled={saveMut.isPending}>
            {saveMut.isPending ? "Saving..." : "Save Company"}
          </Button>
        </form>
      </Card>
    </div>
  );
}

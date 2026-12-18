import React, { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Sparkles } from "lucide-react";
import { api } from "../../api/client";
import { Button, Card, ErrorState, SkeletonList } from "../../components/ui";

export function ProfileSetupPanel() {
  const qc = useQueryClient();

  const { data: state, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["onboarding-state"],
    queryFn: api.getOnboardingState,
  });

  const { data: autofill } = useQuery({
    queryKey: ["autofill-bundle"],
    queryFn: api.getAutofillBundle,
  });

  const [headline, setHeadline] = useState("");
  const [summary, setSummary] = useState("");
  const [domain, setDomain] = useState("backend");
  const [seniority, setSeniority] = useState("senior");
  const [yearsExp, setYearsExp] = useState("");
  const [skillsText, setSkillsText] = useState("");

  const [targetRolesText, setTargetRolesText] = useState("");
  const [targetLocText, setTargetLocText] = useState("");
  const [workModes, setWorkModes] = useState<string[]>(["remote"]);
  const [tempo, setTempo] = useState("selective_upgrade");
  const [minSalary, setMinSalary] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [noticeDays, setNoticeDays] = useState("");
  const [visaStatus, setVisaStatus] = useState("");

  const [excludeKwText, setExcludeKwText] = useState("");
  const [excludeAgencies, setExcludeAgencies] = useState(false);
  const [minFitScore, setMinFitScore] = useState("3.0");
  const [preferredLane, setPreferredLane] = useState("hiredot-fast");

  const [phone, setPhone] = useState("");
  const [city, setCity] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");
  const [githubUrl, setGithubUrl] = useState("");
  const [portfolioUrl, setPortfolioUrl] = useState("");

  const [pushEnabled, setPushEnabled] = useState(true);
  const [emailDigest, setEmailDigest] = useState(true);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [isDirty, setIsDirty] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (!state?.profile) return;
    const p = state.profile;
    setHeadline(p.headline || "");
    setSummary(p.summary || "");
    setDomain(p.domain || "custom");
    setSeniority(p.seniority_band || "mid");
    setYearsExp(p.years_experience != null ? String(p.years_experience) : "");
    setSkillsText(
      (p.skills_json || []).map((s) => (typeof s === "string" ? s : s.name)).filter(Boolean).join(", ")
    );
    setTargetRolesText((p.target_roles || []).join(", "));
    setTargetLocText((p.target_locations || []).join(", "));
    setWorkModes(p.work_modes?.length ? p.work_modes : ["remote"]);
    setTempo(p.search_tempo || "selective_upgrade");
    setMinSalary(p.min_salary != null ? String(p.min_salary) : "");
    setCurrency(p.salary_currency || "USD");
    setNoticeDays(p.notice_period_days != null ? String(p.notice_period_days) : "");
    setVisaStatus(p.visa_status || "");

    const db = p.deal_breakers_json || {};
    setExcludeKwText(Array.isArray(db.exclude_keywords) ? db.exclude_keywords.join(", ") : "");
    setExcludeAgencies(Boolean(db.exclude_agencies));
    setMinFitScore(typeof db.min_fit_score === "number" ? String(db.min_fit_score) : "3.0");
    setPreferredLane(p.preferred_ai_lane || "hiredot-fast");

    const cl = p.contact_links_json || {};
    setPhone(String(cl.phone || p.contact_json?.phone || ""));
    setCity(String(cl.city || p.contact_json?.location || ""));
    setLinkedinUrl(String(cl.linkedin_url || ""));
    setGithubUrl(String(cl.github_url || ""));
    setPortfolioUrl(String(cl.portfolio_url || ""));

    const ap = p.alert_prefs_json || {};
    setPushEnabled(ap.push_enabled !== false);
    setEmailDigest(ap.email_digest !== false);
    setWebhookUrl(String(ap.webhook_url || ""));
    setIsDirty(false);
  }, [state]);

  const markDirty = () => {
    setIsDirty(true);
    setSavedNotice(false);
  };

  const saveMut = useMutation({
    mutationFn: () =>
      api.patchCandidateOnboarding({
        headline: headline.trim(),
        summary: summary.trim(),
        domain,
        seniority_band: seniority,
        years_experience: yearsExp ? Number(yearsExp) : null,
        skills_json: skillsText.split(",").map((s) => s.trim()).filter(Boolean),
        target_roles: targetRolesText.split(",").map((s) => s.trim()).filter(Boolean),
        target_locations: targetLocText.split(",").map((s) => s.trim()).filter(Boolean),
        work_modes: workModes,
        search_tempo: tempo,
        min_salary: minSalary ? Number(minSalary) : null,
        salary_currency: currency,
        notice_period_days: noticeDays ? Number(noticeDays) : null,
        visa_status: visaStatus.trim() || null,
        deal_breakers_json: {
          exclude_keywords: excludeKwText.split(",").map((s) => s.trim()).filter(Boolean),
          exclude_agencies: excludeAgencies,
          min_fit_score: Number(minFitScore) || 3.0,
        },
        preferred_ai_lane: preferredLane,
        contact_links_json: {
          phone: phone.trim(),
          city: city.trim(),
          linkedin_url: linkedinUrl.trim(),
          github_url: githubUrl.trim(),
          portfolio_url: portfolioUrl.trim(),
        },
        alert_prefs_json: {
          push_enabled: pushEnabled,
          email_digest: emailDigest,
          webhook_url: webhookUrl.trim(),
        },
        complete_onboarding: true,
      }),
    onSuccess: () => {
      setIsDirty(false);
      setSavedNotice(true);
      qc.invalidateQueries({ queryKey: ["onboarding-state"] });
      qc.invalidateQueries({ queryKey: ["profile"] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["autofill-bundle"] });
      setTimeout(() => setSavedNotice(false), 3000);
    },
  });

  if (isLoading) return <SkeletonList count={4} />;
  if (isError) return <ErrorState message={(error as Error).message} onRetry={() => refetch()} />;

  return (
    <form
      className="space-y-4"
      onChange={markDirty}
      onSubmit={(e) => {
        e.preventDefault();
        saveMut.mutate();
      }}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-inkPrimary">Unified Profile &amp; Calibration Hub</h2>
          <p className="text-xs text-inkSecondary">
            Single source of truth for Feed ranking, 8-Block Eval, Typst PDF header, Extension &amp; MCP.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {savedNotice && (
            <span className="text-xs font-mono text-statusLive inline-flex items-center gap-1">
              <Check className="w-3.5 h-3.5" /> Embedded &amp; Synced
            </span>
          )}
          <Button type="submit" size="sm" pill disabled={saveMut.isPending}>
            <Sparkles className="w-3.5 h-3.5" />
            {saveMut.isPending ? "Re-embedding..." : "Save & Re-embed"}
          </Button>
        </div>
      </div>

      {/* Section 1: Core Identity & Domain */}
      <Card className="p-5 space-y-3">
        <h3 className="text-sm font-bold text-inkPrimary">1. Core Identity &amp; Domain</h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-inkSecondary mb-1">Headline</label>
            <input
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">Domain</label>
            <select
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            >
              <option value="cloud_devops">Cloud &amp; DevOps</option>
              <option value="backend">Backend Systems</option>
              <option value="fullstack">Fullstack Web</option>
              <option value="ai_ml">AI &amp; ML</option>
              <option value="robotics">Robotics</option>
              <option value="telecom_5g">5G / Telecom</option>
              <option value="product">Product</option>
              <option value="sales_gtm">Sales &amp; GTM</option>
              <option value="custom">Custom</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">Seniority</label>
            <select
              value={seniority}
              onChange={(e) => setSeniority(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            >
              <option value="junior">Junior</option>
              <option value="mid">Mid</option>
              <option value="senior">Senior</option>
              <option value="staff_principal">Staff / Principal</option>
              <option value="lead_exec">Lead / Exec</option>
            </select>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div className="sm:col-span-3">
            <label className="block text-xs font-medium text-inkSecondary mb-1">Skills (comma-separated)</label>
            <input
              value={skillsText}
              onChange={(e) => setSkillsText(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">Years Exp</label>
            <input
              type="number"
              value={yearsExp}
              onChange={(e) => setYearsExp(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-inkSecondary mb-1">Engineering Summary</label>
          <textarea
            rows={2}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="Concise engineering bio..."
            className="w-full p-2.5 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
          />
        </div>
      </Card>

      {/* Section 2: Search Compass & Compensation */}
      <Card className="p-5 space-y-3">
        <h3 className="text-sm font-bold text-inkPrimary">2. Search Compass, Compensation &amp; Notice</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">Target Roles</label>
            <input
              value={targetRolesText}
              onChange={(e) => setTargetRolesText(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">Target Locations</label>
            <input
              value={targetLocText}
              onChange={(e) => setTargetLocText(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">Min Salary</label>
            <input
              type="number"
              value={minSalary}
              onChange={(e) => setMinSalary(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">Currency</label>
            <input
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">Notice Days</label>
            <input
              type="number"
              value={noticeDays}
              onChange={(e) => setNoticeDays(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">Visa Status</label>
            <input
              value={visaStatus}
              onChange={(e) => setVisaStatus(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div className="col-span-2 sm:col-span-1">
            <label className="block text-xs font-medium text-inkSecondary mb-1">Tempo</label>
            <select
              value={tempo}
              onChange={(e) => setTempo(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            >
              <option value="active_sprint">Active Sprint</option>
              <option value="selective_upgrade">Selective</option>
              <option value="passive_radar">Passive Radar</option>
            </select>
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          {["remote", "hybrid", "onsite"].map((wm) => (
            <label key={wm} className="inline-flex items-center gap-1.5 text-xs text-inkPrimary capitalize cursor-pointer">
              <input
                type="checkbox"
                checked={workModes.includes(wm)}
                onChange={(e) =>
                  setWorkModes(e.target.checked ? [...workModes, wm] : workModes.filter((x) => x !== wm))
                }
              />
              {wm}
            </label>
          ))}
        </div>
      </Card>

      {/* Section 3: Deal-Breakers & AI Lane */}
      <Card className="p-5 space-y-3">
        <h3 className="text-sm font-bold text-inkPrimary">3. Deal-Breakers &amp; Default AI Lane</h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-inkSecondary mb-1">Exclude Keywords</label>
            <input
              value={excludeKwText}
              onChange={(e) => setExcludeKwText(e.target.value)}
              placeholder="php, blockchain, crypto"
              className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">Min Fit Target</label>
            <input
              type="number"
              step="0.1"
              min="1"
              max="5"
              value={minFitScore}
              onChange={(e) => setMinFitScore(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">Preferred AI Lane</label>
            <select
              value={preferredLane}
              onChange={(e) => setPreferredLane(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            >
              <option value="hiredot-fast">hiredot-fast (14B)</option>
              <option value="hiredot-deep">hiredot-deep (32B)</option>
              <option value="byok">User BYOK Key</option>
            </select>
          </div>
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-inkSecondary cursor-pointer">
          <input
            type="checkbox"
            checked={excludeAgencies}
            onChange={(e) => setExcludeAgencies(e.target.checked)}
          />
          Penalize / hide third-party recruiting agencies where detectable
        </label>
      </Card>

      {/* Section 4: Contact Links & Extension Autofill */}
      <Card className="p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-inkPrimary">4. Contact Links &amp; Autofill Bundle</h3>
          {autofill && (
            <span className="text-[11px] font-mono text-inkMuted tabular-nums">
              Extension bundle ready · {autofill.verified_stories_count} STAR proofs
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">Phone</label>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+1-415-555-0192"
              className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">City</label>
            <input
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="San Francisco"
              className="w-full px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">LinkedIn URL</label>
            <input
              value={linkedinUrl}
              onChange={(e) => setLinkedinUrl(e.target.value)}
              placeholder="https://linkedin.com/in/..."
              className="w-full px-3 py-1.5 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-inkSecondary mb-1">GitHub URL</label>
            <input
              value={githubUrl}
              onChange={(e) => setGithubUrl(e.target.value)}
              placeholder="https://github.com/..."
              className="w-full px-3 py-1.5 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-inkSecondary mb-1">Portfolio URL</label>
            <input
              value={portfolioUrl}
              onChange={(e) => setPortfolioUrl(e.target.value)}
              placeholder="https://your-site.dev"
              className="w-full px-3 py-1.5 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
        </div>
      </Card>

      {/* Section 5: Alert Preferences (Sign Out moved cleanly into Top Account Popover + Settings) */}
      <Card className="p-5 space-y-2">
        <h3 className="text-sm font-bold text-inkPrimary">5. Alert Preferences</h3>
        <div className="flex flex-wrap items-center gap-4 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-inkPrimary cursor-pointer">
            <input type="checkbox" checked={pushEnabled} onChange={(e) => setPushEnabled(e.target.checked)} />
            Fresh &lt;2h Alerts
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-inkPrimary cursor-pointer">
            <input type="checkbox" checked={emailDigest} onChange={(e) => setEmailDigest(e.target.checked)} />
            Daily Digest
          </label>
        </div>
      </Card>

      {/* Sticky Bottom Save Bar when Dirty */}
      {isDirty && (
        <div
          data-testid="profile-sticky-save"
          className="sticky bottom-20 md:bottom-4 z-20 rounded-2xl bg-surface/95 backdrop-blur-md border border-gold/50 shadow-xl px-4 py-3 flex items-center justify-between gap-3"
        >
          <span className="text-xs font-medium text-inkPrimary">Unsaved changes to profile calibration</span>
          <Button type="submit" size="sm" pill disabled={saveMut.isPending}>
            <Sparkles className="w-3.5 h-3.5" />
            <span>{saveMut.isPending ? "Re-embedding..." : "Save & Re-embed"}</span>
          </Button>
        </div>
      )}
    </form>
  );
}

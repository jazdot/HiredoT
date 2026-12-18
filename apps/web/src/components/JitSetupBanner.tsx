import React, { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Sparkles, X } from "lucide-react";
import { api } from "../api/client";
import { Button, Card } from "./ui";

export type JitModuleId =
  | "feed_comp"
  | "eval_rules"
  | "studio_proof"
  | "pipeline_sync"
  | "employer_pipeline";

export function JitSetupBanner({ moduleId }: { moduleId: JitModuleId }) {
  const qc = useQueryClient();
  const [dismissed, setDismissed] = useState(false);

  const { data: state } = useQuery({
    queryKey: ["onboarding-state"],
    queryFn: api.getOnboardingState,
    staleTime: 30000,
  });

  // Candidate JIT fields
  const [minSalary, setMinSalary] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [noticeDays, setNoticeDays] = useState("");
  const [visaStatus, setVisaStatus] = useState("");

  const [excludeKw, setExcludeKw] = useState("");
  const [excludeAgencies, setExcludeAgencies] = useState(false);
  const [minFit, setMinFit] = useState("3.0");

  const [phone, setPhone] = useState("");
  const [city, setCity] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");
  const [githubUrl, setGithubUrl] = useState("");

  // Employer JIT fields
  const [stagesText, setStagesText] = useState("Applied, Screen, Technical, Final, Offer");
  const [empLocations, setEmpLocations] = useState("Remote, Hybrid");

  useEffect(() => {
    if (!state?.profile) return;
    const p = state.profile;
    if (p.min_salary != null) setMinSalary(String(p.min_salary));
    if (p.salary_currency) setCurrency(p.salary_currency);
    if (p.notice_period_days != null) setNoticeDays(String(p.notice_period_days));
    if (p.visa_status) setVisaStatus(p.visa_status);

    const db = p.deal_breakers_json || {};
    if (Array.isArray(db.exclude_keywords)) setExcludeKw(db.exclude_keywords.join(", "));
    if (typeof db.exclude_agencies === "boolean") setExcludeAgencies(db.exclude_agencies);
    if (typeof db.min_fit_score === "number") setMinFit(String(db.min_fit_score));

    const cl = p.contact_links_json || {};
    if (cl.phone) setPhone(String(cl.phone));
    if (cl.city) setCity(String(cl.city));
    if (cl.linkedin_url) setLinkedinUrl(String(cl.linkedin_url));
    if (cl.github_url) setGithubUrl(String(cl.github_url));

    if (state.employer_profile?.default_stages_json?.length) {
      setStagesText(state.employer_profile.default_stages_json.join(", "));
    }
    if (state.employer_profile?.hiring_locations?.length) {
      setEmpLocations(state.employer_profile.hiring_locations.join(", "));
    }
  }, [state]);

  const candSaveMut = useMutation({
    mutationFn: (payload: Parameters<typeof api.patchCandidateOnboarding>[0]) =>
      api.patchCandidateOnboarding(payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["onboarding-state"] });
      qc.invalidateQueries({ queryKey: ["profile"] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["autofill-bundle"] });
    },
  });

  const empSaveMut = useMutation({
    mutationFn: () =>
      api.patchEmployerOnboarding({
        default_stages_json: stagesText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        hiring_locations: empLocations
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        complete_jit_module: "employer_pipeline",
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["onboarding-state"] });
      qc.invalidateQueries({ queryKey: ["employer-profile"] });
    },
  });

  if (dismissed || !state) return null;
  if ((state.completed_jit_modules || []).includes(moduleId)) return null;

  const isEmployerModule = moduleId === "employer_pipeline";
  if (isEmployerModule && state.role !== "employer" && state.role !== "admin") return null;
  if (!isEmployerModule && state.role === "employer") return null;

  const handleDismiss = () => setDismissed(true);

  return (
    <Card
      data-testid={`jit-banner-${moduleId}`}
      className="p-4 border-gold/40 bg-goldSoft/45 space-y-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <span className="mt-0.5 inline-flex items-center justify-center w-6 h-6 rounded-full bg-goldSoft border border-gold/40 text-[#7A5714] dark:text-gold shrink-0">
            <Sparkles className="w-3.5 h-3.5" />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-mono uppercase tracking-wider text-[#7A5714] dark:text-gold font-semibold">
              Just-in-Time Calibration
            </p>
            <h3 className="text-sm font-bold text-inkPrimary">
              {moduleId === "feed_comp" && "Set Salary Floor, Notice Period & Work Auth"}
              {moduleId === "eval_rules" && "Configure Deal-Breakers & Fit Threshold"}
              {moduleId === "studio_proof" && "Verify Contact Links for Typst PDF & Extension"}
              {moduleId === "pipeline_sync" && "Activate Zero-Miss Email & Sync Tracking"}
              {moduleId === "employer_pipeline" && "Configure Hiring Pipeline Stages"}
            </h3>
          </div>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Skip prompt"
          className="text-xs text-inkSecondary hover:text-inkPrimary inline-flex items-center gap-1 shrink-0"
        >
          <span>Skip</span>
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {moduleId === "feed_comp" && (
        <form
          className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-end"
          onSubmit={(e) => {
            e.preventDefault();
            candSaveMut.mutate({
              min_salary: minSalary ? Number(minSalary) : null,
              salary_currency: currency || "USD",
              notice_period_days: noticeDays ? Number(noticeDays) : null,
              visa_status: visaStatus.trim() || null,
              complete_jit_module: "feed_comp",
            });
          }}
        >
          <div>
            <label className="block text-[11px] text-inkSecondary mb-1">Min Salary</label>
            <input
              type="number"
              value={minSalary}
              onChange={(e) => setMinSalary(e.target.value)}
              placeholder="150000"
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-surface border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div>
            <label className="block text-[11px] text-inkSecondary mb-1">Currency</label>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-surface border border-borderStrong rounded-xl text-inkPrimary"
            >
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
              <option value="GBP">GBP</option>
              <option value="INR">INR</option>
              <option value="AED">AED</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-inkSecondary mb-1">Notice (days)</label>
            <input
              type="number"
              value={noticeDays}
              onChange={(e) => setNoticeDays(e.target.value)}
              placeholder="30"
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-surface border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div>
            <label className="block text-[11px] text-inkSecondary mb-1">Visa / Auth</label>
            <input
              value={visaStatus}
              onChange={(e) => setVisaStatus(e.target.value)}
              placeholder="US Citizen / Sponsorship"
              className="w-full px-2.5 py-1.5 text-xs bg-surface border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <Button type="submit" size="sm" pill disabled={candSaveMut.isPending}>
            <Check className="w-3.5 h-3.5" /> Save &amp; Rank
          </Button>
        </form>
      )}

      {moduleId === "eval_rules" && (
        <form
          className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end"
          onSubmit={(e) => {
            e.preventDefault();
            candSaveMut.mutate({
              deal_breakers_json: {
                exclude_keywords: excludeKw
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean),
                exclude_agencies: excludeAgencies,
                min_fit_score: Number(minFit) || 3.0,
              },
              complete_jit_module: "eval_rules",
            });
          }}
        >
          <div className="sm:col-span-2">
            <label className="block text-[11px] text-inkSecondary mb-1">Exclude Keywords (comma-sep)</label>
            <input
              value={excludeKw}
              onChange={(e) => setExcludeKw(e.target.value)}
              placeholder="php, unpaid, clearance"
              className="w-full px-2.5 py-1.5 text-xs bg-surface border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div>
            <label className="block text-[11px] text-inkSecondary mb-1">Min Fit Target</label>
            <input
              type="number"
              step="0.1"
              min="1"
              max="5"
              value={minFit}
              onChange={(e) => setMinFit(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-surface border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-[11px] text-inkPrimary cursor-pointer">
              <input
                type="checkbox"
                checked={excludeAgencies}
                onChange={(e) => setExcludeAgencies(e.target.checked)}
              />
              No agencies
            </label>
            <Button type="submit" size="sm" pill disabled={candSaveMut.isPending}>
              Apply
            </Button>
          </div>
        </form>
      )}

      {moduleId === "studio_proof" && (
        <form
          className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-end"
          onSubmit={(e) => {
            e.preventDefault();
            candSaveMut.mutate({
              contact_links_json: {
                phone: phone.trim(),
                city: city.trim(),
                linkedin_url: linkedinUrl.trim(),
                github_url: githubUrl.trim(),
              },
              complete_jit_module: "studio_proof",
            });
          }}
        >
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Phone"
            className="px-2.5 py-1.5 text-xs bg-surface border border-borderStrong rounded-xl text-inkPrimary"
          />
          <input
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder="City (e.g. San Francisco)"
            className="px-2.5 py-1.5 text-xs bg-surface border border-borderStrong rounded-xl text-inkPrimary"
          />
          <input
            value={linkedinUrl}
            onChange={(e) => setLinkedinUrl(e.target.value)}
            placeholder="https://linkedin.com/in/..."
            className="px-2.5 py-1.5 text-xs font-mono bg-surface border border-borderStrong rounded-xl text-inkPrimary"
          />
          <input
            value={githubUrl}
            onChange={(e) => setGithubUrl(e.target.value)}
            placeholder="https://github.com/..."
            className="px-2.5 py-1.5 text-xs font-mono bg-surface border border-borderStrong rounded-xl text-inkPrimary"
          />
          <Button type="submit" size="sm" pill disabled={candSaveMut.isPending}>
            <Check className="w-3.5 h-3.5" /> Sync PDF Header
          </Button>
        </form>
      )}

      {moduleId === "pipeline_sync" && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-inkSecondary">
          <p>
            Configure your inbound tracking alias or read-only IMAP in{" "}
            <strong className="text-inkPrimary">Ops → Settings</strong> for automatic interview &amp; offer stage updates.
          </p>
          <Button
            size="sm"
            pill
            disabled={candSaveMut.isPending}
            onClick={() => candSaveMut.mutate({ complete_jit_module: "pipeline_sync" })}
          >
            <Check className="w-3.5 h-3.5" /> Got It, Track Pipeline
          </Button>
        </div>
      )}

      {moduleId === "employer_pipeline" && (
        <form
          className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end"
          onSubmit={(e) => {
            e.preventDefault();
            empSaveMut.mutate();
          }}
        >
          <div>
            <label className="block text-[11px] text-inkSecondary mb-1">Pipeline Stages</label>
            <input
              value={stagesText}
              onChange={(e) => setStagesText(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-surface border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <div>
            <label className="block text-[11px] text-inkSecondary mb-1">Hiring Locations</label>
            <input
              value={empLocations}
              onChange={(e) => setEmpLocations(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-surface border border-borderStrong rounded-xl text-inkPrimary"
            />
          </div>
          <Button type="submit" size="sm" pill disabled={empSaveMut.isPending}>
            <Check className="w-3.5 h-3.5" /> Save Hiring Workflow
          </Button>
        </form>
      )}
    </Card>
  );
}

import React, { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Mail, SlidersHorizontal, UserCheck, X } from "lucide-react";
import { api } from "../api/client";
import { Button } from "./ui";

export type JitModuleId =
  | "feed_comp"
  | "eval_rules"
  | "studio_proof"
  | "pipeline_sync"
  | "employer_pipeline";

const MODULE_META: Record<
  JitModuleId,
  { pillText: string; sheetTitle: string; sheetDesc: string }
> = {
  feed_comp: {
    pillText: "Add salary & notice period",
    sheetTitle: "Salary Floor, Notice & Work Auth",
    sheetDesc: "Ranks and filters jobs against your real floor.",
  },
  eval_rules: {
    pillText: "Set job deal-breakers",
    sheetTitle: "Deal-Breakers & Fit Threshold",
    sheetDesc: "Automatically flags agency posts and excluded stacks.",
  },
  studio_proof: {
    pillText: "Add phone & profile links",
    sheetTitle: "Contact Header & Profile Links",
    sheetDesc: "Populates your resume PDF header and autofill details.",
  },
  pipeline_sync: {
    pillText: "Connect email tracking",
    sheetTitle: "Inbound Email Sync",
    sheetDesc: "Enable read-only inbox detection in Settings.",
  },
  employer_pipeline: {
    pillText: "Set hiring stages",
    sheetTitle: "Hiring Stages & Locations",
    sheetDesc: "Customizes candidate stages for your open roles.",
  },
};

export function JitSetupBanner({ moduleId }: { moduleId: JitModuleId }) {
  const qc = useQueryClient();
  const [dismissed, setDismissed] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);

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
    const locBlob = `${(p.target_locations || []).join(" ")} ${(p.contact_links_json?.city || "")}`.toLowerCase();
    const isIndia = /india|bengaluru|bangalore|hyderabad|pune|chennai|mumbai|delhi|noida|gurgaon|gurugram|kochi|trivandrum/.test(locBlob);
    if (p.min_salary != null) setMinSalary(String(p.min_salary));
    if (p.salary_currency) {
      setCurrency(p.salary_currency === "USD" && isIndia && p.min_salary == null ? "INR" : p.salary_currency);
    } else if (isIndia) {
      setCurrency("INR");
    }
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
    onMutate: () => setSaveErr(null),
    onSuccess: (resp, vars) => {
      setSheetOpen(false);
      setSaveErr(null);
      if (vars.complete_jit_module) {
        setDismissed(true);
        qc.setQueryData(["onboarding-state"], (old: typeof state) => {
          if (!old) return old;
          const prevList = old.completed_jit_modules || [];
          const nextList = prevList.includes(vars.complete_jit_module!)
            ? prevList
            : [...prevList, vars.complete_jit_module!];
          return {
            ...old,
            completed_jit_modules: nextList,
            profile: resp?.profile ? resp.profile : old.profile,
          };
        });
      }
      qc.invalidateQueries({ queryKey: ["onboarding-state"] });
      qc.invalidateQueries({ queryKey: ["profile"] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["autofill-bundle"] });
    },
    onError: (err) => {
      setSaveErr((err as Error)?.message || "Could not save preferences. Please try again.");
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
      setSheetOpen(false);
      qc.invalidateQueries({ queryKey: ["onboarding-state"] });
      qc.invalidateQueries({ queryKey: ["employer-profile"] });
    },
  });

  if (dismissed || !state) return null;
  if ((state.completed_jit_modules || []).includes(moduleId)) return null;

  const isEmployerModule = moduleId === "employer_pipeline";
  if (isEmployerModule && state.role !== "employer" && state.role !== "admin") return null;
  if (!isEmployerModule && state.role === "employer") return null;

  const meta = MODULE_META[moduleId];

  return (
    <>
      {/* Sleek single-row ~52px non-blocking nudge */}
      <div
        data-testid={`jit-banner-${moduleId}`}
        className="rounded-[16px] px-3.5 py-2.5 bg-goldSoft/65 border border-gold/35 flex items-center justify-between gap-2.5 min-h-[48px]"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {moduleId === "studio_proof" ? (
            <UserCheck className="w-4 h-4 text-gold shrink-0" />
          ) : moduleId === "pipeline_sync" ? (
            <Mail className="w-4 h-4 text-gold shrink-0" />
          ) : (
            <SlidersHorizontal className="w-4 h-4 text-gold shrink-0" />
          )}
          <p className="text-xs font-medium text-inkPrimary truncate">{meta.pillText}</p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            type="button"
            size="sm"
            pill
            data-testid={`jit-setup-btn-${moduleId}`}
            onClick={() => setSheetOpen(true)}
            className="whitespace-nowrap"
          >
            Set Up
          </Button>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Skip prompt"
            className="p-1.5 rounded-full text-inkSecondary hover:text-inkPrimary hover:bg-subtle"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Slide-up bottom sheet (mobile) / centered modal (desktop) */}
      {sheetOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setSheetOpen(false)}
        >
          <div
            data-testid={`jit-sheet-${moduleId}`}
            className="w-full sm:max-w-lg rounded-t-[24px] sm:rounded-[24px] bg-surface border border-borderSubtle shadow-2xl p-5 sm:p-6 space-y-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-2 border-b border-borderSubtle">
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-gold font-semibold">
                  Quick Setup
                </p>
                <h3 className="text-sm font-bold text-inkPrimary">{meta.sheetTitle}</h3>
                <p className="text-xs text-inkSecondary mt-0.5">{meta.sheetDesc}</p>
              </div>
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                aria-label="Close setup sheet"
                className="p-1 rounded-full text-inkSecondary hover:text-inkPrimary"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {moduleId === "feed_comp" && (
              <form
                className="space-y-3"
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
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-inkSecondary mb-1">Min Salary</label>
                    <input
                      type="number"
                      value={minSalary}
                      onChange={(e) => setMinSalary(e.target.value)}
                      placeholder={currency === "INR" ? "1800000 (₹18 LPA)" : currency === "AED" ? "240000" : "150000"}
                      className="w-full px-3 py-2 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-inkSecondary mb-1">Currency</label>
                    <select
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                    >
                      <option value="USD">USD</option>
                      <option value="EUR">EUR</option>
                      <option value="GBP">GBP</option>
                      <option value="INR">INR</option>
                      <option value="AED">AED</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-inkSecondary mb-1">Notice Period (days)</label>
                    <input
                      type="number"
                      value={noticeDays}
                      onChange={(e) => setNoticeDays(e.target.value)}
                      placeholder={currency === "INR" ? "30 / 60" : "30"}
                      className="w-full px-3 py-2 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-inkSecondary mb-1">Visa / Work Auth</label>
                    <input
                      value={visaStatus}
                      onChange={(e) => setVisaStatus(e.target.value)}
                      placeholder={currency === "INR" ? "Indian Citizen / Work Permit" : "Citizen / Work Permit"}
                      className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                    />
                  </div>
                </div>
                <Button type="submit" pill disabled={candSaveMut.isPending} className="w-full">
                  <Check className="w-4 h-4" /> Save &amp; Apply
                </Button>
                {saveErr && (
                  <p role="alert" className="text-xs text-statusDanger text-center">
                    {saveErr}
                  </p>
                )}
              </form>
            )}

            {moduleId === "eval_rules" && (
              <form
                className="space-y-3"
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
                <div>
                  <label className="block text-xs font-medium text-inkSecondary mb-1">
                    Exclude Keywords (comma-separated)
                  </label>
                  <input
                    value={excludeKw}
                    onChange={(e) => setExcludeKw(e.target.value)}
                    placeholder="php, unpaid, clearance"
                    className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                  <div>
                    <label className="block text-xs font-medium text-inkSecondary mb-1">Min Fit Threshold</label>
                    <input
                      type="number"
                      step="0.1"
                      min="1"
                      max="5"
                      value={minFit}
                      onChange={(e) => setMinFit(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-inkPrimary cursor-pointer pt-4 sm:pt-5">
                    <input
                      type="checkbox"
                      checked={excludeAgencies}
                      onChange={(e) => setExcludeAgencies(e.target.checked)}
                    />
                    Exclude recruiting agencies
                  </label>
                </div>
                <Button type="submit" pill disabled={candSaveMut.isPending} className="w-full">
                  <Check className="w-4 h-4" /> Save &amp; Apply
                </Button>
                {saveErr && (
                  <p role="alert" className="text-xs text-statusDanger text-center">
                    {saveErr}
                  </p>
                )}
              </form>
            )}

            {moduleId === "studio_proof" && (
              <form
                className="space-y-3"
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
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-inkSecondary mb-1">Phone</label>
                    <input
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+1-415-555-0192"
                      className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-inkSecondary mb-1">City</label>
                    <input
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="San Francisco"
                      className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-inkSecondary mb-1">LinkedIn URL</label>
                    <input
                      value={linkedinUrl}
                      onChange={(e) => setLinkedinUrl(e.target.value)}
                      placeholder="https://linkedin.com/in/..."
                      className="w-full px-3 py-2 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-inkSecondary mb-1">GitHub URL</label>
                    <input
                      value={githubUrl}
                      onChange={(e) => setGithubUrl(e.target.value)}
                      placeholder="https://github.com/..."
                      className="w-full px-3 py-2 text-xs font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                    />
                  </div>
                </div>
                <Button type="submit" pill disabled={candSaveMut.isPending} className="w-full">
                  <Check className="w-4 h-4" /> Save &amp; Apply
                </Button>
                {saveErr && (
                  <p role="alert" className="text-xs text-statusDanger text-center">
                    {saveErr}
                  </p>
                )}
              </form>
            )}

            {moduleId === "pipeline_sync" && (
              <div className="space-y-3">
                <p className="text-xs text-inkSecondary">
                  Configure your inbound forwarding alias or read-only IMAP in{" "}
                  <strong className="text-inkPrimary">Ops → Settings</strong> for automatic interview &amp; offer stage detection.
                </p>
                <Button
                  pill
                  className="w-full"
                  disabled={candSaveMut.isPending}
                  onClick={() => candSaveMut.mutate({ complete_jit_module: "pipeline_sync" })}
                >
                  <Check className="w-4 h-4" /> Save &amp; Apply
                </Button>
              </div>
            )}

            {moduleId === "employer_pipeline" && (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  empSaveMut.mutate();
                }}
              >
                <div>
                  <label className="block text-xs font-medium text-inkSecondary mb-1">Pipeline Stages</label>
                  <input
                    value={stagesText}
                    onChange={(e) => setStagesText(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-inkSecondary mb-1">Hiring Locations</label>
                  <input
                    value={empLocations}
                    onChange={(e) => setEmpLocations(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                  />
                </div>
                <Button type="submit" pill disabled={empSaveMut.isPending} className="w-full">
                  <Check className="w-4 h-4" /> Save &amp; Apply
                </Button>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}

import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import gsap from "gsap";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  FileUp,
  Moon,
  Plus,
  Rocket,
  ShieldCheck,
  Sun,
  X,
} from "lucide-react";
import { api } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import { HiredoTLogo } from "../../components/HiredoTLogo";
import { Button, Card, ErrorState, SegmentedMeter, SkeletonList, TrustPill, cn } from "../../components/ui";

const DOMAINS = [
  { id: "cloud_devops", label: "Cloud & DevOps" },
  { id: "backend", label: "Backend Systems" },
  { id: "fullstack", label: "Fullstack Web" },
  { id: "ai_ml", label: "AI & ML Infra" },
  { id: "robotics", label: "Robotics & ROS2" },
  { id: "telecom_5g", label: "5G & Telecom" },
  { id: "product", label: "Product" },
  { id: "sales_gtm", label: "Sales & GTM" },
  { id: "custom", label: "Custom" },
];

const SENIORITIES = [
  { id: "junior", label: "Junior" },
  { id: "mid", label: "Mid" },
  { id: "senior", label: "Senior" },
  { id: "staff_principal", label: "Staff / Principal" },
  { id: "lead_exec", label: "Lead / Exec" },
];

const TEMPOS = [
  { id: "active_sprint", label: "Active Sprint", desc: "Maximize daily <2h alerts & direct outreach" },
  { id: "selective_upgrade", label: "Selective Upgrade", desc: "Target 4.0+ calibrated fits & dream teams" },
  { id: "passive_radar", label: "Passive Radar", desc: "Track watchlist openings quietly" },
];

export function OnboardingFlow({
  onBeforeComplete,
  onLaunch,
  onSkip,
}: {
  onBeforeComplete?: () => void;
  onLaunch?: () => void;
  onSkip?: () => void;
} = {}) {
  const { user, refreshUser } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const stepRef = useRef<HTMLDivElement | null>(null);

  const { data: state, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["onboarding-state"],
    queryFn: api.getOnboardingState,
  });

  // Start directly on Step 1 of 3 when user role is already set (eliminates redundant Role Fork step)
  const initialRole: "candidate" | "employer" =
    user?.role === "employer" ? "employer" : "candidate";
  const [chosenRole, setChosenRole] = useState<"candidate" | "employer">(initialRole);
  const [step, setStep] = useState<number>(1);

  // Candidate state
  const [headline, setHeadline] = useState("");
  const [domain, setDomain] = useState("backend");
  const [seniority, setSeniority] = useState("senior");
  const [yearsExp, setYearsExp] = useState("");
  const [skills, setSkills] = useState<string[]>(["Python", "FastAPI", "PostgreSQL"]);
  const [newSkill, setNewSkill] = useState("");
  const [targetRoles, setTargetRoles] = useState<string[]>([]);
  const [newRoleText, setNewRoleText] = useState("");
  const [workModes, setWorkModes] = useState<string[]>(["remote"]);
  const [tempo, setTempo] = useState("selective_upgrade");
  const [locationsText, setLocationsText] = useState("Remote, US");
  const [selectedWatchlist, setSelectedWatchlist] = useState<string[]>([]);
  const [customCompanyText, setCustomCompanyText] = useState("");
  const [customCompanies, setCustomCompanies] = useState<string[]>([]);
  const [parseStatus, setParseStatus] = useState<string | null>(null);
  const [launchResult, setLaunchResult] = useState<{
    matched_jobs_count: number;
    fresh_jobs_count: number;
    readiness_score: number;
  } | null>(null);

  // Employer state
  const [empName, setEmpName] = useState("");
  const [empDomain, setEmpDomain] = useState("");
  const [empIndustry, setEmpIndustry] = useState("Technology");
  const [empSize, setEmpSize] = useState("11-50");
  const [empLocations, setEmpLocations] = useState("Remote, US");
  const [empAtsUrl, setEmpAtsUrl] = useState("");
  const [empPreviewAts, setEmpPreviewAts] = useState(true);
  const [empSlaDays, setEmpSlaDays] = useState(14);
  const [empLaunchResult, setEmpLaunchResult] = useState<{
    preview_jobs_count: number;
    preview_provider: string | null;
    on_time_sla_badge: boolean;
  } | null>(null);

  useEffect(() => {
    if (!state) return;
    if (state.role === "employer") setChosenRole("employer");
    else if (state.role === "candidate") setChosenRole("candidate");

    const p = state.profile;
    if (p.headline) setHeadline(p.headline);
    if (p.domain && p.domain !== "custom") setDomain(p.domain);
    if (p.seniority_band) setSeniority(p.seniority_band);
    if (p.years_experience != null) setYearsExp(String(p.years_experience));
    if (p.skills_json?.length) {
      setSkills(p.skills_json.map((s) => (typeof s === "string" ? s : s.name)).filter(Boolean));
    }
    if (p.target_roles?.length) setTargetRoles(p.target_roles);
    if (p.work_modes?.length) setWorkModes(p.work_modes);
    if (p.search_tempo) setTempo(p.search_tempo);
    if (p.target_locations?.length) setLocationsText(p.target_locations.join(", "));
    if (state.watchlist_company_ids?.length) setSelectedWatchlist(state.watchlist_company_ids);

    if (state.employer_profile) {
      setEmpName(state.employer_profile.company_name);
      setEmpDomain(state.employer_profile.domain);
      setEmpIndustry(state.employer_profile.industry || "Technology");
      setEmpSize(state.employer_profile.team_size || "11-50");
      if (state.employer_profile.hiring_locations?.length) {
        setEmpLocations(state.employer_profile.hiring_locations.join(", "));
      }
      setEmpAtsUrl(state.employer_profile.ats_board_url || "");
      setEmpSlaDays(state.employer_profile.sla_committed_days || 14);
    }
  }, [state]);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      import.meta.env.MODE === "test" ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ||
      !stepRef.current
    ) {
      return;
    }
    gsap.fromTo(
      stepRef.current,
      { y: 10, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.28, ease: "power2.out", clearProps: "transform,opacity" }
    );
  }, [step, chosenRole]);

  const roleMut = useMutation({
    mutationFn: (role: "candidate" | "employer") => api.switchRole(role),
    onSuccess: async (res) => {
      setChosenRole(res.role);
      setStep(1);
      await refreshUser();
      qc.invalidateQueries({ queryKey: ["onboarding-state"] });
    },
  });

  const parseMut = useMutation({
    mutationFn: (file: File) =>
      api.parseResumeAsync(file, {
        onPreview: (prev) => {
          if (prev.headline) setHeadline(prev.headline);
          if (prev.domain) setDomain(prev.domain);
          if (prev.seniority_band) setSeniority(prev.seniority_band);
          if (prev.years_experience != null) setYearsExp(String(prev.years_experience));
          if (prev.skills?.length) setSkills(prev.skills);
          if (prev.target_roles?.length) setTargetRoles(prev.target_roles);
          if (prev.preferred_locations?.length) setLocationsText(prev.preferred_locations.join(", "));
          setParseStatus("Reading your resume with AI…");
        },
        onProgress: (stage) => setParseStatus(stage),
      }),
    onSuccess: (draft) => {
      if (draft.headline) setHeadline(draft.headline);
      if (draft.domain) setDomain(draft.domain);
      if (draft.seniority_band) setSeniority(draft.seniority_band);
      if (draft.years_experience != null) setYearsExp(String(draft.years_experience));
      if (draft.skills?.length) setSkills(draft.skills);
      if (draft.target_roles?.length) setTargetRoles(draft.target_roles);
      if (draft.preferred_locations?.length) setLocationsText(draft.preferred_locations.join(", "));
      setParseStatus(`Parsed ${draft.skills.length} skills & ${draft.experiences.length} experience blocks.`);
    },
    onError: (err) => setParseStatus((err as Error).message),
  });

  const candFinishMut = useMutation({
    mutationFn: () =>
      api.patchCandidateOnboarding({
        headline: headline.trim() || "Software Systems Engineer",
        domain,
        seniority_band: seniority,
        years_experience: yearsExp ? Number(yearsExp) : null,
        skills_json: skills,
        target_roles: targetRoles.length ? targetRoles : state?.recommended_roles?.slice(0, 2) || [],
        work_modes: workModes,
        search_tempo: tempo,
        target_locations: locationsText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        watchlist_company_ids: selectedWatchlist,
        custom_watchlist_companies: customCompanies,
        complete_onboarding: true,
      }),
    onSuccess: (res) => {
      setLaunchResult({
        matched_jobs_count: res.matched_jobs_count,
        fresh_jobs_count: res.fresh_jobs_count,
        readiness_score: res.readiness_score,
      });
      qc.invalidateQueries({ queryKey: ["profile"] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
    },
  });

  const empFinishMut = useMutation({
    mutationFn: () =>
      api.patchEmployerOnboarding({
        company_name: empName.trim(),
        domain: empDomain.trim(),
        industry: empIndustry.trim(),
        team_size: empSize,
        hiring_locations: empLocations
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        ats_board_url: empAtsUrl.trim() || null,
        preview_ats: Boolean(empAtsUrl.trim()) && empPreviewAts,
        sla_committed_days: empSlaDays,
        complete_onboarding: true,
      }),
    onSuccess: (res) => {
      setEmpLaunchResult({
        preview_jobs_count: res.preview_jobs_count,
        preview_provider: res.preview_provider,
        on_time_sla_badge: res.on_time_sla_badge,
      });
      qc.invalidateQueries({ queryKey: ["employer-profile"] });
    },
  });

  const handleLaunchNavigate = async (route: string) => {
    navigate(route);
    onLaunch?.();
    await qc.invalidateQueries({ queryKey: ["onboarding-state"] });
  };

  const handleSkip = () => {
    try {
      sessionStorage.setItem("hiredot_onboarding_skipped", "1");
    } catch {
      // ignore
    }
    onSkip?.();
    navigate("/cockpit");
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-canvas p-6 flex items-center justify-center">
        <div className="w-full max-w-3xl">
          <SkeletonList count={3} />
        </div>
      </div>
    );
  }
  if (isError) {
    return (
      <div className="min-h-screen bg-canvas p-6 flex items-center justify-center">
        <div className="w-full max-w-3xl">
          <ErrorState message={(error as Error).message} onRetry={() => refetch()} />
        </div>
      </div>
    );
  }

  const pct = Math.min(100, Math.round((step / 3) * 100));
  const otherRole = chosenRole === "candidate" ? "employer" : "candidate";

  return (
    <div
      className="min-h-screen bg-canvas text-inkPrimary flex flex-col"
      data-testid="onboarding-flow"
    >
      {/* Distraction-Free Dedicated Top Header (no AppShell bars/docks/bottom nav) */}
      <header className="w-full border-b border-borderSubtle bg-surface/85 backdrop-blur-sm px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
        <HiredoTLogo variant="horizontal" className="h-7 w-auto" />
        <div className="flex items-center gap-2 sm:gap-3">
          <span className="px-2.5 py-1 rounded-full bg-goldSoft border border-gold/40 text-[11px] font-mono font-semibold text-[#7A5714] dark:text-gold whitespace-nowrap tabular-nums">
            Step {step} of 3
          </span>
          {user?.role !== "admin" && user?.role !== "guest" && (
            <button
              type="button"
              data-testid="switch-onboarding-role"
              disabled={roleMut.isPending}
              onClick={() => roleMut.mutate(otherRole)}
              className="hidden sm:inline-block text-xs font-medium text-inkSecondary hover:text-inkPrimary underline whitespace-nowrap"
            >
              Switch to {otherRole === "employer" ? "Employer" : "Candidate"}
            </button>
          )}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="w-8 h-8 rounded-full border border-borderSubtle bg-canvas text-inkSecondary hover:text-inkPrimary flex items-center justify-center"
          >
            {theme === "dark" ? <Sun className="w-3.5 h-3.5 text-gold" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            data-testid="skip-onboarding-btn"
            onClick={handleSkip}
            className="dotrade-press px-3 py-1 rounded-full text-xs font-medium bg-subtle text-inkSecondary hover:text-inkPrimary whitespace-nowrap"
          >
            Skip for now
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto p-4 sm:p-6 space-y-5 my-auto">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-xl font-bold text-inkPrimary">
              {chosenRole === "employer" ? "Set up your company" : "Start with your resume"}
            </h1>
            {user?.role !== "admin" && user?.role !== "guest" && (
              <button
                type="button"
                onClick={() => roleMut.mutate(otherRole)}
                className="sm:hidden text-[11px] font-medium text-inkSecondary underline whitespace-nowrap"
              >
                Switch to {otherRole === "employer" ? "Employer" : "Candidate"}
              </button>
            )}
          </div>
          <SegmentedMeter percent={pct} segments={3} tone="gold" />
        </div>

        <div ref={stepRef}>
          {/* CANDIDATE STEP 1 of 3: PDF/DOCX Quick-Parse OR Domain & Seniority Chips */}
          {step === 1 && chosenRole === "candidate" && (
            <Card className="p-5 sm:p-6 space-y-5">
              <div>
                <h2 className="text-base font-bold text-inkPrimary">Drop Resume or Pick Domain</h2>
                <p className="text-xs text-inkSecondary mt-1">
                  Upload a PDF/DOCX to pre-fill skills &amp; seniority in seconds, or select chips manually.
                </p>
              </div>

              <label className="block p-4 rounded-2xl border-2 border-dashed border-borderStrong bg-canvas/60 hover:border-gold cursor-pointer transition-colors">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <FileUp className="w-5 h-5 text-gold shrink-0" />
                    <div>
                      <p className="text-xs font-semibold text-inkPrimary">
                        {parseMut.isPending ? "Extracting skills & timeline..." : "Upload Resume (PDF or DOCX <= 5 MB)"}
                      </p>
                      <p className="text-[11px] text-inkMuted">Stays strictly inside HiredoT; review before saving.</p>
                    </div>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-subtle text-xs font-medium text-inkPrimary self-start sm:self-center whitespace-nowrap">
                    Choose File
                  </span>
                </div>
                <input
                  type="file"
                  accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  data-testid="resume-upload-input"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) parseMut.mutate(file);
                  }}
                />
              </label>
              {parseStatus && <p className="text-xs font-mono text-statusLive">{parseStatus}</p>}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-inkSecondary mb-1">Current / Target Headline</label>
                  <input
                    value={headline}
                    onChange={(e) => setHeadline(e.target.value)}
                    placeholder="Senior Backend & Distributed Systems Engineer"
                    className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-inkSecondary mb-1">Years Experience</label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={yearsExp}
                    onChange={(e) => setYearsExp(e.target.value)}
                    placeholder="6"
                    className="w-full px-3 py-2 text-sm font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-inkSecondary mb-1.5">Primary Domain</label>
                <div className="flex flex-wrap gap-1.5">
                  {DOMAINS.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setDomain(d.id)}
                      className={cn(
                        "dotrade-press px-3 py-1.5 rounded-full text-xs font-medium border whitespace-nowrap",
                        domain === d.id
                          ? "bg-inkPrimary text-canvas border-inkPrimary"
                          : "bg-canvas border-borderSubtle text-inkSecondary hover:text-inkPrimary"
                      )}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-inkSecondary mb-1.5">Seniority Band</label>
                <div className="flex flex-wrap gap-1.5">
                  {SENIORITIES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSeniority(s.id)}
                      className={cn(
                        "dotrade-press px-3 py-1.5 rounded-full text-xs font-medium border whitespace-nowrap",
                        seniority === s.id
                          ? "bg-goldSoft border-gold text-[#7A5714] dark:text-gold font-semibold"
                          : "bg-canvas border-borderSubtle text-inkSecondary"
                      )}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-inkSecondary mb-1.5">Core Skills</label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {skills.map((sk) => (
                    <span
                      key={sk}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-subtle text-xs text-inkPrimary border border-borderSubtle"
                    >
                      {sk}
                      <button
                        type="button"
                        onClick={() => setSkills(skills.filter((s) => s !== sk))}
                        className="text-inkMuted hover:text-statusDanger"
                        aria-label={`Remove ${sk}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    value={newSkill}
                    onChange={(e) => setNewSkill(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && newSkill.trim()) {
                        e.preventDefault();
                        if (!skills.includes(newSkill.trim())) setSkills([...skills, newSkill.trim()]);
                        setNewSkill("");
                      }
                    }}
                    placeholder="Add skill (e.g. Kubernetes, PyTorch)..."
                    className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    pill
                    className="whitespace-nowrap shrink-0"
                    onClick={() => {
                      if (newSkill.trim() && !skills.includes(newSkill.trim())) {
                        setSkills([...skills, newSkill.trim()]);
                        setNewSkill("");
                      }
                    }}
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>Add</span>
                  </Button>
                </div>
              </div>

              <div className="flex items-center justify-end pt-2">
                <Button
                  pill
                  className="inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                  onClick={() => setStep(2)}
                >
                  <span>Next: Roles & Cities</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </Button>
              </div>
            </Card>
          )}

          {/* CANDIDATE STEP 2 of 3: What are you looking for? */}
          {step === 2 && chosenRole === "candidate" && (
            <Card className="p-5 sm:p-6 space-y-5">
              <div>
                <h2 className="text-base font-bold text-inkPrimary">Target Roles &amp; Search Tempo</h2>
                <p className="text-xs text-inkSecondary mt-1">
                  Helps prioritize matching roles, work modes, and fresh alerts.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-inkSecondary mb-1.5">Suggested &amp; Selected Roles</label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {Array.from(new Set([...(state?.recommended_roles || []), ...targetRoles])).map((r) => {
                    const selected = targetRoles.includes(r);
                    return (
                      <button
                        key={r}
                        type="button"
                        onClick={() =>
                          setTargetRoles(selected ? targetRoles.filter((x) => x !== r) : [...targetRoles, r])
                        }
                        className={cn(
                          "dotrade-press px-3 py-1.5 rounded-full text-xs font-medium border",
                          selected
                            ? "bg-inkPrimary text-canvas border-inkPrimary"
                            : "bg-canvas border-borderSubtle text-inkSecondary hover:text-inkPrimary"
                        )}
                      >
                        {selected ? "✓ " : "+ "}
                        {r}
                      </button>
                    );
                  })}
                </div>
                <div className="flex gap-2">
                  <input
                    value={newRoleText}
                    onChange={(e) => setNewRoleText(e.target.value)}
                    placeholder="Add custom target role title..."
                    className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    pill
                    className="whitespace-nowrap shrink-0"
                    onClick={() => {
                      if (newRoleText.trim() && !targetRoles.includes(newRoleText.trim())) {
                        setTargetRoles([...targetRoles, newRoleText.trim()]);
                        setNewRoleText("");
                      }
                    }}
                  >
                    <span>Add Role</span>
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-inkSecondary mb-1.5">Work Modes</label>
                  <div className="flex flex-wrap gap-1.5">
                    {["remote", "hybrid", "onsite"].map((wm) => {
                      const active = workModes.includes(wm);
                      return (
                        <button
                          key={wm}
                          type="button"
                          onClick={() =>
                            setWorkModes(active ? workModes.filter((x) => x !== wm) : [...workModes, wm])
                          }
                          className={cn(
                            "dotrade-press px-3.5 py-1.5 rounded-full text-xs font-medium capitalize border",
                            active
                              ? "bg-goldSoft border-gold text-[#7A5714] dark:text-gold font-semibold"
                              : "bg-canvas border-borderSubtle text-inkSecondary"
                          )}
                        >
                          {wm}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-inkSecondary mb-1.5">Preferred Locations</label>
                  <input
                    value={locationsText}
                    onChange={(e) => setLocationsText(e.target.value)}
                    placeholder="Remote, San Francisco, London"
                    className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-inkSecondary mb-1.5">Search Tempo</label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {TEMPOS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTempo(t.id)}
                      className={cn(
                        "dotrade-press p-3 rounded-2xl border text-left space-y-1",
                        tempo === t.id ? "border-gold bg-goldSoft/40" : "border-borderSubtle bg-canvas"
                      )}
                    >
                      <p className="text-xs font-bold text-inkPrimary">{t.label}</p>
                      <p className="text-[11px] text-inkSecondary">{t.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                  onClick={() => setStep(1)}
                >
                  <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                  <span>Back</span>
                </Button>
                <Button
                  pill
                  data-testid="next-dream-watchlist-btn"
                  className="inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                  onClick={() => setStep(3)}
                >
                  <span>Next: Companies & Launch</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </Button>
              </div>
            </Card>
          )}

          {/* CANDIDATE STEP 3 of 3: Dream Companies & Launchpad Payoff */}
          {step === 3 && chosenRole === "candidate" && (
            <Card className="p-5 sm:p-6 space-y-5">
              {!launchResult ? (
                <>
                  <div>
                    <h2 className="text-base font-bold text-inkPrimary">Dream Companies Watchlist</h2>
                    <p className="text-xs text-inkSecondary mt-1">
                      Watched teams get priority direct-ATS scanning and gold Watchlisted badges in your feed.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-64 overflow-y-auto pr-1">
                    {(state?.recommended_companies || []).map((c) => {
                      const checked = selectedWatchlist.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() =>
                            setSelectedWatchlist(
                              checked ? selectedWatchlist.filter((id) => id !== c.id) : [...selectedWatchlist, c.id]
                            )
                          }
                          className={cn(
                            "dotrade-press p-3 rounded-2xl border text-left flex items-center justify-between gap-2",
                            checked ? "border-gold bg-goldSoft/40" : "border-borderSubtle bg-canvas"
                          )}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-inkPrimary truncate">{c.name}</p>
                            <p className="text-[11px] font-mono text-inkMuted truncate">
                              {c.ats_provider || "Direct ATS"} {c.on_time_sla_badge ? "· Fast Responder" : ""}
                            </p>
                          </div>
                          {checked && <Check className="w-4 h-4 text-gold shrink-0" />}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap gap-2 items-center">
                    <input
                      value={customCompanyText}
                      onChange={(e) => setCustomCompanyText(e.target.value)}
                      placeholder="Add custom dream company..."
                      className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      pill
                      className="whitespace-nowrap shrink-0"
                      onClick={() => {
                        if (customCompanyText.trim() && !customCompanies.includes(customCompanyText.trim())) {
                          setCustomCompanies([...customCompanies, customCompanyText.trim()]);
                          setCustomCompanyText("");
                        }
                      }}
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>Add Team</span>
                    </Button>
                  </div>
                  {customCompanies.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {customCompanies.map((cc) => (
                        <TrustPill key={cc} label={`Watchlist: ${cc}`} />
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3 pt-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                      onClick={() => setStep(2)}
                    >
                      <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                      <span>Back</span>
                    </Button>
                    <Button
                      pill
                      data-testid="complete-candidate-onboarding"
                      disabled={candFinishMut.isPending}
                      className="inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                      onClick={() => {
                        onBeforeComplete?.();
                        candFinishMut.mutate();
                      }}
                    >
                      <Rocket className="w-4 h-4 shrink-0" />
                      <span>{candFinishMut.isPending ? "Re-embedding ONNX Profile..." : "Find My Matches Cockpit"}</span>
                    </Button>
                  </div>
                </>
              ) : (
                <div className="py-4 text-center space-y-4" data-testid="onboarding-launchpad">
                  <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-goldSoft border border-gold/40 text-gold">
                    <CheckCircle2 className="w-6 h-6" />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold text-inkPrimary">You're all set!</h2>
                    <p className="text-xs text-inkSecondary mt-1 font-mono tabular-nums">
                      {launchResult.matched_jobs_count} live roles indexed · {launchResult.fresh_jobs_count} fresh &lt;2h ·{" "}
                      {launchResult.readiness_score}% ready
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2 pt-2">
                    <Button pill onClick={() => handleLaunchNavigate("/cockpit")}>
                      Enter HiredoT
                    </Button>
                    <Button variant="secondary" pill onClick={() => handleLaunchNavigate("/feed")}>
                      Explore Matched Feed
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          )}

          {/* EMPLOYER STEP 1 of 3: Identity */}
          {step === 1 && chosenRole === "employer" && (
            <Card className="p-5 sm:p-6 space-y-4">
              <h2 className="text-base font-bold text-inkPrimary">Company Verification &amp; Footprint</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-inkSecondary mb-1">Company Name</label>
                  <input
                    required
                    value={empName}
                    onChange={(e) => setEmpName(e.target.value)}
                    placeholder="Acme Cloud Labs"
                    className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-inkSecondary mb-1">Verified Domain</label>
                  <input
                    required
                    value={empDomain}
                    onChange={(e) => setEmpDomain(e.target.value)}
                    placeholder="acmecloud.io"
                    className="w-full px-3 py-2 text-sm font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-inkSecondary mb-1">Industry</label>
                  <input
                    value={empIndustry}
                    onChange={(e) => setEmpIndustry(e.target.value)}
                    placeholder="Cloud Infrastructure"
                    className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-inkSecondary mb-1">Team Size</label>
                  <div className="flex flex-wrap gap-1.5">
                    {["1-10", "11-50", "51-250", "250+"].map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setEmpSize(sz)}
                        className={cn(
                          "dotrade-press px-3 py-1.5 rounded-full text-xs font-mono border",
                          empSize === sz
                            ? "bg-inkPrimary text-canvas border-inkPrimary"
                            : "bg-canvas border-borderSubtle text-inkSecondary"
                        )}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-inkSecondary mb-1">Hiring Locations</label>
                <input
                  value={empLocations}
                  onChange={(e) => setEmpLocations(e.target.value)}
                  placeholder="Remote, New York, London"
                  className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
                />
              </div>
              <div className="flex items-center justify-end pt-2">
                <Button
                  pill
                  disabled={!empName.trim() || !empDomain.trim()}
                  className="inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                  onClick={() => setStep(2)}
                >
                  <span>Next: ATS Source</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </Button>
              </div>
            </Card>
          )}

          {/* EMPLOYER STEP 2 of 3: ATS Board or Direct */}
          {step === 2 && chosenRole === "employer" && (
            <Card className="p-5 sm:p-6 space-y-4">
              <div>
                <h2 className="text-base font-bold text-inkPrimary">Connect Public ATS Board (Optional)</h2>
                <p className="text-xs text-inkSecondary mt-1">
                  Paste your Greenhouse, Lever, or Ashby board URL to validate &amp; preview live open roles, or skip to direct posting.
                </p>
              </div>
              <input
                type="url"
                value={empAtsUrl}
                onChange={(e) => setEmpAtsUrl(e.target.value)}
                placeholder="https://boards.greenhouse.io/yourcompany"
                className="w-full px-3 py-2 text-sm font-mono bg-canvas border border-borderStrong rounded-xl text-inkPrimary"
              />
              <label className="flex items-center gap-2 text-xs text-inkSecondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={empPreviewAts}
                  onChange={(e) => setEmpPreviewAts(e.target.checked)}
                />
                Verify &amp; preview ATS roles on launch (SSRF-protected)
              </label>
              <div className="flex items-center justify-between gap-3 pt-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                  onClick={() => setStep(1)}
                >
                  <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                  <span>Back</span>
                </Button>
                <Button
                  pill
                  className="inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                  onClick={() => setStep(3)}
                >
                  <span>Next: Response Commitment</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </Button>
              </div>
            </Card>
          )}

          {/* EMPLOYER STEP 3 of 3: On-Time SLA Pledge */}
          {step === 3 && chosenRole === "employer" && (
            <Card className="p-5 sm:p-6 space-y-5">
              {!empLaunchResult ? (
                <>
                  <div>
                    <h2 className="text-base font-bold text-inkPrimary">Set Your Response Commitment</h2>
                    <p className="text-xs text-inkSecondary mt-1">
                      Teams committing to a structured candidate response window earn HiredoT&apos;s Brushed Gold trust badge.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {[
                      { days: 7, title: "Reply within 7 days", desc: "High-velocity response pledge" },
                      { days: 14, title: "Reply within 14 days", desc: "Earns the Fast Responder badge" },
                    ].map((opt) => (
                      <button
                        key={opt.days}
                        type="button"
                        onClick={() => setEmpSlaDays(opt.days)}
                        className={cn(
                          "dotrade-press p-4 rounded-2xl border text-left space-y-1",
                          empSlaDays === opt.days ? "border-gold bg-goldSoft/45" : "border-borderSubtle bg-canvas"
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-inkPrimary">{opt.title}</span>
                          <ShieldCheck className="w-4 h-4 text-gold shrink-0" />
                        </div>
                        <p className="text-[11px] text-inkSecondary">{opt.desc}</p>
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center justify-between gap-3 pt-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                      onClick={() => setStep(2)}
                    >
                      <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                      <span>Back</span>
                    </Button>
                    <Button
                      pill
                      data-testid="complete-employer-onboarding"
                      disabled={empFinishMut.isPending}
                      className="inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                      onClick={() => {
                        onBeforeComplete?.();
                        empFinishMut.mutate();
                      }}
                    >
                      <span>{empFinishMut.isPending ? "Saving..." : "Activate Employer Cockpit"}</span>
                    </Button>
                  </div>
                </>
              ) : (
                <div className="py-4 text-center space-y-4">
                  <TrustPill label={empLaunchResult.on_time_sla_badge ? "Verified On-Time" : "Employer Active"} />
                  <h2 className="text-lg font-bold text-inkPrimary">Employer Portal Ready</h2>
                  <p className="text-xs text-inkSecondary font-mono">
                    {empLaunchResult.preview_jobs_count > 0
                      ? `Previewed ${empLaunchResult.preview_jobs_count} roles via ${empLaunchResult.preview_provider}`
                      : "Ready for direct verified role publishing."}
                  </p>
                  <div className="flex justify-center gap-2">
                    <Button pill onClick={() => handleLaunchNavigate("/employer/cockpit")}>
                      Enter HiredoT
                    </Button>
                    <Button variant="secondary" pill onClick={() => handleLaunchNavigate("/employer/roles")}>
                      Manage Roles
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          )}
        </div>
      </main>
    </div>
  );
}

import React, { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileCode2,
  FileText,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { api } from "../../api/client";
import { PdfPreviewCanvas } from "../../components/PdfPreviewCanvas";
import { JitSetupBanner } from "../../components/JitSetupBanner";
import { ResumeUploadAnimator } from "../../components/ResumeUploadAnimator";
import { cleanDisplayName } from "../../lib/format";
import type { ExperienceItemDTO, TailoredResumeDTO } from "../../api/types";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  OptimisticIndicator,
  PillTrack,
  SkeletonList,
} from "../../components/ui";

function formatBytes(n?: number | null): string {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function StudioPage() {
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const initialJobId = searchParams.get("job") || "";
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [tab, setTab] = useState<"profile" | "tailor" | "stories">(initialJobId ? "tailor" : "profile");
  const [resultTab, setResultTab] = useState<"changes" | "preview" | "pdf">("changes");
  const [selectedJobId, setSelectedJobId] = useState(initialJobId);
  const [lastCreated, setLastCreated] = useState<{ jobId: string; resume: TailoredResumeDTO } | null>(null);
  const [tailorProgress, setTailorProgress] = useState<{ stage: string; elapsedMs: number } | null>(null);
  const [showProfileJson, setShowProfileJson] = useState(false);
  const [rawProfileJson, setRawProfileJson] = useState("");
  const [jsonErr, setJsonErr] = useState<string | null>(null);

  // Resume Vault upload state
  const [uploadState, setUploadState] = useState<{
    active: boolean;
    step: number;
    elapsedMs: number;
    filename: string;
    summary: string | null;
    error: string | null;
  }>({ active: false, step: 0, elapsedMs: 0, filename: "", summary: null, error: null });
  const [viewPdfModal, setViewPdfModal] = useState(false);

  // Your Profile form state
  const [headline, setHeadline] = useState("");
  const [summary, setSummary] = useState("");
  const [yearsExp, setYearsExp] = useState("5");
  const [skillsText, setSkillsText] = useState("");
  const [experiences, setExperiences] = useState<ExperienceItemDTO[]>([]);
  const [targetLocationsText, setTargetLocationsText] = useState("");
  const [workModes, setWorkModes] = useState<string[]>([]);
  const [projectsList, setProjectsList] = useState<Array<{ name: string; description?: string }>>([]);
  const [educationList, setEducationList] = useState<Array<{ degree?: string; institution?: string; dates?: string }>>([]);

  // STAR Story state
  const [storyTitle, setStoryTitle] = useState("");
  const [storyTags, setStoryTags] = useState("");
  const [storySit, setStorySit] = useState("");
  const [storyTask, setStoryTask] = useState("");
  const [storyAction, setStoryAction] = useState("");
  const [storyResult, setStoryResult] = useState("");

  const { data: profile, isLoading: profLoading, isError: profErr, error: profError, refetch: refetchProf } = useQuery({
    queryKey: ["profile"],
    queryFn: api.getProfile,
  });

  const { data: jobsData } = useQuery({
    queryKey: ["jobs", "studio-list"],
    queryFn: () => api.listJobs({ limit: 50 }),
  });

  const { data: resumes = [] } = useQuery({
    queryKey: ["resumes"],
    queryFn: api.listResumes,
  });

  const { data: stories = [] } = useQuery({
    queryKey: ["star-stories"],
    queryFn: api.listStories,
  });

  useEffect(() => {
    if (!profile) return;
    setHeadline(profile.headline || "");
    setSummary(profile.summary || "");
    setYearsExp(profile.years_experience !== null ? String(profile.years_experience) : "5");
    setSkillsText(
      (profile.skills_json || [])
        .map((s) => (typeof s === "string" ? s : s.name))
        .filter(Boolean)
        .join(", ")
    );
    setExperiences(
      profile.experiences_json?.length
        ? profile.experiences_json
        : [{ company: "", location: "", title: "", dates: "", bullets: [""] }]
    );
    setTargetLocationsText((profile.target_locations || []).join(", "));
    setWorkModes(profile.work_modes || []);
    setProjectsList(profile.projects_json || []);
    setEducationList(profile.education_json || []);
  }, [profile]);

  useEffect(() => {
    setResultTab("changes");
  }, [selectedJobId]);

  const handleResumeUpload = async (file: File) => {
    const started = Date.now();
    setUploadState({ active: true, step: 0, elapsedMs: 0, filename: file.name, summary: null, error: null });
    const timer = window.setInterval(() => {
      setUploadState((prev) => (prev.active && prev.step < 4 ? { ...prev, elapsedMs: Date.now() - started } : prev));
    }, 350);

    try {
      setUploadState((prev) => ({ ...prev, step: 1 }));
      const resp = await api.uploadResumeFile(file, false, true);
      setUploadState((prev) => ({ ...prev, step: 2 }));
      await new Promise((r) => window.setTimeout(r, 250));
      setUploadState((prev) => ({ ...prev, step: 3 }));
      await qc.invalidateQueries({ queryKey: ["profile"] });
      await qc.invalidateQueries({ queryKey: ["onboarding-state"] });
      await qc.invalidateQueries({ queryKey: ["jobs"] });
      const c = resp.merged_counts || {};
      const nRoles = c.experiences_count ?? 0;
      const nSkills = c.skills_count ?? 0;
      const nProjs = c.projects_count ?? 0;
      const msg = `Synced ${nRoles} ${nRoles === 1 ? "role" : "roles"}, ${nSkills} ${nSkills === 1 ? "skill" : "skills"} & ${nProjs} ${nProjs === 1 ? "project" : "projects"}`;
      setUploadState({ active: true, step: 4, elapsedMs: Date.now() - started, filename: file.name, summary: msg, error: null });
    } catch (err) {
      setUploadState({
        active: false,
        step: 0,
        elapsedMs: 0,
        filename: file.name,
        summary: null,
        error: (err as Error)?.message || "Could not upload resume",
      });
    } finally {
      window.clearInterval(timer);
    }
  };

  const matchingResumes = resumes.filter((r) =>
    selectedJobId ? r.canonical_job_id === selectedJobId : !r.canonical_job_id
  );
  const activeResume: TailoredResumeDTO | null =
    lastCreated && lastCreated.jobId === selectedJobId
      ? lastCreated.resume
      : matchingResumes.find((r) => r.fact_check_passed) || matchingResumes[0] || null;

  const selectedJob = (jobsData?.items || []).find((j) => j.id === selectedJobId) || null;
  const isSparseProfile =
    (profile?.experiences_json?.length || 0) === 0 && (profile?.projects_json?.length || 0) === 0;
  const uploadedResume = profile?.uploaded_resume;

  const cleanOffendingClaims = (
    (activeResume?.fact_check_report_json?.offending_claims || []) as Array<{
      kind?: string;
      value?: unknown;
    }>
  )
    .map((c) => {
      const val =
        typeof c?.value === "string"
          ? c.value.trim()
          : Array.isArray(c?.value)
          ? c.value.filter(Boolean).join(", ").trim()
          : "";
      return { kind: (c?.kind || "unverified_claim").replace(/_/g, " "), value: val };
    })
    .filter((c) => c.value && c.value !== "[]" && c.value !== "{}");

  const saveProfileMut = useMutation({
    mutationFn: () =>
      api.updateProfile({
        headline,
        summary,
        years_experience: Number(yearsExp) || 0,
        skills_json: skillsText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        experiences_json: experiences.filter((e) => e.company.trim() || e.title.trim()),
        target_locations: targetLocationsText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        work_modes: workModes,
        projects_json: projectsList.filter((p) => (p.name || "").trim()),
        education_json: educationList.filter((ed) => (ed.degree || "").trim() || (ed.institution || "").trim()),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["profile"] });
      qc.invalidateQueries({ queryKey: ["onboarding-state"] });
      qc.invalidateQueries({ queryKey: ["jobs"] });
    },
  });

  const tailorMut = useMutation({
    mutationFn: () => {
      const targetId = selectedJobId;
      setTailorProgress({ stage: "Tailoring resume for this role…", elapsedMs: 0 });
      return api.tailorResume({
        canonical_job_id: targetId || null,
        use_deep: false,
        onProgress: (stage, elapsedMs) => setTailorProgress({ stage, elapsedMs }),
      });
    },
    onSuccess: (res) => {
      setTailorProgress(null);
      setLastCreated({ jobId: selectedJobId, resume: res });
      setResultTab("changes");
      qc.invalidateQueries({ queryKey: ["resumes"] });
      qc.invalidateQueries({ queryKey: ["ai-usage"] });
    },
    onError: () => setTailorProgress(null),
  });

  const createStoryMut = useMutation({
    mutationFn: () =>
      api.createStory({
        title: storyTitle,
        competency_tags: storyTags.split(",").map((s) => s.trim()).filter(Boolean),
        situation: storySit,
        task: storyTask,
        action: storyAction,
        result: storyResult,
      }),
    onSuccess: () => {
      setStoryTitle("");
      setStorySit("");
      setStoryTask("");
      setStoryAction("");
      setStoryResult("");
      qc.invalidateQueries({ queryKey: ["star-stories"] });
    },
  });

  const verifyStoryMut = useMutation({
    mutationFn: (id: string) => api.verifyStory(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["star-stories"] }),
  });

  const deleteStoryMut = useMutation({
    mutationFn: (id: string) => api.deleteStory(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["star-stories"] }),
  });

  if (profLoading) return <SkeletonList count={4} />;
  if (profErr) return <ErrorState message={(profError as Error).message} onRetry={() => refetchProf()} />;

  const diff = activeResume?.diff_summary_json;
  const changeLog = diff?.change_log || [];
  const skillsPromoted = diff?.skills_promoted || [];
  const bulletDiffs = diff?.bullet_diffs || [];

  return (
    <div className="space-y-4 pb-28 md:pb-10">
      <div className="flex items-center justify-between gap-3">
        <PillTrack
          size="sm"
          value={tab}
          onChange={setTab}
          items={[
            { id: "profile", label: "Your Profile" },
            { id: "tailor", label: "Tailor Resume" },
            { id: "stories", label: "Stories" },
          ]}
        />
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="hidden"
        data-testid="profile-resume-file-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleResumeUpload(f);
          e.target.value = "";
        }}
      />

      <JitSetupBanner moduleId="studio_proof" />

      {tab === "profile" && (
        <div className="space-y-4">
          {/* Persistent Resume Vault Card — Always visible at top of Your Profile! */}
          {uploadedResume?.has_file ? (
            <Card className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3" data-testid="uploaded-resume-card">
              <div className="flex items-start gap-3 min-w-0">
                <span className="w-11 h-11 rounded-2xl bg-goldSoft border border-gold/40 text-[#7A5714] dark:text-gold flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-inkPrimary truncate" data-testid="uploaded-resume-filename">
                    {uploadedResume.filename}
                  </p>
                  <p className="text-xs text-inkSecondary font-mono tabular-nums mt-0.5">
                    {formatBytes(uploadedResume.size_bytes)}
                    {uploadedResume.uploaded_at
                      ? ` · Uploaded ${new Date(uploadedResume.uploaded_at).toLocaleDateString()}`
                      : ""}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  variant="secondary"
                  pill
                  className="h-11 whitespace-nowrap"
                  data-testid="view-uploaded-resume-btn"
                  onClick={() => setViewPdfModal(true)}
                >
                  <Eye className="w-4 h-4 shrink-0" /> View PDF
                </Button>
                <Button
                  size="sm"
                  pill
                  className="h-11 whitespace-nowrap"
                  data-testid="replace-uploaded-resume-btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <RefreshCw className="w-4 h-4 shrink-0" /> Replace
                </Button>
                <a
                  href="/api/v1/profile/resume-file?download=true"
                  title="Download uploaded resume"
                  aria-label="Download uploaded resume"
                  className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-borderSubtle text-inkSecondary hover:text-inkPrimary hover:bg-subtle shrink-0"
                >
                  <Download className="w-4 h-4" />
                </a>
              </div>
            </Card>
          ) : (
            <Card
              data-testid="resume-upload-dropzone"
              className="p-6 border-dashed border-2 border-borderStrong/70 bg-surface/60 text-center space-y-3"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files?.[0];
                if (f) handleResumeUpload(f);
              }}
            >
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-goldSoft text-gold">
                <Upload className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-bold text-inkPrimary">Upload your resume (PDF or DOCX)</p>
                <p className="text-xs text-inkSecondary">
                  Stored securely in your Profile Vault and auto-extracted to power job matching.
                </p>
              </div>
              <Button pill className="h-12" onClick={() => fileInputRef.current?.click()}>
                <Upload className="w-4 h-4" /> Upload Resume
              </Button>
            </Card>
          )}

          {uploadState.active && (
            <ResumeUploadAnimator
              activeStep={uploadState.step}
              elapsedMs={uploadState.elapsedMs}
              completedSummary={uploadState.summary}
              filename={uploadState.filename}
            />
          )}
          {uploadState.error && (
            <Card className="p-3 border-statusDanger/40 bg-statusDanger/10 text-xs text-statusDanger">
              {uploadState.error}
            </Card>
          )}

          <Card className="p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-inkPrimary">Profile Details</h2>
              <div className="flex items-center gap-3">
                <OptimisticIndicator active={saveProfileMut.isPending} label="Saving profile..." />
                <button
                  type="button"
                  data-testid="toggle-profile-json"
                  onClick={() => {
                    if (!showProfileJson) {
                      setRawProfileJson(
                        JSON.stringify(
                          {
                            headline,
                            summary,
                            years_experience: Number(yearsExp) || 0,
                            skills: skillsText.split(",").map((s) => s.trim()).filter(Boolean),
                            experiences,
                          },
                          null,
                          2
                        )
                      );
                      setJsonErr(null);
                    }
                    setShowProfileJson((v) => !v);
                  }}
                  className="text-xs font-mono text-inkSecondary hover:text-inkPrimary underline"
                >
                  {showProfileJson ? "Back to Visual Builder" : "Advanced · Edit JSON"}
                </button>
              </div>
            </div>

            {showProfileJson && (
              <div className="space-y-2 p-3 rounded-xl bg-canvas border border-borderSubtle">
                <textarea
                  rows={10}
                  value={rawProfileJson}
                  onChange={(e) => setRawProfileJson(e.target.value)}
                  className="w-full p-2.5 font-mono text-xs bg-surface border border-borderStrong rounded-lg"
                />
                {jsonErr && <p className="text-xs text-statusDanger">{jsonErr}</p>}
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  pill
                  onClick={() => {
                    try {
                      const parsed = JSON.parse(rawProfileJson);
                      if (typeof parsed.headline === "string") setHeadline(parsed.headline);
                      if (typeof parsed.summary === "string") setSummary(parsed.summary);
                      if (parsed.years_experience !== undefined) setYearsExp(String(parsed.years_experience));
                      if (Array.isArray(parsed.skills)) setSkillsText(parsed.skills.join(", "));
                      if (Array.isArray(parsed.experiences)) setExperiences(parsed.experiences);
                      setJsonErr(null);
                      setShowProfileJson(false);
                    } catch (e) {
                      setJsonErr((e as Error).message);
                    }
                  }}
                >
                  Apply JSON
                </Button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-inkSecondary mb-1">Headline</label>
                <input
                  value={headline}
                  onChange={(e) => setHeadline(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-inkSecondary mb-1">Years Experience</label>
                <input
                  type="number"
                  value={yearsExp}
                  onChange={(e) => setYearsExp(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md font-mono tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-inkSecondary mb-1">Summary</label>
              <textarea
                rows={3}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-inkSecondary mb-1">
                Verified Skills (comma-separated)
              </label>
              <input
                value={skillsText}
                onChange={(e) => setSkillsText(e.target.value)}
                placeholder="Python, FastAPI, PostgreSQL, Redis"
                className="w-full px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md"
              />
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-inkPrimary">Verified Work Experience</span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  pill
                  onClick={() =>
                    setExperiences((prev) => [
                      ...prev,
                      { company: "", location: "", title: "", dates: "", bullets: [""] },
                    ])
                  }
                >
                  <Plus className="w-3.5 h-3.5" /> Add Role
                </Button>
              </div>

              {experiences.map((exp, idx) => (
                <Card key={idx} className="p-3 bg-canvas/50 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-inkSecondary mb-1">Company</label>
                      <input
                        value={exp.company}
                        onChange={(e) => {
                          const next = [...experiences];
                          next[idx] = { ...next[idx], company: e.target.value };
                          setExperiences(next);
                        }}
                        placeholder="Company"
                        className="w-full px-2.5 py-2 text-xs bg-surface border border-borderSubtle rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-inkSecondary mb-1">Role Title</label>
                      <input
                        value={exp.title}
                        onChange={(e) => {
                          const next = [...experiences];
                          next[idx] = { ...next[idx], title: e.target.value };
                          setExperiences(next);
                        }}
                        placeholder="Role Title"
                        className="w-full px-2.5 py-2 text-xs bg-surface border border-borderSubtle rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-inkSecondary mb-1">Dates</label>
                      <input
                        value={exp.dates}
                        onChange={(e) => {
                          const next = [...experiences];
                          next[idx] = { ...next[idx], dates: e.target.value };
                          setExperiences(next);
                        }}
                        placeholder="Jan 2025 – Present"
                        className="w-full px-2.5 py-2 text-xs bg-surface border border-borderSubtle rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-inkSecondary mb-1">Location</label>
                      <input
                        value={exp.location || ""}
                        onChange={(e) => {
                          const next = [...experiences];
                          next[idx] = { ...next[idx], location: e.target.value };
                          setExperiences(next);
                        }}
                        placeholder="Bengaluru, India"
                        className="w-full px-2.5 py-2 text-xs bg-surface border border-borderSubtle rounded-lg"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-inkSecondary mb-1">Highlights (one per line)</label>
                    <textarea
                      rows={3}
                      value={(exp.bullets || []).join("\n")}
                      onChange={(e) => {
                        const next = [...experiences];
                        next[idx] = { ...next[idx], bullets: e.target.value.split("\n") };
                        setExperiences(next);
                      }}
                      placeholder="One verified bullet per line..."
                      className="w-full p-2.5 text-xs bg-surface border border-borderSubtle rounded-lg"
                    />
                  </div>
                </Card>
              ))}
            </div>

            {/* Target Locations & Work Modes */}
            <div className="space-y-3 pt-2 border-t border-borderSubtle">
              <p className="text-xs font-semibold text-inkPrimary">Target Locations &amp; Work Modes</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-inkSecondary mb-1">
                    Preferred Cities / Countries (comma-separated)
                  </label>
                  <input
                    data-testid="profile-target-locations"
                    value={targetLocationsText}
                    onChange={(e) => setTargetLocationsText(e.target.value)}
                    placeholder="Bengaluru, India, Remote"
                    className="w-full px-3 py-2 text-xs bg-canvas border border-borderStrong rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-inkSecondary mb-1">Work Modes</label>
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    {(["remote", "hybrid", "onsite"] as const).map((mode) => {
                      const active = workModes.includes(mode);
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() =>
                            setWorkModes((prev) =>
                              prev.includes(mode) ? prev.filter((m) => m !== mode) : [...prev, mode]
                            )
                          }
                          className={`px-3.5 h-9 rounded-full text-xs font-medium capitalize border transition-colors ${
                            active
                              ? "bg-inkPrimary text-canvas border-inkPrimary"
                              : "bg-surface text-inkSecondary border-borderSubtle hover:text-inkPrimary"
                          }`}
                        >
                          {mode}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Projects & Research */}
            <div className="space-y-2.5 pt-2 border-t border-borderSubtle">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-inkPrimary">Projects &amp; Research</p>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setProjectsList((prev) => [...prev, { name: "", description: "" }])}
                >
                  <Plus className="w-3.5 h-3.5" /> Add Project
                </Button>
              </div>
              {projectsList.length === 0 ? (
                <p className="text-xs text-inkMuted">No projects added yet — upload a resume or add one above.</p>
              ) : (
                projectsList.map((proj, idx) => (
                  <Card key={idx} className="p-3 bg-canvas/50 space-y-2">
                    <div>
                      <label className="block text-[11px] font-medium text-inkSecondary mb-1">Project Name</label>
                      <input
                        value={proj.name}
                        onChange={(e) => {
                          const next = [...projectsList];
                          next[idx] = { ...next[idx], name: e.target.value };
                          setProjectsList(next);
                        }}
                        className="w-full px-2.5 py-2 text-xs bg-surface border border-borderSubtle rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-inkSecondary mb-1">Description</label>
                      <textarea
                        rows={2}
                        value={proj.description || ""}
                        onChange={(e) => {
                          const next = [...projectsList];
                          next[idx] = { ...next[idx], description: e.target.value };
                          setProjectsList(next);
                        }}
                        className="w-full p-2 text-xs bg-surface border border-borderSubtle rounded-lg"
                      />
                    </div>
                  </Card>
                ))
              )}
            </div>

            {/* Education */}
            <div className="space-y-2.5 pt-2 border-t border-borderSubtle">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-inkPrimary">Education</p>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setEducationList((prev) => [...prev, { degree: "", institution: "", dates: "" }])}
                >
                  <Plus className="w-3.5 h-3.5" /> Add Education
                </Button>
              </div>
              {educationList.map((ed, idx) => (
                <Card key={idx} className="p-3 bg-canvas/50 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-inkSecondary mb-1">Degree</label>
                    <input
                      value={ed.degree || ""}
                      onChange={(e) => {
                        const next = [...educationList];
                        next[idx] = { ...next[idx], degree: e.target.value };
                        setEducationList(next);
                      }}
                      className="w-full px-2.5 py-2 text-xs bg-surface border border-borderSubtle rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-inkSecondary mb-1">Institution</label>
                    <input
                      value={ed.institution || ""}
                      onChange={(e) => {
                        const next = [...educationList];
                        next[idx] = { ...next[idx], institution: e.target.value };
                        setEducationList(next);
                      }}
                      className="w-full px-2.5 py-2 text-xs bg-surface border border-borderSubtle rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-inkSecondary mb-1">Dates</label>
                    <input
                      value={ed.dates || ""}
                      onChange={(e) => {
                        const next = [...educationList];
                        next[idx] = { ...next[idx], dates: e.target.value };
                        setEducationList(next);
                      }}
                      className="w-full px-2.5 py-2 text-xs bg-surface border border-borderSubtle rounded-lg"
                    />
                  </div>
                </Card>
              ))}
            </div>

            <div className="flex items-center justify-between pt-2">
              {saveProfileMut.isSuccess && (
                <span className="text-xs text-statusLive">Profile saved.</span>
              )}
              <Button pill onClick={() => saveProfileMut.mutate()} disabled={saveProfileMut.isPending}>
                Save Profile
              </Button>
            </div>
          </Card>
        </div>
      )}

      {tab === "tailor" && (
        <div className="space-y-4">
          {isSparseProfile && (
            <Card
              data-testid="sparse-profile-guard"
              className="p-4 border-statusWarn/40 bg-statusWarn/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-statusWarn shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-inkPrimary">
                    Add at least 1 work experience or project before tailoring
                  </p>
                  <p className="text-xs text-inkSecondary">
                    HiredoT never invents employers or job titles. Add your verified history once in Your Profile.
                  </p>
                </div>
              </div>
              <Button size="sm" pill onClick={() => setTab("profile")} className="shrink-0">
                Add Experience
              </Button>
            </Card>
          )}

          <Card className="p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <select
                value={selectedJobId}
                onChange={(e) => setSelectedJobId(e.target.value)}
                aria-label="Select target job"
                className="flex-1 min-w-0 px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md"
              >
                <option value="">General Master Resume (No target JD)</option>
                {(jobsData?.items || []).map((j) => (
                  <option key={j.id} value={j.id}>
                    {cleanDisplayName(j.title)} — {cleanDisplayName(j.company.name)}
                  </option>
                ))}
              </select>

              <Button
                pill
                data-testid="tailor-resume-btn"
                onClick={() => tailorMut.mutate()}
                disabled={tailorMut.isPending || isSparseProfile}
                className="shrink-0 h-12"
              >
                <FileCode2 className="w-4 h-4" />
                {tailorMut.isPending
                  ? tailorProgress
                    ? `${Math.round(tailorProgress.elapsedMs / 1000)}s · Tailoring…`
                    : "Verifying…"
                  : "Tailor Resume"}
              </Button>
            </div>

            {selectedJob && (
              <div className="text-xs text-inkSecondary break-words pt-1 border-t border-borderSubtle" data-testid="studio-selected-job">
                Target role: <strong className="text-inkPrimary">{cleanDisplayName(selectedJob.title)}</strong> at{" "}
                <strong className="text-inkPrimary">{cleanDisplayName(selectedJob.company.name)}</strong>
                {selectedJob.location_raw ? ` · ${selectedJob.location_raw}` : ""}
              </div>
            )}

            {tailorMut.isError && (
              <p className="text-xs text-statusDanger">{(tailorMut.error as Error).message}</p>
            )}
          </Card>

          {!activeResume ? (
            <EmptyState
              title={
                selectedJob
                  ? `Ready to tailor your resume for ${cleanDisplayName(selectedJob.title)} at ${cleanDisplayName(selectedJob.company.name)}`
                  : "Ready to tailor your general master resume"
              }
              description={
                isSparseProfile
                  ? "Add your first work experience or project in Your Profile first."
                  : "Click Tailor Resume above to align your verified skills and bullets to this role."
              }
            />
          ) : (
            <div className="space-y-4">
              <Card
                data-testid="studio-verdict-banner"
                className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  activeResume.fact_check_passed
                    ? "border-statusLive/40 bg-statusLive/5"
                    : "border-statusDanger/50 bg-statusDanger/10"
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {activeResume.fact_check_passed ? (
                    <CheckCircle2 className="w-5 h-5 text-statusLive shrink-0 mt-0.5" />
                  ) : (
                    <AlertOctagon className="w-5 h-5 text-statusDanger shrink-0 mt-0.5" />
                  )}
                  <div>
                    <p className="text-sm font-bold text-inkPrimary">
                      {activeResume.fact_check_passed
                        ? `Verified & Ready · ${Math.round(activeResume.ats_parse_score)}% ATS Readable`
                        : "Needs Review — Unverified Claims Blocked"}
                    </p>
                    <p className="text-xs text-inkSecondary font-mono tabular-nums">
                      Version v{activeResume.version}
                      {activeResume.fact_check_passed ? ` · Ready to download` : " · Fix flagged items before PDF export"}
                    </p>
                  </div>
                </div>

                {activeResume.fact_check_passed && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button size="sm" variant="secondary" pill onClick={() => setResultTab("pdf")}>
                      Preview PDF
                    </Button>
                    <a
                      href={`/api/v1/resumes/${activeResume.id}/pdf`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 px-5 h-12 text-sm font-medium rounded-full bg-[#18181B] text-[#F4F1EA] dark:bg-[#F4F1EA] dark:text-[#18181B] hover:opacity-90"
                    >
                      <Download className="w-4 h-4" /> Download PDF
                    </a>
                  </div>
                )}
              </Card>

              <Card className="p-4 space-y-3" data-testid="studio-what-changed">
                <h3 className="text-sm font-bold text-inkPrimary">What Changed For This Role</h3>
                {skillsPromoted.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-inkSecondary mr-1">Skills Promoted:</span>
                    {skillsPromoted.map((sk) => (
                      <span
                        key={sk}
                        className="px-2.5 py-0.5 rounded-full bg-goldSoft border border-gold/40 text-[11px] font-medium text-[#7A5714] dark:text-gold"
                      >
                        {sk}
                      </span>
                    ))}
                  </div>
                )}
                <ul className="list-disc pl-4 space-y-1 text-xs text-inkSecondary">
                  {(changeLog.length > 0
                    ? changeLog
                    : ["Aligned your verified profile directly to this posting with zero invented claims."]
                  ).map((line, i) => (
                    <li key={i} className="break-words">{line}</li>
                  ))}
                </ul>
              </Card>

              {cleanOffendingClaims.length > 0 && (
                <Card className="p-4 border-statusDanger/40 bg-statusDanger/10 space-y-1.5">
                  <p className="text-xs font-semibold text-statusDanger">
                    Flagged items to review before PDF export:
                  </p>
                  {cleanOffendingClaims.map((c, idx) => (
                    <p key={idx} className="text-xs font-mono text-statusDanger break-words">
                      • [{c.kind}] {c.value}
                    </p>
                  ))}
                </Card>
              )}

              <PillTrack
                size="sm"
                value={resultTab}
                onChange={setResultTab}
                items={[
                  { id: "changes", label: "Changes" },
                  { id: "preview", label: "Full Preview" },
                  { id: "pdf", label: "PDF" },
                ]}
              />

              {resultTab === "changes" && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4" data-testid="studio-changes-view">
                  <Card className="p-4 space-y-2 border-borderSubtle">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-inkSecondary">Before (Master Profile)</h4>
                    <p className="text-xs text-inkSecondary whitespace-pre-wrap break-words">
                      {diff?.summary_before || profile?.summary || "No summary provided yet."}
                    </p>
                    {bulletDiffs.map((bd, i) => (
                      <div key={i} className="p-2.5 rounded-xl bg-canvas border border-borderSubtle text-xs space-y-1">
                        <p className="font-semibold text-inkPrimary">{bd.role} · {bd.company}</p>
                        <p className="text-inkSecondary break-words">{bd.before}</p>
                      </div>
                    ))}
                  </Card>

                  <Card className="p-4 space-y-2 border-statusLive/35 bg-statusLive/[0.03]">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-statusLive">After (Tailored for Role)</h4>
                    <p className="text-xs text-inkPrimary whitespace-pre-wrap break-words">
                      {diff?.summary_after || activeResume.selected_content_json.summary || "No summary generated."}
                    </p>
                    {bulletDiffs.map((bd, i) => (
                      <div key={i} className="p-2.5 rounded-xl bg-surface border border-statusLive/30 text-xs space-y-1">
                        <p className="font-semibold text-inkPrimary">{bd.role} · {bd.company}</p>
                        <p className="text-inkPrimary break-words">{bd.after}</p>
                      </div>
                    ))}
                  </Card>
                </div>
              )}

              {resultTab === "preview" && (
                <Card className="p-5 space-y-3 text-xs" data-testid="studio-full-preview">
                  <div>
                    <h4 className="text-base font-bold text-inkPrimary">{activeResume.selected_content_json.headline}</h4>
                    <p className="text-inkSecondary mt-1 whitespace-pre-wrap break-words">
                      {activeResume.selected_content_json.summary}
                    </p>
                  </div>
                  {(activeResume.selected_content_json.skills || []).length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-2 border-t border-borderSubtle">
                      {activeResume.selected_content_json.skills.map((sk) => (
                        <span key={sk} className="px-2 py-0.5 rounded-full bg-subtle font-mono text-[11px]">
                          {sk}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="space-y-2.5 pt-2 border-t border-borderSubtle">
                    {(activeResume.selected_content_json.experience || []).map((e, i) => (
                      <div key={i} className="p-3 rounded-xl bg-canvas border border-borderSubtle space-y-1">
                        <p className="font-semibold text-inkPrimary">
                          {e.role} · {e.company} ({e.dates})
                        </p>
                        <ul className="list-disc pl-4 space-y-0.5 text-inkSecondary">
                          {e.bullets.map((b, bi) => (
                            <li key={bi} className="break-words">{b}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </Card>
              )}

              {resultTab === "pdf" && (
                activeResume.fact_check_passed ? (
                  <Card className="p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-inkPrimary">PDF Preview</h4>
                      <span className="text-[11px] font-mono tabular-nums text-statusLive">
                        ATS readability: {Math.round(activeResume.ats_parse_score)}%
                      </span>
                    </div>
                    <PdfPreviewCanvas pdfUrl={`/api/v1/resumes/${activeResume.id}/pdf`} loadingLabel="Rendering tailored PDF…" />
                  </Card>
                ) : (
                  <EmptyState
                    title="PDF locked until flagged claims are resolved"
                    description="Review the flagged items above or update Your Profile."
                  />
                )
              )}
            </div>
          )}
        </div>
      )}

      {tab === "stories" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-3">
            <h2 className="text-sm font-bold text-inkPrimary">Add Interview Story</h2>
            <form
              className="space-y-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                createStoryMut.mutate();
              }}
            >
              <input
                required
                value={storyTitle}
                onChange={(e) => setStoryTitle(e.target.value)}
                placeholder="Story Title"
                className="w-full px-2.5 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
              />
              <input
                value={storyTags}
                onChange={(e) => setStoryTags(e.target.value)}
                placeholder="Tags (Scale, Leadership)"
                className="w-full px-2.5 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
              />
              <textarea
                required
                rows={2}
                value={storySit}
                onChange={(e) => setStorySit(e.target.value)}
                placeholder="Situation"
                className="w-full p-2 text-xs bg-canvas border border-borderStrong rounded"
              />
              <textarea
                required
                rows={2}
                value={storyTask}
                onChange={(e) => setStoryTask(e.target.value)}
                placeholder="Task"
                className="w-full p-2 text-xs bg-canvas border border-borderStrong rounded"
              />
              <textarea
                required
                rows={2}
                value={storyAction}
                onChange={(e) => setStoryAction(e.target.value)}
                placeholder="Action"
                className="w-full p-2 text-xs bg-canvas border border-borderStrong rounded"
              />
              <textarea
                required
                rows={2}
                value={storyResult}
                onChange={(e) => setStoryResult(e.target.value)}
                placeholder="Result"
                className="w-full p-2 text-xs bg-canvas border border-borderStrong rounded"
              />
              <Button type="submit" size="sm" className="w-full" disabled={createStoryMut.isPending}>
                Save Interview Story
              </Button>
            </form>
          </Card>

          <div className="lg:col-span-2 space-y-3">
            {stories.length === 0 ? (
              <EmptyState title="No interview stories yet" description="Add real achievements and verify them against your profile." />
            ) : (
              stories.map((st) => (
                <Card key={st.id} className="p-4 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-inkPrimary">{st.title}</h3>
                      <span
                        className={`inline-block mt-1 px-2 py-0.5 rounded font-mono text-[10px] uppercase ${
                          st.provenance === "profile_verified"
                            ? "bg-statusLive/15 text-statusLive"
                            : "bg-statusWarn/15 text-statusWarn"
                        }`}
                      >
                        {st.provenance}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button size="sm" variant="secondary" onClick={() => verifyStoryMut.mutate(st.id)}>
                        <ShieldCheck className="w-3.5 h-3.5" /> Verify
                      </Button>
                      <button
                        type="button"
                        onClick={() => deleteStoryMut.mutate(st.id)}
                        className="p-1.5 text-inkSecondary hover:text-statusDanger"
                        aria-label="Delete story"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-inkSecondary"><strong>S:</strong> {st.situation} · <strong>T:</strong> {st.task}</p>
                  <p className="text-inkSecondary"><strong>A:</strong> {st.action}</p>
                  <p className="text-inkPrimary"><strong>R:</strong> {st.result}</p>
                </Card>
              ))
            )}
          </div>
        </div>
      )}

      {/* Inline Uploaded Resume PDF Viewer Modal */}
      {viewPdfModal && uploadedResume?.has_file && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3 sm:p-6"
          onClick={() => setViewPdfModal(false)}
        >
          <div
            className="w-full max-w-4xl max-h-[90dvh] rounded-[24px] bg-surface border border-borderSubtle shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-borderSubtle flex items-center justify-between gap-2">
              <p className="text-sm font-bold text-inkPrimary truncate">{uploadedResume.filename}</p>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href="/api/v1/profile/resume-file?download=true"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border border-borderSubtle hover:bg-subtle"
                >
                  <Download className="w-3.5 h-3.5" /> Download
                </a>
                <button type="button" onClick={() => setViewPdfModal(false)} aria-label="Close" className="p-1.5 rounded-full hover:bg-subtle">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              {uploadedResume.mime === "application/pdf" ? (
                <PdfPreviewCanvas pdfUrl="/api/v1/profile/resume-file" loadingLabel="Loading resume preview…" />
              ) : (
                <p className="text-sm text-inkSecondary text-center py-10">
                  Preview unavailable for DOCX files. Click <strong>Download</strong> above to view.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

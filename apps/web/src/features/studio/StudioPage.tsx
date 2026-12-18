import React, { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { AlertOctagon, CheckCircle2, Download, FileCode2, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { api } from "../../api/client";
import { PdfPreviewCanvas } from "../../components/PdfPreviewCanvas";
import { JitSetupBanner } from "../../components/JitSetupBanner";
import type { CandidateProfileDTO, ExperienceItemDTO, TailoredResumeDTO } from "../../api/types";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  OptimisticIndicator,
  PillTrack,
  SkeletonList,
} from "../../components/ui";

export function StudioPage() {
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const initialJobId = searchParams.get("job") || "";

  const [tab, setTab] = useState<"tailor" | "profile" | "stories">(initialJobId ? "tailor" : "tailor");
  const [selectedJobId, setSelectedJobId] = useState(initialJobId);
  const [activeResume, setActiveResume] = useState<TailoredResumeDTO | null>(null);
  const [customJsonMode, setCustomJsonMode] = useState(false);
  const [customHeadline, setCustomHeadline] = useState("");
  const [customSummary, setCustomSummary] = useState("");
  const [customBulletOverride, setCustomBulletOverride] = useState("");
  const [useDeepTailor, setUseDeepTailor] = useState(false);
  const [tailorProgress, setTailorProgress] = useState<{ stage: string; elapsedMs: number } | null>(null);
  const [showProfileJson, setShowProfileJson] = useState(false);
  const [rawProfileJson, setRawProfileJson] = useState("");
  const [jsonErr, setJsonErr] = useState<string | null>(null);

  // MasterProfile form state
  const [headline, setHeadline] = useState("");
  const [summary, setSummary] = useState("");
  const [yearsExp, setYearsExp] = useState("5");
  const [skillsText, setSkillsText] = useState("");
  const [experiences, setExperiences] = useState<ExperienceItemDTO[]>([]);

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
    setCustomHeadline(profile.headline || "");
    setCustomSummary(profile.summary || "");
  }, [profile]);

  useEffect(() => {
    if (!activeResume && resumes.length > 0) {
      setActiveResume(resumes.find((r) => r.fact_check_passed) || resumes[0]);
    }
  }, [resumes, activeResume]);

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
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["profile"] }),
  });

  const tailorMut = useMutation({
    mutationFn: () => {
      setTailorProgress({ stage: "Queued for local LLM slot...", elapsedMs: 0 });
      if (customJsonMode && profile) {
        const expList = (profile.experiences_json || []).map((e, idx) => ({
          company: e.company,
          location: e.location || "",
          role: e.title,
          dates: e.dates,
          bullets:
            idx === 0 && customBulletOverride.trim()
              ? [customBulletOverride.trim(), ...(e.bullets || []).slice(1)]
              : e.bullets || [],
        }));
        return api.tailorResume({
          canonical_job_id: selectedJobId || null,
          custom_content: {
            headline: customHeadline || profile.headline,
            summary: customSummary || profile.summary,
            skills: (profile.skills_json || []).map((s) => (typeof s === "string" ? s : s.name)),
            experience: expList,
            projects: profile.projects_json || [],
          },
          use_deep: useDeepTailor,
          onProgress: (stage, elapsedMs) => setTailorProgress({ stage, elapsedMs }),
        });
      }
      return api.tailorResume({
        canonical_job_id: selectedJobId || null,
        use_deep: useDeepTailor,
        onProgress: (stage, elapsedMs) => setTailorProgress({ stage, elapsedMs }),
      });
    },
    onSuccess: (res) => {
      setTailorProgress(null);
      setActiveResume(res);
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

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-inkPrimary">Resume</h1>

        <PillTrack
          size="sm"
          value={tab}
          onChange={setTab}
          items={[
            { id: "tailor", label: "Tailor Resume" },
            { id: "profile", label: "Your Profile" },
            { id: "stories", label: "Interview Stories" },
          ]}
        />
      </div>

      <JitSetupBanner moduleId="studio_proof" />

      {tab === "profile" && (
        <Card className="p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-inkPrimary">Your Profile</h2>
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
              <Card key={idx} className="p-3 bg-canvas/50 space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <input
                    value={exp.company}
                    onChange={(e) => {
                      const next = [...experiences];
                      next[idx] = { ...exp, company: e.target.value };
                      setExperiences(next);
                    }}
                    placeholder="Company"
                    className="px-2.5 py-1.5 text-xs bg-surface border border-borderSubtle rounded"
                  />
                  <input
                    value={exp.title}
                    onChange={(e) => {
                      const next = [...experiences];
                      next[idx] = { ...exp, title: e.target.value };
                      setExperiences(next);
                    }}
                    placeholder="Title"
                    className="px-2.5 py-1.5 text-xs bg-surface border border-borderSubtle rounded"
                  />
                  <input
                    value={exp.dates}
                    onChange={(e) => {
                      const next = [...experiences];
                      next[idx] = { ...exp, dates: e.target.value };
                      setExperiences(next);
                    }}
                    placeholder="2022 - Present"
                    className="px-2.5 py-1.5 text-xs bg-surface border border-borderSubtle rounded font-mono"
                  />
                  <input
                    value={exp.location || ""}
                    onChange={(e) => {
                      const next = [...experiences];
                      next[idx] = { ...exp, location: e.target.value };
                      setExperiences(next);
                    }}
                    placeholder="Remote"
                    className="px-2.5 py-1.5 text-xs bg-surface border border-borderSubtle rounded"
                  />
                </div>
                <textarea
                  rows={3}
                  value={(exp.bullets || []).join("\n")}
                  onChange={(e) => {
                    const next = [...experiences];
                    next[idx] = {
                      ...exp,
                      bullets: e.target.value.split("\n"),
                    };
                    setExperiences(next);
                  }}
                  placeholder="One verified bullet per line..."
                  className="w-full p-2 text-xs bg-surface border border-borderSubtle rounded"
                />
              </Card>
            ))}
          </div>

          <div className="flex items-center justify-between pt-2">
            {saveProfileMut.isSuccess && (
              <span className="text-xs text-statusLive">Profile saved.</span>
            )}
            <Button onClick={() => saveProfileMut.mutate()} disabled={saveProfileMut.isPending}>
              Save Profile
            </Button>
          </div>
        </Card>
      )}

      {tab === "tailor" && (
        <div className="space-y-4">
          <Card className="p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <select
                value={selectedJobId}
                onChange={(e) => setSelectedJobId(e.target.value)}
                aria-label="Select target job"
                className="flex-1 px-3 py-2 text-sm bg-canvas border border-borderStrong rounded-md"
              >
                <option value="">General Master Resume (No target JD)</option>
                {(jobsData?.items || []).map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title} — {j.company.name}
                  </option>
                ))}
              </select>

              <label className="flex items-center gap-2 text-xs text-inkSecondary cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={useDeepTailor}
                  onChange={(e) => setUseDeepTailor(e.target.checked)}
                />
                Use Deep 32B Model
              </label>

              <label className="flex items-center gap-2 text-xs text-inkSecondary cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={customJsonMode}
                  onChange={(e) => setCustomJsonMode(e.target.checked)}
                />
                Test Custom Edit
              </label>

              <Button onClick={() => tailorMut.mutate()} disabled={tailorMut.isPending}>
                <FileCode2 className="w-4 h-4" />
                {tailorMut.isPending
                  ? tailorProgress
                    ? `${Math.round(tailorProgress.elapsedMs / 1000)}s · Tailoring...`
                    : "Verifying & Compiling..."
                  : "Tailor Resume & Export PDF"}
              </Button>
            </div>

            {customJsonMode && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-borderSubtle">
                <input
                  value={customHeadline}
                  onChange={(e) => setCustomHeadline(e.target.value)}
                  placeholder="Headline override"
                  className="px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
                />
                <input
                  value={customBulletOverride}
                  onChange={(e) => setCustomBulletOverride(e.target.value)}
                  placeholder="Override 1st bullet (try unverified 95% to see Fact Gate block!)"
                  className="px-3 py-1.5 text-xs bg-canvas border border-borderStrong rounded"
                />
              </div>
            )}

            {tailorMut.isError && (
              <p className="text-xs text-statusDanger">{(tailorMut.error as Error).message}</p>
            )}
          </Card>

          {!activeResume ? (
            <EmptyState
              title="No tailored resume yet"
              description="Fill your MasterProfile and click Tailor Resume & Export PDF above."
            />
          ) : (
            <div className="space-y-4">
              {/* Gate Verdict Banner */}
              <Card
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
                        ? "Accuracy Check Passed · PDF Ready"
                        : "Needs Review — Unverified Claims Blocked"}
                    </p>
                    <p className="text-xs text-inkSecondary font-mono tabular-nums">
                      Version v{activeResume.version} · ATS Readability:{" "}
                      {activeResume.fact_check_passed ? `${activeResume.ats_parse_score}%` : "Blocked"}
                      {" · "}Model:{" "}
                      {String(
                        (activeResume.fact_check_report_json as Record<string, unknown>)?.tailor_model_used ||
                          "hiredot-fast"
                      )}
                    </p>
                  </div>
                </div>

                {activeResume.fact_check_passed && (
                  <a
                    href={`/api/v1/resumes/${activeResume.id}/pdf`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md bg-[#18181B] text-[#F4F1EA] dark:bg-[#F4F1EA] dark:text-[#18181B]"
                  >
                    <Download className="w-3.5 h-3.5" /> Download ATS PDF
                  </a>
                )}
              </Card>

              {/* Live Typst PDF Preview */}
              {activeResume.fact_check_passed && (
                <Card className="p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-inkPrimary">
                      PDF Preview
                    </h3>
                    <span className="text-[11px] font-mono tabular-nums text-statusLive">
                      pypdf parse: {activeResume.ats_parse_score}%
                    </span>
                  </div>
                  <PdfPreviewCanvas pdfUrl={`/api/v1/resumes/${activeResume.id}/pdf`} />
                </Card>
              )}

              {/* Split-Pane Red/Green Diff Viewer */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card className="p-4 space-y-2 border-statusLive/30">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-statusLive">
                    Verified MasterProfile Ground Truth
                  </h3>
                  <div className="space-y-2 text-xs text-inkSecondary">
                    <p className="font-semibold text-inkPrimary">{profile?.headline}</p>
                    {(profile?.experiences_json || []).map((e, i) => (
                      <div key={i} className="p-2 rounded bg-statusLive/5 border border-statusLive/20">
                        <p className="font-semibold text-inkPrimary">
                          {e.title} · {e.company}
                        </p>
                        <ul className="list-disc pl-4 mt-1 space-y-0.5">
                          {(e.bullets || []).map((b, bi) => (
                            <li key={bi}>{b}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </Card>

                <Card className="p-4 space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-inkPrimary">
                    Tailored Output &amp; Accuracy Check
                  </h3>
                  {(activeResume.fact_check_report_json?.offending_claims || []).length > 0 && (
                    <div className="p-2.5 rounded bg-statusDanger/10 border border-statusDanger/40 space-y-1">
                      <p className="text-xs font-semibold text-statusDanger">
                        Offending / Unverified Spans (Highlighted Red):
                      </p>
                      {(activeResume.fact_check_report_json.offending_claims || []).map((c, idx) => (
                        <div key={idx} className="text-xs font-mono text-statusDanger">
                          • [{c.kind}] {c.value}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="space-y-2 text-xs">
                    <p className="font-semibold text-inkPrimary">
                      {activeResume.selected_content_json.headline}
                    </p>
                    {(activeResume.selected_content_json.experience || []).map((e, i) => (
                      <div key={i} className="p-2 rounded bg-canvas border border-borderSubtle">
                        <p className="font-semibold text-inkPrimary">
                          {e.role} · {e.company} ({e.dates})
                        </p>
                        <ul className="list-disc pl-4 mt-1 space-y-0.5 text-inkSecondary">
                          {e.bullets.map((b, bi) => (
                            <li key={bi}>{b}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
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
                placeholder="Result (use verified metrics from MasterProfile)"
                className="w-full p-2 text-xs bg-canvas border border-borderStrong rounded"
              />
              <Button type="submit" size="sm" disabled={createStoryMut.isPending} className="w-full">
                Save &amp; Check Provenance
              </Button>
            </form>
          </Card>

          <div className="lg:col-span-2 space-y-3">
            {stories.length === 0 ? (
              <EmptyState
                title="No interview stories yet"
                description="Add behavioral stories grounded in your MasterProfile for interview prep."
              />
            ) : (
              stories.map((st) => (
                <Card key={st.id} className="p-4 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-inkPrimary">{st.title}</h3>
                      <span
                        className={`inline-block mt-1 px-2 py-0.5 rounded font-mono text-[11px] ${
                          st.provenance === "profile_verified" || st.provenance === "user_stated"
                            ? "bg-statusLive/10 text-statusLive"
                            : "bg-statusWarn/10 text-statusWarn"
                        }`}
                      >
                        {st.provenance}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => verifyStoryMut.mutate(st.id)}
                      >
                        <ShieldCheck className="w-3.5 h-3.5" /> Verify
                      </Button>
                      <button
                        type="button"
                        onClick={() => deleteStoryMut.mutate(st.id)}
                        className="p-1.5 text-inkSecondary hover:text-statusDanger"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-inkSecondary">
                    <strong>S:</strong> {st.situation} · <strong>T:</strong> {st.task}
                  </p>
                  <p className="text-inkSecondary">
                    <strong>A:</strong> {st.action} · <strong>R:</strong> {st.result}
                  </p>
                </Card>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

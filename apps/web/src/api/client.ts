/** Typed API client using HttpOnly cookie auth with automatic refresh rotation. */
import type {
  AccessCodeCreateResponseDTO,
  AccessCodeDTO,
  AiConfigDTO,
  AiUsageResponseDTO,
  AnalyticsOverviewDTO,
  ApiKeyDTO,
  ApplicationDTO,
  AuthTokenResponseDTO,
  AutofillBundleDTO,
  CandidateOnboardingPatchDTO,
  CandidateOnboardingResponseDTO,
  CandidateProfileDTO,
  CanonicalJobDTO,
  CompanySummaryDTO,
  ContactDTO,
  EmployerApplicantDTO,
  EmployerApplicantsResponseDTO,
  EmployerOnboardingPatchDTO,
  EmployerOnboardingResponseDTO,
  InboundEmailLogDTO,
  InterviewDTO,
  JobCaptureRequestDTO,
  JobCaptureResponseDTO,
  JobEvaluationDTO,
  JobFeedResponseDTO,
  NotificationDTO,
  OnboardingStateDTO,
  ParsedResumeDraftDTO,
  PendingApplyIntentDTO,
  RunnerLogsResponseDTO,
  SavedSearchDTO,
  StarStoryDTO,
  TailoredResumeDTO,
  TaskDTO,
  UserDTO,
  VerifyInviteResponseDTO,
} from "./types";

export interface StreamInstantSnapshot {
  match_pct: number;
  matched_skills: string[];
  missing_skills: string[];
  geo_status: string;
  geo_label: string;
  exp_status: string;
  exp_label: string;
  reject_reasons: string[];
  company_name: string;
  work_mode: string;
  location_raw: string;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function rawRequest<T>(
  path: string,
  init: RequestInit = {},
  retryOn401 = true
): Promise<T> {
  const headers = new Headers(init.headers || {});
  if (!(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const resp = await fetch(path, {
    ...init,
    headers,
    credentials: "include",
  });

  if (resp.status === 401 && retryOn401 && !path.startsWith("/api/v1/auth/")) {
    const ref = await fetch("/api/v1/auth/refresh", {
      method: "POST",
      credentials: "include",
    });
    if (ref.ok) {
      return rawRequest<T>(path, init, false);
    }
  }

  if (resp.status === 204) {
    return undefined as T;
  }

  if (!resp.ok) {
    let msg = `Request failed (${resp.status})`;
    try {
      const data = await resp.json();
      if (data?.detail) msg = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
    } catch {
      // ignore non-json error
    }
    throw new ApiError(resp.status, msg);
  }

  const ct = resp.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    return resp.json() as Promise<T>;
  }
  return resp.text() as unknown as T;
}

export const api = {
  // Auth
  session: () =>
    rawRequest<{ authenticated: boolean; user: UserDTO | null; registration_mode?: "invite_only" | "open" }>(
      "/api/v1/auth/session"
    ),
  me: () => rawRequest<UserDTO>("/api/v1/auth/me"),
  login: (body: { email: string; password: string }) =>
    rawRequest<AuthTokenResponseDTO>("/api/v1/auth/login", { method: "POST", body: JSON.stringify(body) }),
  verifyInvite: (body: { email: string; invite_code: string }) =>
    rawRequest<VerifyInviteResponseDTO>("/api/v1/auth/verify-invite", { method: "POST", body: JSON.stringify(body) }),
  register: (body: {
    email?: string;
    signup_token?: string;
    password: string;
    full_name: string;
    date_of_birth?: string;
    role: "candidate" | "employer";
    invite_code?: string;
  }) => rawRequest<AuthTokenResponseDTO>("/api/v1/auth/register", { method: "POST", body: JSON.stringify(body) }),
  logout: () => rawRequest<{ status: string }>("/api/v1/auth/logout", { method: "POST" }),
  updateMe: (body: Partial<UserDTO> & { date_of_birth?: string | null }) =>
    rawRequest<UserDTO>("/api/v1/auth/me", { method: "PATCH", body: JSON.stringify(body) }),

  // Progressive Onboarding & Readiness
  getOnboardingState: () => rawRequest<OnboardingStateDTO>("/api/v1/onboarding/state"),
  switchRole: (role: "candidate" | "employer") =>
    rawRequest<{ role: "candidate" | "employer" }>("/api/v1/onboarding/role", {
      method: "POST",
      body: JSON.stringify({ role }),
    }),
  parseResume: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return rawRequest<ParsedResumeDraftDTO>("/api/v1/onboarding/parse-resume", {
      method: "POST",
      body: fd,
    });
  },
  parseResumeAsync: async (
    file: File,
    opts?: {
      onPreview?: (preview: ParsedResumeDraftDTO) => void;
      onProgress?: (stage: string, elapsedMs: number) => void;
    }
  ): Promise<ParsedResumeDraftDTO> => {
    const fd = new FormData();
    fd.append("file", file);
    const acc = await rawRequest<{
      task_id: string;
      status: string;
      stage: string;
      poll_url: string;
      preview: ParsedResumeDraftDTO;
    }>("/api/v1/onboarding/parse-resume?async_mode=true", {
      method: "POST",
      body: fd,
    });
    if (acc.preview && opts?.onPreview) {
      opts.onPreview(acc.preview);
    }
    const t0 = Date.now();
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        const poll = await rawRequest<{
          status: string;
          stage: string;
          elapsed_ms: number;
          result?: ParsedResumeDraftDTO;
          error?: string;
        }>(acc.poll_url);
        opts?.onProgress?.(poll.stage || "Reading your resume with AI...", poll.elapsed_ms || Date.now() - t0);
        if (poll.status === "completed" && poll.result) return poll.result;
        if (poll.status === "failed") return acc.preview;
      } catch {
        break;
      }
    }
    return acc.preview;
  },
  patchCandidateOnboarding: (body: CandidateOnboardingPatchDTO) =>
    rawRequest<CandidateOnboardingResponseDTO>("/api/v1/onboarding/candidate", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  patchEmployerOnboarding: (body: EmployerOnboardingPatchDTO) =>
    rawRequest<EmployerOnboardingResponseDTO>("/api/v1/onboarding/employer", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  // Ops & Runner
  getRunnerLogs: (limit = 30) => rawRequest<RunnerLogsResponseDTO>(`/api/v1/ops/runner-logs?limit=${limit}`),
  triggerOpsScanNow: () =>
    rawRequest<{ status: string; jobs_found: number; jobs_new: number; jobs_deduped: number; errors: string[] }>(
      "/api/v1/ops/scan-now",
      { method: "POST" }
    ),

  // API Keys
  listApiKeys: () => rawRequest<ApiKeyDTO[]>("/api/v1/auth/api-keys"),
  createApiKey: (body: { name: string; scopes: string[]; expires_days?: number }) =>
    rawRequest<ApiKeyDTO & { raw_key: string }>("/api/v1/auth/api-keys", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  deleteApiKey: (id: string) =>
    rawRequest<void>(`/api/v1/auth/api-keys/${id}`, { method: "DELETE" }),

  // Admin Access Codes
  listAccessCodes: () => rawRequest<AccessCodeDTO[]>("/api/v1/admin/access-codes"),
  createAccessCode: (body: {
    label: string;
    mode: "invite_register";
    allow_lab_llm: boolean;
    max_uses: number;
    ttl_hours: number;
  }) =>
    rawRequest<AccessCodeCreateResponseDTO>("/api/v1/admin/access-codes", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  revokeAccessCode: (id: string) =>
    rawRequest<AccessCodeDTO>(`/api/v1/admin/access-codes/${id}/revoke`, { method: "POST" }),

  // Jobs & Feed
  listJobs: (params: {
    q?: string;
    fresh_2h?: boolean;
    work_mode?: string;
    country?: string;
    status?: string;
    ats_direct_only?: boolean;
    verified_employer_only?: boolean;
    watchlist_only?: boolean;
    strong_fit_only?: boolean;
    apply_deal_breakers?: boolean;
    saved_only?: boolean;
    location?: string;
    min_match?: number;
    include_all?: boolean;
    sort?: "best_match" | "newest";
    limit?: number;
    offset?: number;
    [k: string]: string | boolean | number | undefined;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "" && (v !== false || k === "apply_deal_breakers")) {
        qs.set(k, String(v));
      }
    });
    return rawRequest<JobFeedResponseDTO>(`/api/v1/jobs?${qs.toString()}`);
  },
  discoverNow: (body: { query: string; location?: string; work_mode?: string; force?: boolean }) =>
    rawRequest<{ task_id: string; status: string; stage: string; poll_url: string }>("/api/v1/jobs/discover-now", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getDiscoverStatus: () =>
    rawRequest<{
      task_id?: string;
      status: string;
      stage?: string;
      jobs_new?: number;
      jobs_found?: number;
      query?: string;
      location?: string;
    }>("/api/v1/jobs/discover-status"),
  pollJobTask: (taskId: string) =>
    rawRequest<{ task_id: string; status: string; stage: string; elapsed_ms: number; result?: Record<string, unknown>; error?: string }>(
      `/api/v1/jobs/tasks/${taskId}`
    ),
  getJob: (id: string) => rawRequest<CanonicalJobDTO>(`/api/v1/jobs/${id}`),
  captureJob: (body: JobCaptureRequestDTO) =>
    rawRequest<JobCaptureResponseDTO>("/api/v1/jobs/capture", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  checkLiveness: (id: string) =>
    rawRequest<{ job_id: string; status: string; verdict: Record<string, unknown> }>(
      `/api/v1/jobs/${id}/liveness-check`,
      { method: "POST" }
    ),
  listSavedSearches: () => rawRequest<SavedSearchDTO[]>("/api/v1/jobs/saved-searches"),
  createSavedSearch: (body: { name: string; filters_json: Record<string, unknown>; alert_enabled?: boolean }) =>
    rawRequest<SavedSearchDTO>("/api/v1/jobs/saved-searches", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  deleteSavedSearch: (id: string) =>
    rawRequest<void>(`/api/v1/jobs/saved-searches/${id}`, { method: "DELETE" }),

  // Evaluations & Gambit
  listEvaluations: () => rawRequest<JobEvaluationDTO[]>("/api/v1/evaluations"),
  getEvaluation: (jobId: string) => rawRequest<JobEvaluationDTO>(`/api/v1/evaluations/${jobId}`),
  evaluateJob: async (
    jobId: string,
    body: {
      force_override?: boolean;
      override_reason?: string;
      force_draft?: boolean;
      use_deep?: boolean;
      onProgress?: (stage: string, elapsedMs: number) => void;
    } = {}
  ): Promise<JobEvaluationDTO> => {
    const { onProgress, ...payload } = body;
    const initResp = await rawRequest<
      JobEvaluationDTO | { task_id: string; status: string; stage: string; poll_url: string }
    >(`/api/v1/evaluations/${jobId}?async_mode=true`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (!("task_id" in initResp)) return initResp;
    onProgress?.(initResp.stage || "Queued...", 0);
    while (true) {
      await new Promise((r) => setTimeout(r, 1500));
      const st = await rawRequest<{
        status: string;
        stage: string;
        elapsed_ms: number;
        evaluation?: JobEvaluationDTO | null;
        error?: string | null;
      }>(initResp.poll_url);
      onProgress?.(st.stage, st.elapsed_ms);
      if (st.status === "completed" && st.evaluation) return st.evaluation;
      if (st.status === "failed") throw new ApiError(502, st.error || "Evaluation failed");
    }
  },
  generateDraftAnswers: async (
    evaluationId: string,
    body: { use_deep?: boolean; onProgress?: (stage: string, elapsedMs: number) => void } = {}
  ): Promise<JobEvaluationDTO> => {
    const { onProgress, ...payload } = body;
    const initResp = await rawRequest<
      JobEvaluationDTO | { task_id: string; status: string; stage: string; poll_url: string }
    >(`/api/v1/evaluations/${evaluationId}/draft-answers?async_mode=true`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (!("task_id" in initResp)) return initResp;
    onProgress?.(initResp.stage || "Queued...", 0);
    while (true) {
      await new Promise((r) => setTimeout(r, 1500));
      const st = await rawRequest<{
        status: string;
        stage: string;
        elapsed_ms: number;
        evaluation?: JobEvaluationDTO | null;
        error?: string | null;
      }>(initResp.poll_url);
      onProgress?.(st.stage, st.elapsed_ms);
      if (st.status === "completed" && st.evaluation) return st.evaluation;
      if (st.status === "failed") throw new ApiError(502, st.error || "Draft generation failed");
    }
  },
  gambitPitch: async (body: { company_id: string; signals_text: string; use_deep?: boolean }) => {
    type GambitRes = {
      subject: string;
      body: string;
      target_role_hypothesis: string;
      grounded_proof_points: string[];
      model_used?: string;
    };
    const initResp = await rawRequest<
      GambitRes | { task_id: string; status: string; stage: string; poll_url: string }
    >("/api/v1/evaluations/gambit-pitch?async_mode=true", {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (!("task_id" in initResp)) return initResp;
    while (true) {
      await new Promise((r) => setTimeout(r, 1500));
      const st = await rawRequest<{
        status: string;
        pitch?: GambitRes | null;
        error?: string | null;
      }>(initResp.poll_url);
      if (st.status === "completed" && st.pitch) return st.pitch;
      if (st.status === "failed") throw new ApiError(502, st.error || "Gambit draft failed");
    }
  },

  // Profile & STAR Stories
  getProfile: () => rawRequest<CandidateProfileDTO>("/api/v1/profile"),
  updateProfile: (body: Partial<CandidateProfileDTO>) =>
    rawRequest<CandidateProfileDTO>("/api/v1/profile", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  getAutofillBundle: () => rawRequest<AutofillBundleDTO>("/api/v1/profile/autofill-bundle"),
  listStories: () => rawRequest<StarStoryDTO[]>("/api/v1/profile/star-stories"),
  createStory: (body: Partial<StarStoryDTO>) =>
    rawRequest<StarStoryDTO>("/api/v1/profile/star-stories", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  verifyStory: (id: string) =>
    rawRequest<{ story_id: string; provenance: string }>(`/api/v1/profile/star-stories/${id}/verify`, {
      method: "POST",
    }),
  deleteStory: (id: string) =>
    rawRequest<void>(`/api/v1/profile/star-stories/${id}`, { method: "DELETE" }),

  // Tailored Resumes
  listResumes: () => rawRequest<TailoredResumeDTO[]>("/api/v1/resumes"),
  tailorResume: async (body: {
    canonical_job_id?: string | null;
    application_id?: string | null;
    custom_content?: unknown;
    use_deep?: boolean;
    onProgress?: (stage: string, elapsedMs: number) => void;
  }): Promise<TailoredResumeDTO> => {
    const { onProgress, ...payload } = body;
    const initResp = await rawRequest<
      TailoredResumeDTO | { task_id: string; status: string; stage: string; poll_url: string }
    >("/api/v1/resumes/tailor?async_mode=true", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (!("task_id" in initResp)) return initResp;
    onProgress?.(initResp.stage || "Queued...", 0);
    while (true) {
      await new Promise((r) => setTimeout(r, 1500));
      const st = await rawRequest<{
        status: string;
        stage: string;
        elapsed_ms: number;
        resume?: TailoredResumeDTO | null;
        error?: string | null;
      }>(initResp.poll_url);
      onProgress?.(st.stage, st.elapsed_ms);
      if (st.status === "completed" && st.resume) return st.resume;
      if (st.status === "failed") throw new ApiError(502, st.error || "Resume tailoring failed");
    }
  },

  // Applications Pipeline
  listApplications: (stage?: string) =>
    rawRequest<ApplicationDTO[]>(`/api/v1/applications${stage ? `?stage=${encodeURIComponent(stage)}` : ""}`),
  createApplication: (body: { canonical_job_id: string; stage?: string; source_channel?: string; notes_md?: string }) =>
    rawRequest<ApplicationDTO>("/api/v1/applications", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateApplication: (id: string, body: Partial<ApplicationDTO>) =>
    rawRequest<ApplicationDTO>(`/api/v1/applications/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  listApplicationEvents: (id: string) =>
    rawRequest<Array<{ id: string; from_stage: string | null; to_stage: string; trigger: string; created_at: string }>>(
      `/api/v1/applications/${id}/events`
    ),

  // Streaming Evaluation SSE
  streamEvaluation: async (
    jobId: string,
    handlers: {
      signal?: AbortSignal;
      onInstant?: (data: StreamInstantSnapshot) => void;
      onProgress?: (stage: string, elapsedMs: number) => void;
      onSection?: (section: string, data: Record<string, unknown>, elapsedMs: number) => void;
      onComplete?: (payload: {
        evaluation: JobEvaluationDTO;
        canonical_match_pct: number;
        elapsed_ms: number;
        model_used: string;
      }) => void;
    }
  ): Promise<void> => {
    const resp = await fetch(`/api/v1/evaluations/${jobId}/stream`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "text/event-stream" },
      signal: handlers.signal,
    });
    if (!resp.ok || !resp.body) {
      throw new ApiError(resp.status, `Stream failed with HTTP ${resp.status}`);
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let gotComplete = false;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n\n");
      buffer = parts.pop() || "";
      for (const rawBlock of parts) {
        let evName = "message";
        let dataLine = "";
        for (const line of rawBlock.split("\n")) {
          if (line.startsWith("event:")) evName = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLine += line.slice(5).trim();
        }
        if (!dataLine) continue;
        try {
          const parsed = JSON.parse(dataLine);
          if (evName === "instant") handlers.onInstant?.(parsed);
          else if (evName === "progress") handlers.onProgress?.(parsed.stage || "", parsed.elapsed_ms || 0);
          else if (evName === "section") handlers.onSection?.(parsed.section, parsed.data || {}, parsed.elapsed_ms || 0);
          else if (evName === "complete") {
            gotComplete = true;
            handlers.onComplete?.(parsed);
          }
        } catch {
          // ignore malformed chunk
        }
      }
    }
    if (!gotComplete) {
      throw new ApiError(502, "Evaluation stream ended before completion");
    }
  },

  // CRM
  listCompanies: (q?: string, watchlistedOnly?: boolean, relevantOnly = true) => {
    const qs = new URLSearchParams();
    if (q) qs.set("q", q);
    if (watchlistedOnly) qs.set("watchlisted_only", "true");
    if (!relevantOnly) qs.set("relevant_only", "false");
    return rawRequest<CompanySummaryDTO[]>(`/api/v1/crm/companies?${qs.toString()}`);
  },
  getCompanyDossier: (id: string) =>
    rawRequest<{ company: CompanySummaryDTO; live_jobs: CanonicalJobDTO[]; contacts: ContactDTO[]; application_count: number }>(
      `/api/v1/crm/companies/${id}`
    ),
  toggleWatchlist: (id: string) =>
    rawRequest<{ company_id: string; watchlisted: boolean; watchlist_count: number }>(
      `/api/v1/crm/companies/${id}/watchlist`,
      { method: "POST" }
    ),
  listContacts: () => rawRequest<ContactDTO[]>("/api/v1/crm/contacts"),
  createContact: (body: Partial<ContactDTO>) =>
    rawRequest<ContactDTO>("/api/v1/crm/contacts", { method: "POST", body: JSON.stringify(body) }),
  listInterviews: () => rawRequest<InterviewDTO[]>("/api/v1/crm/interviews"),
  createInterview: (body: Partial<InterviewDTO>) =>
    rawRequest<InterviewDTO>("/api/v1/crm/interviews", { method: "POST", body: JSON.stringify(body) }),
  listTasks: () => rawRequest<TaskDTO[]>("/api/v1/crm/tasks"),
  createTask: (body: Partial<TaskDTO>) =>
    rawRequest<TaskDTO>("/api/v1/crm/tasks", { method: "POST", body: JSON.stringify(body) }),
  updateTask: (id: string, body: { completed?: boolean; priority?: string; title?: string }) =>
    rawRequest<TaskDTO>(`/api/v1/crm/tasks/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  listNotifications: () => rawRequest<NotificationDTO[]>("/api/v1/crm/notifications"),
  markNotificationRead: (id: string) =>
    rawRequest<{ status: string }>(`/api/v1/crm/notifications/${id}/read`, { method: "POST" }),

  // Analytics & AI Settings
  getAnalyticsOverview: () => rawRequest<AnalyticsOverviewDTO>("/api/v1/analytics/overview"),
  listAiConfigs: () => rawRequest<AiConfigDTO[]>("/api/v1/ai-settings/configs"),
  upsertAiConfig: (body: Record<string, unknown>) =>
    rawRequest<AiConfigDTO>("/api/v1/ai-settings/configs", { method: "PUT", body: JSON.stringify(body) }),
  getAiUsage: () => rawRequest<AiUsageResponseDTO>("/api/v1/ai-settings/usage"),

  // Email Sync
  listEmailLogs: () => rawRequest<InboundEmailLogDTO[]>("/api/v1/email-sync/logs"),
  ingestInboundEmail: (body: { sender_email: string; sender_name?: string; subject: string; body_text: string }) =>
    rawRequest<InboundEmailLogDTO>("/api/v1/email-sync/inbound", { method: "POST", body: JSON.stringify(body) }),
  confirmEmailLog: (id: string) =>
    rawRequest<InboundEmailLogDTO>(`/api/v1/email-sync/logs/${id}/confirm`, { method: "POST" }),
  getImapConfig: () => rawRequest<{ enabled: boolean; imap_host: string | null; imap_port: number; imap_username: string | null; mailbox_folder: string; has_password: boolean; last_synced_at: string | null }>("/api/v1/email-sync/imap-config"),
  upsertImapConfig: (body: { imap_host: string; imap_port: number; imap_username: string; imap_password?: string; mailbox_folder: string; enabled: boolean }) =>
    rawRequest<{ status: string; enabled: boolean }>("/api/v1/email-sync/imap-config", { method: "PUT", body: JSON.stringify(body) }),
  syncImapNow: () => rawRequest<{ processed: number }>("/api/v1/email-sync/imap-sync", { method: "POST" }),
  undoEmailLog: (id: string) =>
    rawRequest<InboundEmailLogDTO>(`/api/v1/email-sync/logs/${id}/undo`, { method: "POST" }),

  // Employer Portal
  getEmployerProfile: () => rawRequest<Record<string, unknown>>("/api/v1/employer/profile"),
  setupEmployer: (body: Record<string, unknown>) =>
    rawRequest<Record<string, unknown>>("/api/v1/employer/setup", { method: "POST", body: JSON.stringify(body) }),
  postEmployerJob: (body: Record<string, unknown>) =>
    rawRequest<CanonicalJobDTO>("/api/v1/employer/jobs", { method: "POST", body: JSON.stringify(body) }),
  listEmployerJobs: () => rawRequest<CanonicalJobDTO[]>("/api/v1/employer/jobs"),
  syncEmployerAts: (careersUrl: string) =>
    rawRequest<{ provider: string | null; imported: number; error: string | null }>(`/api/v1/employer/ats-sync?careers_url=${encodeURIComponent(careersUrl)}`, { method: "POST" }),
  listEmployerApplicants: () => rawRequest<EmployerApplicantsResponseDTO>("/api/v1/employer/applicants"),
  updateEmployerApplicantStage: (applicationId: string, stage: "applied" | "assessment" | "interview" | "offer" | "rejected") =>
    rawRequest<EmployerApplicantDTO>(`/api/v1/employer/applicants/${applicationId}`, {
      method: "PATCH",
      body: JSON.stringify({ stage }),
    }),

  // Phase 17 Resume Vault
  uploadResumeFile: (file: File, asyncMode = false, autoApply = true) => {
    const fd = new FormData();
    fd.append("file", file);
    return rawRequest<{
      status: string;
      uploaded_resume: { has_file: boolean; filename: string; mime: string; size_bytes: number; uploaded_at: string };
      result?: ParsedResumeDraftDTO;
      preview?: ParsedResumeDraftDTO;
      merged_counts?: { experiences_count?: number; skills_count?: number; projects_count?: number };
      task_id?: string;
      poll_url?: string;
    }>(`/api/v1/profile/resume-file?async_mode=${asyncMode}&auto_apply=${autoApply}`, {
      method: "POST",
      body: fd,
    });
  },
  deleteResumeFile: () =>
    rawRequest<void>("/api/v1/profile/resume-file", { method: "DELETE" }),

  // Phase 17 Post-Apply Intents & Feedback
  recordApplyIntent: (canonicalJobId: string) =>
    rawRequest<{ intent_id: string; canonical_job_id: string; status: string; clicked_at: string }>(
      "/api/v1/applications/apply-intent",
      { method: "POST", body: JSON.stringify({ canonical_job_id: canonicalJobId }) }
    ),
  listPendingIntents: () =>
    rawRequest<PendingApplyIntentDTO[]>("/api/v1/applications/pending-intents"),
  resolveApplyIntent: (
    intentId: string,
    body: { action: "applied" | "skip" | "dismiss"; feedback?: Record<string, unknown> }
  ) =>
    rawRequest<{ id: string; status: string; application_id?: string; stage?: string }>(
      `/api/v1/applications/apply-intent/${intentId}/resolve`,
      { method: "POST", body: JSON.stringify(body) }
    ),
  addApplicationFeedback: (
    applicationId: string,
    body: { feedback_tags?: string[]; note?: string; outcome_reason?: string }
  ) =>
    rawRequest<ApplicationDTO>(`/api/v1/applications/${applicationId}/feedback`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  // Export/Import
  importZip: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return rawRequest<{ status: string; counts: Record<string, number> }>("/api/v1/export/import", {
      method: "POST",
      body: fd,
    });
  },
};

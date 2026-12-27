/** Shared TypeScript DTO contracts consumed by apps/web and apps/extension. */

export type UserRole = "candidate" | "employer" | "guest" | "admin";

export type ApplicationStage =
  | "saved"
  | "evaluating"
  | "ready"
  | "applied"
  | "assessment"
  | "interview"
  | "offer"
  | "rejected"
  | "withdrawn"
  | "ghosted";

export interface UserDTO {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  timezone: string;
  preferences_json: Record<string, unknown>;
  inbound_track_alias: string;
  allow_lab_llm?: boolean;
  date_of_birth?: string | null;
  created_at: string;
}

export interface AuthTokenResponseDTO {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  user: UserDTO;
  session_expires_at?: string | null;
}

export interface CompanySummaryDTO {
  id: string;
  slug: string;
  name: string;
  domain: string | null;
  ats_provider: string | null;
  logo_url: string | null;
  is_verified_employer: boolean;
  on_time_sla_badge: boolean;
  median_response_hours: number | null;
  response_sample_count: number;
  repost_churn_rate: number;
  k_anonymity_met?: boolean;
  watchlisted?: boolean;
  watchlist_count?: number;
}

export interface JobSourceDTO {
  id: string;
  source_type: string;
  source_url: string;
  external_id: string | null;
  scraped_at: string;
}

export interface CanonicalJobDTO {
  id: string;
  company_id: string;
  company: CompanySummaryDTO;
  direct_apply_url: string;
  title: string;
  title_normalized: string;
  location_raw: string | null;
  location_country: string | null;
  work_mode: "remote" | "hybrid" | "onsite" | string;
  min_exp_years: number | null;
  max_exp_years: number | null;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  description_raw: string;
  status: "live" | "expired" | "filled" | "flagged" | string;
  first_seen_at: string;
  last_verified_live_at: string;
  repost_count_90d: number;
  trust_flags_json: Record<string, unknown>;
  is_employer_direct: boolean;
  is_fresh_2h: boolean;
  trust_pills: string[];
  sources: JobSourceDTO[];
  user_eval_score: number | null;
  match_pct?: number | null;
  posted_ago?: string;
  user_application_stage: ApplicationStage | null;
}

export interface UploadedResumeDTO {
  has_file: boolean;
  filename?: string | null;
  mime?: string | null;
  size_bytes?: number | null;
  uploaded_at?: string | null;
}

export interface PendingApplyIntentDTO {
  id: string;
  canonical_job_id: string;
  job_title: string;
  company_name: string;
  location_raw: string;
  direct_apply_url: string;
  status: "pending" | "prompt_skipped" | "confirmed_applied" | "dismissed";
  clicked_at: string;
  prompted_at?: string | null;
}

export interface JobFeedResponseDTO {
  items: CanonicalJobDTO[];
  total: number;
  limit: number;
  offset: number;
  has_more?: boolean;
  next_offset?: number | null;
}

export interface JobCaptureRequestDTO {
  title: string;
  company_name: string;
  source_url: string;
  source_type: string;
  description_raw: string;
  location_raw?: string | null;
  location_country?: string | null;
  work_mode?: string;
  salary_min?: number | null;
  salary_max?: number | null;
  salary_currency?: string | null;
  external_id?: string | null;
  ats_provider?: string | null;
  save_to_pipeline?: boolean;
}

export interface JobCaptureResponseDTO {
  job: CanonicalJobDTO;
  created: boolean;
  deduped: boolean;
  reposted: boolean;
  application_id: string | null;
}

export interface ExperienceItemDTO {
  company: string;
  location?: string;
  title: string;
  dates: string;
  bullets: string[];
}

export interface DealBreakersDTO {
  exclude_keywords?: string[];
  exclude_agencies?: boolean;
  min_fit_score?: number;
  [k: string]: unknown;
}

export interface ContactLinksDTO {
  phone?: string;
  city?: string;
  linkedin_url?: string;
  github_url?: string;
  portfolio_url?: string;
  [k: string]: unknown;
}

export interface AlertPrefsDTO {
  push_enabled?: boolean;
  email_digest?: boolean;
  webhook_url?: string;
  quiet_hours?: string;
  [k: string]: unknown;
}

export interface CandidateProfileDTO {
  id: string;
  user_id: string;
  headline: string;
  summary: string;
  target_roles: string[];
  preferred_locations?: string[];
  target_locations: string[];
  work_modes: string[];
  exclude_keywords: string[];
  min_salary: number | null;
  salary_currency: string;
  years_experience: number | null;
  visa_status: string | null;
  contact_json: {
    full_name?: string;
    email?: string;
    phone?: string;
    location?: string;
    links?: string[];
  };
  skills_json: Array<string | { name: string }>;
  experiences_json: ExperienceItemDTO[];
  education_json: Array<{ degree?: string; field?: string; institution?: string; dates?: string }>;
  projects_json: Array<{ name: string; description?: string; bullets?: string[] }>;
  certifications_json: Array<string | { name: string; issuer?: string; date?: string }>;
  proof_points_json: Array<string | { statement?: string; text?: string }>;
  domain?: string;
  seniority_band?: string;
  search_tempo?: string;
  notice_period_days?: number | null;
  deal_breakers_json?: DealBreakersDTO;
  contact_links_json?: ContactLinksDTO;
  preferred_ai_lane?: string;
  alert_prefs_json?: AlertPrefsDTO;
  onboarding_completed_at?: string | null;
  onboarding_step?: number;
  completed_jit_modules?: string[];
  uploaded_resume?: UploadedResumeDTO;
  updated_at: string;
}

export interface ReadinessItemDTO {
  id: string;
  label: string;
  completed: boolean;
  target_route: string;
  jit_module: string | null;
}

export interface RecommendedCompanyDTO {
  id: string;
  slug: string;
  name: string;
  domain: string | null;
  ats_provider: string | null;
  on_time_sla_badge: boolean;
  watchlisted: boolean;
}

export interface EmployerProfileDTO {
  id: string;
  company_id: string;
  company_name: string;
  domain: string;
  industry: string;
  team_size: string;
  hiring_locations: string[];
  ats_board_url: string | null;
  sla_committed_days: number;
  default_stages_json: string[];
  screening_defaults_json: Record<string, unknown>;
  on_time_sla_badge: boolean;
  onboarding_completed: boolean;
  completed_jit_modules: string[];
}

export interface OnboardingStateDTO {
  role: UserRole;
  onboarding_completed: boolean;
  onboarding_step: number;
  completed_jit_modules: string[];
  readiness_score: number;
  readiness_items: ReadinessItemDTO[];
  recommended_companies: RecommendedCompanyDTO[];
  recommended_roles: string[];
  watchlist_company_ids: string[];
  live_jobs_count: number;
  matched_jobs_count?: number;
  fresh_jobs_count: number;
  avg_ats_parse_score?: number | null;
  active_applications_count?: number;
  upcoming_interviews_count?: number;
  active_discovery?: {
    task_id?: string;
    status: string;
    stage?: string;
    jobs_new?: number;
    jobs_found?: number;
    query?: string;
    location?: string;
  } | null;
  profile: CandidateProfileDTO;
  employer_profile: EmployerProfileDTO | null;
}

export interface ParsedResumeDraftDTO {
  full_name: string;
  headline: string;
  summary: string;
  domain: string;
  years_experience: number | null;
  seniority_band: string;
  skills: string[];
  target_roles: string[];
  preferred_locations?: string[];
  experiences: ExperienceItemDTO[];
  education: Array<{ degree?: string; field?: string; institution?: string; dates?: string }>;
  projects: Array<{ name: string; description?: string; bullets?: string[] }>;
  contact_links: {
    email?: string;
    phone?: string;
    city?: string;
    linkedin_url?: string;
    github_url?: string;
    portfolio_url?: string;
  };
  raw_chars: number;
  parser_used?: string;
}

export interface CandidateOnboardingPatchDTO {
  domain?: string;
  seniority_band?: string;
  search_tempo?: string;
  notice_period_days?: number | null;
  years_experience?: number | null;
  headline?: string;
  summary?: string;
  target_roles?: string[];
  target_locations?: string[];
  work_modes?: string[];
  min_salary?: number | null;
  salary_currency?: string;
  visa_status?: string | null;
  skills_json?: Array<string | { name: string }>;
  experiences_json?: ExperienceItemDTO[];
  education_json?: Array<{ degree?: string; field?: string; institution?: string; dates?: string }>;
  projects_json?: Array<{ name: string; description?: string; bullets?: string[] }>;
  deal_breakers_json?: DealBreakersDTO;
  contact_links_json?: ContactLinksDTO;
  preferred_ai_lane?: string;
  alert_prefs_json?: AlertPrefsDTO;
  onboarding_step?: number;
  complete_onboarding?: boolean;
  complete_jit_module?: string;
  watchlist_company_ids?: string[];
  custom_watchlist_companies?: string[];
}

export interface CandidateOnboardingResponseDTO {
  profile: CandidateProfileDTO;
  onboarding_completed: boolean;
  readiness_score: number;
  readiness_items: ReadinessItemDTO[];
  watchlist_company_ids: string[];
  matched_jobs_count: number;
  fresh_jobs_count: number;
  discovery_task_id?: string | null;
}

export interface EmployerOnboardingPatchDTO {
  company_name?: string;
  domain?: string;
  industry?: string;
  team_size?: string;
  hiring_locations?: string[];
  ats_board_url?: string | null;
  preview_ats?: boolean;
  sla_committed_days?: number;
  default_stages_json?: string[];
  screening_defaults_json?: Record<string, unknown>;
  complete_onboarding?: boolean;
  complete_jit_module?: string;
}

export interface EmployerOnboardingResponseDTO {
  configured: boolean;
  company_id: string;
  company_name: string;
  domain: string;
  industry: string;
  team_size: string;
  ats_board_url: string | null;
  sla_committed_days: number;
  on_time_sla_badge: boolean;
  preview_jobs_count: number;
  preview_provider: string | null;
  onboarding_completed: boolean;
  completed_jit_modules: string[];
}

export interface RunnerLogEntryDTO {
  ts: string;
  source: string;
  level: string;
  message: string;
  line: string;
}

export interface RunnerLogsResponseDTO {
  runner_status: string;
  runs_24h: number;
  live_jobs: number;
  watchlisted_companies: number;
  logs: RunnerLogEntryDTO[];
}

export interface AutofillBundleDTO {
  full_name: string;
  email: string;
  phone: string;
  location: string;
  linkedin_url: string;
  github_url: string;
  portfolio_url: string;
  domain?: string;
  seniority_band?: string;
  notice_period_days: number | null;
  visa_status: string | null;
  min_salary: number | null;
  salary_currency: string;
  headline?: string;
  summary?: string;
  skills: string[];
  deal_breakers?: DealBreakersDTO;
  verified_stories_count: number;
}

export interface JobEvaluationDTO {
  id: string;
  user_id: string;
  canonical_job_id: string;
  stage1_vector_score: number;
  stage1_passed: boolean;
  stage1_reject_reasons: string[];
  overall_score: number;
  recommendation: "strong_apply" | "stretch" | "skip";
  blocks_json: {
    canonical_match_pct?: number;
    geo_status?: string;
    geo_label?: string;
    sub_scores?: {
      technical_fit: number;
      domain_fit: number;
      level_fit: number;
      evidence_depth: number;
    };
    sub_scores_withheld?: boolean;
    penalties?: {
      missing_must_have_count: number;
      experience_gap_flag: boolean;
      legitimacy_risk_flag: boolean;
      total_penalty?: number;
    };
    role_summary: {
      archetype: string;
      real_scope: string;
      title_inflation_note: string;
      core_deliverables: string[];
    };
    req_match_gaps: Array<{
      requirement: string;
      candidate_evidence: string;
      gap_severity: string;
      mitigation_framing: string;
    }>;
    level_strategy: { target_band: string; jd_band: string; positioning_advice: string };
    comp_benchmark: { salary_summary: string; market_context: string };
    tailoring_plan: {
      elevate_bullets: string[];
      drop_or_deemphasize: string[];
      priority_keywords: string[];
    };
    star_prep: { matched_story_ids: string[]; recommended_prompts: string[] };
    legitimacy_signals: {
      repost_count_90d: number;
      is_direct_ats: boolean;
      prompt_injection_detected: boolean;
      injection_snippets: string[];
      risk_notes: string[];
    };
    draft_answers: {
      generated: boolean;
      reason?: string | null;
      outreach_draft?: string | null;
      screening_answers: Array<Record<string, string>>;
    };
  };
  user_override_reason: string | null;
  model_used: string;
  created_at: string;
  updated_at: string;
}

export interface ResumeDiffSummaryDTO {
  summary_before?: string;
  summary_after?: string;
  skills_before?: string[];
  skills_promoted?: string[];
  bullets_changed?: number;
  bullet_diffs?: Array<{ company: string; role: string; before: string; after: string }>;
  change_log?: string[];
}

export interface TailoredResumeDTO {
  id: string;
  user_id: string;
  canonical_job_id: string | null;
  application_id: string | null;
  selected_content_json: {
    headline: string;
    summary: string;
    skills: string[];
    experience: Array<{ company: string; location?: string; role: string; dates: string; bullets: string[] }>;
    projects: Array<{ name: string; description?: string; bullets: string[] }>;
  };
  fact_check_passed: boolean;
  fact_check_report_json: {
    verdict?: string;
    offending_claims?: Array<{ kind: string; value: string; line?: number | null }>;
    [k: string]: unknown;
  };
  structure_check_report_json: Record<string, unknown>;
  title_check_report_json: Record<string, unknown>;
  ats_parse_score: number;
  typst_source: string;
  pdf_storage_path: string | null;
  diff_summary_json?: ResumeDiffSummaryDTO;
  version: number;
  created_at: string;
}

export interface ApplicationDTO {
  id: string;
  user_id: string;
  canonical_job_id: string;
  company_id: string;
  stage: ApplicationStage;
  applied_at: string | null;
  first_response_at: string | null;
  next_followup_at: string | null;
  followup_count: number;
  source_channel: string;
  notes_md: string;
  silence_days_computed: number;
  created_at: string;
  updated_at: string;
  job_title: string | null;
  company_name: string | null;
  direct_apply_url: string | null;
  eval_score: number | null;
}

export interface StarStoryDTO {
  id: string;
  user_id: string;
  title: string;
  competency_tags: string[];
  situation: string;
  task: string;
  action: string;
  result: string;
  quantified_metrics_json: unknown[];
  provenance: "profile_verified" | "user_stated" | "derived_unverified" | "user_cannot_confirm";
  verified_at: string | null;
  created_at: string;
}

export interface AccessCodeDTO {
  id: string;
  label: string;
  code_prefix: string;
  mode: "invite_register" | string;
  allow_lab_llm: boolean;
  max_uses: number;
  use_count: number;
  expires_at: string;
  revoked_at: string | null;
  status: "active" | "revoked" | "expired" | "exhausted";
  created_at: string;
}

export interface AccessCodeCreateResponseDTO extends AccessCodeDTO {
  plaintext_code: string;
}


export interface EmployerApplicantDTO {
  application_id: string;
  canonical_job_id: string;
  job_title: string;
  candidate_name: string;
  stage: string;
  applied_at: string | null;
  first_response_at: string | null;
  sla_hours_elapsed: number;
  sla_at_risk: boolean;
}

export interface EmployerApplicantsResponseDTO {
  total_applicants: number;
  at_risk_count: number;
  responded_count: number;
  sla_committed_days: number;
  items: EmployerApplicantDTO[];
}

export interface VerifyInviteResponseDTO {
  signup_token: string;
  email: string;
  expires_in: number;
}

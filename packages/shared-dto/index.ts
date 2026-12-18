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
  user_application_stage: ApplicationStage | null;
}

export interface JobFeedResponseDTO {
  items: CanonicalJobDTO[];
  total: number;
  limit: number;
  offset: number;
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

export interface CandidateProfileDTO {
  id: string;
  user_id: string;
  headline: string;
  summary: string;
  target_roles: string[];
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
  updated_at: string;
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
  mode: "invite_register" | "temp_guest_login" | string;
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

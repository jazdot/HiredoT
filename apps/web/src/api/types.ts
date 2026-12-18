export * from "@hiredot/shared-dto";

export interface SavedSearchDTO {
  id: string;
  name: string;
  filters_json: Record<string, unknown>;
  alert_enabled: boolean;
  alert_channels: string[];
  last_notified_at: string | null;
  created_at: string;
}

export interface ContactDTO {
  id: string;
  company_id: string | null;
  name: string;
  role_title: string | null;
  email: string | null;
  linkedin_url: string | null;
  relationship: string;
  last_contacted_at: string | null;
  notes: string;
  created_at: string;
}

export interface InterviewDTO {
  id: string;
  application_id: string;
  round_name: string;
  scheduled_at: string;
  duration_mins: number;
  interviewer_contact_id: string | null;
  meeting_url: string | null;
  questions_asked_json: unknown[];
  prep_notes_md: string;
  outcome: string | null;
  created_at: string;
}

export interface TaskDTO {
  id: string;
  application_id: string | null;
  title: string;
  due_at: string | null;
  priority: "low" | "medium" | "high";
  completed_at: string | null;
  created_at: string;
}

export interface NotificationDTO {
  id: string;
  kind: string;
  title: string;
  body: string;
  payload_json: Record<string, unknown>;
  read_at: string | null;
  created_at: string;
}

export interface InboundEmailLogDTO {
  id: string;
  application_id: string | null;
  sender_email: string;
  subject: string;
  detected_stage: string | null;
  previous_stage: string | null;
  confidence: number;
  applied_automatically: boolean;
  undone_at: string | null;
  extracted_json: Record<string, unknown>;
  created_at: string;
}

export interface ApiKeyDTO {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  last_used_at: string | null;
  expires_at: string | null;
  created_at: string;
}

export interface AiConfigDTO {
  id: string;
  provider: string;
  model_fast: string;
  model_deep: string;
  embedding_model: string | null;
  base_url: string | null;
  has_api_key: boolean;
  monthly_budget_usd: string | number;
  is_active: boolean;
  updated_at: string;
}

export interface AiUsageResponseDTO {
  summary: {
    total_calls: number;
    total_prompt_tokens: number;
    total_completion_tokens: number;
    total_cost_usd: number;
  };
  by_feature: Array<{ feature: string; calls: number; cost_usd: number }>;
  logs: Array<{
    id: string;
    feature: string;
    provider: string;
    model: string;
    prompt_tokens: number;
    completion_tokens: number;
    latency_ms: number;
    cost_usd: string | number;
    status: string;
    error_code: string | null;
    created_at: string;
  }>;
}

export interface AnalyticsOverviewDTO {
  total_applications: number;
  stage_counts: Record<string, number>;
  median_response_hours: number | null;
  conversion_by_channel: Record<string, { total: number; progressed: number }>;
  conversion_by_ats: Record<string, { total: number; progressed: number }>;
  conversion_by_score_band: Record<string, { total: number; progressed: number }>;
  top_rejection_gaps: Array<{ requirement: string; count: number }>;
  daily_streak_days: number;
}

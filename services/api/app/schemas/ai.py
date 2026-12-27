"""Pydantic v2 schemas for MasterProfile, STAR stories, evaluations, tailored resumes, and AI settings."""
from datetime import datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class ProfileUpdateRequest(BaseModel):
    headline: str | None = None
    summary: str | None = None
    target_roles: list[str] | None = None
    target_locations: list[str] | None = None
    work_modes: list[str] | None = None
    exclude_keywords: list[str] | None = None
    min_salary: int | None = None
    salary_currency: str | None = None
    years_experience: int | None = None
    visa_status: str | None = None
    contact_json: dict[str, Any] | None = None
    skills_json: list[Any] | None = None
    experiences_json: list[dict[str, Any]] | None = None
    education_json: list[dict[str, Any]] | None = None
    projects_json: list[dict[str, Any]] | None = None
    certifications_json: list[Any] | None = None
    proof_points_json: list[Any] | None = None
    domain: str | None = None
    seniority_band: str | None = None
    search_tempo: str | None = None
    notice_period_days: int | None = None
    deal_breakers_json: dict[str, Any] | None = None
    contact_links_json: dict[str, Any] | None = None
    preferred_ai_lane: str | None = None
    alert_prefs_json: dict[str, Any] | None = None
    onboarding_step: int | None = None
    completed_jit_modules: list[str] | None = None


class ProfileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    user_id: UUID
    headline: str
    summary: str
    target_roles: list[str]
    target_locations: list[str]
    work_modes: list[str]
    exclude_keywords: list[str]
    min_salary: int | None
    salary_currency: str
    years_experience: int | None
    visa_status: str | None
    contact_json: dict
    skills_json: list
    experiences_json: list
    education_json: list
    projects_json: list
    certifications_json: list
    proof_points_json: list
    domain: str = "custom"
    seniority_band: str = "mid"
    search_tempo: str = "selective_upgrade"
    notice_period_days: int | None = None
    deal_breakers_json: dict = Field(default_factory=dict)
    contact_links_json: dict = Field(default_factory=dict)
    preferred_ai_lane: str = "hiredot-fast"
    alert_prefs_json: dict = Field(default_factory=dict)
    onboarding_completed_at: datetime | None = None
    onboarding_step: int = 0
    completed_jit_modules: list = Field(default_factory=list)
    uploaded_resume: dict[str, Any] = Field(default_factory=dict)
    updated_at: datetime


class StarStoryCreate(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    competency_tags: list[str] = Field(default_factory=list)
    situation: str = Field(min_length=1)
    task: str = Field(min_length=1)
    action: str = Field(min_length=1)
    result: str = Field(min_length=1)
    quantified_metrics_json: list[Any] = Field(default_factory=list)
    provenance: Literal["profile_verified", "user_stated", "derived_unverified", "user_cannot_confirm"] = "derived_unverified"


class StarStoryUpdate(BaseModel):
    title: str | None = None
    competency_tags: list[str] | None = None
    situation: str | None = None
    task: str | None = None
    action: str | None = None
    result: str | None = None
    quantified_metrics_json: list[Any] | None = None
    provenance: Literal["profile_verified", "user_stated", "derived_unverified", "user_cannot_confirm"] | None = None


class StarStoryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    user_id: UUID
    title: str
    competency_tags: list[str]
    situation: str
    task: str
    action: str
    result: str
    quantified_metrics_json: list
    provenance: str
    verified_at: datetime | None
    created_at: datetime


class EvaluateJobRequest(BaseModel):
    force_override: bool = False
    override_reason: str | None = None
    force_draft: bool = False
    use_deep: bool = False


class JobEvaluationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    user_id: UUID
    canonical_job_id: UUID
    stage1_vector_score: float
    stage1_passed: bool
    stage1_reject_reasons: list[str]
    overall_score: float
    recommendation: str
    blocks_json: dict
    user_override_reason: str | None
    model_used: str
    created_at: datetime
    updated_at: datetime


class GenerateDraftAnswersRequest(BaseModel):
    use_deep: bool = False


class GambitPitchRequest(BaseModel):
    company_id: UUID
    signals_text: str = Field(default="Hiring backend & AI infrastructure engineers")
    use_deep: bool = False


class TailorResumeRequest(BaseModel):
    canonical_job_id: UUID | None = None
    application_id: UUID | None = None
    custom_content: dict[str, Any] | None = None
    use_deep: bool = False


class TailoredResumeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    user_id: UUID
    canonical_job_id: UUID | None
    application_id: UUID | None
    selected_content_json: dict
    fact_check_passed: bool
    fact_check_report_json: dict
    structure_check_report_json: dict
    title_check_report_json: dict
    ats_parse_score: float
    typst_source: str
    pdf_storage_path: str | None
    diff_summary_json: dict = Field(default_factory=dict)
    version: int
    created_at: datetime


class AiConfigUpsertRequest(BaseModel):
    provider: Literal["gemini", "openai", "anthropic", "ollama", "openrouter", "openai_compatible"]
    model_fast: str = Field(min_length=1, max_length=128)
    model_deep: str = Field(min_length=1, max_length=128)
    embedding_model: str | None = Field(default=None, max_length=128)
    base_url: str | None = Field(default=None, max_length=512)
    api_key: str | None = None
    monthly_budget_usd: Decimal = Field(default=Decimal("25.00"), ge=0, le=10000)
    is_active: bool = True


class AiConfigOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    provider: str
    model_fast: str
    model_deep: str
    embedding_model: str | None
    base_url: str | None
    has_api_key: bool = False
    monthly_budget_usd: Decimal
    is_active: bool
    updated_at: datetime


class AiUsageLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    feature: str
    provider: str
    model: str
    prompt_tokens: int
    completion_tokens: int
    latency_ms: int
    cost_usd: Decimal
    status: str
    error_code: str | None
    created_at: datetime

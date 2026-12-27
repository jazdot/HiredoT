"""Pydantic v2 schemas for canonical jobs, capture, liveness, saved searches, and ingestion."""
from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class CompanySummaryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    slug: str
    name: str
    domain: str | None
    ats_provider: str | None
    logo_url: str | None
    is_verified_employer: bool
    on_time_sla_badge: bool
    median_response_hours: float | None = None
    response_sample_count: int = 0
    repost_churn_rate: float = 0.0


class JobSourceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    source_type: str
    source_url: str
    external_id: str | None
    scraped_at: datetime


class CanonicalJobOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    company_id: UUID
    company: CompanySummaryOut
    direct_apply_url: str
    title: str
    title_normalized: str
    location_raw: str | None
    location_country: str | None
    work_mode: str
    min_exp_years: int | None
    max_exp_years: int | None
    salary_min: int | None
    salary_max: int | None
    salary_currency: str | None
    description_raw: str
    status: str
    first_seen_at: datetime
    last_verified_live_at: datetime
    repost_count_90d: int
    trust_flags_json: dict
    is_employer_direct: bool
    is_fresh_2h: bool = False
    trust_pills: list[str] = Field(default_factory=list)
    sources: list[JobSourceOut] = Field(default_factory=list)
    user_eval_score: float | None = None
    user_application_stage: str | None = None
    match_pct: int | None = None
    posted_ago: str = ""


class JobFeedResponse(BaseModel):
    items: list[CanonicalJobOut]
    total: int
    limit: int
    offset: int
    has_more: bool = False
    next_offset: int | None = None


class JobCaptureRequest(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    company_name: str = Field(min_length=1, max_length=255)
    source_url: str = Field(min_length=5, max_length=2048)
    source_type: str = Field(default="extension", max_length=32)
    description_raw: str = Field(default="")
    location_raw: str | None = None
    location_country: str | None = None
    work_mode: str = "onsite"
    salary_min: int | None = None
    salary_max: int | None = None
    salary_currency: str | None = None
    external_id: str | None = None
    ats_provider: str | None = None
    save_to_pipeline: bool = False


class JobCaptureResponse(BaseModel):
    job: CanonicalJobOut
    created: bool
    deduped: bool
    reposted: bool
    application_id: UUID | None = None


class SavedSearchCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    filters_json: dict[str, Any] = Field(default_factory=dict)
    alert_enabled: bool = True
    alert_channels: list[str] = Field(default_factory=lambda: ["in_app"])


class SavedSearchOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    filters_json: dict
    alert_enabled: bool
    alert_channels: list[str]
    last_notified_at: datetime | None
    created_at: datetime


class IngestionRunOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    source_type: str
    query_params_json: dict
    started_at: datetime
    finished_at: datetime | None
    jobs_found: int
    jobs_new: int
    jobs_deduped: int
    jobs_expired: int
    errors_json: list
    warnings_json: list
    status: str


class JobSpyTriggerRequest(BaseModel):
    site_names: list[str] = Field(default_factory=lambda: ["indeed"])
    search_term: str = Field(min_length=2, max_length=200)
    location: str = ""
    country_indeed: str = "USA"
    results_wanted: int = Field(default=15, ge=1, le=50)
    hours_old: int = Field(default=48, ge=1, le=720)
    is_remote: bool | None = None


class AtsBoardTarget(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    careers_url: str = Field(min_length=5, max_length=2048)
    provider: str | None = None
    board_token: str | None = None
    limit: int = Field(default=25, ge=1, le=200)


class AtsScanTriggerRequest(BaseModel):
    companies: list[AtsBoardTarget] = Field(min_length=1, max_length=20)

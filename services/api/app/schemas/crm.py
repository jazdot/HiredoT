"""Pydantic v2 schemas for Applications, CRM, Email Sync, Employer Portal, and Export."""
from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field

APPLICATION_STAGES = (
    "saved",
    "evaluating",
    "ready",
    "applied",
    "assessment",
    "interview",
    "offer",
    "rejected",
    "withdrawn",
    "ghosted",
)
StageLiteral = Literal[
    "saved",
    "evaluating",
    "ready",
    "applied",
    "assessment",
    "interview",
    "offer",
    "rejected",
    "withdrawn",
    "ghosted",
]


class ApplicationCreateRequest(BaseModel):
    canonical_job_id: UUID
    stage: StageLiteral = "saved"
    source_channel: str = "feed"
    notes_md: str = ""
    next_followup_at: datetime | None = None
    applied_at: datetime | None = None


class ApplicationUpdateRequest(BaseModel):
    stage: StageLiteral | None = None
    applied_at: datetime | None = None
    first_response_at: datetime | None = None
    next_followup_at: datetime | None = None
    followup_count: int | None = Field(default=None, ge=0)
    notes_md: str | None = None


class ApplicationEventOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    application_id: UUID
    from_stage: str | None
    to_stage: str
    trigger: str
    metadata_json: dict
    created_at: datetime


class ApplicationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    user_id: UUID
    canonical_job_id: UUID
    company_id: UUID
    stage: str
    applied_at: datetime | None
    first_response_at: datetime | None
    next_followup_at: datetime | None
    followup_count: int
    source_channel: str
    notes_md: str
    silence_days_computed: int
    created_at: datetime
    updated_at: datetime
    job_title: str | None = None
    company_name: str | None = None
    direct_apply_url: str | None = None
    eval_score: float | None = None


class ContactCreateRequest(BaseModel):
    company_id: UUID | None = None
    name: str = Field(min_length=1, max_length=200)
    role_title: str | None = None
    email: str | None = None
    linkedin_url: str | None = None
    relationship: str = "recruiter"
    notes: str = ""


class ContactUpdateRequest(BaseModel):
    company_id: UUID | None = None
    name: str | None = None
    role_title: str | None = None
    email: str | None = None
    linkedin_url: str | None = None
    relationship: str | None = None
    last_contacted_at: datetime | None = None
    notes: str | None = None


class ContactOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    company_id: UUID | None
    name: str
    role_title: str | None
    email: str | None
    linkedin_url: str | None
    relationship: str
    last_contacted_at: datetime | None
    notes: str
    created_at: datetime


class InterviewCreateRequest(BaseModel):
    application_id: UUID
    round_name: str = Field(min_length=1, max_length=120)
    scheduled_at: datetime
    duration_mins: int = Field(default=45, ge=10, le=480)
    interviewer_contact_id: UUID | None = None
    meeting_url: str | None = None
    questions_asked_json: list[Any] = Field(default_factory=list)
    prep_notes_md: str = ""
    outcome: str | None = None


class InterviewUpdateRequest(BaseModel):
    round_name: str | None = None
    scheduled_at: datetime | None = None
    duration_mins: int | None = Field(default=None, ge=10, le=480)
    interviewer_contact_id: UUID | None = None
    meeting_url: str | None = None
    questions_asked_json: list[Any] | None = None
    prep_notes_md: str | None = None
    outcome: str | None = None


class InterviewOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    application_id: UUID
    round_name: str
    scheduled_at: datetime
    duration_mins: int
    interviewer_contact_id: UUID | None
    meeting_url: str | None
    questions_asked_json: list
    prep_notes_md: str
    outcome: str | None
    created_at: datetime


class TaskCreateRequest(BaseModel):
    application_id: UUID | None = None
    title: str = Field(min_length=1, max_length=255)
    due_at: datetime | None = None
    priority: Literal["low", "medium", "high"] = "medium"


class TaskUpdateRequest(BaseModel):
    title: str | None = None
    due_at: datetime | None = None
    priority: Literal["low", "medium", "high"] | None = None
    completed: bool | None = None


class TaskOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    application_id: UUID | None
    title: str
    due_at: datetime | None
    priority: str
    completed_at: datetime | None
    created_at: datetime


class NotificationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    kind: str
    title: str
    body: str
    payload_json: dict
    read_at: datetime | None
    created_at: datetime


class InboundEmailIngestRequest(BaseModel):
    recipient_alias: str | None = None
    sender_email: str
    sender_name: str | None = None
    subject: str
    body_text: str


class InboundEmailLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    application_id: UUID | None
    sender_email: str
    subject: str
    detected_stage: str | None
    previous_stage: str | None
    confidence: float
    applied_automatically: bool
    undone_at: datetime | None
    extracted_json: dict
    created_at: datetime


class ImapConfigUpsertRequest(BaseModel):
    imap_host: str
    imap_port: int = 993
    imap_username: str
    imap_password: str | None = None
    mailbox_folder: str = "INBOX"
    enabled: bool = True


class EmployerSetupRequest(BaseModel):
    company_name: str = Field(min_length=1, max_length=255)
    domain: str = Field(min_length=3, max_length=255)
    ats_provider: str | None = None
    ats_board_token: str | None = None
    sla_committed_days: int = Field(default=14, ge=1, le=90)


class EmployerDirectJobRequest(BaseModel):
    title: str = Field(min_length=2, max_length=300)
    direct_apply_url: str = Field(min_length=5, max_length=2048)
    location_raw: str | None = None
    location_country: str | None = None
    work_mode: Literal["remote", "hybrid", "onsite"] = "remote"
    min_exp_years: int | None = None
    max_exp_years: int | None = None
    salary_min: int | None = None
    salary_max: int | None = None
    salary_currency: str | None = "USD"
    description_raw: str = Field(min_length=20)


class EmployerApplicantOut(BaseModel):
    application_id: UUID
    canonical_job_id: UUID
    job_title: str
    candidate_name: str
    stage: str
    applied_at: datetime | None
    first_response_at: datetime | None
    sla_hours_elapsed: float
    sla_at_risk: bool


class EmployerApplicantsResponse(BaseModel):
    total_applicants: int
    at_risk_count: int
    responded_count: int
    sla_committed_days: int
    items: list[EmployerApplicantOut]


class EmployerApplicantStageUpdateRequest(BaseModel):
    stage: Literal["applied", "assessment", "interview", "offer", "rejected"]

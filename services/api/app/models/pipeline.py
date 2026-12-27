"""Evaluations, fact-checked resumes, applications CRM, email sync, and notifications."""
from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, Numeric, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base, TimestampMixin, UUIDPrimaryKeyMixin


class JobEvaluation(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "job_evaluations"
    __table_args__ = (
        UniqueConstraint("user_id", "canonical_job_id", name="uq_job_eval_user_job"),
    )

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    canonical_job_id: Mapped[UUID] = mapped_column(
        ForeignKey("canonical_jobs.id", ondelete="CASCADE"), index=True, nullable=False
    )
    stage1_vector_score: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    stage1_passed: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    stage1_reject_reasons: Mapped[list[str]] = mapped_column(
        ARRAY(String), default=list, nullable=False
    )
    overall_score: Mapped[Decimal] = mapped_column(
        Numeric(2, 1), default=Decimal("0.0"), nullable=False
    )
    recommendation: Mapped[str] = mapped_column(String(24), default="skip", nullable=False)
    blocks_json: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    user_override_reason: Mapped[str | None] = mapped_column(Text)
    model_used: Mapped[str] = mapped_column(String(128), default="deterministic", nullable=False)


class TailoredResume(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "tailored_resumes"

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    canonical_job_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("canonical_jobs.id", ondelete="SET NULL"), index=True
    )
    application_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("applications.id", ondelete="SET NULL"), index=True
    )
    selected_content_json: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    fact_check_passed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    fact_check_report_json: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    structure_check_report_json: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    title_check_report_json: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    ats_parse_score: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    typst_source: Mapped[str] = mapped_column(Text, default="", nullable=False)
    pdf_storage_path: Mapped[str | None] = mapped_column(String(512))
    diff_summary_json: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)


class Application(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "applications"
    __table_args__ = (
        UniqueConstraint("user_id", "canonical_job_id", name="uq_application_user_job"),
    )

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    canonical_job_id: Mapped[UUID] = mapped_column(
        ForeignKey("canonical_jobs.id", ondelete="CASCADE"), index=True, nullable=False
    )
    company_id: Mapped[UUID] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), index=True, nullable=False
    )
    stage: Mapped[str] = mapped_column(String(32), default="saved", index=True, nullable=False)
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    first_response_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    next_followup_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    followup_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    source_channel: Mapped[str] = mapped_column(String(48), default="feed", nullable=False)
    notes_md: Mapped[str] = mapped_column(Text, default="", nullable=False)
    silence_days_computed: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    events: Mapped[list["ApplicationEvent"]] = relationship(
        back_populates="application", cascade="all, delete-orphan"
    )
    interviews: Mapped[list["Interview"]] = relationship(
        back_populates="application", cascade="all, delete-orphan"
    )


class ApplicationEvent(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "application_events"

    application_id: Mapped[UUID] = mapped_column(
        ForeignKey("applications.id", ondelete="CASCADE"), index=True, nullable=False
    )
    from_stage: Mapped[str | None] = mapped_column(String(32))
    to_stage: Mapped[str] = mapped_column(String(32), nullable=False)
    trigger: Mapped[str] = mapped_column(String(32), default="manual", nullable=False)
    metadata_json: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)

    application: Mapped[Application] = relationship(back_populates="events")


class Contact(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "contacts"

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    company_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("companies.id", ondelete="SET NULL"), index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    role_title: Mapped[str | None] = mapped_column(String(200))
    email: Mapped[str | None] = mapped_column(String(320))
    linkedin_url: Mapped[str | None] = mapped_column(String(1024))
    relationship: Mapped[str] = mapped_column(String(64), default="recruiter", nullable=False)
    last_contacted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)


class Interview(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "interviews"

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    application_id: Mapped[UUID] = mapped_column(
        ForeignKey("applications.id", ondelete="CASCADE"), index=True, nullable=False
    )
    round_name: Mapped[str] = mapped_column(String(120), nullable=False)
    scheduled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    duration_mins: Mapped[int] = mapped_column(Integer, default=45, nullable=False)
    interviewer_contact_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("contacts.id", ondelete="SET NULL")
    )
    meeting_url: Mapped[str | None] = mapped_column(String(1024))
    questions_asked_json: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    prep_notes_md: Mapped[str] = mapped_column(Text, default="", nullable=False)
    outcome: Mapped[str | None] = mapped_column(String(48))

    application: Mapped[Application] = relationship(back_populates="interviews")


class Task(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "tasks"

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    application_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("applications.id", ondelete="SET NULL"), index=True
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    priority: Mapped[str] = mapped_column(String(16), default="medium", nullable=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class SavedSearch(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "saved_searches"

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    filters_json: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    alert_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    alert_channels: Mapped[list[str]] = mapped_column(ARRAY(String), default=list, nullable=False)
    last_notified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Notification(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "notifications"

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    kind: Mapped[str] = mapped_column(String(48), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    body: Mapped[str] = mapped_column(Text, default="", nullable=False)
    payload_json: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class InboundEmailLog(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "inbound_email_logs"

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    application_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("applications.id", ondelete="SET NULL"), index=True
    )
    sender_email: Mapped[str] = mapped_column(String(320), nullable=False)
    subject: Mapped[str] = mapped_column(String(500), nullable=False)
    detected_stage: Mapped[str | None] = mapped_column(String(32))
    previous_stage: Mapped[str | None] = mapped_column(String(32))
    confidence: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    applied_automatically: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    undone_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    extracted_json: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)


class ApplyIntent(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "apply_intents"
    __table_args__ = (
        UniqueConstraint("user_id", "canonical_job_id", name="uq_apply_intent_user_job"),
    )

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    canonical_job_id: Mapped[UUID] = mapped_column(
        ForeignKey("canonical_jobs.id", ondelete="CASCADE"), index=True, nullable=False
    )
    clicked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="pending", index=True, nullable=False)
    prompted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    feedback_json: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)

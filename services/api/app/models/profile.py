"""Candidate MasterProfile JSON and provenance-tracked STAR proof bank."""
from datetime import datetime
from uuid import UUID

from pgvector.sqlalchemy import Vector
from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, text
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TimestampMixin, UUIDPrimaryKeyMixin


class CandidateProfile(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "candidate_profiles"

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False
    )
    headline: Mapped[str] = mapped_column(String(300), default="", nullable=False)
    summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    target_roles: Mapped[list[str]] = mapped_column(ARRAY(String), default=list, nullable=False)
    target_locations: Mapped[list[str]] = mapped_column(ARRAY(String), default=list, nullable=False)
    work_modes: Mapped[list[str]] = mapped_column(ARRAY(String), default=list, nullable=False)
    exclude_keywords: Mapped[list[str]] = mapped_column(ARRAY(String), default=list, nullable=False)
    min_salary: Mapped[int | None] = mapped_column(Integer)
    salary_currency: Mapped[str] = mapped_column(String(8), default="USD", nullable=False)
    years_experience: Mapped[int | None] = mapped_column(Integer)
    visa_status: Mapped[str | None] = mapped_column(String(128))
    contact_json: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    skills_json: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    experiences_json: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    education_json: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    projects_json: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    certifications_json: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    proof_points_json: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    profile_embedding: Mapped[list[float] | None] = mapped_column(Vector(768))

    # Phase 11 Unified Onboarding, Target Compass, JIT & Alert Settings
    domain: Mapped[str] = mapped_column(
        String(64), default="custom", server_default=text("'custom'"), nullable=False
    )
    seniority_band: Mapped[str] = mapped_column(
        String(32), default="mid", server_default=text("'mid'"), nullable=False
    )
    search_tempo: Mapped[str] = mapped_column(
        String(32), default="selective_upgrade", server_default=text("'selective_upgrade'"), nullable=False
    )
    notice_period_days: Mapped[int | None] = mapped_column(Integer)
    deal_breakers_json: Mapped[dict] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb"), nullable=False
    )
    contact_links_json: Mapped[dict] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb"), nullable=False
    )
    preferred_ai_lane: Mapped[str] = mapped_column(
        String(32), default="hiredot-fast", server_default=text("'hiredot-fast'"), nullable=False
    )
    alert_prefs_json: Mapped[dict] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb"), nullable=False
    )
    onboarding_completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    onboarding_step: Mapped[int] = mapped_column(
        Integer, default=0, server_default=text("0"), nullable=False
    )
    completed_jit_modules: Mapped[list] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb"), nullable=False
    )
    # Phase 17 Persistent Resume Vault & LLM Discovery Plan
    uploaded_resume_filename: Mapped[str | None] = mapped_column(String(255))
    uploaded_resume_path: Mapped[str | None] = mapped_column(String(512))
    uploaded_resume_mime: Mapped[str | None] = mapped_column(String(128))
    uploaded_resume_size_bytes: Mapped[int | None] = mapped_column(Integer)
    uploaded_resume_uploaded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    uploaded_resume_text: Mapped[str | None] = mapped_column(Text)
    discovery_plan_json: Mapped[dict | None] = mapped_column(JSONB)

    @property
    def uploaded_resume(self) -> dict:
        has_file = bool(self.uploaded_resume_path and self.uploaded_resume_filename)
        return {
            "has_file": has_file,
            "filename": self.uploaded_resume_filename if has_file else None,
            "mime": self.uploaded_resume_mime if has_file else None,
            "size_bytes": self.uploaded_resume_size_bytes if has_file else None,
            "uploaded_at": (
                self.uploaded_resume_uploaded_at.isoformat()
                if has_file and self.uploaded_resume_uploaded_at
                else None
            ),
        }


class StarStory(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "star_stories"

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    competency_tags: Mapped[list[str]] = mapped_column(ARRAY(String), default=list, nullable=False)
    situation: Mapped[str] = mapped_column(Text, nullable=False)
    task: Mapped[str] = mapped_column(Text, nullable=False)
    action: Mapped[str] = mapped_column(Text, nullable=False)
    result: Mapped[str] = mapped_column(Text, nullable=False)
    quantified_metrics_json: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    provenance: Mapped[str] = mapped_column(
        String(32), default="derived_unverified", nullable=False
    )
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

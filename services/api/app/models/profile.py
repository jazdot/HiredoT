"""Candidate MasterProfile JSON and provenance-tracked STAR proof bank."""
from datetime import datetime
from uuid import UUID

from pgvector.sqlalchemy import Vector
from sqlalchemy import DateTime, ForeignKey, Integer, String, Text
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

"""Global deduplicated job index, company intelligence, and ingestion run telemetry."""
from datetime import datetime
from uuid import UUID

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    desc,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base, TimestampMixin, UUIDPrimaryKeyMixin


class Company(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "companies"

    slug: Mapped[str] = mapped_column(String(160), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    domain: Mapped[str | None] = mapped_column(String(255), index=True)
    ats_provider: Mapped[str | None] = mapped_column(String(64))
    ats_board_token: Mapped[str | None] = mapped_column(String(160))
    logo_url: Mapped[str | None] = mapped_column(String(1024))
    is_verified_employer: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    on_time_sla_badge: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    median_response_hours: Mapped[float | None] = mapped_column(Float)
    response_sample_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    repost_churn_rate: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    watchlist_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    jobs: Mapped[list["CanonicalJob"]] = relationship(back_populates="company")


class CompanyWatchlist(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "company_watchlists"
    __table_args__ = (
        UniqueConstraint("user_id", "company_id", name="uq_company_watchlists_user_company"),
    )

    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    company_id: Mapped[UUID] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), index=True, nullable=False
    )


class CanonicalJob(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "canonical_jobs"
    __table_args__ = (
        Index(
            "ix_canonical_jobs_embedding_hnsw",
            "embedding",
            postgresql_using="hnsw",
            postgresql_ops={"embedding": "vector_cosine_ops"},
        ),
        Index(
            "ix_canonical_jobs_title_trgm",
            "title_normalized",
            postgresql_using="gin",
            postgresql_ops={"title_normalized": "gin_trgm_ops"},
        ),
        Index("ix_canonical_jobs_status_first_seen", "status", desc("first_seen_at")),
        Index(
            "ix_canonical_jobs_dedup_lookup",
            "company_id",
            "title_normalized",
            "location_country",
        ),
    )

    company_id: Mapped[UUID] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), index=True, nullable=False
    )
    canonical_url_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    direct_apply_url: Mapped[str] = mapped_column(String(2048), nullable=False)
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    title_normalized: Mapped[str] = mapped_column(String(300), nullable=False)
    location_raw: Mapped[str | None] = mapped_column(String(255))
    location_country: Mapped[str | None] = mapped_column(String(64), index=True)
    work_mode: Mapped[str] = mapped_column(String(24), default="onsite", nullable=False)
    min_exp_years: Mapped[int | None] = mapped_column(Integer)
    max_exp_years: Mapped[int | None] = mapped_column(Integer)
    salary_min: Mapped[int | None] = mapped_column(Integer)
    salary_max: Mapped[int | None] = mapped_column(Integer)
    salary_currency: Mapped[str | None] = mapped_column(String(8))
    description_raw: Mapped[str] = mapped_column(Text, nullable=False)
    description_simhash: Mapped[int | None] = mapped_column(BigInteger, index=True)
    embedding: Mapped[list[float] | None] = mapped_column(Vector(768))
    status: Mapped[str] = mapped_column(String(24), default="live", nullable=False)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_verified_live_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    repost_count_90d: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    trust_flags_json: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    is_employer_direct: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    company: Mapped[Company] = relationship(back_populates="jobs")
    sources: Mapped[list["JobSource"]] = relationship(
        back_populates="canonical_job", cascade="all, delete-orphan"
    )


class JobSource(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "job_sources"
    __table_args__ = (
        UniqueConstraint("canonical_job_id", "source_type", "source_url", name="uq_job_source_url"),
    )

    canonical_job_id: Mapped[UUID] = mapped_column(
        ForeignKey("canonical_jobs.id", ondelete="CASCADE"), index=True, nullable=False
    )
    source_type: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    source_url: Mapped[str] = mapped_column(String(2048), nullable=False)
    external_id: Mapped[str | None] = mapped_column(String(255))
    scraped_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    raw_metadata_json: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)

    canonical_job: Mapped[CanonicalJob] = relationship(back_populates="sources")


class IngestionRun(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "ingestion_runs"

    source_type: Mapped[str] = mapped_column(String(48), index=True, nullable=False)
    query_params_json: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    jobs_found: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    jobs_new: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    jobs_deduped: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    jobs_expired: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    errors_json: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    warnings_json: Mapped[list] = mapped_column(JSONB, default=list, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="running", nullable=False)

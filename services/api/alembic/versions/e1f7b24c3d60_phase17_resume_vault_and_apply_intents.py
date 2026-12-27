"""Phase 17: add Resume Vault columns to candidate_profiles and apply_intents table."""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "e1f7b24c3d60"
down_revision: Union[str, None] = "d9e6a13b2c50"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("candidate_profiles", sa.Column("uploaded_resume_filename", sa.String(length=255), nullable=True))
    op.add_column("candidate_profiles", sa.Column("uploaded_resume_path", sa.String(length=512), nullable=True))
    op.add_column("candidate_profiles", sa.Column("uploaded_resume_mime", sa.String(length=128), nullable=True))
    op.add_column("candidate_profiles", sa.Column("uploaded_resume_size_bytes", sa.Integer(), nullable=True))
    op.add_column("candidate_profiles", sa.Column("uploaded_resume_uploaded_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("candidate_profiles", sa.Column("uploaded_resume_text", sa.Text(), nullable=True))
    op.add_column(
        "candidate_profiles",
        sa.Column("discovery_plan_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )

    op.create_table(
        "apply_intents",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "canonical_job_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("canonical_jobs.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("clicked_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="pending"),
        sa.Column("prompted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "feedback_json",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("user_id", "canonical_job_id", name="uq_apply_intent_user_job"),
    )
    op.create_index("ix_apply_intents_user_id", "apply_intents", ["user_id"])
    op.create_index("ix_apply_intents_canonical_job_id", "apply_intents", ["canonical_job_id"])
    op.create_index("ix_apply_intents_status", "apply_intents", ["status"])


def downgrade() -> None:
    op.drop_index("ix_apply_intents_status", table_name="apply_intents")
    op.drop_index("ix_apply_intents_canonical_job_id", table_name="apply_intents")
    op.drop_index("ix_apply_intents_user_id", table_name="apply_intents")
    op.drop_table("apply_intents")
    op.drop_column("candidate_profiles", "discovery_plan_json")
    op.drop_column("candidate_profiles", "uploaded_resume_text")
    op.drop_column("candidate_profiles", "uploaded_resume_uploaded_at")
    op.drop_column("candidate_profiles", "uploaded_resume_size_bytes")
    op.drop_column("candidate_profiles", "uploaded_resume_mime")
    op.drop_column("candidate_profiles", "uploaded_resume_path")
    op.drop_column("candidate_profiles", "uploaded_resume_filename")

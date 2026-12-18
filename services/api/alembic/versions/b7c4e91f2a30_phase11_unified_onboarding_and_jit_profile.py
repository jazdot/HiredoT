"""phase11_unified_onboarding_and_jit_profile

Revision ID: b7c4e91f2a30
Revises: a4f9c2d1e8b0
Create Date: 2026-12-18 20:10:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "b7c4e91f2a30"
down_revision: Union[str, Sequence[str], None] = "a4f9c2d1e8b0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("candidate_profiles", sa.Column("domain", sa.String(length=64), server_default=sa.text("'custom'"), nullable=False))
    op.add_column("candidate_profiles", sa.Column("seniority_band", sa.String(length=32), server_default=sa.text("'mid'"), nullable=False))
    op.add_column("candidate_profiles", sa.Column("search_tempo", sa.String(length=32), server_default=sa.text("'selective_upgrade'"), nullable=False))
    op.add_column("candidate_profiles", sa.Column("notice_period_days", sa.Integer(), nullable=True))
    op.add_column("candidate_profiles", sa.Column("deal_breakers_json", postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'{}'::jsonb"), nullable=False))
    op.add_column("candidate_profiles", sa.Column("contact_links_json", postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'{}'::jsonb"), nullable=False))
    op.add_column("candidate_profiles", sa.Column("preferred_ai_lane", sa.String(length=32), server_default=sa.text("'hiredot-fast'"), nullable=False))
    op.add_column("candidate_profiles", sa.Column("alert_prefs_json", postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'{}'::jsonb"), nullable=False))
    op.add_column("candidate_profiles", sa.Column("onboarding_completed_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("candidate_profiles", sa.Column("onboarding_step", sa.Integer(), server_default=sa.text("0"), nullable=False))
    op.add_column("candidate_profiles", sa.Column("completed_jit_modules", postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'::jsonb"), nullable=False))

    op.add_column("employer_profiles", sa.Column("industry", sa.String(length=64), server_default=sa.text("''"), nullable=False))
    op.add_column("employer_profiles", sa.Column("team_size", sa.String(length=32), server_default=sa.text("''"), nullable=False))
    op.add_column("employer_profiles", sa.Column("hiring_locations", postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'::jsonb"), nullable=False))
    op.add_column("employer_profiles", sa.Column("ats_board_url", sa.String(length=1024), nullable=True))
    op.add_column("employer_profiles", sa.Column("default_stages_json", postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'::jsonb"), nullable=False))
    op.add_column("employer_profiles", sa.Column("screening_defaults_json", postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'{}'::jsonb"), nullable=False))
    op.add_column("employer_profiles", sa.Column("onboarding_completed_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("employer_profiles", sa.Column("completed_jit_modules", postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'::jsonb"), nullable=False))


def downgrade() -> None:
    for col in ["completed_jit_modules", "onboarding_completed_at", "screening_defaults_json", "default_stages_json", "ats_board_url", "hiring_locations", "team_size", "industry"]:
        op.drop_column("employer_profiles", col)
    for col in ["completed_jit_modules", "onboarding_step", "onboarding_completed_at", "alert_prefs_json", "preferred_ai_lane", "contact_links_json", "deal_breakers_json", "notice_period_days", "search_tempo", "seniority_band", "domain"]:
        op.drop_column("candidate_profiles", col)

"""phase10_1_access_codes_and_user_lab_llm

Revision ID: a4f9c2d1e8b0
Revises: 899e9766b1a2
Create Date: 2026-12-18 19:00:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "a4f9c2d1e8b0"
down_revision: Union[str, Sequence[str], None] = "899e9766b1a2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("allow_lab_llm", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )
    op.create_table(
        "access_codes",
        sa.Column("label", sa.String(length=120), nullable=False),
        sa.Column("code_prefix", sa.String(length=16), nullable=False),
        sa.Column("code_hash", sa.String(length=64), nullable=False),
        sa.Column("mode", sa.String(length=32), nullable=False),
        sa.Column("allow_lab_llm", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("max_uses", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.Column("use_count", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by_user_id", sa.UUID(), nullable=True),
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_access_codes_code_hash"), "access_codes", ["code_hash"], unique=True)
    op.create_index(op.f("ix_access_codes_created_by_user_id"), "access_codes", ["created_by_user_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_access_codes_created_by_user_id"), table_name="access_codes")
    op.drop_index(op.f("ix_access_codes_code_hash"), table_name="access_codes")
    op.drop_table("access_codes")
    op.drop_column("users", "allow_lab_llm")
